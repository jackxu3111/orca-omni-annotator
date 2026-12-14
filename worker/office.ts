import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { OfficeConvertInput, OfficeConvertResult, OfficeDetectResult } from '../shared/protocol'
import type { Settings } from '../shared/types'

export type ExecRunner = (
  bin: string, args: string[], opts: { timeout: number }
) => Promise<{ stdout: string; stderr: string }>

const run: ExecRunner = promisify(execFile)
const detections = new WeakMap<ExecRunner, WeakMap<typeof fs, Map<string, Promise<OfficeDetectResult>>>>()
const chunkSize = 36 * 1024
const isPdf = (buf: Buffer) => buf.subarray(0, 5).equals(Buffer.from('%PDF-'))

export async function detectLibreOffice(
  customPath?: string,
  runner: ExecRunner = run,
  files: typeof fs = fs
): Promise<OfficeDetectResult> {
  let byFiles = detections.get(runner)
  if (!byFiles) detections.set(runner, byFiles = new WeakMap())
  let cache = byFiles.get(files)
  if (!cache) byFiles.set(files, cache = new Map())
  const key = customPath?.trim() || ''
  const cached = cache.get(key)
  if (cached) return cached

  async function probe(): Promise<OfficeDetectResult> {
    const candidates = new Set([
      key, '/opt/homebrew/bin/soffice', '/usr/local/bin/soffice',
      '/Applications/LibreOffice.app/Contents/MacOS/soffice', 'soffice', 'libreoffice'
    ])
    for (const bin of candidates) {
      if (!bin) continue
      try {
        if (path.isAbsolute(bin) && files === fs) await files.access(bin, fs.constants.X_OK)
        const { stdout } = await runner(bin, ['--version'], { timeout: 3000 })
        return { available: true, path: bin, version: stdout.trim() }
      } catch { /* Try the next installation. */ }
    }
    return { available: false }
  }
  const pending = probe()
  cache.set(key, pending)
  return pending
}

type Job = { owner: string; pdfBuffer: Buffer; timer: NodeJS.Timeout }

export class OfficeConverter {
  private readonly files: typeof fs
  private readonly runner: ExecRunner
  private readonly maxConcurrent: number
  private readonly cacheLimit: number
  private readonly timeoutMs: number
  private readonly maxPdfBytes: number
  private active = 0
  private waiting: (() => void)[] = []
  private jobs = new Map<string, Job>()
  private disposed = false
  private cacheTail: Promise<void> = Promise.resolve()
  private lastAccess = 0

  constructor(opts: {
    runner?: ExecRunner
    files?: typeof fs
    maxConcurrent?: number
    cacheLimit?: number
    timeoutMs?: number
    maxPdfBytes?: number
  } = {}) {
    this.files = opts.files ?? fs
    this.runner = opts.runner ?? run
    this.maxConcurrent = Math.max(1, Math.floor(opts.maxConcurrent ?? 2))
    this.cacheLimit = Math.max(0, Math.floor(opts.cacheLimit ?? 20))
    this.timeoutMs = opts.timeoutMs ?? 30000
    this.maxPdfBytes = Math.max(1024, Math.floor(opts.maxPdfBytes ?? 100 * 1024 * 1024))
  }

  detect(settings: Partial<Settings> = {}) {
    return detectLibreOffice(settings.libreofficePath, this.runner, this.files)
  }

