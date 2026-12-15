import type { OrcaWorkerApi } from 'orca/worker'
import * as fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { formatAnnotationPrompt, formatDocumentPrompt } from '../shared/prompt'
import type { AnySendRequest, DocumentSendRequest, SendRequest } from '../shared/protocol'
import type { AnnotatedPageRef, AnySavedReview, Settings, Target } from '../shared/types'
import { listTargets, resolvePath, type Cli } from './discovery'
import { Uploads } from './exports'

async function resolveOrcaBin() {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND
  const bundled = '/Applications/Orca.app/Contents/Resources/bin/orca'
  return fs.access(bundled, fs.constants.X_OK).then(() => bundled, () => 'orca')
}
const run: Cli = async (args, timeout) => (await promisify(execFile)(
  await resolveOrcaBin(), args, { timeout, maxBuffer: 16 * 1024 ** 2, encoding: 'utf8' }
)).stdout

type LaunchError = { code?: string; message?: string } | string

// Nonzero exits may still carry a JSON error. execFile's own message includes
// the command line (and the entire prompt), so use only the CLI's response.
function launchDiagnostic(error: (Error & { stdout?: string; stderr?: string }) | string): LaunchError {
  if (typeof error === 'string') return error
  if (!('stdout' in error || 'stderr' in error)) return error
  for (const output of [error.stdout, error.stderr]) {
    if (!output?.trim()) continue
    try {
      const detail = JSON.parse(output)?.error
      if (detail) return detail
    } catch {
      if (output === error.stderr) return output.trim()
    }
  }
  return '无法确认智能体是否已启动，请先检查工作区。'
}

function launchFailure(target: Extract<Target, { kind: 'new' }>, error?: LaunchError) {
  const { code, message } = typeof error === 'string' ? { message: error } : error ?? {}
  const reason = `${code ?? ''} ${message ?? ''}`.replace(/[_-]/g, ' ').replace(/["']/g, '')
  const cliOnly = /\b(?:cli|terminal) only\b|仅支持\s*(?:CLI|终端)/i
  const unsupportedChat = /(?:unsupported|not support|doesnt support) (?:the )?(?:chat|surface)\b/i
  const chatUnavailable = /\b(?:chat|surface)(?: mode| surface| launch)?(?: is)? (?:unsupported|unavailable|not (?:available|supported))\b/i
  const refusedChat = /cannot (?:be )?(?:open|launch|start|run)\w* .*\bchat\b|不支持(?:聊天|\s*chat)|(?:聊天|chat)不可用/i
  const chatRejected = [cliOnly, unsupportedChat, chatUnavailable, refusedChat].some(pattern => pattern.test(reason))
  if (target.surface === 'chat' && chatRejected) {
    return new Error(`${target.label} 在当前工作区不支持聊天，请选择「${target.label}（CLI）」重试。`)
  }
  return new Error(message || '启动智能体失败')
}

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

export function register(
  orca: OrcaWorkerApi,
  cli: Cli = run,
  files = fs
) {
  const uploads = new Uploads(files)
  const { panels, host } = orca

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
    } else if (target.kind === 'new') {
      const args = [
        'agent', 'launch',
        '--agent', target.agent,
        ...(target.workspaceSelector ? ['--worktree', target.workspaceSelector] : []),
        ...(target.surface ? ['--surface', target.surface] : []),
        '--prompt', prompt,
        '--focus',
        '--json'
      ]
      const output = await cli(args, 20000).catch(error => {
        throw launchFailure(target, launchDiagnostic(error))
      })
      const result = JSON.parse(output)
      if (result.ok !== true) throw launchFailure(target, result.error)
      const outcome = result.result?.prompt?.outcome ?? result.result?.launch?.prompt?.outcome
      if (outcome && !['journaled', 'handed-to-terminal', 'submitted'].includes(outcome)) {
        throw new Error(`智能体已启动，但批注投递状态异常（${outcome}）`)
      }
    } else {
      const result = await orca.host.call('terminal.sendText', { terminalId: target.terminalId, text: prompt, enter: true })
      if (!result.accepted) throw new Error('终端未接受指令')
    }
    const notice = target.kind === 'new'
      ? '已启动 ' + target.label + ' 并发送批注'
      : '已发送至 ' + target.label
    await orca.host.call('notifications.show', { title: 'Omni Annotator', body: notice })
      .catch(() => {})
    return buildResponse(prompt, responsePages)
  })
}

export default function activate(orca: OrcaWorkerApi) {
  register(orca)
}
