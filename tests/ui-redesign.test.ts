import { assert, test } from 'orca/testing'
import type { Item } from '../shared/types'
import { ink } from '../editor-src/core/export'
import { itemSummary, noteExpanded, showComposer, sidebarRows } from '../editor-src/core/sidebar'
import { styles } from '../editor-src/core/styles'

const items: Item[] = [
  { kind: 'pin', x: 852, y: 192, page: 2, id: 'a', comments: [], sentAt: 123 },
  { kind: 'box', x: 1, y: 2, w: 3, h: 4, page: 1, id: 'b', comments: [], extractedText: 'Revenue' },
  { kind: 'text', quote: 'Total', prefix: '', suffix: '', rects: [], page: 2, id: 'c',
    comments: [{ id: 'cc', text: 'Check', createdAt: 1 }] }
]

test('page groups and filters preserve original marker numbers and the review order', () => {
  assert.deepEqual(sidebarRows(items, 'all', 1).map(row => row.number), [2, 1, 3])
  assert.deepEqual(sidebarRows(items, 'unsent', 1).map(row => row.number), [2, 3])
  assert.deepEqual(sidebarRows(items, 'page', 2).map(row => row.number), [1, 3])
  assert.deepEqual(sidebarRows(items, 'page', 3), [])
  assert.deepEqual(items.map(item => item.id), ['a', 'b', 'c'])
})

test('empty notes collapse on blur and existing notes stay visible', () => {
  assert.equal(noteExpanded('', false), false)
  assert.equal(noteExpanded('', true), true)
  assert.equal(noteExpanded('Keep margins', false), true)
})

test('replies collapse only on unselected threads without a draft', () => {
  assert.equal(showComposer(items[0], '', ''), true)
  assert.equal(showComposer(items[2], '', ''), false)
  assert.equal(showComposer(items[2], 'c', ''), true)
  assert.equal(showComposer(items[2], 'a', 'draft'), true)
})

test('semantic targets and headings take precedence over page labels, pixels stay out of headers', () => {
  const headed = { ...items[1], sourceRange: { heading: 'Summary', startLine: 1, endLine: 2 } }
  assert.equal(itemSummary({ ...headed, semanticTarget: 'Sales!A1' }, 'Sheet'), 'Sales!A1')
  assert.equal(itemSummary(headed, 'Slide 1'), 'Summary')
  assert.equal(itemSummary(items[1], 'Slide 1'), 'Slide 1')
  assert.equal(itemSummary(items[1], ''), 'Revenue')
  assert.equal(itemSummary(items[0], ''), '标记位置')
})

test('canvas colors and all three sidebar badges share the semantic palette', () => {
  assert.deepEqual([ink.accent, ink.active, ink.pin, ink.pinActive, ink.text],
    ['#F59E0B', '#D97706', '#2563EB', '#1D4ED8', '#10B981'])
  for (const [kind, color] of Object.entries({ box: ink.accent, pin: ink.pin, text: ink.text })) {
    assert.ok(styles.includes(`--${kind}:${color}`))
    assert.ok(styles.includes(`.badge-${kind} { background:var(--${kind})`))
  }
  assert.ok(styles.includes('border-bottom:1.5px solid var(--text)'))
})
