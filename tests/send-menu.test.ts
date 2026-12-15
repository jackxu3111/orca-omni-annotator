import { assert, test } from 'orca/testing'
import { transfer } from '../editor-src/core/export'
import {
  describeLauncher,
  formatAgentName,
  formatRelativeTime,
  formatSendButtonLabel,
  formatTargetMeta,
  formatTargetState,
  groupLaunchers,
  menuTooltipPosition
} from '../editor-src/core/send-menu-format'

function assertStrictJsonValue(value: unknown, path = 'root'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${path} must be a finite number`)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertStrictJsonValue(entry, `${path}[${index}]`))
    return
  }
  assert.equal(typeof value, 'object', `${path} must be a JSON object`)
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    assert.notEqual(entry, undefined, `${path}.${key} must not have an explicit undefined value`)
    assertStrictJsonValue(entry, `${path}.${key}`)
  }
}

test('formatSendButtonLabel matches pending, global-note-only, and idle states', () => {
  assert.deepEqual(formatSendButtonLabel(3, 3, false), { text: '发送 3 条批注', shortText: '发送 3' })
  assert.deepEqual(formatSendButtonLabel(0, 0, true), { text: '发送全局说明', shortText: '发送' })
  assert.deepEqual(formatSendButtonLabel(0, 2, false), { text: '发送批注', shortText: '发送' })
  assert.deepEqual(formatSendButtonLabel(0, 0, false), { text: '发送批注', shortText: '发送' })
})

test('formatAgentName and formatTargetState map Orca identifiers cleanly', () => {
  assert.equal(formatAgentName('antigravity', 'chat'), 'Antigravity')
  assert.equal(formatAgentName('copilot', 'terminal'), 'GitHub Copilot')
  assert.equal(formatAgentName('opencode2', 'terminal'), 'OpenCode')
  assert.equal(formatAgentName('qoder-cn', 'terminal'), 'Qoder')
  assert.equal(formatAgentName('dsh', 'chat'), 'DeepSeek Harness')
  assert.equal(formatAgentName('customTool', 'terminal'), 'CustomTool')
  assert.equal(formatAgentName('', 'terminal'), '终端')
  assert.equal(formatAgentName('', 'chat'), 'Chat')

  assert.equal(formatTargetState('done'), '完成')
  assert.equal(formatTargetState('working'), '运行中')
  assert.equal(formatTargetState('waiting'), '等待输入')
  assert.equal(formatTargetState('blocked'), '等待确认')
  assert.equal(formatTargetState('idle'), '空闲')
  assert.equal(formatTargetState(undefined), '空闲')
})

test('formatRelativeTime and formatTargetMeta produce concise Chinese metadata', () => {
  const now = new Date(2026, 11, 14, 10, 0, 0).getTime()
  assert.equal(formatRelativeTime(0, now), '')
  assert.equal(formatRelativeTime(now - 20_000, now), '刚刚')
  assert.equal(formatRelativeTime(now - 4 * 60_000, now), '4 分钟前')
  assert.equal(formatRelativeTime(now - 2 * 3_600_000, now), '2 小时前')
  assert.equal(formatRelativeTime(now - 3 * 86_400_000, now), '3 天前')
  assert.equal(formatRelativeTime(now - 10 * 86_400_000, now), '12月4日')

  assert.equal(
    formatTargetMeta({ kind: 'chat', agent: 'antigravity', state: 'done', updatedAt: now - 4 * 60_000 }, now),
    'Antigravity · 完成 · 4 分钟前'
  )
  assert.equal(
    formatTargetMeta({ kind: 'chat', agent: 'codex', state: 'working', updatedAt: 0 }, now),
    'Codex · 运行中'
  )
  assert.equal(
    formatTargetMeta({ kind: 'terminal', agent: '', state: 'idle', updatedAt: 0 }, now),
    '终端 · 需先运行 Agent'
  )
})

test('groupLaunchers separates Chat-mode agents from CLI agents', () => {
  const grouped = groupLaunchers([
    { id: 'claude', name: 'Claude', surface: 'chat' },
    { id: 'codex', name: 'Codex', surface: 'chat' },
    { id: 'copilot', name: 'GitHub Copilot', default: true, surface: 'cli' },
    { id: 'grok', name: 'Grok', surface: 'cli' }
  ])
  assert.deepEqual(grouped.chat.map(a => a.id), ['claude', 'codex'])
  assert.deepEqual(grouped.cli.map(a => a.id), ['copilot', 'grok'])
})

test('describeLauncher computes primary and alternate surfaces, tooltips, and labels', () => {
  assert.deepEqual(describeLauncher({ name: 'Claude', surface: 'chat' }), {
    primarySurface: 'chat',
    altSurface: 'terminal',
    primaryTooltip: '与 Claude 开始聊天',
    altTooltip: '在 CLI 中启动 Claude',
    primaryLabel: 'Claude',
    altLabel: 'Claude（CLI）'
  })
  assert.deepEqual(describeLauncher({ name: 'GitHub Copilot', surface: 'cli' }), {
    primarySurface: 'terminal',
    altSurface: 'chat',
    primaryTooltip: '在 CLI 中启动 GitHub Copilot',
    altTooltip: '与 GitHub Copilot 开始聊天',
    primaryLabel: 'GitHub Copilot（CLI）',
    altLabel: 'GitHub Copilot'
  })
})

test('tooltip follows the row inset, flips above the bottom edge and stays inside narrow frames', () => {
  const frame = { width: 320, height: 240 }
  const tip = { width: 132, height: 22 }
  assert.deepEqual(menuTooltipPosition({ right: 305, top: 90, bottom: 126 }, tip, frame), { left: 165, top: 132 })
  assert.deepEqual(menuTooltipPosition({ right: 305, top: 170, bottom: 206 }, tip, frame), { left: 165, top: 142 })
  assert.deepEqual(menuTooltipPosition({ right: 120, top: 40, bottom: 76 }, tip, frame), { left: 8, top: 82 })
  assert.deepEqual(menuTooltipPosition({ right: 340, top: 40, bottom: 76 }, tip, frame), { left: 180, top: 82 })
  assert.deepEqual(menuTooltipPosition({ right: 100, top: 36, bottom: 72 }, { width: 84, height: 38 },
    { width: 100, height: 96 }), { left: 8, top: 8 })
})

test('single-surface lists keep their order and allow an explicit alternate launch for unknown agents', () => {
  const agents = [{ id: 'custom', name: 'Custom', surface: 'cli' as const }]
  assert.deepEqual(groupLaunchers([]), { chat: [], cli: [] })
  assert.deepEqual(groupLaunchers(agents), { chat: [], cli: agents })
  const launch = describeLauncher(agents[0])
  assert.equal(launch.primarySurface, 'terminal')
  assert.equal(launch.altSurface, 'chat')
  assert.equal(launch.altTooltip, '与 Custom 开始聊天')
})

test('transfer strips explicit undefined values so inline payloads satisfy strict JsonValue IPC', async () => {
  const payload = {
    target: { kind: 'chat' as const, sessionId: 's1', label: 'Smart Car Image Processing' },
    steerNow: false,
    documentPayload: {
      docKind: 'pptx' as const,
      renderEngine: 'builtin' as const,
      fileName: undefined,
      pageCount: 1,
      pages: [{ width: 960, height: 540 }],
      globalNote: '',
      items: [
        {
          id: 'item-1',
          kind: 'box' as const,
          page: 1,
          x: 10,
          y: 20,
          w: 100,
          h: 50,
          extractedText: undefined,
          sourceRange: undefined,
          comments: []
        }
      ],
      annotatedPages: [{ page: 1, label: 'Slide 1', imagePath: '/tmp/out.png' }]
    }
  }
  const inline = await transfer(payload)
  assertStrictJsonValue(inline)
  assert.equal('uploadId' in inline, false)
  if (!('uploadId' in inline)) {
    assert.equal('fileName' in inline.documentPayload, false)
    assert.equal('extractedText' in inline.documentPayload.items[0], false)
    assert.equal('sourceRange' in inline.documentPayload.items[0], false)
  }
})
