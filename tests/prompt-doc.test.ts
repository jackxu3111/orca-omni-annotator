import { assert, test } from 'orca/testing'
import { formatAnnotationPrompt, formatDocumentPrompt } from '../shared/prompt'
import type { DocumentPromptInput, Item } from '../shared/types'

test('formatDocumentPrompt renders pure-text Markdown review without PNG metadata', () => {
  const input: DocumentPromptInput = {
    docKind: 'markdown',
    filePath: '/workspace/docs/architecture.md',
    pageCount: 1,
    pages: [{ width: 800, height: 1000 }],
    globalNote: '请保持章节层次清晰',
    annotatedPages: [],
    items: [
      {
        id: 't1',
        kind: 'text',
        page: 1,
        quote: '核心架构采用分层设计',
        prefix: '前文约定：',
        suffix: '后文展开。',
        rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
        sourceRange: { startLine: 42, endLine: 45, heading: '## 架构' },
        comments: [
          { id: 'c1', text: '补充模块职责边界', createdAt: 1 },
          { id: 'c2', text: '给出一次数据流示例', createdAt: 2 }
        ]
      }
    ]
  }

  const text = formatDocumentPrompt(input)
  assert.ok(!text.includes('批注 PNG'))
  assert.ok(!text.includes('标注页 PNG'))
  assert.ok(!text.includes('请先查看批注 PNG'))
  assert.ok(text.includes('- 原文件路径：/workspace/docs/architecture.md'))
  assert.ok(text.includes('- 文档类型：Markdown\n'))
  assert.ok(text.includes('1. [#1 文本批注 · 第 42–45 行 · 章节「## 架构」]'))
  assert.ok(text.includes('- 选中原文：`核心架构采用分层设计`'))
  assert.ok(text.includes('- 上下文：`…前文约定：核心架构采用分层设计后文展开。…`'))
  assert.ok(text.includes('- 批注：补充模块职责边界'))
  assert.ok(text.includes('- 批注：给出一次数据流示例'))
  assert.ok(text.includes('### 全局说明\n\n请保持章节层次清晰\n\n### 批注列表'))
})

test('formatDocumentPrompt renders mixed Markdown review with one PNG, coordinates, extracted text and line range', () => {
  const input: DocumentPromptInput = {
    docKind: 'markdown',
    filePath: '/workspace/docs/architecture.md',
    pageCount: 1,
    pages: [{ width: 800, height: 1000 }],
    globalNote: '统一术语',
    annotatedPages: [
      { page: 1, label: '文档', imagePath: '/workspace/out/architecture-annotated.png' }
    ],
    items: [
      {
        id: 't1',
        kind: 'text',
        page: 1,
        quote: '核心架构采用分层设计',
        prefix: '前文约定：',
        suffix: '后文展开。',
        rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
        sourceRange: { startLine: 42, endLine: 45, heading: '## 架构' },
        comments: [{ id: 'c1', text: '补充模块职责边界', createdAt: 1 }]
      },
      {
        id: 'b1',
        kind: 'box',
        x: 80,
        y: 100,
        w: 400,
        h: 200,
        page: 1,
        pageWidth: 800,
        pageHeight: 1000,
        extractedText: '架构分层图',
        sourceRange: { startLine: 50, endLine: 52, heading: '## 架构' },
        comments: [{ id: 'c2', text: '调整图例顺序', createdAt: 2 }]
      }
    ]
  }

  const text = formatDocumentPrompt(input)
  assert.equal((text.match(/批注 PNG/g) ?? []).length, 1)
  assert.ok(!text.includes('标注页 PNG'))
  assert.ok(text.includes('- 批注 PNG：/workspace/out/architecture-annotated.png'))
  assert.ok(text.includes('[#1 文本批注 · 第 42–45 行 · 章节「## 架构」]'))
  assert.ok(text.includes('- 选中原文：`核心架构采用分层设计`'))
  assert.ok(text.includes('2. [#2 Box · 第 50–52 行 · 章节「## 架构」] x=80, y=100, w=400, h=200 (10%–60%, 10%–30%)'))
  assert.ok(text.includes('- 框内参考文字：`架构分层图`'))
  assert.ok(text.includes('- 批注：调整图例顺序'))
})

