import type {
  AnnotationPromptInput,
  DocKind,
  DocumentPromptInput,
  Geometry,
  Item,
  RenderEngine,
  Size,
  SourceRange
} from './types'

const percent = (n: number, total: number) => total > 0 ? Number((n * 100 / total).toFixed(2)) + '%' : '0%'

export function coordinates(shape: Geometry, size: Size): string {
  const { x, y } = shape
  const px = percent(x, size.width), py = percent(y, size.height)
  if (shape.kind === 'pin') return `x=${x}, y=${y} (${px}, ${py})`
  const { w, h } = shape
  return `x=${x}, y=${y}, w=${w}, h=${h} (${px}–${percent(x + w, size.width)}, ${py}–${percent(y + h, size.height)})`
}

export function formatAnnotationPrompt(input: AnnotationPromptInput) {
  const lines = [
    '请先查看批注 PNG，按图中 #1、#2 等编号定位区域，再结合以下批注处理。坐标以原图左上角为原点。',
    '',
    ...(input.filePath ? ['- 原图路径：' + input.filePath] : []),
    `- 原图尺寸：${input.width} × ${input.height} px`,
    '- 批注 PNG：' + input.annotatedImagePath
  ]
  if (input.globalNote.trim()) lines.push('', '### 全局说明', '', input.globalNote.trim())
  lines.push('', '### 区域批注', '')
  if (!input.items.length) lines.push('无区域批注。')
  input.items.forEach((item, i) => {
    if (item.kind === 'text') return
    const n = i + 1
    lines.push(`${n}. [#${n} ${item.kind === 'box' ? 'Box' : 'Pin'}] ${coordinates(item, input)}`)
    const indent = ' '.repeat(String(n).length + 2)
    const comments = item.comments.length ? item.comments.map(c => c.text) : ['（未填写文字说明，请查看图示区域）']
    for (const comment of comments) lines.push(indent + '- ' + comment.replace(/\n/g, '\n' + indent + '  '))
  })
  return lines.join('\n')
}

const docLabels: Record<DocKind, string> = {
  image: '图片',
  svg: 'SVG 矢量图',
  markdown: 'Markdown',
  pdf: 'PDF',
  docx: 'Word (.docx)',
  pptx: 'PowerPoint (.pptx)',
  spreadsheet: '电子表格',
  html: 'HTML 网页'
}

const engineLabels: Record<RenderEngine, string> = {
  native: '原生画布',
  builtin: '内置纯前端渲染'
}

export function formatPageLabel(docKind: DocKind, page: number, pageLabel?: string): string {
  if (docKind === 'pptx') return pageLabel?.trim() || `Slide ${page}`
  if (docKind === 'spreadsheet') return pageLabel?.trim() ? `工作表「${pageLabel.trim()}」` : `工作表 ${page}`
  if (docKind === 'markdown' || docKind === 'image' || docKind === 'svg' || docKind === 'html') return ''
  return `第 ${page} 页`
}

function formatSourceRange(range?: SourceRange): string {
  if (!range) return ''
  const linePart = range.startLine === range.endLine
    ? `第 ${range.startLine} 行`
    : `第 ${range.startLine}–${range.endLine} 行`
  return range.heading ? `${linePart} · 章节「${range.heading}」` : linePart
}

function formatItemHeading(item: Item, index: number, input: DocumentPromptInput): string {
  const n = index + 1
  const page = item.page ?? 1
  const pageLabel = formatPageLabel(input.docKind, page, input.pages[page - 1]?.label)
  const srcLabel = formatSourceRange(item.sourceRange)
  const orphanTag = item.orphaned ? ' · 原文/版面已变动' : ''

  if (item.kind === 'text') {
    const loc = [pageLabel, srcLabel].filter(Boolean).join(' · ')
    return `${n}. [#${n} 文本批注${loc ? ' · ' + loc : ''}${orphanTag}]`
  }

  const pageSize = input.pages[page - 1] ?? {
    width: item.pageWidth || 1,
    height: item.pageHeight || 1
  }
  const kindLabel = item.kind === 'box' ? 'Box' : 'Pin'
  const coords = coordinates(item, pageSize)
  const loc = [pageLabel, srcLabel].filter(Boolean).join(' · ')
  const hasPng = input.annotatedPages.some(p => p.page === page)
  const singlePageKind = input.docKind === 'image' || input.docKind === 'markdown' || input.docKind === 'svg' || input.docKind === 'html'
  const pngHint = hasPng && !singlePageKind ? ` · 标注图：${pageLabel || '第 ' + page + ' 页'} PNG` : ''
  return `${n}. [#${n} ${kindLabel}${loc ? ' · ' + loc : ''}${orphanTag}] ${coords}${pngHint}`
}

