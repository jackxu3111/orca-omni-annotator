import { assert, test } from 'orca/testing'
import { badge } from '../editor-src/core/export'
import { hitPin, pinDirection, pinOutline } from '../editor-src/core/pin'

const area = { x: 0, y: 30, w: 200, h: 200 }

test('pin tip stays at the anchor and the hit area follows the drop near page edges', () => {
  assert.ok(pinOutline.startsWith('M0 0') && pinOutline.endsWith('0 0Z'))
  for (const [y, center] of [[90, 74], [35, 51]]) {
    const pin = { kind: 'pin' as const, x: 100, y }
    for (const number of [1, 12, 123]) {
      assert.deepEqual(badge(pin, number, area, 1), { x: 89, y: center - 11, w: 22, h: 22 })
    }
    assert.ok(hitPin(pin, pin, area.y))
    assert.ok(hitPin(pin, { x: 110, y: center }, area.y))
    assert.ok(!hitPin(pin, { x: 114, y: center }, area.y))
    assert.ok(!hitPin(pin, { x: 100, y: 2 * y - center }, area.y))
  }
})

test('pin flip threshold includes the white outline and scales with export resolution', () => {
  assert.equal(pinDirection(85, area.y, 2), -1)
  assert.equal(pinDirection(86, area.y, 2), 1)
  const pin = { kind: 'pin' as const, x: 195, y: 86 }
  assert.deepEqual(badge(pin, 12, area, 2), { x: 173, y: 32, w: 44, h: 44 })
})
