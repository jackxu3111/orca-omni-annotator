import MarkdownIt from 'markdown-it'
import type { Item, SourceRange, TextAnchor, VisualAnchor, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool, FindResult } from '../core/adapter'
import {
  collectContainerTextWithOffsets, extractRangeContext, findRangeInContainer, rangeToNormRects
} from '../core/selection'
import type { DocumentSource } from '../core/sync'
import { renderDomElementToAnnotatedPng } from '../core/export'
import { PageOverlay } from '../core/page-overlay'
import { el } from '../core/ui'

const blockTokens = new Set([
  'paragraph_open', 'heading_open', 'list_item_open', 'blockquote_open',
  'table_open', 'fence', 'code_block', 'hr'
])

type PageState = {
  element: HTMLElement
  host: HTMLElement
  overlay: PageOverlay
  size: { width: number; height: number }
}

type FindHit = { marks: HTMLElement[] }

function nodeElement(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
}

function closestWithData(node: Node, attribute: string, root: HTMLElement): Element | null {
  for (let element = nodeElement(node); element && element !== root; element = element.parentElement) {
    if (element.hasAttribute(attribute)) return element
  }
  return null
}

function sourceLine(element: Element | null, attribute: 'data-line-start' | 'data-line-end') {
  const value = element?.getAttribute(attribute)
  const line = value ? Number(value) : NaN
  return Number.isInteger(line) && line > 0 ? line : undefined
}

function textRangeSource(
  range: Range,
  page: HTMLElement,
  sourceText: string
): SourceRange | undefined {
  const startBlock = closestWithData(range.startContainer, 'data-line-start', page)
  const endBlock = closestWithData(range.endContainer, 'data-line-end', page)
  let startLine = sourceLine(startBlock, 'data-line-start')
  let endLine = sourceLine(endBlock, 'data-line-end')
  if (!startLine) startLine = sourceLine(endBlock, 'data-line-start')
  if (!endLine) endLine = sourceLine(startBlock, 'data-line-end')
  if (!startLine && !endLine) return undefined

  if (startBlock && startBlock === endBlock && startBlock.localName === 'p' && startLine && endLine) {
    const selected = range.toString()
    const sourceLines = sourceText.split('\n').slice(startLine - 1, endLine)
    const sourceBlock = sourceLines.join('\n')
    const matchAt = selected ? sourceBlock.indexOf(selected) : -1
    if (matchAt >= 0) {
      const startOffset = sourceBlock.slice(0, matchAt).split('\n').length - 1
      const endOffset = sourceBlock.slice(0, matchAt + selected.length).split('\n').length - 1
      startLine += startOffset
      endLine = Math.min(endLine, startLine - startOffset + endOffset)
    }
  }

  const heading = closestWithData(range.startContainer, 'data-heading', page)?.getAttribute('data-heading')
    || closestWithData(range.endContainer, 'data-heading', page)?.getAttribute('data-heading')
  return {
    startLine: startLine ?? endLine!,
    endLine: endLine ?? startLine!,
    ...(heading ? { heading } : {})
  }
}

function addTokenMetadata(md: MarkdownIt) {
  md.core.ruler.push('omni-source-metadata', state => {
    let activeHeading = ''
    for (let index = 0; index < state.tokens.length; index++) {
      const token = state.tokens[index]
      if (token.type === 'heading_open') {
        activeHeading = state.tokens[index + 1]?.type === 'inline'
          ? state.tokens[index + 1].content.trim()
          : ''
      }
      if (!blockTokens.has(token.type)) continue
      if (token.map) {
        token.attrSet('data-line-start', String(token.map[0] + 1))
        token.attrSet('data-line-end', String(token.map[1]))
      }
      if (activeHeading) token.attrSet('data-heading', activeHeading)
    }
  })

  const defaultFence = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const attrs = token.attrs || []
    const metadata = attrs
      .filter(([name]) => name.startsWith('data-'))
      .map(([name, value]) => ` ${name}="${md.utils.escapeHtml(value)}"`)
      .join('')
    token.attrs = attrs.filter(([name]) => !name.startsWith('data-'))
    const rendered = defaultFence?.(tokens, index, options, env, self) ?? ''
    token.attrs = attrs
    return metadata ? rendered.replace('<pre', `<pre${metadata}`) : rendered
  }
}

export class MarkdownAdapter implements DocumentAdapter {
  readonly docKind = 'markdown' as const
  readonly expectedContentKind = 'text' as const
  readonly extensions = ['.md', '.markdown', '.mdx']

  private readonly md = new MarkdownIt({ html: false, linkify: false, breaks: false })
  private ctx?: AdapterContext
  private sourceText = ''
  private scroll?: HTMLElement
  private page?: HTMLElement
  private article?: HTMLElement
  private state?: PageState
  private resizeObserver?: ResizeObserver
  private scale = 1
  private tool: EditorTool = 'text'
  private space = false
  private pan?: { pointer: number; x: number; y: number }
  private query = ''
  private hits: FindHit[] = []
  private currentHit = -1

