import type { OrcaFrameApi } from 'orca/frame'
import { transfer } from '../editor-src/core/export'
import { formatAnnotationPrompt } from '../shared/prompt'
import { assert, mockHost, mountWorker, test, hostError } from 'orca/testing'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { register } from '../worker/main'
import type { Cli } from '../worker/discovery'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const context = { workspaceId: 'w1', displayName: 'Design', branch: 'main', terminals: [{ id: 't1' }] }
const workspace = { id: 'w1', name: 'Design', hostId: null, kind: 'folder', path: '/example', branch: null }
const payload = { width: 100, height: 60, items: [], globalNote: '检查布局', annotatedImagePath: '/example/out.png' }

async function mount(results: Record<string, unknown> = {}, cli: Cli = async () => { throw Error('offline') }, dir = '') {
  const host = mockHost({
    settings: { exportDir: dir, maxExportFiles: 5 },
    results: {
      'workspace.readContext': context, 'workspace.list': { workspaces: [workspace], truncated: false },
      'agents.list': { agents: [{ terminalId: 't1', agent: 'codex', title: null, state: 'working', stateStartedAt: 2 }] },
      'terminal.list': { terminals: [{ id: 't1', title: 'Shell' }], truncated: false },
      'terminal.sendText': { accepted: true }, 'notifications.show': { delivered: true }, ...results
    }
  })
  return mountWorker({ default: orca => register(orca, cli) }, { host })
}
async function temporary(run: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.resolve('.image-test-'))
  try { await run(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

test('path lookup skips ignored folders, unrelated bytes, extensions and remote hosts', () => temporary(async dir => {
  const row = { ...workspace, path: dir }
  const worker = await mount({ 'workspace.list': { workspaces: [row], truncated: false } })
  await fs.mkdir(path.join(dir, '.git'))
  await fs.writeFile(path.join(dir, '.git', 'image.png'), png)
  await fs.writeFile(path.join(dir, 'data.bin'), png)
  await fs.writeFile(path.join(dir, 'wrong.png'), Buffer.alloc(png.length))
  const query = { sha256: createHash('sha256').update(png).digest('hex'), byteLength: png.length }
  assert.equal(await worker.request('image.resolvePath', query), null)
  await fs.writeFile(path.join(dir, 'photo.PNG'), png)
  assert.deepEqual(await worker.request('image.resolvePath', query), {
    absolutePath: path.join(dir, 'photo.PNG'), relativePath: 'photo.PNG',
    workspaceId: 'w1', workspaceName: 'Design', workspacePath: dir
  })
  worker.host.respond('workspace.list', { workspaces: [{ ...row, hostId: 'ssh:remote' }], truncated: false })
  assert.equal(await worker.request('image.resolvePath', query), null)
  await worker.deactivate()
}))

test('exports join ordered chunks, avoid collisions and rotate only generated PNGs', () => temporary(async dir => {
  const worker = await mount({}, undefined, dir)
  await fs.writeFile(path.join(dir, 'original-annotated.png'), png)
  const sourcePath = path.join(dir, '20190101-000000-source-annotated.png')
  await fs.writeFile(sourcePath, png)
  await fs.utimes(sourcePath, 0, 0)
  const old = path.join(dir, '20200101-000000-old-annotated.png')
  await fs.writeFile(old, png)
  await fs.utimes(old, 0, 0)
  const output = new Set<string>()
  for (let i = 0; i < 5; i++) {
    const { uploadId } = await worker.request('export.begin', { fileName: '../a b.png', byteLength: png.length, sourcePath })
    const data = png.subarray(0, 17).toString('base64')
    await assert.rejects(worker.request('export.chunk', { uploadId, index: 1, data }))
    await worker.request('export.chunk', { uploadId, index: 0, data })
    await worker.request('export.chunk', { uploadId, index: 1, data: png.subarray(17).toString('base64') })
    const { annotatedImagePath } = await worker.request('export.finish', { uploadId })
    assert.equal(path.dirname(annotatedImagePath), dir)
    assert.deepEqual(await fs.readFile(annotatedImagePath), png)
    output.add(annotatedImagePath)
  }
  assert.equal(output.size, 5)
  await assert.rejects(fs.stat(old))
  assert.deepEqual(await fs.readFile(sourcePath), png)
  assert.equal((await fs.readdir(dir)).length, 7)
  await worker.deactivate()
}))

test('discovers chat, terminal, and installed agents with current workspace first; CLI failures are recoverable', async () => {
  const cliCalls: string[][] = []
  const worker = await mount({}, async (args, timeout) => {
    cliCalls.push(args)
    assert.equal(timeout, 4000)
    if (args[1] === 'list') {
      assert.deepEqual(args, ['agent', 'list', '--json'])
      return JSON.stringify({ ok: true, result: { agents: [
        { kind: 'chat', orcaSessionId: 'abc', agent: 'claude', worktreeId: 'w2', hostId: 'local', updatedAt: 99 },
        { kind: 'chat', orcaSessionId: 'remote', agent: 'claude', title: 'SSH Chat', worktreeId: 'r1::/example', hostId: 'ssh:box', updatedAt: 50 },
        { kind: 'chat', orcaSessionId: 'xyz', agent: 'codex', title: 'Review', worktreeId: 'f1::/example', hostId: 'local', updatedAt: 3 },
        { kind: 'terminal', orcaSessionId: 'other' }
      ] } })
    }
    assert.deepEqual(args, ['agent', 'installed', '--worktree', 'path:/example', '--json'])
    return JSON.stringify({ ok: true, result: { agents: [
      { id: 'zcode', name: 'ZCode', default: false },
      { id: 'antigravity', name: 'Antigravity', default: false },
      { id: 'copilot', name: 'GitHub Copilot', default: true },
      { id: 'claude', name: 'Claude', default: false },
      { id: 'codex', name: 'Codex', default: false }
    ] } })
  })
  const { targets, launchers, currentWorkspaceSelector } = await worker.request('targets.list')
  assert.equal(cliCalls.length, 2)
  assert.equal(currentWorkspaceSelector, 'path:/example')
  assert.deepEqual(targets.map(t => [t.label, t.current]), [['Review', true], ['Shell', true], ['SSH Chat', false], ['claude', false]])
  assert.equal(targets[1].agent, 'codex')
  assert.deepEqual(launchers?.map(l => [l.id, l.surface]), [
    ['claude', 'chat'],
    ['codex', 'chat'],
    ['antigravity', 'chat'],
    ['copilot', 'cli'],
    ['zcode', 'cli']
  ])
  const fallback = await (await mount()).request('targets.list')
  assert.equal(fallback.targets.length, 1)
  assert.deepEqual(fallback.launchers, [])
  assert.ok(fallback.warning)
  const partialFail = await mount({}, async args => {
    if (args[1] === 'list') return JSON.stringify({ ok: true, result: { agents: [] } })
    throw new Error('installed unavailable')
  })
  const partial = await partialFail.request('targets.list')
  assert.equal(partial.targets.length, 1)
  assert.deepEqual(partial.launchers, [])
  await partialFail.deactivate()
  await worker.deactivate()
})

test('send launches a fresh installed agent in the active workspace and validates delivery outcome', async () => {
  const calls: { args: string[]; timeout: number }[] = []
  const worker = await mount({}, async (args, timeout) => {
    calls.push({ args, timeout })
    return JSON.stringify({ ok: true, result: { prompt: { outcome: 'journaled' } } })
  })
  const base = { payload, annotatedImagePath: payload.annotatedImagePath }
  const target = { kind: 'new' as const, agent: 'codex', workspaceSelector: 'path:/example', label: 'Codex' }
  const reply = await worker.request('annotations.send', { ...base, target })
  assert.match(reply.prompt, /检查布局/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].timeout, 20000)
  assert.deepEqual(calls[0].args, [
    'agent', 'launch', '--agent', 'codex', '--worktree', 'path:/example', '--prompt', reply.prompt, '--focus', '--json'
  ])
  assert.deepEqual(worker.host.callsOf('notifications.show'), [
    { title: 'Omni Annotator', body: '已启动 Codex 并发送批注' }
  ])
  const rejected = await mount({}, async () => '{"ok":false,"error":{"message":"launch denied"}}')
  await assert.rejects(rejected.request('annotations.send', { ...base, target }), /launch denied/)
  const refusedPrompt = await mount({}, async () => JSON.stringify({ ok: true, result: { prompt: { outcome: 'refused' } } }))
  await assert.rejects(refusedPrompt.request('annotations.send', { ...base, target }), /refused/)
  await worker.deactivate()
  await rejected.deactivate()
  await refusedPrompt.deactivate()
})

test('send forwards explicit surface flag when launching a new agent in Chat or CLI mode', async () => {
  const calls: string[][] = []
  const worker = await mount({}, async args => {
    calls.push(args)
    return JSON.stringify({ ok: true, result: { prompt: { outcome: 'handed-to-terminal' } } })
  })
  const base = { payload, annotatedImagePath: payload.annotatedImagePath }
  const cliTarget = {
    kind: 'new' as const,
    agent: 'claude',
    workspaceSelector: 'path:/example',
    surface: 'terminal' as const,
    label: 'Claude（CLI）'
  }
  const cliReply = await worker.request('annotations.send', { ...base, target: cliTarget })
  assert.deepEqual(calls[0], [
    'agent', 'launch', '--agent', 'claude', '--worktree', 'path:/example', '--surface', 'terminal', '--prompt', cliReply.prompt, '--focus', '--json'
  ])

  const chatTarget = {
    kind: 'new' as const,
    agent: 'copilot',
    workspaceSelector: 'path:/example',
    surface: 'chat' as const,
    label: 'GitHub Copilot'
  }
  const chatReply = await worker.request('annotations.send', { ...base, target: chatTarget })
  assert.deepEqual(calls[1], [
    'agent', 'launch', '--agent', 'copilot', '--worktree', 'path:/example', '--surface', 'chat', '--prompt', chatReply.prompt, '--focus', '--json'
  ])
  await worker.deactivate()
})

test('unsupported Chat launch errors recommend CLI without retrying or notifying success', async () => {
  const target = { kind: 'new' as const, agent: 'copilot', surface: 'chat' as const, label: 'GitHub Copilot' }
  const request = { payload, annotatedImagePath: payload.annotatedImagePath, target }
  const refusal = JSON.stringify({ ok: false, error: { message: 'Copilot cannot open as a chat here' } })
  for (const response of [
    refusal,
    JSON.stringify({ ok: false, error: { code: 'CHAT_NOT_SUPPORTED', message: 'Launch denied' } }),
    Object.assign(new Error('Command failed: --prompt 检查布局'), { stdout: refusal, stderr: '' }),
    Object.assign(new Error('Command failed'), { stdout: '', stderr: 'This agent is CLI-only' }),
    new Error('This agent does not support chat mode')
  ]) {
    let calls = 0
    const worker = await mount({}, async () => {
      calls++
      if (typeof response === 'string') return response
      throw response
    })
    await assert.rejects(worker.request('annotations.send', request), /GitHub Copilot.*不支持聊天.*GitHub Copilot（CLI）.*重试/)
    assert.equal(calls, 1)
    assert.equal(worker.host.callsOf('notifications.show').length, 0)
    await worker.deactivate()
  }
})

test('launch failures preserve unrelated diagnostics and never echo the command or prompt', async () => {
  const target = { kind: 'new' as const, agent: 'copilot', label: 'GitHub Copilot' }
  const base = { payload, annotatedImagePath: payload.annotatedImagePath }
  const worker = await mount({}, async args => {
    const surface = args[args.indexOf('--surface') + 1]
    if (surface === 'chat') {
      throw Object.assign(new Error('Command failed: --surface chat --prompt 检查布局'), {
        stdout: '', stderr: JSON.stringify({ ok: false, error: { message: 'Workspace access denied' } })
      })
    }
    return JSON.stringify({ ok: false, error: { message: 'Chat is unavailable' } })
  })
  await assert.rejects(worker.request('annotations.send', { ...base, target: { ...target, surface: 'chat' } }),
    /^(?!.*检查布局).*Workspace access denied/)
  await assert.rejects(worker.request('annotations.send', { ...base, target: { ...target, surface: 'terminal' } }),
    /Chat is unavailable/)
  await assert.rejects(worker.request('annotations.send', { ...base, target }), /Chat is unavailable/)
  await worker.deactivate()
})

test('a model restriction or an ambiguous launch result is not a Chat capability refusal', async () => {
  const target = { kind: 'new' as const, agent: 'custom', label: 'Custom', surface: 'chat' as const }
  const request = { payload, annotatedImagePath: payload.annotatedImagePath, target }
  const worker = await mount({}, async () => {
    throw Object.assign(new Error('Command failed: --prompt 检查布局'), { stdout: '', stderr: '' })
  })
  await assert.rejects(worker.request('annotations.send', request), /无法确认智能体是否已启动/)
  await worker.deactivate()
  const rejected = await mount({}, async () => JSON.stringify({ ok: false, error: 'Unsupported model for Chat' }))
  await assert.rejects(rejected.request('annotations.send', request), /Unsupported model for Chat/)
  await rejected.deactivate()
})

test('send uses one CLI argument per value, optional steering, terminal Enter and best-effort notifications', async () => {
  const calls: string[][] = []
  const worker = await mount({ 'notifications.show': () => { throw hostError('unavailable') } }, async (args, timeout) => {
    calls.push(args)
    assert.equal(timeout, 10000)
    return '{"ok":true}'
  })
  const base = { payload, annotatedImagePath: payload.annotatedImagePath }
  const target = { kind: 'chat' as const, sessionId: 'xyz', label: 'Review' }
  for (const steerNow of [false, true]) {
    const reply = await worker.request('annotations.send', { ...base, target, steerNow })
    assert.match(reply.prompt, /检查布局/)
    assert.deepEqual(calls.at(-1), ['agent', 'send', 'orca_session_id:xyz', reply.prompt, ...(steerNow ? ['--now'] : []), '--json'])
  }
  const terminal = { kind: 'terminal' as const, terminalId: 't1', label: 'Terminal' }
  const reply = await worker.request('annotations.send', { ...base, target: terminal })
  assert.deepEqual(worker.host.callsOf('terminal.sendText'), [{ terminalId: 't1', text: reply.prompt, enter: true }])
  assert.equal(worker.host.callsOf('notifications.show').length, 3)
  worker.host.respond('terminal.sendText', { accepted: false })
  await assert.rejects(worker.request('annotations.send', { ...base, target: terminal }))
  const rejected = await mount({}, async () => '{"ok":false}')
  await assert.rejects(rejected.request('annotations.send', { ...base, target }))
  await worker.deactivate()
})

test('storage retains a bounded hash index and removes expired reviews', async () => {
  const worker = await mount()
  for (let n = 0; n < 101; n++) {
    await worker.request('annotations.save', { schemaVersion: 1, sha256: n.toString(16).padStart(64, '0'),
      items: [], width: 1, height: 1, globalNote: String(n), updatedAt: n })
  }
  const data = worker.host.data().storage
  assert.equal((data['ann:recent'] as string[]).length, 100)
  assert.equal(data['ann:hash:' + '0'.repeat(64)], undefined)
  await worker.deactivate()
})

test('large UTF-8 reviews cross the frame in chunks and reach Chat and Terminal without truncation', () => temporary(async dir => {
  const calls: string[][] = []
  const worker = await mount({}, async args => { calls.push(args); return '{"ok":true}' }, dir)
  const original = globalThis.orca
  const review = { ...payload, globalNote: '检查布局🧭'.repeat(12000) }
  const saved = { ...review, schemaVersion: 1 as const, updatedAt: 1, sha256: 'a'.repeat(64) }
  const check = (value: unknown) => assert.ok(Buffer.byteLength(JSON.stringify(value)) < 65536)
  globalThis.orca = { plugin: {
    request(...args: ['export.begin', { fileName: string; byteLength: number }] |
                     ['export.chunk', { uploadId: string; index: number; data: string }]) {
      const [name, value] = args
      check({ name, value })
      return worker.request(name, value)
    }
  } } as unknown as OrcaFrameApi
  try {
    assert.ok(Buffer.byteLength(JSON.stringify(saved)) > 66560)
    const ref = await transfer(saved)
    check(ref)
    await worker.request('annotations.save', ref)
    assert.deepEqual(worker.host.data().storage['ann:hash:' + saved.sha256], saved)
    await assert.rejects(worker.request('annotations.save', ref))
    for (const target of [
      { kind: 'chat' as const, sessionId: 'xyz', label: 'Chat' },
      { kind: 'terminal' as const, terminalId: 't1', label: 'Shell' }
    ]) {
      const request = await transfer({ payload: review, annotatedImagePath: review.annotatedImagePath, target })
      check(request)
      const result = await worker.request('annotations.send', request)
      check(result)
      const file = result.prompt.split('\n').at(-1)!
      assert.equal(path.dirname(file), dir)
      assert.equal(await fs.readFile(file, 'utf8'), formatAnnotationPrompt(review))
      if (target.kind === 'chat') assert.equal(calls[0][3], result.prompt)
      else assert.deepEqual(worker.host.callsOf('terminal.sendText'), [{ terminalId: 't1', text: result.prompt, enter: true }])
    }
  } finally {
    globalThis.orca = original
    await worker.deactivate()
  }
}))
