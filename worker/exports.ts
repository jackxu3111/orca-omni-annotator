import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Transfer } from '../shared/protocol'
import type { Settings } from '../shared/types'

type Upload = {
  owner: string; name: string; expected: number; size: number; parts: Buffer[]
  timer: NodeJS.Timeout; sourcePath?: string
}

const maxUploadBytes = 72 * 1024 ** 2
const maxBinaryBytes = 50 * 1024 ** 2

export class Uploads {
  private uploads = new Map<string, Upload>()
  private binaries = new Map<string, Upload>()
  constructor(private files = fs) {}

  private beginInto(
    store: Map<string, Upload>,
    maxBytes: number,
    owner: string,
    fileName: string,
    byteLength: number,
    sourcePath?: string
  ) {
    if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength > maxBytes ||
        store.size >= 4) throw new Error('上传数据过大或并发过多')
    const uploadId = randomUUID()
    const name = path.parse(fileName).name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'Image'
    const timer = setTimeout(() => store.delete(uploadId), 60000)
    timer.unref()
    store.set(uploadId, { owner, name, expected: byteLength, size: 0, parts: [], timer, sourcePath })
    return { uploadId }
  }

  private lookupFrom(store: Map<string, Upload>, owner: string, id: string) {
    const upload = store.get(id)
    if (!upload || upload.owner !== owner) throw new Error('上传已失效')
    return upload
  }

  private chunkInto(store: Map<string, Upload>, owner: string, id: string, index: number, data: string) {
    const upload = this.lookupFrom(store, owner, id)
    if (index !== upload.parts.length || index >= 2048 || !data.length || data.length > 64 * 1024 ||
        data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) throw new Error('上传分块无效')
    const bytes = Buffer.from(data, 'base64')
    if (upload.size + bytes.length > upload.expected) throw new Error('分块超出声明大小')
    upload.parts.push(bytes)
    upload.size += bytes.length
    upload.timer.refresh()
    return null
  }

  private takeFrom(store: Map<string, Upload>, owner: string, id: string) {
    const upload = this.lookupFrom(store, owner, id)
    clearTimeout(upload.timer)
    store.delete(id)
    if (upload.size !== upload.expected) throw new Error('上传数据不完整')
    return upload
  }

  begin(owner: string, fileName: string, byteLength: number, sourcePath?: string) {
    return this.beginInto(this.uploads, maxUploadBytes, owner, fileName, byteLength, sourcePath)
  }

  chunk(owner: string, id: string, index: number, data: string) {
    return this.chunkInto(this.uploads, owner, id, index, data)
  }

  beginBinary(owner: string, fileName: string, byteLength: number) {
    return this.beginInto(this.binaries, maxBinaryBytes, owner, fileName, byteLength)
  }

  chunkBinary(owner: string, id: string, index: number, data: string) {
    return this.chunkInto(this.binaries, owner, id, index, data)
  }

  takeBinary(owner: string, id: string): Buffer {
    return Buffer.concat(this.takeFrom(this.binaries, owner, id).parts)
  }

  read<T extends object>(owner: string, data: Transfer<T>): T {
    if (!('uploadId' in data)) return data
    const upload = this.takeFrom(this.uploads, owner, data.uploadId)
    return JSON.parse(Buffer.concat(upload.parts).toString('utf8'))
  }

  async finish(owner: string, id: string, settings: Partial<Settings>) {
    const upload = this.takeFrom(this.uploads, owner, id)
    const png = Buffer.concat(upload.parts)
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('PNG 数据无效')
    const dir = settings.exportDir?.trim() || '/tmp/orca-omni-annotator'
    if (!path.isAbsolute(dir)) throw new Error('导出目录必须是绝对路径')
    await this.files.mkdir(dir, { recursive: true, mode: 0o700 })
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const date = now.getFullYear() + pad(now.getMonth()+1) + pad(now.getDate())
    const time = pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
    let annotatedImagePath: string
    for (let i = 0; ; i++) {
      const base = upload.name + (i ? '-' + i : '')
      annotatedImagePath = path.join(dir, `${date}-${time}-${base}-annotated.png`)
      try {
        await this.files.writeFile(annotatedImagePath, png, { flag: 'wx', mode: 0o600 })
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || i >= 500) throw error
      }
    }
    const max = Math.max(5, Math.min(500, settings.maxExportFiles ?? 50))
    await this.prune(dir, annotatedImagePath, max, upload.sourcePath)
    return { annotatedImagePath }
  }

  // Deliver long reviews as a local file instead of overflowing terminal IPC or CLI arguments.
  async promptFile(prompt: string, settings: Partial<Settings>) {
    const dir = settings.exportDir?.trim() || '/tmp/orca-omni-annotator'
    if (!path.isAbsolute(dir)) throw new Error('导出目录必须是绝对路径')
    await this.files.mkdir(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, 'omni-review-' + randomUUID() + '.md')
    await this.files.writeFile(file, prompt, { flag: 'wx', mode: 0o600 })
    return file
  }

  private async prune(dir: string, keep: string, max: number, sourcePath?: string) {
    // Only rotate names generated by this plugin. An arbitrary user-selected directory may contain originals.
    const entries = await this.files.readdir(dir, { withFileTypes: true })
    const source = sourcePath ? await this.files.stat(sourcePath).catch(() => null) : null
    const old: { file: string; time: number }[] = []
    for (const entry of entries) {
      if (!entry.isFile() || !/^\d{8}-\d{6}-.+-annotated\.png$/.test(entry.name)) continue
      const file = path.join(dir, entry.name)
      if (file === keep || file === sourcePath) continue
      const stat = await this.files.stat(file).catch(() => null)
      if (source && stat && source.dev === stat.dev && source.ino === stat.ino) continue
      if (stat) old.push({ file, time: stat.mtimeMs })
    }
    old.sort((a, b) => b.time - a.time)
    for (const { file } of old.slice(max - 1)) await this.files.rm(file, { force: true })
  }
}
