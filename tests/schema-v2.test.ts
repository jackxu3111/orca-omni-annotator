import { assert, test } from 'orca/testing'
import {
  addComment, addItem, blank, editComment, History, migrateSavedReview,
  remapDocumentReview, removeComment, removeItem
} from '../shared/state'
import type { Review, SavedReview, SavedReviewV2, TextAnchor, TextItem, VisualItem } from '../shared/types'

const sha256 = 'a'.repeat(64)

test('migrateSavedReview upgrades schemaVersion 1 image reviews losslessly', () => {
  const v1: SavedReview = {
    schemaVersion: 1,
    sha256,
    fileName: 'diagram.png',
    filePath: '/workspace/diagram.png',
    width: 800,
    height: 600,
    globalNote: '检查整体布局',
    lastSentAt: 1700000000000,
    lastSentTarget: 'Chat · Review',
    updatedAt: 1700000000123,
    items: [
      {
        id: 'box-1',
        kind: 'box',
        x: 10,
        y: 20,
        w: 120,
        h: 80,
        comments: [
          { id: 'c1', text: '调整间距', createdAt: 1 },
          { id: 'c2', text: '对齐网格', createdAt: 2, updatedAt: 3 }
        ],
        sentAt: 1700000000000
      },
      {
        id: 'pin-1',
        kind: 'pin',
        x: 300,
        y: 200,
        comments: []
      }
    ]
  }

  const migrated = migrateSavedReview(v1)
  assert.ok(migrated)
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.docKind, 'image')
  assert.equal(migrated.renderEngine, 'native')
  assert.equal(migrated.sha256, sha256)
  assert.equal(migrated.fileName, 'diagram.png')
  assert.equal(migrated.filePath, '/workspace/diagram.png')
  assert.equal(migrated.pageCount, 1)
  assert.deepEqual(migrated.pages, [{ width: 800, height: 600 }])
  assert.equal(migrated.width, 800)
  assert.equal(migrated.height, 600)
  assert.equal(migrated.globalNote, '检查整体布局')
  assert.equal(migrated.lastSentAt, 1700000000000)
  assert.equal(migrated.lastSentTarget, 'Chat · Review')
  assert.equal(migrated.updatedAt, 1700000000123)
  assert.deepEqual(migrated.items, [
    { ...v1.items[0], page: 1, pageWidth: 800, pageHeight: 600 },
    { ...v1.items[1], page: 1, pageWidth: 800, pageHeight: 600 }
  ])
  assert.equal('docKind' in (v1 as unknown as Record<string, unknown>), false)
})

test('migrateSavedReview rejects invalid or corrupt payloads', () => {
  const invalid: unknown[] = [
    null,
    undefined,
    0,
    'not-a-review',
    [],
    {},
    { schemaVersion: 1, items: [] },
    { schemaVersion: 1, sha256 },
    { schemaVersion: 1, sha256, items: {} },
    { schemaVersion: 2, docKind: 'pdf', sha256, items: [] },
    { schemaVersion: 2, docKind: 'pdf', pages: [], sha256 },
    { schemaVersion: 2, pages: [], sha256, items: [] },
    { schemaVersion: 3, sha256, items: [] }
  ]
  for (const payload of invalid) assert.equal(migrateSavedReview(payload), null)
})

test('migrateSavedReview passes through valid schemaVersion 2 reviews with text and visual anchors', () => {
  const textItem: TextItem = {
    id: 't1',
    kind: 'text',
    page: 2,
    quote: '核心架构采用分层设计',
    prefix: '前文。',
    suffix: '后文。',
    rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
    sourceRange: { startLine: 42, endLine: 45, heading: '## 架构' },
    comments: [{ id: 'c1', text: '补充模块边界', createdAt: 10 }]
  }
  const boxItem: VisualItem = {
    id: 'b1',
    kind: 'box',
    x: 24,
    y: 36,
    w: 120,
    h: 80,
    page: 2,
    pageWidth: 600,
    pageHeight: 800,
    extractedText: '架构图',
    sourceRange: { startLine: 50, endLine: 52 },
    comments: [{ id: 'c2', text: '调整图例', createdAt: 20, updatedAt: 30 }],
    sentAt: 99
  }
  const pinItem: VisualItem = {
    id: 'p1',
    kind: 'pin',
    x: 10,
    y: 20,
    page: 1,
    pageWidth: 600,
    pageHeight: 800,
    comments: []
  }
  const v2: SavedReviewV2 = {
    schemaVersion: 2,
    docKind: 'pdf',
    renderEngine: 'native',
    sha256,
    fileName: 'report.pdf',
    filePath: '/workspace/report.pdf',
    pageCount: 2,
    pages: [{ width: 600, height: 800 }, { width: 600, height: 800 }],
    globalNote: '整体说明',
    items: [textItem, boxItem, pinItem],
    lastSentAt: 200,
    lastSentTarget: 'Terminal',
    updatedAt: 300
  }

  const out = migrateSavedReview(v2)
  assert.ok(out)
  assert.deepEqual(out, v2)

  const legacyLibreOffice = migrateSavedReview({
    ...v2,
    docKind: 'pptx',
    renderEngine: 'libreoffice'
  })
  assert.ok(legacyLibreOffice)
  assert.equal(legacyLibreOffice.renderEngine, 'builtin')
  assert.deepEqual(legacyLibreOffice.items, v2.items)
})

