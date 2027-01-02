import { buildCssSelector, sanitizeHtmlMarkup } from '../../shared/html-sanitize'
import type { Item, Size, TextAnchor, VisualAnchor, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool } from '../core/adapter'
import { renderDomElementToAnnotatedPng, thumbnail } from '../core/export'
import { decode } from '../core/hash'
import { PageOverlay } from '../core/page-overlay'
import { collectContainerTextWithOffsets, extractRangeContext, findRangeInContainer, rangeToNormRects } from '../core/selection'
import type { DocumentSource } from '../core/sync'
import { el } from '../core/ui'

const defaults = `
:host { all:initial; display:block; color:#111; background:white; font:16px system-ui,sans-serif }
.omni-html-root { display:flow-root; min-height:180px }
.omni-html-body { margin:8px }
img[data-omni-blocked-src] { min-width:48px; min-height:32px; background:#eef1f5; border-radius:4px; color:#64748b }
a[data-external-href] { color:#2563eb; cursor:pointer; text-decoration:underline }
.omni-html-body, .omni-html-body * { user-select:text !important; animation:none !important; transition:none !important }
`

// Rewrite selectors in parsed rules only. Do not change strings, URLs or declarations.
function adaptStyles(css: string) {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  function visit(rules: CSSRuleList) {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        rule.selectorText = rule.selectorText.replace(/(^|[\s>+~,(])(html|:root|body)(?![\w-])/gi,
          (_, lead, tag) => lead + (tag.toLowerCase() === 'body' ? '.omni-html-body' : ':host'))
        if (rule.style.position === 'fixed') rule.style.position = 'absolute'
      }
      if ('cssRules' in rule) visit((rule as CSSGroupingRule).cssRules)
    }
  }
  visit(sheet.cssRules)
  return Array.from(sheet.cssRules, rule => rule.cssText).join('\n')
}

type View = {
  scroll: HTMLElement; page: HTMLElement; host: HTMLElement; root: ShadowRoot
  content: HTMLElement; body: HTMLElement; overlay: PageOverlay; size: Size; css: string
}

function targetInfo(element: Element, body: HTMLElement) {
  const segments = []
  for (let node: Element | null = element; node && node !== body && segments.length < 4; node = node.parentElement) {
    const tag = node.localName
    const siblings = Array.from(node.parentElement?.children ?? []).filter(s => s.localName === tag)
    segments.push({ tag, id: node.id, classes: Array.from(node.classList),
      nthOfType: siblings.indexOf(node) + 1, siblingCount: siblings.length })
    if (node.id) break
  }
  const text = (element instanceof HTMLElement ? element.innerText : element.textContent) ||
    element.getAttribute('alt') || element.getAttribute('aria-label') || element.getAttribute('placeholder') || ''
  return { semanticTarget: buildCssSelector(segments) || 'body', extractedText: text.replace(/\s+/g, ' ').trim().slice(0, 200) }
}

function selectionRange(sel: Selection, root: ShadowRoot, body: HTMLElement) {
  const composed = sel as Selection & { getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => StaticRange[] }
  const local = root as ShadowRoot & { getSelection?: () => Selection | null }
  const inside = (range: AbstractRange) => !range.collapsed && body.contains(range.startContainer) && body.contains(range.endContainer)
  let span: StaticRange | undefined
  try {
    span = composed.getComposedRanges?.({ shadowRoots: [root] })[0]
  } catch { /* Older implementations expect variadic roots. Use the local selection below. */ }
  if (span && inside(span)) {
    const range = document.createRange()
    range.setStart(span.startContainer, span.startOffset)
    range.setEnd(span.endContainer, span.endOffset)
    return range
  }
  for (const selection of [local.getSelection?.(), sel]) {
    if (selection?.rangeCount && inside(selection.getRangeAt(0))) return selection.getRangeAt(0)
  }
  return null
}

export class HtmlAdapter implements DocumentAdapter {
  readonly docKind = 'html' as const
  readonly expectedContentKind = 'text' as const
  readonly extensions = ['.html', '.htm']
  private view?: View
  private ctx?: AdapterContext
  private observer?: ResizeObserver
  private tool: EditorTool = 'box'
  private space = false
  private scale = 1
  private pan?: { id: number; x: number; y: number }
  private selectionEvents?: AbortController
  private hits: HTMLElement[][] = []
  private query = ''
  private current = -1