  constructor() {
    addTokenMetadata(this.md)
    const defaultLink = this.md.renderer.rules.link_open
    this.md.renderer.rules.link_open = (tokens, index, options, env, self) => {
      const token = tokens[index]
      const href = token.attrGet('href') || ''
      if (!/^https?:|^mailto:/i.test(href)) return defaultLink?.(tokens, index, options, env, self) ?? self.renderToken(tokens, index, options)
      token.attrs = (token.attrs || []).filter(([name]) => name !== 'href')
      token.attrSet('data-external-href', href)
      token.attrSet('role', 'link')
      token.attrSet('tabindex', '0')
      return self.renderToken(tokens, index, options)
    }
  }

  async load(source: DocumentSource, ctx: AdapterContext): Promise<DocumentMeta> {
    if (source.kind !== 'text') throw new Error('需要文本 Markdown 内容')
    this.disposeView()
    this.ctx = ctx
    this.sourceText = source.text
    this.tool = ctx.getTool()
    this.scale = 1

    this.scroll = el('div', 'doc-scroll')
    this.scroll.style.alignItems = 'center'
    this.page = el('div', 'doc-page md-page')
    this.article = el('article', 'md-article')
    this.article.innerHTML = this.md.render(source.text)
    this.page.append(this.article)
    this.scroll.append(this.page)
    ctx.stage.prepend(this.scroll)
    this.bindExternalLinks()
    await document.fonts.ready

    const size = { width: this.page.offsetWidth, height: this.page.offsetHeight }
    if (!size.width || !size.height) throw new Error('无法获取 Markdown 页面尺寸')
    const host = el('div')
    host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5'
    this.page.append(host)
    const overlay = new PageOverlay(1, size, host, {
      getTool: () => this.tool,
      getSpace: () => this.space,
      onSelect: id => ctx.onSelect(id),
      onHover: id => ctx.onHover(id),
      onCreateVisual: anchor => ctx.onCreateAnchor(anchor),
      onUpdateVisual: item => ctx.onUpdateItem(item),
      enrichVisual: anchor => this.enrichVisual(anchor)
    })
    this.state = { element: this.page, host, overlay, size }
    this.resizeObserver = new ResizeObserver(() => this.updateSize())
    this.resizeObserver.observe(this.page)
    this.resizeObserver.observe(this.scroll)
    this.bindPan()
    this.fit()
    this.updateSize()

    return {
      docKind: 'markdown',
      renderEngine: 'native',
      pageCount: 1,
      pages: [this.state.size],
      defaultTool: 'text',
      supportsTextTool: true,
      supportsVisualTool: true,
      supportsZoom: true,
      supportsFind: true
    }
  }