test('formatDocumentPrompt renders multi-slide PPTX review with only marked-slide PNGs and engine label', () => {
  const items: Item[] = [
    {
      id: 's3-box',
      kind: 'box',
      x: 96,
      y: 54,
      w: 480,
      h: 270,
      page: 3,
      pageWidth: 960,
      pageHeight: 540,
      extractedText: '关键指标图表',
      comments: [{ id: 's3c1', text: '突出第三季度增长', createdAt: 1 }]
    },
    {
      id: 's3-text',
      kind: 'text',
      page: 3,
      quote: '收入同比增长 24%',
      prefix: '本季度',
      suffix: '主要来自',
      rects: [{ x: 0.1, y: 0.5, w: 0.3, h: 0.05 }],
      comments: [{ id: 's3c2', text: '核对口径', createdAt: 2 }]
    },
    {
      id: 's5-text',
      kind: 'text',
      page: 5,
      quote: '后续路线图',
      prefix: '',
      suffix: '',
      rects: [{ x: 0.2, y: 0.2, w: 0.2, h: 0.04 }],
      comments: [{ id: 's5c1', text: '补充里程碑日期', createdAt: 3 }]
    },
    {
      id: 's11-pin',
      kind: 'pin',
      x: 480,
      y: 270,
      page: 11,
      pageWidth: 960,
      pageHeight: 540,
      comments: [{ id: 's11c1', text: '标注演讲人位置', createdAt: 4 }]
    }
  ]
  const base: DocumentPromptInput = {
    docKind: 'pptx',
    renderEngine: 'builtin',
    filePath: '/workspace/decks/q4-review.pptx',
    pageCount: 12,
    pages: Array.from({ length: 12 }, () => ({ width: 960, height: 540 })),
    globalNote: '请保留品牌蓝色',
    items,
    annotatedPages: [
      { page: 3, label: 'Slide 3', imagePath: '/workspace/out/q4-slide-3-annotated.png' },
      { page: 11, label: 'Slide 11', imagePath: '/workspace/out/q4-slide-11-annotated.png' }
    ]
  }

  const text = formatDocumentPrompt(base)
  assert.ok(text.includes('- 文档类型：PowerPoint (.pptx)（共 12 页 · 渲染引擎：内置纯前端渲染）'))
  assert.ok(text.includes(
    '- 标注页 PNG：\n' +
    '  - Slide 3：/workspace/out/q4-slide-3-annotated.png\n' +
    '  - Slide 11：/workspace/out/q4-slide-11-annotated.png'
  ))
  assert.equal((text.match(/^  - Slide \d+：/gm) ?? []).length, 2)
  assert.ok(!text.includes('/workspace/out/q4-slide-5-annotated.png'))
  assert.ok(text.includes('1. [#1 Box · Slide 3] x=96, y=54, w=480, h=270 (10%–60%, 10%–60%) · 标注图：Slide 3 PNG'))
  assert.ok(text.includes('2. [#2 文本批注 · Slide 3]'))
  assert.ok(text.includes('3. [#3 文本批注 · Slide 5]'))
  assert.ok(text.includes('4. [#4 Pin · Slide 11] x=480, y=270 (50%, 50%) · 标注图：Slide 11 PNG'))
  assert.ok(text.includes('- 框内参考文字：`关键指标图表`'))
  assert.ok(text.includes('- 批注：突出第三季度增长'))
  assert.ok(!text.includes('第 3 页') && !text.includes('第 11 页'))

  const builtin = formatDocumentPrompt({ ...base, renderEngine: 'builtin', annotatedPages: [] })
  assert.ok(builtin.includes('渲染引擎：内置纯前端渲染'))
  assert.ok(!builtin.includes('标注页 PNG'))
  assert.ok(!builtin.includes('批注 PNG'))
})

test('formatDocumentPrompt renders multi-page PDF review with orphaned item and empty-comment placeholders', () => {
  const input: DocumentPromptInput = {
    docKind: 'pdf',
    filePath: '/workspace/reports/annual.pdf',
    pageCount: 5,
    pages: Array.from({ length: 5 }, () => ({ width: 595, height: 842 })),
    globalNote: '',
    annotatedPages: [
      { page: 2, label: '第 2 页', imagePath: '/workspace/out/report-page-2-annotated.png' }
    ],
    items: [
      {
        id: 'pdf-box',
        kind: 'box',
        x: 59.5,
        y: 84.2,
        w: 238,
        h: 168.4,
        page: 2,
        pageWidth: 595,
        pageHeight: 842,
        comments: []
      },
      {
        id: 'pdf-text',
        kind: 'text',
        page: 4,
        quote: '结论段落需要重写',
        prefix: '前文',
        suffix: '后文',
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }],
        comments: []
      },
      {
        id: 'pdf-orphan',
        kind: 'text',
        page: 2,
        quote: '已删除的原文',
        prefix: '',
        suffix: '',
        rects: [{ x: 0.2, y: 0.3, w: 0.3, h: 0.05 }],
        comments: [{ id: 'oc1', text: '这段需要在新版中补回', createdAt: 1 }],
        orphaned: true
      }
    ]
  }

  const text = formatDocumentPrompt(input)
  assert.ok(text.includes('- 文档类型：PDF（共 5 页）'))
  assert.ok(text.includes('- 批注 PNG：/workspace/out/report-page-2-annotated.png'))
  assert.ok(text.includes('1. [#1 Box · 第 2 页] x=59.5, y=84.2, w=238, h=168.4 (10%–50%, 10%–30%) · 标注图：第 2 页 PNG'))
  assert.ok(text.includes('2. [#2 文本批注 · 第 4 页]'))
  assert.ok(text.includes('3. [#3 文本批注 · 第 2 页 · 原文/版面已变动]'))
  assert.ok(text.includes('- 批注：（未填写文字说明，请查看图示区域）'))
  assert.ok(text.includes('- 批注：（未填写修改说明，请重点检查该处原文）'))
  assert.ok(text.includes('- 批注：这段需要在新版中补回'))
  assert.ok(!text.includes('Slide '))
})