  async load(source: DocumentSource, ctx: AdapterContext): Promise<DocumentMeta> {
    this.dispose()
    if (source.kind !== 'text') throw new Error('需要 HTML 文本内容')
    this.ctx = ctx
    this.tool = ctx.getTool()
    const data = sanitizeHtmlMarkup(source.text)
    const scroll = el('div', 'doc-scroll')
    scroll.style.alignItems = 'safe center'
    if (data.blockedExternalCount || data.strippedScripts) {
      const notice = el('div', '', `离线只读预览 · 已拦截 ${data.strippedScripts} 个脚本 / ${data.blockedExternalCount} 个外部资源`)
      notice.style.cssText = 'font-size:12px;opacity:.75;flex:none'
      scroll.append(notice)
    }
    const page = el('div', 'doc-page html-page')
    page.style.width = '1024px'
    const boundary = el('div')
    boundary.style.cssText = 'contain:layout paint;isolation:isolate;position:relative;z-index:0'
    const shadowHost = el('div')
    boundary.append(shadowHost)
    const root = shadowHost.attachShadow({ mode: 'open' })
    const css = [defaults, ...data.styles.map(adaptStyles)].join('\n')
    const content = el('div', 'omni-html-root')
    const body = el('div', 'omni-html-body ' + data.bodyClass)
    body.style.cssText = data.bodyStyle
    body.innerHTML = data.bodyHtml
    content.append(body)
    root.append(el('style', '', css), content)
    const host = el('div')
    page.append(boundary, host)
    scroll.append(page)
    ctx.stage.prepend(scroll)
    body.addEventListener('submit', event => event.preventDefault())
    body.addEventListener('beforeinput', event => event.preventDefault())
    body.addEventListener('click', event => {
      event.preventDefault()
      const href = (event.target as Element).closest('a[data-external-href]')?.getAttribute('data-external-href')
      const selection = window.getSelection()
      if (!href || this.space || (selection && selectionRange(selection, root, body))) return
      if (href.startsWith('#')) root.getElementById(href.slice(1))?.scrollIntoView({ block: 'center' })
      else if (/^(https?:\/\/|mailto:)/i.test(href)) {
        void orca.shell?.openExternal(href).catch(() => ctx.onToast('无法打开链接'))
      }
    })
    const size = { width: page.offsetWidth, height: Math.max(1, page.offsetHeight) }
    const overlay = new PageOverlay(1, size, host, {
      getTool: () => this.tool, getSpace: () => this.space,
      onSelect: id => ctx.onSelect(id), onHover: id => ctx.onHover(id),
      onCreateVisual: anchor => ctx.onCreateAnchor(anchor), onUpdateVisual: item => ctx.onUpdateItem(item),
      enrichVisual: anchor => this.enrichVisual(anchor)
    })
    this.view = { scroll, page, host, root, content, body, overlay, size, css }
    this.bindPan(scroll)
    this.bindShadowSelection(ctx, scroll, root, body)
    const measure = () => {
      size.height = Math.max(1, page.offsetHeight)
      overlay.setPageSize(size)
    }
    this.observer = new ResizeObserver(measure)
    this.observer.observe(page)
    await Promise.all([document.fonts.ready, ...Array.from(body.querySelectorAll('img[src]'), img =>
      (img as HTMLImageElement).decode().catch(() => undefined))])
    if (this.view?.page !== page) throw new Error('HTML 预览已关闭')
    measure()
    this.fit()
    return { docKind: 'html', renderEngine: 'native', pageCount: 1, pages: [size],
      supportsTextTool: true, supportsVisualTool: true, supportsZoom: true, supportsFind: true }
  }

