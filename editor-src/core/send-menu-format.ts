import type { InstalledAgent, LaunchSurface, LiveTarget } from '../../shared/types'
import { clamp } from '../../shared/state'

/** Align to the row's trailing inset and prefer the space below it. */
export function menuTooltipPosition(
  row: Pick<DOMRect, 'right' | 'top' | 'bottom'>,
  tip: Pick<DOMRect, 'width' | 'height'>,
  viewport: { width: number; height: number }
) {
  const edge = 8, gap = 6
  const below = row.bottom + gap
  const above = row.top - gap - tip.height
  const maxTop = viewport.height - edge - tip.height
  return {
    left: clamp(row.right - edge - tip.width, viewport.width - edge - tip.width, edge),
    top: clamp(below <= maxTop ? below : above, maxTop, edge)
  }
}

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  copilot: 'GitHub Copilot',
  'github copilot': 'GitHub Copilot',
  grok: 'Grok',
  opencode: 'OpenCode',
  opencode2: 'OpenCode',
  zcode: 'ZCode',
  gemini: 'Gemini',
  cursor: 'Cursor',
  pi: 'Pi',
  omp: 'OMP',
  droid: 'Droid',
  devin: 'Devin',
  cline: 'Cline',
  kimi: 'Kimi',
  muse: 'Muse',
  hermes: 'Hermes',
  kiro: 'Kiro',
  qoder: 'Qoder',
  'qoder-cn': 'Qoder',
  dsh: 'DeepSeek Harness',
  codebuddy: 'CodeBuddy'
}

const STATE_LABELS: Record<string, string> = {
  done: '完成',
  working: '运行中',
  waiting: '等待输入',
  blocked: '等待确认',
  idle: '空闲'
}

/** Formats the primary Send button label and compact narrow-viewport label. */
export function formatSendButtonLabel(
  pending: number,
  total: number,
  hasGlobalNote: boolean
): { text: string; shortText: string } {
  if (pending > 0) return { text: `发送 ${pending} 条批注`, shortText: `发送 ${pending}` }
  if (total === 0 && hasGlobalNote) return { text: '发送全局说明', shortText: '发送' }
  return { text: '发送批注', shortText: '发送' }
}

/** Normalizes an internal agent identifier into its human-readable display name. */
export function formatAgentName(agent?: string, kind?: string): string {
  const trimmed = agent?.trim()
  if (!trimmed) return kind === 'terminal' ? '终端' : 'Chat'
  const mapped = AGENT_NAMES[trimmed.toLowerCase()]
  if (mapped) return mapped
  return /^[a-z]/.test(trimmed) ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed
}

/** Translates Orca agent states into concise Chinese status labels. */
export function formatTargetState(state?: string): string {
  const key = state?.trim().toLowerCase()
  if (!key) return STATE_LABELS.idle
  return STATE_LABELS[key] ?? state!.trim()
}

/** Formats a past epoch millisecond timestamp as a concise relative Chinese label. */
export function formatRelativeTime(updatedAt: number, now = Date.now()): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return ''
  const diff = Math.max(0, now - updatedAt)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  const date = new Date(updatedAt)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/** Builds the secondary metadata subtitle for a live Chat or Terminal target row. */
export function formatTargetMeta(
  target: Pick<LiveTarget, 'agent' | 'kind' | 'state' | 'updatedAt'>,
  now = Date.now()
): string {
  if (target.kind === 'terminal' && !target.agent?.trim() && (!target.state || target.state === 'idle')) {
    return '终端 · 需先运行 Agent'
  }
  return [
    formatAgentName(target.agent, target.kind),
    formatTargetState(target.state),
    formatRelativeTime(target.updatedAt, now)
  ].filter(Boolean).join(' · ')
}

/** Splits installed agents into Chat-first and CLI-terminal groups for the New Agent section. */
export function groupLaunchers(launchers: InstalledAgent[]): { chat: InstalledAgent[]; cli: InstalledAgent[] } {
  const chat: InstalledAgent[] = []
  const cli: InstalledAgent[] = []
  for (const item of launchers) {
    if (item.surface === 'chat') chat.push(item)
    else cli.push(item)
  }
  return { chat, cli }
}

export type LauncherMeta = {
  primarySurface: LaunchSurface
  altSurface: LaunchSurface
  primaryTooltip: string
  altTooltip: string
  primaryLabel: string
  altLabel: string
}

/** Describes primary and alternate launch surfaces, tooltips, and labels for an installed agent row. */
export function describeLauncher(agent: Pick<InstalledAgent, 'name' | 'surface'>): LauncherMeta {
  const chatTip = `与 ${agent.name} 开始聊天`
  const cliTip = `在 CLI 中启动 ${agent.name}`
  const cliLabel = `${agent.name}（CLI）`
  if (agent.surface === 'chat') {
    return {
      primarySurface: 'chat',
      altSurface: 'terminal',
      primaryTooltip: chatTip,
      altTooltip: cliTip,
      primaryLabel: agent.name,
      altLabel: cliLabel
    }
  }
  return {
    primarySurface: 'terminal',
    altSurface: 'chat',
    primaryTooltip: cliTip,
    altTooltip: chatTip,
    primaryLabel: cliLabel,
    altLabel: agent.name
  }
}