export function formatDocumentPrompt(input: DocumentPromptInput): string {
  if (input.docKind === 'image' && input.annotatedPages.length === 1 && input.pages[0]) {
    return formatAnnotationPrompt({
      width: input.pages[0].width,
      height: input.pages[0].height,
      filePath: input.filePath,
      annotatedImagePath: input.annotatedPages[0].imagePath,
      globalNote: input.globalNote,
      items: input.items
    })
  }

  const hasVisualPng = input.annotatedPages.length > 0
  const intro = hasVisualPng
    ? '请结合以下文档批注修改原文件。含视觉标记的页面已导出带 #N 编号的标注 PNG，请先查看对应 PNG 定位区域，再按批注处理。'
    : '请根据以下针对文档的审阅批注修改原文件。'

  const meta: string[] = []
  if (input.filePath) meta.push('- 原文件路径：' + input.filePath)
  else if (input.fileName) meta.push('- 文件名：' + input.fileName)

  const engineNote = (input.docKind === 'docx' || input.docKind === 'pptx' || input.docKind === 'spreadsheet') && input.renderEngine
    ? ` · 渲染引擎：${engineLabels[input.renderEngine]}`
    : ''
  const countNote = (input.docKind === 'image' || input.docKind === 'svg') && input.pages[0]
    ? `${input.pages[0].width} × ${input.pages[0].height} px`
    : input.docKind === 'markdown' || input.docKind === 'html'
      ? ''
      : input.docKind === 'spreadsheet'
        ? `共 ${input.pageCount} 个工作表`
        : `共 ${input.pageCount} 页`
  const detailParts = [countNote, engineNote.replace(/^ · /, '')].filter(Boolean).join(' · ')
  meta.push(`- 文档类型：${docLabels[input.docKind]}${detailParts ? `（${detailParts}）` : ''}`)

  if (input.annotatedPages.length === 1) {
    meta.push(`- 批注 PNG：${input.annotatedPages[0].imagePath}`)
  } else if (input.annotatedPages.length > 1) {
    meta.push('- 标注页 PNG：')
    for (const ref of input.annotatedPages) {
      meta.push(`  - ${ref.label}：${ref.imagePath}`)
    }
  }

  const lines = [intro, '', ...meta]
  if (input.globalNote.trim()) lines.push('', '### 全局说明', '', input.globalNote.trim())
  lines.push('', '### 批注列表', '')
  if (!input.items.length) lines.push('无具体位置批注。')

  input.items.forEach((item, i) => {
    lines.push(formatItemHeading(item, i, input))
    const indent = ' '.repeat(String(i + 1).length + 2)
    if (item.semanticTarget?.trim()) {
      lines.push(`${indent}- 目标定位：\`${item.semanticTarget.trim().replace(/\n+/g, ' ')}\``)
    }
    if (item.kind === 'text') {
      const ctx = [item.prefix ? '…' + item.prefix.slice(-16) : '', item.quote, item.suffix ? item.suffix.slice(0, 16) + '…' : '']
        .filter(Boolean).join('')
      lines.push(`${indent}- 选中原文：\`${item.quote.replace(/\n+/g, ' ')}\``)
      if (ctx !== item.quote) {
        lines.push(`${indent}- 上下文：\`${ctx.replace(/\n+/g, ' ')}\``)
      }
    } else if (item.extractedText?.trim()) {
      lines.push(`${indent}- 框内参考文字：\`${item.extractedText.trim().replace(/\n+/g, ' ')}\``)
    }
    const comments = item.comments.length
      ? item.comments.map(c => c.text)
      : [item.kind === 'text' ? '（未填写修改说明，请重点检查该处原文）' : '（未填写文字说明，请查看图示区域）']
    for (const comment of comments) {
      lines.push(indent + '- 批注：' + comment.replace(/\n/g, '\n' + indent + '  '))
    }
  })
  return lines.join('\n')
}
