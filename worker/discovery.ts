import type { OrcaWorkerApi } from 'orca/worker'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import type { FileQuery } from '../shared/protocol'
import type { InstalledAgent, LiveTarget, ResolvedPath, TargetList } from '../shared/types'

type Host = OrcaWorkerApi['host']
export type Cli = (args: string[], timeout: number) => Promise<string>
const ignored = new Set(['.git', 'node_modules', '.orca', 'dist', 'build', '.next', '.venv', '__pycache__'])
const defaultExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])

function allowedExtensions(query: FileQuery): Set<string> {
  if (!query.extensions?.length) return defaultExtensions
  return new Set(
    query.extensions
      .map(ext => ext.trim().toLowerCase())
      .filter(Boolean)
      .map(ext => (ext.startsWith('.') ? ext : '.' + ext))
  )
}

async function workspaces(host: Host) {
  const [context, list] = await Promise.all([
    host.call('workspace.readContext'), host.call('workspace.list')
  ])
  const rows = list.workspaces
  const id = context?.workspaceId
  // A worktree or folder workspace id from the CLI/context can be raw repoId::path.
  const current = rows.find(w => w.id === id) ?? rows.find(w =>
    (w.hostId === 'local' || w.hostId === null) && !!w.path && (id === w.path || id?.endsWith('::' + w.path)))
  return { context, rows, current, truncated: list.truncated }
}

export async function resolvePath(
  host: Host,
  query: FileQuery,
  signal: AbortSignal,
  files = fs
): Promise<ResolvedPath | null> {
  const { current } = await workspaces(host)
  if (!current || (current.hostId !== 'local' && current.hostId !== null) || !path.isAbsolute(current.path)) return null
  const exts = allowedExtensions(query)
  const lfSha = query.textLfSha256
  const minTextSize = lfSha ? Math.floor(query.byteLength * 0.5) : query.byteLength
  const maxTextSize = lfSha ? Math.min(4 * 1024 * 1024, query.byteLength * 2 + 1024) : query.byteLength
  const dirs = [current.path]
  const deadline = Date.now() + 2000
  let remaining = 15000
  for (let index = 0; index < dirs.length && Date.now() < deadline; index++) {
    const dir = await files.opendir(dirs[index]).catch(() => null)
    if (!dir) continue
    for await (const entry of dir) {
      if (signal.aborted || --remaining < 0 || Date.now() > deadline) return null
      const full = path.join(dirs[index], entry.name)
      if (entry.isDirectory() && !ignored.has(entry.name)) dirs.push(full)
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (!exts.has(ext)) continue
      try {
        const stat = await files.lstat(full)
        if (!stat.isFile()) continue
        const exactSize = stat.size === query.byteLength
        const nearTextSize = !!lfSha && stat.size >= minTextSize && stat.size <= maxTextSize
        if (!exactSize && !nearTextSize) continue
        const bytes = await files.readFile(full, { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) })
        const hex = createHash('sha256').update(bytes).digest('hex')
        if (hex === query.sha256) {
          return {
            absolutePath: full,
            relativePath: path.relative(current.path, full),
            workspaceId: current.id,
            workspacePath: current.path,
            workspaceName: current.name
          }
        }
        if (lfSha) {
          const normalized = Buffer.from(bytes.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8')
          if (createHash('sha256').update(normalized).digest('hex') === lfSha) {
            return {
              absolutePath: full,
              relativePath: path.relative(current.path, full),
              workspaceId: current.id,
              workspacePath: current.path,
              workspaceName: current.name
            }
          }
        }
      } catch { /* file removed, inaccessible, or scan budget expired */ }
    }
  }
  return null
}

type AgentRow = {
  kind: string; orcaSessionId?: string; worktreeId?: string; hostId?: string; agent?: string
  workspace?: string; repo?: string; title?: string; state?: string; updatedAt?: number
}
type InstalledRow = { id?: string; name?: string; default?: boolean }

const CHAT_AGENTS = new Set(['claude', 'codex', 'antigravity'])
const CHAT_ORDER = ['claude', 'codex', 'antigravity']

function workspaceSelector(
  row?: { id: string; kind: 'worktree' | 'folder'; path: string },
  context?: { workspaceId?: string } | null
): string | undefined {
  if (row) {
    if (/^(identity|id|folder|path):/.test(row.id)) return row.id
    if (row.kind === 'folder') return row.path ? 'path:' + row.path : 'folder:' + row.id
    return 'id:' + row.id
  }
  const id = context?.workspaceId
  if (!id) return undefined
  return /^(identity|id|folder|path):/.test(id) ? id : 'id:' + id
}

async function chatRows(cli: Cli) {
  const response = JSON.parse(await cli(['agent', 'list', '--json'], 4000))
  if (!response.ok || !Array.isArray(response.result?.agents)) throw new Error('Chat 列表不可用')
  return response.result as { agents: AgentRow[]; truncated?: boolean }
}