const textAnchor: TextAnchor = {
  kind: 'text',
  page: 1,
  quote: '核心架构采用分层设计',
  prefix: '前文。',
  suffix: '后文。',
  rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
  sourceRange: { startLine: 42, endLine: 45, heading: '## 架构' }
}

test('addItem rejects whitespace-only text quotes and accepts valid TextAnchor with sourceRange', () => {
  const start = blank()
  for (const quote of ['', ' ', '\t\n  ']) {
    assert.equal(addItem(start, { ...textAnchor, quote }, 'bad'), start)
  }
  const added = addItem(start, textAnchor, 't1')
  assert.equal(added.items.length, 1)
  assert.deepEqual(added.items[0], { ...textAnchor, id: 't1', comments: [] })
  const item = added.items[0]
  assert.equal(item.kind, 'text')
  if (item.kind === 'text') {
    assert.equal(item.quote, '核心架构采用分层设计')
    assert.deepEqual(item.sourceRange, { startLine: 42, endLine: 45, heading: '## 架构' })
  }
})

test('History supports text anchor comment threads, removal, undo and redo', () => {
  const start = addItem(blank(), textAnchor, 't1')
  const history = new History(start)

  history.commit(addComment(history.current, 't1', ' 补充模块边界说明 ', 'c1', 100))
  assert.deepEqual(history.current.items[0].comments, [
    { id: 'c1', text: '补充模块边界说明', createdAt: 100 }
  ])
  const unchanged = history.current
  assert.equal(addComment(history.current, 't1', '   ', 'c-ignored', 150), unchanged)

  history.commit(editComment(history.current, 't1', 'c1', ' 补充架构图与模块边界 ', 200))
  assert.deepEqual(history.current.items[0].comments, [
    { id: 'c1', text: '补充架构图与模块边界', createdAt: 100, updatedAt: 200 }
  ])

  history.commit(addComment(history.current, 't1', '给出数据流示例', 'c2', 300))
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c1', 'c2'])

  history.commit(removeComment(history.current, 't1', 'c1'))
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c2'])

  history.commit(removeItem(history.current, 't1'))
  assert.equal(history.current.items.length, 0)

  history.undo()
  assert.equal(history.current.items.length, 1)
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c2'])

  history.undo()
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c1', 'c2'])

  history.undo()
  assert.deepEqual(history.current.items[0].comments, [
    { id: 'c1', text: '补充架构图与模块边界', createdAt: 100, updatedAt: 200 }
  ])

  history.redo()
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c1', 'c2'])

  history.undo()
  history.undo()
  history.undo()
  assert.deepEqual(history.current, start)
  assert.equal(history.canUndo, false)

  history.redo()
  assert.deepEqual(history.current.items[0].comments.map(c => c.id), ['c1'])
  assert.deepEqual(history.current.items[0].comments[0], {
    id: 'c1', text: '补充模块边界说明', createdAt: 100
  })
})

const prevPages = [{ width: 600, height: 800 }, { width: 600, height: 800 }]
const nextPages = [
  { width: 720, height: 960 },
  { width: 720, height: 960 },
  { width: 720, height: 960 }
]

