import { assert, test } from 'orca/testing'
import { addComment, addItem, blank, editComment, editGeometry, History, move, remap,
  removeComment, removeItem, resize, sent } from '../shared/state'
import { outputSize, upload } from '../editor-src/core/export'
import type { OrcaFrameApi } from 'orca/frame'

const box = { kind: 'box' as const, x: 10, y: 20, w: 30, h: 40 }
const pin = { kind: 'pin' as const, x: 99, y: 100 }
const size = { width: 100, height: 100 }
const start = addItem(addItem(blank(), box, 'a'), pin, 'b')

test('box threshold and stable ordered ids through delete, undo, redo and clear', () => {
  assert.equal(addItem(start, { ...box, w: 5 }), start)
  assert.equal(addItem(start, { ...box, h: 5 }), start)
  const history = new History(start)
  history.commit(addItem(start, { ...box, w: 6, h: 6 }, 'c'))
  history.commit(removeItem(history.current, 'a'))
  assert.deepEqual(history.current.items.map((i, index) => [index + 1, i.id]), [[1, 'b'], [2, 'c']])
  history.undo()
  assert.deepEqual(history.current.items.map(i => i.id), ['a', 'b', 'c'])
  history.undo()
  assert.deepEqual(history.current, start)
  history.redo()
  history.commit(blank())
  assert.equal(history.canRedo, false)
  history.undo()
  assert.equal(history.current.items.length, 3)
})

test('move and resize clamp to image bounds and commit once per gesture', () => {
  const history = new History(start)
  const item = start.items[0]
  const moved = move(item, -25, 90, size)
  assert.deepEqual(moved, { ...item, x: 0, y: 60 })
  history.commit(editGeometry(start, moved))
  const shrunk = resize(moved, 'nw', 100, 100, size)
  assert.deepEqual(shrunk, { ...moved, x: 29, y: 99, w: 1, h: 1 })
  history.commit(editGeometry(history.current, shrunk))
  history.undo()
  assert.deepEqual(history.current.items[0], moved)
  history.redo()
  assert.deepEqual(history.current.items[0], shrunk)
  assert.deepEqual(resize(item, 'se', 200, 200, size), { ...item, w: 90, h: 80 })
})

test('multi-comment thread mutations preserve ids and timestamps and reset sent status', () => {
  const one = addComment(start, 'a', ' One ', 'c1', 1)
  const two = addComment(one, 'a', 'Two', 'c2', 2)
  assert.equal(addComment(two, 'a', ' '), two)
  const kept = sent(two, 'Chat', true, 3)
  const edited = editComment(kept, 'a', 'c1', 'Updated', 4)
  assert.equal(edited.items[0].sentAt, undefined)
  assert.equal(edited.items[1].sentAt, 3)
  assert.deepEqual(edited.items[0].comments, [
    { id: 'c1', text: 'Updated', createdAt: 1, updatedAt: 4 }, { id: 'c2', text: 'Two', createdAt: 2 }
  ])
  const deleted = removeComment(edited, 'a', 'c2')
  assert.equal(deleted.items[0].comments.length, 1)
  assert.equal(two.items[0].comments.length, 2)
  const history = new History({ ...deleted, globalNote: 'overall' })
  history.commit(sent(history.current, 'Chat', false, 5))
  assert.deepEqual(history.current, { items: [], globalNote: '', lastSentTarget: 'Chat', lastSentAt: 5 })
  history.undo()
  assert.equal(history.current.globalNote, 'overall')
  assert.equal(history.current.items.length, 2)
})

test('external image remap preserves thread and scales each axis independently including tiny images', () => {
  const before = sent(addComment(start, 'b', 'note'), 'target', true)
  const after = remap(before, size, { width: 200, height: 50 })
  assert.deepEqual(after.items[0], { ...start.items[0], x: 20, y: 10, w: 60, h: 20 })
  assert.deepEqual(after.items[1], { ...start.items[1], x: 198, y: 50, comments: before.items[1].comments })
  assert.deepEqual(remap(start, size, { width: 1, height: 1 }).items[0],
    { ...start.items[0], x: 0, y: 0, w: 1, h: 1 })
})

test('PNG output sizing and base64 chunks fit the bridge and reconstruct every byte', async () => {
  assert.deepEqual(outputSize(size), size)
  assert.deepEqual(outputSize({ width: 3072, height: 6144 }), { width: 2048, height: 4096 })
  const chunks: Buffer[] = []
  let finishAttempts = 0
  const previous = globalThis.orca
  globalThis.orca = { plugin: { async request(name: string, input: { data: string; index: number }) {
    if (name === 'export.finish' && !finishAttempts++) throw { code: 'rate_limited', retryAfterMs: 1 }
    if (name === 'export.begin') return { uploadId: 'id' }
    if (name === 'export.chunk') {
      assert.equal(input.index, chunks.length)
      assert.ok(input.data.length <= 48 * 1024)
      chunks.push(Buffer.from(input.data, 'base64'))
    }
    return { annotatedImagePath: '/out.png' }
  } } } as unknown as OrcaFrameApi
  try {
    const bytes = new Uint8Array(500001).map((_, i) => i % 253)
    assert.equal(await upload(new Blob([bytes]), 'original.png'), '/out.png')
    assert.equal(finishAttempts, 2)
    assert.equal(chunks.length, 14)
    assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes))
  } finally { globalThis.orca = previous }
})