async function installedAgents(cli: Cli, selector?: string): Promise<InstalledAgent[]> {
  const args = ['agent', 'installed', ...(selector ? ['--worktree', selector] : []), '--json']
  const response = JSON.parse(await cli(args, 4000))
  if (!response.ok || !Array.isArray(response.result?.agents)) throw new Error('已安装智能体列表不可用')
  return (response.result.agents as InstalledRow[])
    .filter((a): a is { id: string; name?: string; default?: boolean } => typeof a?.id === 'string' && !!a.id)
    .map((a): InstalledAgent => ({
      id: a.id,
      name: a.name || a.id,
      ...(a.default ? { default: true } : {}),
      surface: CHAT_AGENTS.has(a.id) ? 'chat' : 'cli'
    }))
    .sort((a, b) => {
      if (a.surface !== b.surface) return a.surface === 'chat' ? -1 : 1
      if (a.surface === 'chat') {
        const ia = CHAT_ORDER.indexOf(a.id)
        const ib = CHAT_ORDER.indexOf(b.id)
        if (ia !== ib) return ia - ib
      }
      return a.name.localeCompare(b.name)
    })
}

export async function listTargets(host: Host, cli: Cli): Promise<TargetList> {
  const warnings = new Set<string>()
  const targets: LiveTarget[] = []
  const chatPromise = chatRows(cli).catch(() => { warnings.add('无法获取 Chat，请检查 Orca CLI'); return null })
  const source = await workspaces(host).catch(() => { warnings.add('工作区列表不可用'); return null })
  const { rows = [], current, context } = source ?? {}
  const currentWorkspaceSelector = workspaceSelector(current, context)
  const [chats, launchers] = await Promise.all([
    chatPromise,
    installedAgents(cli, currentWorkspaceSelector).catch(() => [] as InstalledAgent[])
  ])
  if (chats?.truncated || source?.truncated) warnings.add('列表已由 Orca 截断')
  for (const chat of chats?.agents ?? []) {
    if (chat.kind !== 'chat' || !chat.orcaSessionId) continue
    const id = chat.worktreeId ?? ''
    const localChat = !chat.hostId || chat.hostId === 'local'
    const row = rows.find(w => w.id === id || (localChat && (w.hostId === 'local' || w.hostId === null)
      && !!w.path && (id === w.path || id.endsWith('::' + w.path))))
    targets.push({
      kind: 'chat', sessionId: chat.orcaSessionId.replace(/^orca_session_id:/, ''),
      label: chat.title || chat.agent || 'Chat', agent: chat.agent || 'Chat',
      workspaceId: row?.id || id, workspace: row?.name || chat.workspace || 'Chat',
      repo: chat.repo || row?.project || '', state: chat.state || 'idle',
      current: !!id && (context?.workspaceId === id || (!!row && row.id === current?.id)),
      updatedAt: chat.updatedAt || 0
    })
  }
  const seen = new Set<string>()
  // Limit simultaneous calls, and keep focused terminal ids if a workspace query fails.
  const queue = [...rows].sort((a, b) => Number(b === current) - Number(a === current))
  async function collect() {
    for (let row; (row = queue.shift());) {
      const params = { workspaceId: row.id }
      const [terminals, agents] = await Promise.all([
        host.call('terminal.list', params).catch(() => { warnings.add('部分终端不可用'); return null }),
        host.call('agents.list', params).catch(() => null)
      ])
      if (terminals?.truncated) warnings.add('部分终端已由 Orca 截断')
      for (const t of terminals?.terminals ?? []) {
        if (seen.has(t.id)) continue
        seen.add(t.id)
        const agent = agents?.agents.find(a => a.terminalId === t.id)
        targets.push({
          kind: 'terminal', terminalId: t.id, label: t.title || agent?.title || t.id,
          agent: agent?.agent || '', state: agent?.state || 'idle', updatedAt: agent?.stateStartedAt || 0,
          workspaceId: row.id, workspace: row.name, repo: row.project || '',
          current: row === current || !!context?.terminals.some(term => term.id === t.id)
        })
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, collect))
  for (const t of context?.terminals ?? []) {
    if (!seen.has(t.id)) targets.push({ kind: 'terminal', terminalId: t.id, label: t.title || t.id,
      workspaceId: current?.id || context?.workspaceId || '', workspace: context?.displayName || '',
      current: true, updatedAt: 0 })
  }
  const isAgent = (t: LiveTarget) => Number(t.kind === 'chat' || !!t.agent)
  targets.sort((a, b) =>
    Number(b.current) - Number(a.current) ||
    (!a.current ? a.workspaceId.localeCompare(b.workspaceId) : 0) ||
    isAgent(b) - isAgent(a) ||
    b.updatedAt - a.updatedAt ||
    Number(b.state === 'working') - Number(a.state === 'working') ||
    a.label.localeCompare(b.label)
  )
  return {
    targets,
    launchers,
    ...(currentWorkspaceSelector ? { currentWorkspaceSelector } : {}),
    ...(warnings.size ? { warning: [...warnings].join(' · ') } : {})
  }
}