test('remapDocumentReview re-anchors text, remaps visual items and orphans missing pages', () => {
  const text: TextItem = {
    id: 't1',
    kind: 'text',
    page: 1,
    quote: '旧引用',
    prefix: '前文',
    suffix: '后文',
    rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
    sourceRange: { startLine: 10, endLine: 12, heading: '## 旧章节' },
    comments: [{ id: 'tc1', text: '保留的文本评论', createdAt: 1 }],
    sentAt: 111
  }
  const box: VisualItem = {
    id: 'b1',
    kind: 'box',
    x: 60,
    y: 80,
    w: 120,
    h: 160,
    page: 1,
    pageWidth: 600,
    pageHeight: 800,
    comments: [{ id: 'bc1', text: '调整位置', createdAt: 2 }],
    sentAt: 222
  }
  const pin: VisualItem = {
    id: 'p1',
    kind: 'pin',
    x: 300,
    y: 400,
    page: 2,
    pageWidth: 600,
    pageHeight: 800,
    comments: [{ id: 'pc1', text: '标点', createdAt: 3 }]
  }
  const beyond: VisualItem = {
    id: 'b2',
    kind: 'box',
    x: 10,
    y: 20,
    w: 30,
    h: 40,
    page: 4,
    pageWidth: 600,
    pageHeight: 800,
    comments: [{ id: 'bc2', text: '第四页评论', createdAt: 4 }],
    sentAt: 333
  }
  const prev: Review = {
    items: [text, box, pin, beyond],
    globalNote: '全局说明',
    lastSentAt: 9,
    lastSentTarget: 'Chat'
  }

  let seen: TextAnchor | undefined
  const next = remapDocumentReview(prev, prevPages, nextPages, anchor => {
    seen = anchor
    return {
      page: 2,
      rects: [{ x: 0.2, y: 0.3, w: 0.25, h: 0.06 }],
      sourceRange: { startLine: 42, endLine: 45, heading: '## 架构' }
    }
  })

  const { sentAt: _textSent, ...textWithoutSent } = text
  assert.deepEqual(seen, textWithoutSent)
  assert.equal(next.globalNote, '全局说明')

  const nextText = next.items.find(item => item.id === 't1')!
  assert.equal(nextText.kind, 'text')
  assert.deepEqual(nextText.comments, text.comments)
  assert.equal('sentAt' in nextText, false)
  assert.equal(nextText.orphaned, undefined)
  assert.equal(nextText.quote, '旧引用')
  assert.equal(nextText.prefix, '前文')
  assert.equal(nextText.suffix, '后文')
  if (nextText.kind === 'text') {
    assert.equal(nextText.page, 2)
    assert.deepEqual(nextText.rects, [{ x: 0.2, y: 0.3, w: 0.25, h: 0.06 }])
    assert.deepEqual(nextText.sourceRange, { startLine: 42, endLine: 45, heading: '## 架构' })
  }

  const nextBox = next.items.find(item => item.id === 'b1')!
  const { sentAt: _boxSent, ...boxRest } = box
  assert.deepEqual(nextBox, {
    ...boxRest,
    page: 1,
    pageWidth: 720,
    pageHeight: 960,
    x: 72,
    y: 96,
    w: 144,
    h: 192
  })
  assert.equal('sentAt' in nextBox, false)

  const nextPin = next.items.find(item => item.id === 'p1')!
  const { sentAt: _pinSent, ...pinRest } = pin
  assert.deepEqual(nextPin, {
    ...pinRest,
    page: 2,
    pageWidth: 720,
    pageHeight: 960,
    x: 360,
    y: 480
  })

  const nextBeyond = next.items.find(item => item.id === 'b2')!
  const { sentAt: _beyondSent, ...beyondRest } = beyond
  assert.deepEqual(nextBeyond, { ...beyondRest, orphaned: true })
  assert.equal(nextBeyond.orphaned, true)
  assert.deepEqual(nextBeyond.comments, beyond.comments)
  assert.equal('sentAt' in nextBeyond, false)
})

test('remapDocumentReview orphans unfound text anchors while preserving all comments', () => {
  const text: TextItem = {
    id: 't1',
    kind: 'text',
    page: 1,
    quote: '将被删除的原文',
    prefix: '前文',
    suffix: '后文',
    rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
    sourceRange: { startLine: 10, endLine: 12, heading: '## 架构' },
    comments: [
      { id: 'c1', text: '评论一', createdAt: 1 },
      { id: 'c2', text: '评论二', createdAt: 2, updatedAt: 3 }
    ],
    sentAt: 50
  }
  const box: VisualItem = {
    id: 'b1',
    kind: 'box',
    x: 60,
    y: 80,
    w: 120,
    h: 160,
    page: 1,
    pageWidth: 600,
    pageHeight: 800,
    comments: [{ id: 'c3', text: '视觉评论', createdAt: 4 }]
  }
  const prev: Review = { items: [text, box], globalNote: '说明' }

  const missing = remapDocumentReview(prev, prevPages, nextPages, () => null)
  const orphan = missing.items.find(item => item.id === 't1')!
  assert.equal(orphan.orphaned, true)
  assert.deepEqual(orphan.comments, text.comments)
  assert.equal(orphan.kind, 'text')
  assert.equal('sentAt' in orphan, false)
  if (orphan.kind === 'text') {
    assert.equal(orphan.page, text.page)
    assert.equal(orphan.quote, text.quote)
    assert.deepEqual(orphan.rects, text.rects)
    assert.deepEqual(orphan.sourceRange, text.sourceRange)
  }
  const stillMapped = missing.items.find(item => item.id === 'b1')!
  assert.equal(stillMapped.orphaned, undefined)
  assert.equal(stillMapped.kind, 'box')
  if (stillMapped.kind === 'box') {
    assert.equal(stillMapped.x, 72)
    assert.equal(stillMapped.y, 96)
  }

  const withoutCallback = remapDocumentReview(prev, prevPages, nextPages)
  const noCallbackOrphan = withoutCallback.items.find(item => item.id === 't1')!
  assert.equal(noCallbackOrphan.orphaned, true)
  assert.deepEqual(noCallbackOrphan.comments, text.comments)
})
