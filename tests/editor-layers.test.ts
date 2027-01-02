import { assert, test } from 'orca/testing'
import { styles } from '../editor-src/core/styles'

// Orca runs these tests in Node. Read exact selectors, including grouped rules,
// so e.g. a child of .popover cannot satisfy a check for the dialog itself.
function property(selector: string, name: string) {
  let value: string | undefined
  const css = styles.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selectors, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(',').some(s => s.trim() === selector)) continue
    for (const declaration of declarations.split(';')) {
      const [key, val] = declaration.split(':')
      if (key.trim() === name) value = val.trim()
    }
  }
  return value
}

function above(...selectors: string[]) {
  const levels = selectors.map(selector => Number(property(selector, 'z-index')))
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i - 1] > levels[i], `${selectors[i - 1]} must be above ${selectors[i]}`)
  }
}

test('renderer stacking contexts stop at the page, scroll area and editor boundaries', () => {
  for (const selector of ['main', '.stage', '.doc-scroll', '.page-frame', '.doc-page', '.pptx-slide',
    '.pptx-slide-content', '.docx-builtin-wrap section.docx', '.docx-builtin-wrap .docx-wrapper']) {
    assert.equal(property(selector, 'isolation'), 'isolate', selector)
  }
  assert.equal(property('.page-chip', 'position'), 'relative')
  assert.equal(property('.page-chip', 'display'), 'block')
  assert.equal(property('.doc-page', 'overflow'), 'hidden')
  above('.omni-overlay-host', '.page-chip', '.textLayer')
  for (const selector of ['.page-chip', '.omni-overlay-host', '.omni-visual-hits']) {
    assert.equal(property(selector, 'pointer-events'), 'none', selector)
  }
  assert.equal(property('.omni-visual-badge-hit', 'pointer-events'), 'auto')
})

test('selection floats above documents and the send dialog clears both dock layouts', () => {
  above('.popover', '.omni-selection-pill', '.stage-dock', '.doc-scroll')
  above('.stage-dock', '.stage > canvas')
  above('.popover', '.resizer', 'aside', '.stage')
  above('.toast', '.manual', '.popover', '.omni-selection-pill', '.toolbar', 'main')
  assert.equal(property('.popover', 'position'), 'fixed')
  assert.equal(property('.toast', 'pointer-events'), 'none')
})

test('the first press outside an open send dialog cannot start a document gesture', () => {
  const open = 'body:has(> .popover:not([hidden]))'
  const shield = open + ' .stage::after'
  assert.equal(property(shield, 'content'), "''")
  assert.equal(property(shield, 'position'), 'absolute')
  assert.equal(property(shield, 'inset'), '0')
  above(shield, '.stage-dock', '.doc-scroll')
  above(shield, '.stage > canvas')
  assert.equal(property(open + ' .omni-selection-pill', 'display'), 'none')
})