test('formatDocumentPrompt keeps exact v0.1.0 image prompt output for single-page image reviews', () => {
  const items: Item[] = [
    {
      id: 'a',
      kind: 'box',
      x: 20,
      y: 10,
      w: 80,
      h: 25,
      page: 1,
      pageWidth: 200,
      pageHeight: 100,
      comments: [{ id: 'c1', text: '保留标题', createdAt: 1 }]
    },
    {
      id: 'b',
      kind: 'pin',
      x: 45,
      y: 2,
      page: 1,
      pageWidth: 200,
      pageHeight: 100,
      comments: []
    }
  ]
  const input: DocumentPromptInput = {
    docKind: 'image',
    renderEngine: 'native',
    filePath: '/workspace/screenshot.png',
    pageCount: 1,
    pages: [{ width: 200, height: 100 }],
    globalNote: '全局内容',
    items,
    annotatedPages: [{ page: 1, label: '', imagePath: '/tmp/test image.png' }]
  }
  const expected = `请先查看批注 PNG，按图中 #1、#2 等编号定位区域，再结合以下批注处理。坐标以原图左上角为原点。

- 原图路径：/workspace/screenshot.png
- 原图尺寸：200 × 100 px
- 批注 PNG：/tmp/test image.png

### 全局说明

全局内容

### 区域批注

1. [#1 Box] x=20, y=10, w=80, h=25 (10%–50%, 10%–35%)
   - 保留标题
2. [#2 Pin] x=45, y=2 (22.5%, 2%)
   - （未填写文字说明，请查看图示区域）`

  const actual = formatDocumentPrompt(input)
  assert.equal(actual, expected)
  assert.equal(actual, formatAnnotationPrompt({
    width: 200,
    height: 100,
    filePath: '/workspace/screenshot.png',
    annotatedImagePath: '/tmp/test image.png',
    globalNote: '全局内容',
    items
  }))
})

test('formatDocumentPrompt renders spreadsheet, html, and svg semantic targets cleanly', () => {
  const sheetPrompt = formatDocumentPrompt({
    docKind: 'spreadsheet',
    renderEngine: 'builtin',
    filePath: '/workspace/data/q4.xlsx',
    pageCount: 2,
    pages: [{ width: 900, height: 500, label: 'Revenue' }, { width: 900, height: 400, label: 'Costs' }],
    globalNote: '',
    annotatedPages: [],
    items: [
      {
        id: 's1',
        kind: 'text',
        page: 1,
        quote: '128,400',
        prefix: 'Q4',
        suffix: 'USD',
        rects: [{ x: 0.2, y: 0.3, w: 0.1, h: 0.04 }],
        semanticTarget: 'Revenue!B4:C4',
        comments: [{ id: 'c1', text: '复核汇率换算', createdAt: 1 }]
      }
    ]
  })
  assert.ok(sheetPrompt.includes('- 文档类型：电子表格（共 2 个工作表 · 渲染引擎：内置纯前端渲染）'))
  assert.ok(sheetPrompt.includes('1. [#1 文本批注 · 工作表「Revenue」]'))
  assert.ok(sheetPrompt.includes('- 目标定位：`Revenue!B4:C4`'))
  assert.ok(!sheetPrompt.includes('批注 PNG'))

  const htmlPrompt = formatDocumentPrompt({
    docKind: 'html',
    filePath: '/workspace/mock/index.html',
    pageCount: 1,
    pages: [{ width: 1024, height: 768 }],
    globalNote: '',
    annotatedPages: [{ page: 1, label: '全文', imagePath: '/tmp/index.png' }],
    items: [
      {
        id: 'h1',
        kind: 'box',
        x: 100,
        y: 80,
        w: 240,
        h: 48,
        page: 1,
        pageWidth: 1024,
        pageHeight: 768,
        semanticTarget: 'header.hero > button#cta-primary',
        extractedText: 'Get Started',
        comments: [{ id: 'c2', text: '增大左右内边距', createdAt: 2 }]
      }
    ]
  })
  assert.ok(htmlPrompt.includes('- 文档类型：HTML 网页\n'))
  assert.ok(htmlPrompt.includes('- 目标定位：`header.hero > button#cta-primary`'))
  assert.ok(htmlPrompt.includes('- 框内参考文字：`Get Started`'))
})
