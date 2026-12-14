import { assert, test, mockEditorHost } from 'orca/testing'
import { createHash } from 'node:crypto'
import { watchImage } from '../editor-src/core/sync'
import { fallbackHash, detectMime } from '../editor-src/core/hash'

test('bytes are read only even on a writable tab, replay and identical writes are ignored', async () => {
  const bytes = new Uint8Array([71,73,70,56,57,97])
  const host = mockEditorHost({ bytes }, { readOnly: false, fileType: 'gif' })
  const seen: boolean[] = []
  const watcher = await watchImage((source, replaced) => {
    seen.push(replaced)
    assert.equal(source.fileType, 'gif')
  }, error => { throw error })
  host.replace(bytes.slice())
  const next = new Uint8Array([1,2,3])
  host.replace(next)
  await host.flush()
  await watcher.settled()
  assert.deepEqual(seen, [false, true])
  assert.equal(host.edits.length, 0)
  assert.deepEqual(host.bytes, next)
  watcher.dispose()
  host.dispose()
})
test('fallback SHA-256 padding, MIME signatures and suffix fallback', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 2000]) {
    const bytes = new Uint8Array(length).fill(97)
    assert.equal(fallbackHash(bytes.buffer), createHash('sha256').update(bytes).digest('hex'))
  }
  assert.equal(detectMime(new Uint8Array([0xff,0xd8,0xff]).buffer, 'png'), 'image/jpeg')
  assert.equal(detectMime(new ArrayBuffer(0), '.AVIF'), 'image/avif')
})