  private bindExternalLinks() {
    const article = this.article!
    const open = (anchor: HTMLAnchorElement) => {
      const href = anchor.dataset.externalHref
      if (!href) return
      void orca.shell?.openExternal(href).catch(error => {
        this.ctx?.onToast('无法打开链接 · ' + String(error instanceof Error ? error.message : error))
      })
    }
    article.addEventListener('click', event => {
      const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-external-href]')
      if (!anchor) return
      event.preventDefault()
      open(anchor)
    })
    article.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key !== 'Enter') return
      const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-external-href]')
      if (anchor) open(anchor)
    })
  }

  private bindPan() {
    const scroll = this.scroll!
    scroll.onpointerdown = event => {
      if (!this.space || event.button !== 0) return
      event.preventDefault()
      scroll.setPointerCapture(event.pointerId)
      this.pan = {
        pointer: event.pointerId,
        x: event.clientX + scroll.scrollLeft,
        y: event.clientY + scroll.scrollTop
      }
    }
    scroll.onpointermove = event => {
      if (this.pan?.pointer === event.pointerId) {
        scroll.scrollTo(this.pan.x - event.clientX, this.pan.y - event.clientY)
      }
    }
    scroll.onpointerup = scroll.onpointercancel = scroll.onlostpointercapture = () => {
      this.pan = undefined
    }
  }

  private updateSize() {
    if (!this.state || !this.page) return
    const width = this.page.offsetWidth
    const height = this.page.offsetHeight
    if (!width || !height) return
    this.state.size = { width, height }
    this.state.overlay.setPageSize(this.state.size)
  }

  private enrichVisual(anchor: VisualAnchor): VisualAnchor {
    if (!this.page || !this.state) return anchor
    const pageRect = this.page.getBoundingClientRect()
    const sx = pageRect.width / Math.max(1, this.state.size.width)
    const sy = pageRect.height / Math.max(1, this.state.size.height)
    const left = pageRect.left + anchor.x * sx
    const top = pageRect.top + (anchor.kind === 'pin' ? anchor.y - 10 : anchor.y) * sy
    const right = left + (anchor.kind === 'pin' ? 20 : anchor.w) * sx
    const bottom = pageRect.top + (anchor.kind === 'pin' ? anchor.y + 10 : anchor.y + anchor.h) * sy
    const blocks = Array.from(this.page.querySelectorAll<HTMLElement>('[data-line-start]')).filter(block => {
      const rect = block.getBoundingClientRect()
      return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top
    })
    if (!blocks.length) return anchor
    const starts = blocks.map(block => sourceLine(block, 'data-line-start')).filter((n): n is number => n !== undefined)
    const ends = blocks.map(block => sourceLine(block, 'data-line-end')).filter((n): n is number => n !== undefined)
    const heading = blocks.map(block => block.closest('[data-heading]')?.getAttribute('data-heading')).find(Boolean)
    const extractedText = blocks.map(block => block.innerText).join(' ').replace(/\s+/g, ' ').trim().slice(0, 140)
    const sourceRange = starts.length && ends.length
      ? { startLine: Math.min(...starts), endLine: Math.max(...ends), ...(heading ? { heading } : {}) }
      : undefined
    return {
      ...anchor,
      ...(sourceRange ? { sourceRange } : {}),
      ...(extractedText ? { extractedText } : {})
    }
  }

  private sourceForRange(range: Range) {
    return this.page ? textRangeSource(range, this.page, this.sourceText) : undefined
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    this.state?.overlay.sync(items, selected, hovered)
  }

  setTool(tool: EditorTool) {
    this.tool = tool
    this.state?.overlay.updateTool()
    if (this.state) {
      const hits = this.state.overlay.layer.querySelector<HTMLElement>('.omni-visual-hits')
      if (hits) hits.style.pointerEvents = 'none'
    }
  }

  setSpacePan(active: boolean) {
    this.space = active
    if (this.scroll) this.scroll.style.cursor = active ? 'grab' : ''
    if (!active) this.cancelInteraction()
    this.state?.overlay.updateTool()
  }

  cancelInteraction() {
    if (this.pan && this.scroll?.hasPointerCapture(this.pan.pointer)) {
      this.scroll.releasePointerCapture(this.pan.pointer)
    }
    this.pan = undefined
    this.state?.overlay.cancel()
  }

  revealItem(id: string) {
    if (this.state?.overlay.scrollToItem(id)) return
    const item = this.ctx?.getItems().find(candidate => candidate.id === id)
    if (!item || item.kind !== 'text' || !item.rects[0] || !this.page) return
    const rect = item.rects[0]
    const target = el('div')
    target.style.cssText = `position:absolute;left:${rect.x * 100}%;top:${rect.y * 100}%;width:${rect.w * 100}%;height:${rect.h * 100}%;pointer-events:none`
    this.page.append(target)
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    target.remove()
  }

  resolveSelection(sel: Selection): TextAnchor | null {
    if (!this.page || !sel.rangeCount || sel.isCollapsed) return null
    const range = sel.getRangeAt(0)
    if (!this.page.contains(range.startContainer) || !this.page.contains(range.endContainer)) return null
    const context = extractRangeContext(range, this.page)
    const rects = rangeToNormRects(range, this.page)
    return context.quote && rects.length
      ? { kind: 'text', page: 1, ...context, rects, sourceRange: this.sourceForRange(range) }
      : null
  }

  reanchorText(anchor: TextAnchor) {
    if (!this.page) return null
    const range = findRangeInContainer(this.page, anchor.quote, anchor.prefix, anchor.suffix)
    if (!range) return null
    const rects = rangeToNormRects(range, this.page)
    return rects.length ? { page: 1, rects, sourceRange: this.sourceForRange(range) } : null
  }

  zoom(factor: number) {
    this.setScale(this.scale * factor)
  }

  private setScale(scale: number) {
    this.scale = Math.max(0.1, Math.min(5, scale))
    if (this.page && this.state) {
      this.page.style.zoom = String(this.scale)
      this.state.host.style.zoom = String(1 / this.scale)
      this.state.overlay.setPageSize(this.state.size)
    }
    this.ctx?.onZoomChange(this.scale)
  }

  fit(actual = false) {
    if (!this.scroll || !this.state) return
    const scale = actual ? 1 : Math.min(1, (this.scroll.clientWidth - 40) / this.state.size.width)
    this.setScale(scale)
  }

  private unwrapFindMarks() {
    this.hits.forEach(hit => hit.marks.forEach(mark => {
      if (mark.parentNode) mark.replaceWith(...Array.from(mark.childNodes))
    }))
    this.hits = []
    this.currentHit = -1
    this.article?.normalize()
  }

  private highlight(query: string) {
    if (!this.article) return
    const { fullText, nodes } = collectContainerTextWithOffsets(this.article)
    const lowerText = fullText.toLocaleLowerCase()
    const matches: number[] = []
    for (let index = lowerText.indexOf(query); index >= 0; index = lowerText.indexOf(query, index + query.length)) {
      matches.push(index)
    }
    for (const index of matches.reverse()) {
      const end = index + query.length
      const spans = nodes
        .filter(node => node.start < end && node.end > index)
        .map(node => ({
          node: node.node,
          start: Math.max(0, index - node.start),
          end: Math.min(node.end, end) - node.start,
          order: node.start
        }))
        .sort((a, b) => b.order - a.order)
      const marks: HTMLElement[] = []
      for (const span of spans) {
        if (span.end <= span.start || !span.node.parentNode) continue
        const range = document.createRange()
        range.setStart(span.node, span.start)
        range.setEnd(span.node, span.end)
        const mark = el('mark', 'omni-find-hit')
        mark.append(range.extractContents())
        range.insertNode(mark)
        marks.unshift(mark)
      }
      if (marks.length) this.hits.push({ marks })
    }
    this.hits.reverse()
  }

  find(query: string, direction: 1 | -1 = 1): FindResult {
    const normalized = query.trim().toLocaleLowerCase()
    if (normalized !== this.query) {
      this.clearFind()
      this.query = normalized
      if (normalized) this.highlight(normalized)
    }
    const count = this.hits.length
    if (!count) return { count, current: 0 }
    this.hits[this.currentHit]?.marks.forEach(mark => mark.classList.remove('current'))
    this.currentHit = this.currentHit < 0
      ? (direction > 0 ? 0 : count - 1)
      : (this.currentHit + direction + count) % count
    const marks = this.hits[this.currentHit].marks
    marks.forEach(mark => mark.classList.add('current'))
    marks[0]?.scrollIntoView({ block: 'center', inline: 'nearest' })
    return { count, current: this.currentHit + 1 }
  }

  clearFind() {
    this.unwrapFindMarks()
    this.query = ''
  }

  renderThumbnail(item: VisualItem): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.width = 560
    canvas.height = 156
    const ctx = canvas.getContext('2d')!
    const background = this.page ? getComputedStyle(this.page).backgroundColor : '#fff'
    ctx.fillStyle = background
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = '#d1d5db'
    ctx.lineWidth = 1
    ctx.strokeRect(.5, .5, canvas.width - 1, canvas.height - 1)
    ctx.fillStyle = '#334155'
    ctx.font = '12px system-ui, sans-serif'
    const text = (item.extractedText || 'Markdown annotation').replace(/\s+/g, ' ').trim().slice(0, 140)
    const words = text.split(' ')
    let line = '', y = 33
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width > 490 && line) {
        ctx.fillText(line, 22, y)
        line = word
        y += 20
        if (y > 113) break
      } else line = next
    }
    if (line && y <= 113) ctx.fillText(line, 22, y)
    ctx.strokeStyle = '#ffbd32'
    ctx.lineWidth = 2
    ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28)
    if (item.kind === 'box') {
      ctx.strokeStyle = 'rgba(255,189,50,.75)'
      ctx.lineWidth = 3
      ctx.strokeRect(24, 126, Math.max(18, canvas.width - 48), 8)
    } else {
      ctx.fillStyle = '#ffbd32'
      ctx.beginPath()
      ctx.arc(28, 132, 5, 0, Math.PI * 2)
      ctx.fill()
    }
    return canvas
  }

  async renderAnnotatedPagePng(page: number, items: { number: number; item: VisualItem }[]): Promise<Blob> {
    if (page !== 1 || !this.page || !this.state) throw new Error('无效页码')
    const size = this.state.size
    let top = size.height, bottom = 0
    for (const { item } of items) {
      const pad = item.kind === 'pin' ? 12 : 0
      top = Math.min(top, item.y - pad)
      bottom = Math.max(bottom, item.y + (item.kind === 'box' ? item.h : 0) + pad)
    }
    if (!items.length) {
      top = 0
      bottom = size.height
    } else {
      top = Math.max(0, top - 96)
      bottom = Math.min(size.height, bottom + 96)
    }
    const background = getComputedStyle(this.page).backgroundColor || '#fff'
    return renderDomElementToAnnotatedPng(this.page, size, items, {
      cropRect: { x: 0, y: top, w: size.width, h: Math.max(1, bottom - top) },
      background
    })
  }

  private disposeView() {
    this.clearFind()
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    this.state?.overlay.dispose()
    this.scroll?.remove()
    this.state = undefined
    this.page = undefined
    this.article = undefined
    this.scroll = undefined
    this.pan = undefined
  }

  dispose() {
    this.disposeView()
    this.ctx = undefined
    this.sourceText = ''
  }
}