  private async queued<T>(work: () => Promise<T>): Promise<T> {
    if (this.active < this.maxConcurrent) this.active++
    else await new Promise<void>(resolve => this.waiting.push(resolve))
    try {
      if (this.disposed) throw new Error('转换服务已关闭')
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }

  private async cachedPdf(file: string) {
    const stat = await this.files.lstat(file).catch(() => null)
    if (!stat?.isFile() || stat.size <= 0 || stat.size > this.maxPdfBytes) return
    const pdf = await this.files.readFile(file).catch(() => null)
    if (!pdf || !isPdf(pdf) || pdf.byteLength > this.maxPdfBytes) return
    return pdf
  }

  // Serialize cache changes only. Concurrent pruners could otherwise evict each other's new files.
  private withCache<T>(work: () => Promise<T>): Promise<T> {
    const next = this.cacheTail.then(work)
    this.cacheTail = next.then(() => {}, () => {})
    return next
  }

  private async prune(dir: string, keep: string) {
    // A hit can follow a write within one millisecond. Preserve their order on disk.
    this.lastAccess = Math.max(Date.now(), this.lastAccess + 1)
    const now = new Date(this.lastAccess)
    await this.files.utimes(keep, now, now)
    // This may be a user-selected directory. Only rotate our own cache files.
    const names = (await this.files.readdir(dir)).filter(name => /^[a-f0-9]{64}\.pdf$/.test(name))
    if (names.length <= this.cacheLimit) return
    const old: { file: string; time: number }[] = []
    for (const name of names) {
      const file = path.join(dir, name)
      if (file === keep) continue
      const stat = await this.files.lstat(file).catch(() => null)
      if (stat?.isFile()) old.push({ file, time: stat.mtimeMs })
    }
    old.sort((a, b) => b.time - a.time)
    for (const { file } of old.slice(this.cacheLimit - 1)) await this.files.rm(file, { force: true })
  }

  private async convert(bin: string, input: OfficeConvertInput, uploadedBytes?: Buffer) {
    const tmpDir = await this.files.mkdtemp(path.join(os.tmpdir(), 'omni-lo-'))
    try {
      const profileDir = path.join(tmpDir, 'profile')
      const outDir = path.join(tmpDir, 'out')
      const inputPath = path.join(tmpDir, 'input.' + input.fileType)
      await this.files.mkdir(profileDir)
      await this.files.mkdir(outDir)
      if (uploadedBytes) await this.files.writeFile(inputPath, uploadedBytes, { mode: 0o600 })
      else if (input.sourcePath) await this.files.copyFile(input.sourcePath, inputPath)
      else throw new Error('缺少 Office 源文件')
      await this.runner(bin, [
        '--headless', '--nologo', '--nodefault', '--norestore',
        '-env:UserInstallation=' + pathToFileURL(profileDir).href,
        '--convert-to', 'pdf', '--outdir', outDir, inputPath
      ], { timeout: this.timeoutMs })
      const output = (await this.files.readdir(outDir)).find(name => /\.pdf$/i.test(name))
      if (!output) throw new Error('LibreOffice 未生成 PDF，请确认文件未加密且未损坏')
      const pdfFile = path.join(outDir, output)
      const stat = await this.files.stat(pdfFile)
      if (stat.size > this.maxPdfBytes) throw new Error('LibreOffice 转换后的 PDF 超过体积上限')
      const pdf = await this.files.readFile(pdfFile)
      if (!isPdf(pdf) || pdf.byteLength > this.maxPdfBytes) throw new Error('LibreOffice 输出的 PDF 无效')
      return pdf
    } finally {
      await this.files.rm(tmpDir, { recursive: true, force: true })
    }
  }

  async convertToPdf(
    owner: string, input: OfficeConvertInput, settings: Partial<Settings>, uploadedBytes?: Buffer
  ): Promise<OfficeConvertResult> {
    if (typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256)) throw new Error('无效的 sha256')
    if (input.fileType !== 'docx' && input.fileType !== 'pptx') throw new Error('不支持的 Office 文件类型')
    const dir = settings.exportDir?.trim() || '/tmp/orca-omni-annotator'
    if (!path.isAbsolute(dir)) throw new Error('导出目录必须是绝对路径')
    const cacheDir = path.join(dir, 'cache')
    const file = path.join(cacheDir, input.sha256 + '.pdf')
    if (input.sourcePath && path.dirname(path.resolve(input.sourcePath)) === cacheDir &&
        /^[a-f0-9]{64}\.pdf$/i.test(path.basename(input.sourcePath))) {
      throw new Error('源文件与缓存路径冲突')
    }
    const { pdfBuffer, cached } = await this.queued(async () => {
      if (this.cacheLimit) {
        const hit = await this.withCache(async () => {
          const pdf = await this.cachedPdf(file)
          if (pdf) await this.prune(cacheDir, file)
          return pdf
        })
        if (hit) return { pdfBuffer: hit, cached: true }
      }
      const office = await this.detect(settings)
      if (!office.path) throw new Error('未找到 LibreOffice，请检查安装路径')
      const pdfBuffer = await this.convert(office.path, input, uploadedBytes)
      if (this.cacheLimit) {
        await this.files.mkdir(cacheDir, { recursive: true, mode: 0o700 })
        const temp = file + '.' + randomUUID()
        try {
          await this.files.writeFile(temp, pdfBuffer, { flag: 'wx', mode: 0o600 })
          await this.withCache(async () => {
            await this.files.rename(temp, file)
            await this.prune(cacheDir, file)
          })
        } finally {
          await this.files.rm(temp, { force: true })
        }
      }
      return { pdfBuffer, cached: false }
    })
    if (this.disposed) throw new Error('转换服务已关闭')
    const jobId = randomUUID()
    const timer = setTimeout(() => this.jobs.delete(jobId), 120000)
    timer.unref()
    this.jobs.set(jobId, { owner, pdfBuffer, timer })
    return { jobId, byteLength: pdfBuffer.byteLength, chunkCount: Math.ceil(pdfBuffer.byteLength / chunkSize), cached }
  }

  readChunk(owner: string, jobId: string, index: number): { data: string } {
    const job = this.jobs.get(jobId)
    if (!job || job.owner !== owner) throw new Error('转换任务已失效')
    const buf = job.pdfBuffer
    if (!Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(buf.byteLength / chunkSize)) {
      throw new Error('PDF 分块索引无效')
    }
    job.timer.refresh()
    return { data: buf.subarray(index * chunkSize, (index + 1) * chunkSize).toString('base64') }
  }

  dispose() {
    this.disposed = true
    for (const { timer } of this.jobs.values()) clearTimeout(timer)
    this.jobs.clear()
  }
}
