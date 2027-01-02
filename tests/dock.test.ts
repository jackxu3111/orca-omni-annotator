import { assert, test } from 'orca/testing'
import { styles } from '../editor-src/core/styles'
import {
  clampDockSize,
  defaultDock,
  isDockPosition,
  parseDockSizes,
  serializeDockSizes,
  toggleDockPosition
} from '../editor-src/core/dock'

test('dock defaults, toggling and position validation', () => {
  assert.equal(defaultDock(560), 'bottom')
  assert.equal(defaultDock(561), 'right')
  assert.equal(defaultDock(1200), 'right')

  assert.equal(toggleDockPosition('right'), 'bottom')
  assert.equal(toggleDockPosition('bottom'), 'right')

  assert.equal(isDockPosition('right'), true)
  assert.equal(isDockPosition('bottom'), true)
  for (const invalid of [null, undefined, 'left', 'top', '', 123, {}]) {
    assert.equal(isDockPosition(invalid), false)
  }
})

test('clampDockSize enforces min, cap and minimum stage span', () => {
  assert.equal(clampDockSize('right', 120, 900), 200)
  assert.equal(clampDockSize('right', 420.6, 900), 421)
  assert.equal(clampDockSize('right', 800, 900), 640)
  assert.equal(clampDockSize('right', 500, 460), 300)
  assert.equal(clampDockSize('right', 500, 300), 200)

  assert.equal(clampDockSize('bottom', 80, 960), 140)
  assert.equal(clampDockSize('bottom', 300.4, 960), 300)
  assert.equal(clampDockSize('bottom', 900, 960), 680)
  assert.equal(clampDockSize('bottom', 500, 420), 280)
  assert.equal(clampDockSize('bottom', 500, 220), 140)
})

test('parseDockSizes and serializeDockSizes filter invalid values cleanly', () => {
  assert.deepEqual(parseDockSizes(null), {})
  assert.deepEqual(parseDockSizes(undefined), {})
  assert.deepEqual(parseDockSizes(['right']), {})
  assert.deepEqual(parseDockSizes('right'), {})

  assert.deepEqual(
    parseDockSizes({ right: 340.7, bottom: 250.2, extra: 999 }),
    { right: 341, bottom: 250 }
  )
  assert.deepEqual(
    parseDockSizes({ right: 0, bottom: -50 }),
    {}
  )
  assert.deepEqual(
    parseDockSizes({ right: Number.NaN, bottom: Infinity, foo: 'bar' }),
    {}
  )
  assert.deepEqual(
    parseDockSizes({ right: '320', bottom: 220 }),
    { bottom: 220 }
  )

  const serialized = serializeDockSizes({ right: 319.6, bottom: undefined })
  assert.deepEqual(serialized, { right: 320 })
  assert.equal('bottom' in serialized, false)
  assert.deepEqual(serializeDockSizes({ right: -10, bottom: 0 }), {})
})

test('view controls stay centered on the stage even with a narrow right dock', () => {
  const dock = styles.match(/\.stage-dock\s*\{([^}]+)\}/)?.[1] ?? ''
  for (const rule of ['position:absolute', 'left:50%', 'translateX(-50%)', 'bottom:', 'backdrop-filter:blur(12px)']) {
    assert.ok(dock.includes(rule), rule)
  }
  assert.ok(styles.includes('container-type:inline-size'))
  assert.ok(styles.includes('.stage-dock:has(.pages:not([hidden])) .zoom'))
})