  // Some Chromium versions expose a shadow text node as Selection.anchorNode.
  // The shell's stage.contains check then skips its usual selection button.
  private bindShadowSelection(ctx: AdapterContext, scroll: HTMLElement, root: ShadowRoot, body: HTMLElement) {
    const shellButton = ctx.stage.querySelector<HTMLElement>('.omni-selection-pill')
    const button = el('button', 'omni-selection-pill', '# 批注选中文字')
    button.hidden = true
    button.type = 'button'
    scroll.append(button)
    const controller = this.selectionEvents = new AbortController()
    let timer = 0
    const show = () => {
      button.hidden = true
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (this.tool !== 'text' || this.space || (shellButton && !shellButton.hidden)) return
        const sel = window.getSelection()
        const range = sel && selectionRange(sel, root, body)
        if (!range || !range.toString().trim()) return
        const rect = range.getBoundingClientRect(), stage = ctx.stage.getBoundingClientRect()
        button.style.left = Math.max(stage.left + 12, Math.min(stage.right - 128, rect.right - 58)) + 'px'
        button.style.top = (rect.bottom + 42 < stage.bottom ? rect.bottom + 8 : Math.max(stage.top + 8, rect.top - 36)) + 'px'
        button.hidden = false
      }, 20)
    }
    scroll.addEventListener('pointerup', show)
    scroll.addEventListener('keyup', show)
    document.addEventListener('selectionchange', () => { button.hidden = true }, { signal: controller.signal })
    controller.signal.addEventListener('abort', () => window.clearTimeout(timer))
    button.onpointerdown = event => { event.preventDefault(); event.stopPropagation() }
    button.onpointerup = event => event.stopPropagation()
    button.onclick = () => {
      const sel = window.getSelection()
      const anchor = sel && this.resolveSelection(sel)
      button.hidden = true
      sel?.removeAllRanges()
      if (anchor && this.tool === 'text') ctx.onCreateAnchor(anchor)
    }
  }

  private enrichVisual(anchor: VisualAnchor) {
    if (!this.view) return anchor
    const { page, root, body, size } = this.view
    const rect = page.getBoundingClientRect()
    const x = rect.left + (anchor.x + (anchor.kind === 'box' ? anchor.w / 2 : 0)) * rect.width / size.width
    const y = rect.top + (anchor.y + (anchor.kind === 'box' ? anchor.h / 2 : 0)) * rect.height / size.height
    let hit = root.elementsFromPoint(x, y).find(node => body.contains(node))
    // A box can straddle whitespace between children. Prefer an enclosed
    // control or leaf over the empty background of its layout container.
    if (anchor.kind === 'box' && (!hit || hit.children.length)) {
      const w = anchor.w * rect.width / size.width, h = anchor.h * rect.height / size.height
      let best = 0
      for (const node of Array.from((hit ?? body).querySelectorAll('button,a,input,select,textarea,[role="button"],*:not(:has(*))'))) {
        const box = node.getBoundingClientRect()
        const dx = Math.min(x + w / 2, box.right) - Math.max(x - w / 2, box.left)
        const dy = Math.min(y + h / 2, box.bottom) - Math.max(y - h / 2, box.top)
        if (dx <= 0 || dy <= 0 || getComputedStyle(node).visibility !== 'visible') continue
        const score = dx * dy / (w * h + box.width * box.height - dx * dy)
        if (score > best) { best = score; hit = node }
      }
    }
    const target = hit?.closest('button,a,input,select,textarea,[role="button"]') ?? hit ?? body
    return { ...anchor, ...targetInfo(target, body) }
  }

  resolveSelection(sel: Selection): TextAnchor | null {
    if (!this.view) return null
    const { root, body, page } = this.view
    const range = selectionRange(sel, root, body)
    if (!range) return null
    const node = range.commonAncestorContainer
    const target = node instanceof Element ? node : node.parentElement ?? body
    const context = extractRangeContext(range, body)
    const rects = rangeToNormRects(range, page)
    return context.quote && rects.length
      ? { kind: 'text', page: 1, ...context, rects, ...targetInfo(target, body) } : null
  }

  reanchorText(anchor: TextAnchor) {
    if (!this.view) return null
    const { body, page } = this.view
    let target: Element | null = null
    if (anchor.semanticTarget && anchor.semanticTarget !== 'body') {
      try { target = body.querySelector(anchor.semanticTarget) } catch { /* Fall back to quote context for obsolete selectors. */ }
    }
    const range = (target instanceof HTMLElement && findRangeInContainer(target, anchor.quote, anchor.prefix, anchor.suffix))
      || findRangeInContainer(body, anchor.quote, anchor.prefix, anchor.suffix)
    const rects = range ? rangeToNormRects(range, page) : []
    return rects.length ? { page: 1, rects } : null
  }

  private highlight(query: string) {
    if (!this.view) return
    const { body, page, overlay } = this.view
    const { fullText, nodes } = collectContainerTextWithOffsets(body)
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    let first = 0, last = 0
    for (const match of fullText.matchAll(pattern)) {
      const start = match.index!, end = start + match[0].length
      while (nodes[first].end <= start) first++
      last = Math.max(first, last)
      while (nodes[last].end < end) last++
      const range = document.createRange()
      range.setStart(nodes[first].node, start - nodes[first].start)
      range.setEnd(nodes[last].node, end - nodes[last].start)
      const group = rangeToNormRects(range, page).map(r => {
        const mark = el('div')
        mark.style.cssText = `position:absolute;pointer-events:none;background:#facc1566;left:${r.x*100}%;top:${r.y*100}%;width:${r.w*100}%;height:${r.h*100}%`
        overlay.layer.append(mark)
        return mark
      })
      if (group.length) this.hits.push(group)
    }
  }

  find(query: string, direction: 1 | -1 = 1) {
    query = query.trim()
    if (query !== this.query) {
      this.clearFind()
      this.query = query
      if (query) this.highlight(query)
    }
    const count = this.hits.length
    if (!count) return { count, current: 0 }
    this.hits[this.current]?.forEach(mark => mark.style.background = '#facc1566')
    this.current = this.current < 0 ? (direction > 0 ? 0 : count - 1) : (this.current + direction + count) % count
    this.hits[this.current].forEach(mark => mark.style.background = '#fb923ca0')
    this.hits[this.current][0].scrollIntoView({ block: 'center', inline: 'nearest' })
    return { count, current: this.current + 1 }
  }

  clearFind() {
    this.hits.forEach(group => group.forEach(mark => mark.remove()))
    this.query = ''
    this.hits = []
    this.current = -1
  }

  private bindPan(scroll: HTMLElement) {
    scroll.onpointerdown = event => {
      if (!this.space || event.button !== 0) return
      event.preventDefault()
      scroll.setPointerCapture(event.pointerId)
      this.pan = { id: event.pointerId, x: event.clientX + scroll.scrollLeft, y: event.clientY + scroll.scrollTop }
    }
    scroll.onpointermove = event => {
      if (this.pan?.id === event.pointerId) scroll.scrollTo(this.pan.x - event.clientX, this.pan.y - event.clientY)
    }
    scroll.onpointerup = scroll.onpointercancel = scroll.onlostpointercapture = () => { this.pan = undefined }
  }

  setSpacePan(active: boolean) {
    this.space = active
    if (this.view) this.view.scroll.style.cursor = active ? 'grab' : ''
    if (!active) this.cancelInteraction()
    this.view?.overlay.updateTool()
  }

  cancelInteraction() {
    const scroll = this.view?.scroll
    if (this.pan && scroll?.hasPointerCapture(this.pan.id)) scroll.releasePointerCapture(this.pan.id)
    this.pan = undefined
    this.view?.overlay.cancel()
  }

  setTool(tool: EditorTool) {
    this.tool = tool
    const button = this.view?.scroll.querySelector<HTMLElement>('.omni-selection-pill')
    if (button) button.hidden = true
    this.view?.overlay.updateTool()
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    this.view?.overlay.sync(items, selected, hovered)
  }

  revealItem(id: string) { this.view?.overlay.scrollToItem(id) }

  private setScale(value: number) {
    if (!this.view) return
    this.scale = Math.max(.1, Math.min(5, value))
    this.view.page.style.zoom = String(this.scale)
    this.view.host.style.zoom = String(1 / this.scale)
    this.view.overlay.setPageSize(this.view.size)
    this.ctx?.onZoomChange(this.scale)
  }

  zoom(factor: number) { this.setScale(this.scale * factor) }
  fit(actual = false) {
    if (this.view) this.setScale(actual ? 1 : Math.min(1, (this.view.scroll.clientWidth - 40) / this.view.size.width))
  }

  private render(view: View, items: { number: number; item: VisualItem }[], cropRect: { x: number; y: number; w: number; h: number }) {
    const { root, content, size, css } = view
    const background = getComputedStyle(root.host).backgroundColor
    return renderDomElementToAnnotatedPng(content, size, items, {
      shadowRoot: root, extraCss: css.replace(/:host\b/g, '.omni-html-root'), cropRect,
      background: background === 'rgba(0, 0, 0, 0)' ? '#fff' : background
    })
  }

  async renderThumbnail(item: VisualItem) {
    if (!this.view) return null
    const { size } = this.view
    const x = Math.max(0, item.x - 180), y = Math.max(0, item.y - 180)
    const w = Math.max(1, Math.min(size.width - x, 360 + (item.kind === 'box' ? item.w : 0)))
    const h = Math.max(1, Math.min(size.height - y, 360 + (item.kind === 'box' ? item.h : 0)))
    const png = await this.render(this.view, [], { x, y, w, h })
    const bitmap = await decode(await png.arrayBuffer(), 'png')
    try {
      const sx = bitmap.width / w, sy = bitmap.height / h
      const point = { x: (item.x - x) * sx, y: (item.y - y) * sy }
      return thumbnail(bitmap, item.kind === 'box'
        ? { ...item, ...point, w: item.w * sx, h: item.h * sy } : { ...item, ...point })
    } finally {
      if ('close' in bitmap) bitmap.close()
    }
  }

  async renderAnnotatedPagePng(page: number, items: { number: number; item: VisualItem }[]) {
    if (page !== 1 || !this.view) throw new Error('无效页码')
    const { width, height } = this.view.size
    const y = items.length ? Math.max(0, Math.min(...items.map(({ item }) => item.y)) - 108) : 0
    const bottom = items.length ? Math.min(height, Math.max(...items.map(({ item }) =>
      item.y + (item.kind === 'box' ? item.h : 0))) + 108) : height
    return this.render(this.view, items, { x: 0, y, w: width, h: Math.max(1, bottom - y) })
  }

  dispose() {
    this.clearFind()
    this.cancelInteraction()
    this.selectionEvents?.abort()
    this.observer?.disconnect()
    this.view?.overlay.dispose()
    this.view?.scroll.remove()
    this.view = undefined
    this.ctx = undefined
    this.space = false
  }
}
