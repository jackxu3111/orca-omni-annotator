import { assert, test } from 'orca/testing'
import { badge } from '../editor-src/core/export'
import { hitPin } from '../editor-src/core/pin'

test('pin tip stays at the anchor and the hit area follows the drop near page edges', () => {
  const area = { x: 0, y: 30, w: 200, h: 200 }
  for (const [y, center] of [[90, 79], [35, 46]]) {
    const pin = { kind: 'pin' as const, x: 100, y }
    const label = badge(pin, 1, area, 1)
    assert.equal(label.y + label.h / 2, center)
    assert.ok(hitPin(pin, pin, area.y))
    assert.ok(hitPin(pin, { x: 106, y: center }, area.y))
    assert.ok(!hitPin(pin, { x: 100, y: 2 * y - center }, area.y))
  }
})
