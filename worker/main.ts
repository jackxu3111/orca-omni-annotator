import type { OrcaWorkerApi } from 'orca/worker'
import * as fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { formatAnnotationPrompt, formatDocumentPrompt } from '../shared/prompt'
import type { AnySendRequest, DocumentSendRequest, SendRequest } from '../shared/protocol'
import type { AnnotatedPageRef, AnySavedReview, Settings } from '../shared/types'
import { listTargets, resolvePath, type Cli } from './discovery'
import { Uploads } from './exports'
import { OfficeConverter } from './office'

async function resolveOrcaBin() {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND
  const bundled = '/Applications/Orca.app/Contents/Resources/bin/orca'
  return fs.access(bundled, fs.constants.X_OK).then(() => bundled, () => 'orca')
}
const run: Cli = async (args, timeout) => (await promisify(execFile)(
  await resolveOrcaBin(), args, { timeout, maxBuffer: 16 * 1024 ** 2, encoding: 'utf8' }
)).stdout

async function save(storage: OrcaWorkerApi['storage'], review: AnySavedReview) {
  const hash = review.sha256
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('文件摘要无效')
  const index = await storage.get('ann:recent')
  const recent = Array.isArray(index) ? index.filter((v): v is string => typeof v === 'string' && v !== hash) : []
  await storage.set('ann:hash:' + hash, review)
  if (Array.isArray(index) && index[0] === hash && index.length <= 100) return null
  const next = [hash, ...recent]
  for (const old of next.slice(100)) await storage.delete('ann:hash:' + old)
  await storage.set('ann:recent', next.slice(0, 100))
  return null
}

let activeConverter: OfficeConverter | undefined

export function register(
  orca: OrcaWorkerApi,
  cli: Cli = run,
  files = fs,
  converter = new OfficeConverter({ files })
) {
  const uploads = new Uploads(files)
  const { panels, host } = orca
  activeConverter = converter

  panels.handle('image.resolvePath', (query, { signal }) => resolvePath(host, query, signal, files))
  panels.handle('file.resolvePath', (query, { signal }) => resolvePath(host, query, signal, files))
  panels.handle('targets.list', () => listTargets(host, cli))

  // A single queue across editor frames prevents concurrent index updates losing a hash.
  let writes: Promise<unknown> = Promise.resolve()
  panels.handle('annotations.save', (data, { panel }) => {
    const review = uploads.read<AnySavedReview>(panel.id, data)
    const operation = writes.then(() => save(orca.storage, review))
    writes = operation.catch(() => {})
    return operation
  })

  panels.handle('export.begin', ({ fileName, byteLength, sourcePath }, { panel }) =>
    uploads.begin(panel.id, fileName, byteLength, sourcePath))
  panels.handle('export.chunk', ({ uploadId, index, data }, { panel }) =>
    uploads.chunk(panel.id, uploadId, index, data))

  let exports: Promise<unknown> = Promise.resolve()
  panels.handle('export.finish', ({ uploadId }, { panel }) => {
    const operation = exports.then(async () =>
      uploads.finish(panel.id, uploadId, await orca.settings.get() as Partial<Settings>))
    exports = operation.catch(() => {})
    return operation
  })

  panels.handle('transfer.begin', ({ fileName, byteLength }, { panel }) =>
    uploads.beginBinary(panel.id, fileName, byteLength))
  panels.handle('transfer.chunk', ({ uploadId, index, data }, { panel }) =>
    uploads.chunkBinary(panel.id, uploadId, index, data))

  panels.handle('office.detect', async () =>
    converter.detect(await orca.settings.get() as Partial<Settings>))
  panels.handle('office.convertToPdf', async (input, { panel }) => {
    const uploaded = input.uploadId ? uploads.takeBinary(panel.id, input.uploadId) : undefined
    return converter.convertToPdf(
      panel.id,
      input,
      await orca.settings.get() as Partial<Settings>,
      uploaded
    )
  })
  panels.handle('office.readChunk', ({ jobId, index }, { panel }) =>
    converter.readChunk(panel.id, jobId, index))

  panels.handle('annotations.send', async (data, { panel }) => {
    const request = uploads.read<AnySendRequest>(panel.id, data)
    const { target, steerNow } = request
    let prompt: string
    let annotatedPages: AnnotatedPageRef[]
    let annotatedImagePath: string | undefined

    if ('documentPayload' in request) {
      const docRequest = request as DocumentSendRequest
      prompt = formatDocumentPrompt(docRequest.documentPayload)
      annotatedPages = docRequest.documentPayload.annotatedPages
      annotatedImagePath = annotatedPages[0]?.imagePath
    } else {
      const legacy = request as SendRequest
      prompt = formatAnnotationPrompt({ ...legacy.payload, annotatedImagePath: legacy.annotatedImagePath })
      annotatedImagePath = legacy.annotatedImagePath
      annotatedPages = [{ page: 1, label: '图片', imagePath: legacy.annotatedImagePath }]
    }

    let responsePages: AnnotatedPageRef[] | undefined = annotatedPages
    const buildResponse = (p: string, pages: AnnotatedPageRef[] | undefined) => ({
      ok: true as const,
      ...(annotatedImagePath ? { annotatedImagePath } : {}),
      ...(pages ? { annotatedPages: pages } : {}),
      prompt: p,
      targetLabel: target.label
    })
    if (
      Buffer.byteLength(prompt) > 32 * 1024 ||
      Buffer.byteLength(JSON.stringify(buildResponse(prompt, responsePages))) > 56 * 1024
    ) {
      const file = await uploads.promptFile(prompt, await orca.settings.get() as Partial<Settings>)
      prompt = '请先读取以下 Markdown 文件中的完整批注，再按其中的路径和编号处理。\n' + file
      if (Buffer.byteLength(JSON.stringify(buildResponse(prompt, responsePages))) > 56 * 1024) {
        responsePages = undefined
      }
    }
    if (target.kind === 'chat') {
      const args = ['agent', 'send', 'orca_session_id:' + target.sessionId, prompt]
      if (steerNow) args.push('--now')
      const result = JSON.parse(await cli([...args, '--json'], 10000))
      if (result.ok !== true) throw new Error(result.error?.message || 'Chat 拒绝了请求')
    } else {
      const result = await orca.host.call('terminal.sendText', { terminalId: target.terminalId, text: prompt, enter: true })
      if (!result.accepted) throw new Error('终端未接受指令')
    }
    await orca.host.call('notifications.show', { title: 'Omni Annotator', body: '已发送至 ' + target.label })
      .catch(() => {})
    return buildResponse(prompt, responsePages)
  })
}

export function deactivate() {
  activeConverter?.dispose()
  activeConverter = undefined
}

export default function activate(orca: OrcaWorkerApi) {
  register(orca)
}
