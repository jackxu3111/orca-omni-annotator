import { assert, test } from 'orca/testing'
import { formatAnnotationPrompt } from '../shared/prompt'
import { addComment, addItem, blank, removeItem } from '../shared/state'

const box = addItem(blank(), { kind: 'box', x: 20, y: 10, w: 80, h: 25 }, 'a')
const review = addItem(box, { kind: 'pin', x: 45, y: 2 }, 'b')
const image = { width: 200, height: 100, annotatedImagePath: '/tmp/test image.png' }
test('prompt starts with visual mapping and includes paths, note, both coordinate systems and every comment', () => {
  const thread = addComment(addComment(review, 'a', '保留\n标题'), 'a', '第二条')
  const text = formatAnnotationPrompt({ ...image, ...thread, globalNote: '全局内容', filePath: '/original.png' })
  assert.match(text, /^请先查看批注 PNG/)
  assert.match(text, /原图路径：\/original.png/)
  assert.match(text, /200 × 100/)
  assert.match(text, /批注 PNG：\/tmp\/test image.png/)
  assert.match(text, /### 全局说明\n\n全局内容\n\n### 区域批注/)
  assert.ok(text.includes('1. [#1 Box] x=20, y=10, w=80, h=25 (10%–50%, 10%–35%)'))
  assert.ok(text.includes('   - 保留\n     标题\n   - 第二条'))
  assert.ok(text.includes('2. [#2 Pin] x=45, y=2 (22.5%, 2%)'))
  assert.ok(text.includes('（未填写文字说明，请查看图示区域）'))
})
test('no original path or blank global note and renumbered pin after deletion', () => {
  const text = formatAnnotationPrompt({ ...image, ...removeItem(review, 'a') })
  assert.ok(!text.includes('原图路径') && !text.includes('全局说明'))
  assert.ok(text.includes('1. [#1 Pin]'))
})
