import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs'
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import { unzipSync } from 'fflate'
import type { Item, RenderEngine, Size, TextAnchor, VisualAnchor, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool, FindResult } from '../core/adapter'
import { canvasToPngBlob, drawOverlaysOnCanvas } from '../core/export'
import { PageOverlay } from '../core/page-overlay'
import {
  extractRangeContext, findRangeInContainer, mergeLineRects, rangeToNormRects
} from '../core/selection'
import type { DocumentSource } from '../core/sync'
import { el } from '../core/ui'
import { pdfAssetsBase64 } from 'omni:pdf-assets'

;(globalThis as any).pdfjsWorker = pdfjsWorker

type PdfDocument = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>
type PdfTextContent = Awaited<ReturnType<PdfPage['getTextContent']>>
type PdfTextItem = PdfTextContent['items'][number] & {
  str?: string
  transform?: number[]
  width?: number
  height?: number
}
type RenderTask = ReturnType<PdfPage['render']>
type NumberedVisual = { number: number; item: VisualItem }
type FindMatch = { page: number; quote: string; prefix: string; suffix: string }

export type PdfAdapterOptions = {
  docKind?: 'pdf' | 'docx' | 'pptx'
  renderEngine?: 'native' | 'libreoffice'
  supportsEngineToggle?: boolean
  engineHint?: string
  onToggleEngine?: (next: RenderEngine) => Promise<DocumentMeta>
}

type PdfPageView = {
  page: PdfPage
  element: HTMLElement
  canvas: HTMLCanvasElement
  textLayerElement: HTMLElement
  host: HTMLElement
  overlay: PageOverlay
  size: Size
  textContent?: PdfTextContent
  renderTask?: RenderTask
  textLayer?: TextLayer
  rendered: boolean
}

let pdfAssets: Record<string, Uint8Array> | undefined

function getPdfAssets() {
  if (!pdfAssets) {
    const zipped = Uint8Array.from(atob(pdfAssetsBase64), character => character.charCodeAt(0))
    pdfAssets = unzipSync(zipped)
  }
  return pdfAssets
}

class LocalCMapReaderFactory {
  constructor(_options: { baseUrl?: string | null; isCompressed?: boolean } = {}) {}

  async fetch({ name }: { name: string }) {
    const cMapData = getPdfAssets()['cmaps/' + name + '.bcmap']
    if (!cMapData) throw new Error('缺少 PDF CMap：' + name)
    return { cMapData, isCompressed: true }
  }
}

class LocalStandardFontDataFactory {
  constructor(_options: { baseUrl?: string | null } = {}) {}

  async fetch({ filename }: { filename: string }) {
    const data = getPdfAssets()['standard_fonts/' + filename]
    if (!data) throw new Error('缺少 PDF 标准字体：' + filename)
    return data
  }
}

function isTextItem(item: PdfTextItem): item is PdfTextItem & { str: string; transform: number[] } {
  return typeof item.str === 'string' && Array.isArray(item.transform)
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value))
}

export class PdfAdapter implements DocumentAdapter {
  readonly docKind: 'pdf' | 'docx' | 'pptx'
  readonly expectedContentKind = 'bytes' as const
  readonly extensions: string[]

  private readonly options: PdfAdapterOptions
  private ctx?: AdapterContext
  private pdfDoc?: PdfDocument
  private scroll?: HTMLElement
  private pages: PdfPageView[] = []
  private observer?: IntersectionObserver
  private resizeObserver?: ResizeObserver
  private rendered = new Set<number>()
  private rendering = new Map<number, Promise<void>>()
  private scale = 1
  private tool: EditorTool = 'text'
  private space = false
  private pan?: { pointer: number; x: number; y: number }
  private currentPage = 0
  private renderVersion = 0
  private findQuery = ''
  private findMatches: FindMatch[] = []
  private currentMatch = -1
  private findMarks: HTMLElement[] = []

  constructor(options: PdfAdapterOptions = {}) {
    this.options = options
    this.docKind = options.docKind ?? 'pdf'
    this.extensions = this.docKind === 'pdf'
      ? ['.pdf']
      : this.docKind === 'docx' ? ['.docx'] : ['.pptx']
  }

  async load(source: DocumentSource, ctx: AdapterContext, _preferEngine?: RenderEngine): Promise<DocumentMeta> {
    if (source.kind !== 'bytes') throw new Error('需要二进制 PDF 内容')
    return this.loadPdfBytes(source.bytes, source.sha256, ctx)
  }

  async loadPdfBytes(pdfBytes: ArrayBuffer, _sha256: string, ctx: AdapterContext): Promise<DocumentMeta> {
    this.disposeView()
    this.destroyPdf()
    this.ctx = ctx
    this.tool = ctx.getTool()
    this.scale = 1

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes),
      isEvalSupported: false,
      useWorkerFetch: false,
      CMapReaderFactory: LocalCMapReaderFactory,
      StandardFontDataFactory: LocalStandardFontDataFactory
    })
    const pdfDoc = await loadingTask.promise
    this.pdfDoc = pdfDoc

    const pdfPages = await Promise.all(
      Array.from({ length: pdfDoc.numPages }, (_, index) => pdfDoc.getPage(index + 1))
    )
    const pageSizes = pdfPages.map(page => {
      const viewport = page.getViewport({ scale: 1 })
      return { width: viewport.width, height: viewport.height }
    })

    this.scroll = el('div', 'doc-scroll')
    this.scroll.style.alignItems = 'center'
    ctx.stage.prepend(this.scroll)
    this.pages = pdfPages.map((page, index) => {
      const size = pageSizes[index]
      const element = el('div', 'doc-page')
      element.style.width = `${size.width}px`
      element.style.height = `${size.height}px`

      const canvas = document.createElement('canvas')
      canvas.className = 'pdf-page-canvas'
      const textLayerElement = el('div', 'textLayer')
      textLayerElement.style.width = `${size.width}px`
      textLayerElement.style.height = `${size.height}px`
      const chip = el('span', 'page-chip', String(index + 1))
      const host = el('div')
      host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5'
      element.append(canvas, textLayerElement, chip, host)

      const overlay = new PageOverlay(index + 1, size, host, {
        getTool: () => this.tool,
        getSpace: () => this.space,
        onSelect: id => ctx.onSelect(id),
        onHover: id => ctx.onHover(id),
        onCreateVisual: anchor => ctx.onCreateAnchor(anchor),
        onUpdateVisual: item => ctx.onUpdateItem(item),
        enrichVisual: anchor => this.enrichVisual(index, anchor)
      })
      this.scroll!.append(element)
      return {
        page, element, canvas, textLayerElement, host, overlay, size, rendered: false
      }
    })

    this.bindPan()
    this.observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return
        const index = this.pages.findIndex(page => page.element === entry.target)
        if (index < 0) return
        this.renderPageSafely(index)
        if (index > 0) this.renderPageSafely(index - 1)
        if (index + 1 < this.pages.length) this.renderPageSafely(index + 1)
      })
    }, { root: this.scroll, rootMargin: '600px 0px' })
    this.pages.forEach(page => this.observer!.observe(page.element))
    this.scroll.onscroll = () => this.trackPage()
    this.resizeObserver = new ResizeObserver(() => this.trackPage())
    this.resizeObserver.observe(this.scroll)

    await Promise.all(this.pages.map(async page => { page.textContent = await page.page.getTextContent() }))
    this.fit()
    this.trackPage()
    if (this.pages.length) this.renderPageSafely(0)

    return {
      docKind: this.docKind,
      renderEngine: this.options.renderEngine ?? 'native',
      pageCount: this.pages.length,
      pages: pageSizes,
      defaultTool: 'text',
      supportsTextTool: true,
      supportsVisualTool: true,
      supportsZoom: true,
      supportsFind: true,
      ...(this.options.supportsEngineToggle && this.options.onToggleEngine
        ? { supportsEngineToggle: true, engineHint: this.options.engineHint }
        : {})
    }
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

  private async renderPage(index: number): Promise<void> {
    const existing = this.rendering.get(index)
    if (existing) return existing
    const view = this.pages[index]
    if (!view || view.rendered) return
    const version = this.renderVersion
    const promise = (async () => {
      if (view.renderTask) {
        view.renderTask.cancel()
        await view.renderTask.promise.catch(() => {})
        view.renderTask = undefined
      }
      if (version !== this.renderVersion) return
      const dpr = window.devicePixelRatio || 1
      const viewport = view.page.getViewport({ scale: this.scale })
      const backingViewport = view.page.getViewport({ scale: this.scale * dpr })
      view.element.style.width = `${viewport.width}px`
      view.element.style.height = `${viewport.height}px`
      view.canvas.width = Math.max(1, Math.ceil(backingViewport.width))
      view.canvas.height = Math.max(1, Math.ceil(backingViewport.height))
      view.canvas.style.width = `${viewport.width}px`
      view.canvas.style.height = `${viewport.height}px`
      view.textLayerElement.replaceChildren()
      view.textLayerElement.style.width = `${viewport.width}px`
      view.textLayerElement.style.height = `${viewport.height}px`
      view.textLayerElement.style.setProperty('--scale-factor', String(this.scale))

      const context = view.canvas.getContext('2d')
      if (!context) throw new Error('无法创建 PDF 页面画布')
      const task = view.page.render({ canvasContext: context, viewport: backingViewport })
      view.renderTask = task
      try {
        await task.promise
      } finally {
        if (view.renderTask === task) view.renderTask = undefined
      }
      if (version !== this.renderVersion) return

      const textLayer = new TextLayer({
        textContentSource: view.page.streamTextContent(),
        container: view.textLayerElement,
        viewport
      })
      view.textLayer = textLayer
      await textLayer.render()
      if (version !== this.renderVersion) {
        textLayer.cancel()
        return
      }
      view.rendered = true
      this.rendered.add(index)
      view.overlay.setPageSize(view.size)
      this.applyFindHighlights(index)
    })()
    this.rendering.set(index, promise)
    try {
      await promise
    } finally {
      if (this.rendering.get(index) === promise) this.rendering.delete(index)
    }
  }

  private renderPageSafely(index: number) {
    void this.renderPage(index).catch(error => {
      if ((error as { name?: string })?.name === 'RenderingCancelledException') return
      this.ctx?.onToast('PDF 页面渲染失败 · ' + String(error instanceof Error ? error.message : error))
    })
  }

  private rerenderVisiblePages() {
    this.renderVersion++
    this.clearFindMarks()
    for (const page of this.pages) {
      page.renderTask?.cancel()
      page.textLayer?.cancel()
      page.textLayer = undefined
      page.rendered = false
      page.textLayerElement.replaceChildren()
    }
    this.rendered.clear()
    this.rendering.clear()
    for (const index of Array.from(this.renderedIndexesInView())) this.renderPageSafely(index)
  }

  private *renderedIndexesInView() {
    if (!this.scroll) return
    const bounds = this.scroll.getBoundingClientRect()
    const expanded = {
      top: bounds.top - 600,
      bottom: bounds.bottom + 600,
      left: bounds.left,
      right: bounds.right
    }
    for (let index = 0; index < this.pages.length; index++) {
      const rect = this.pages[index].element.getBoundingClientRect()
      if (rect.bottom >= expanded.top && rect.top <= expanded.bottom &&
          rect.right >= expanded.left && rect.left <= expanded.right) {
        yield index
        if (index > 0) yield index - 1
        if (index + 1 < this.pages.length) yield index + 1
      }
    }
  }

  private trackPage() {
    if (!this.scroll || !this.pages.length) return
    const center = this.scroll.getBoundingClientRect().top + this.scroll.clientHeight / 2
    let index = this.pages.findIndex(({ element }) => element.getBoundingClientRect().bottom >= center)
    if (index < 0) index = this.pages.length - 1
    if (index + 1 !== this.currentPage) {
      this.currentPage = index + 1
      this.ctx?.onPageChange(this.currentPage, this.pages.length)
    }
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    this.pages.forEach(page => page.overlay.sync(items, selected, hovered))
  }

  setTool(tool: EditorTool) {
    this.tool = tool
    this.pages.forEach(page => {
      page.overlay.updateTool()
      const hits = page.overlay.layer.querySelector<HTMLElement>('.omni-visual-hits')
      if (hits) hits.style.pointerEvents = 'none'
    })
  }

  setSpacePan(active: boolean) {
    this.space = active
    if (this.scroll) this.scroll.style.cursor = active ? 'grab' : ''
    if (!active) this.cancelInteraction()
    this.setTool(this.tool)
  }

  cancelInteraction() {
    if (this.pan && this.scroll?.hasPointerCapture(this.pan.pointer)) {
      this.scroll.releasePointerCapture(this.pan.pointer)
    }
    this.pan = undefined
    this.pages.forEach(page => page.overlay.cancel())
  }

  revealItem(id: string) {
    const item = this.ctx?.getItems().find(candidate => candidate.id === id)
    if (!item) return
    const pageNumber = item.page ?? 1
    this.goToPage(pageNumber)
    this.pages[pageNumber - 1]?.overlay.scrollToItem(id)
  }

  resolveSelection(sel: Selection): TextAnchor | null {
    if (!sel.rangeCount || sel.isCollapsed) return null
    const range = sel.getRangeAt(0)
    const index = this.pages.findIndex(page =>
      page.element.contains(range.startContainer) && page.element.contains(range.endContainer)
    )
    if (index < 0) return null
    const page = this.pages[index]
    const context = extractRangeContext(range, page.element)
    const rects = rangeToNormRects(range, page.element)
    return context.quote && rects.length
      ? { kind: 'text', page: index + 1, ...context, rects }
      : null
  }

  reanchorText(anchor: TextAnchor) {
    const index = anchor.page - 1
    const page = this.pages[index]
    if (!page) return null
    if (page.rendered) {
      const range = findRangeInContainer(page.textLayerElement, anchor.quote, anchor.prefix, anchor.suffix)
      const rects = range ? rangeToNormRects(range, page.element) : []
      if (rects.length) return { page: index + 1, rects }
    } else {
      this.renderPageSafely(index)
    }
    const rects = this.findTextItemRects(page, anchor)
    return rects.length ? { page: index + 1, rects } : null
  }

  private findTextItemRects(page: PdfPageView, anchor: TextAnchor) {
    const items = page.textContent?.items.filter(isTextItem) ?? []
    const text = items.map(item => item.str).join('')
    const quote = anchor.quote.trim()
    if (!quote) return []
    const lowered = text.toLocaleLowerCase()
    const needle = quote.toLocaleLowerCase()
    let match = lowered.indexOf(needle)
    if (match < 0) return []
    let best = match
    let bestScore = -1
    for (let at = match; at >= 0; at = lowered.indexOf(needle, at + 1)) {
      let score = 0
      if (anchor.prefix && text.slice(Math.max(0, at - anchor.prefix.length), at).includes(anchor.prefix.slice(-12))) score += 2
      if (anchor.suffix && text.slice(at + needle.length, at + needle.length + anchor.suffix.length).includes(anchor.suffix.slice(0, 12))) score += 2
      if (score > bestScore) {
        best = at
        bestScore = score
      }
    }
    match = best

    const viewport = page.page.getViewport({ scale: 1 })
    const rects = []
    let offset = 0
    for (const item of items) {
      const start = offset
      const end = start + item.str.length
      offset = end
      if (end <= match || start >= match + needle.length) continue
      const transform = pdfjsLib.Util.transform(viewport.transform, item.transform)
      const height = Math.hypot(transform[2], transform[3]) || item.height || 10
      const left = clamp(transform[4], 0, page.size.width)
      const top = clamp(transform[5] - height, 0, page.size.height)
      const right = clamp(transform[4] + Math.abs(item.width || 0), 0, page.size.width)
      const bottom = clamp(transform[5], 0, page.size.height)
      if (right <= left || bottom <= top) continue
      rects.push({
        x: left / page.size.width,
        y: top / page.size.height,
        w: (right - left) / page.size.width,
        h: (bottom - top) / page.size.height
      })
    }
    return mergeLineRects(rects)
  }

  zoom(factor: number) {
    this.setScale(this.scale * factor)
  }

  private setScale(scale: number) {
    const next = clamp(scale, 0.1, 5)
    if (next === this.scale) return
    this.scale = next
    for (const view of this.pages) {
      const viewport = view.page.getViewport({ scale: this.scale })
      view.element.style.width = `${viewport.width}px`
      view.element.style.height = `${viewport.height}px`
      view.overlay.setPageSize(view.size)
    }
    this.ctx?.onZoomChange(this.scale)
    this.rerenderVisiblePages()
    this.trackPage()
  }

  fit(actual = false) {
    if (!this.scroll || !this.pages.length) return
    const width = Math.max(...this.pages.map(page => page.size.width))
    this.setScale(actual ? 1 : (this.scroll.clientWidth - 40) / width)
  }

  goToPage(page: number) {
    const target = this.pages[clamp(Math.trunc(page), 1, this.pages.length) - 1]
    if (!target) return
    target.element.scrollIntoView({ block: 'start', inline: 'nearest' })
    this.renderPageSafely(target.overlay.page - 1)
  }

  private collectFindMatches(query: string) {
    const matches: FindMatch[] = []
    for (let index = 0; index < this.pages.length; index++) {
      const content = this.pages[index].textContent
      if (!content) continue
      const text = content.items.filter(isTextItem).map(item => item.str).join('')
      const lowered = text.toLocaleLowerCase()
      for (let at = lowered.indexOf(query); at >= 0; at = lowered.indexOf(query, at + query.length)) {
        matches.push({
          page: index + 1,
          quote: text.slice(at, at + query.length),
          prefix: text.slice(Math.max(0, at - 32), at),
          suffix: text.slice(at + query.length, at + query.length + 32)
        })
      }
    }
    return matches
  }

  find(query: string, direction: 1 | -1 = 1): FindResult {
    const normalized = query.trim().toLocaleLowerCase()
    if (normalized !== this.findQuery) {
      this.clearFind()
      this.findQuery = normalized
      if (normalized) this.findMatches = this.collectFindMatches(normalized)
    }
    const count = this.findMatches.length
    if (!count) return { count, current: 0 }
    this.clearFindMarks()
    this.currentMatch = this.currentMatch < 0
      ? (direction > 0 ? 0 : count - 1)
      : (this.currentMatch + direction + count) % count
    const match = this.findMatches[this.currentMatch]
    this.goToPage(match.page)
    this.applyFindHighlights(match.page - 1)
    return { count, current: this.currentMatch + 1 }
  }

  private applyFindHighlights(pageIndex: number) {
    const match = this.findMatches[this.currentMatch]
    if (!match || match.page !== pageIndex + 1) return
    const page = this.pages[pageIndex]
    if (!page?.rendered) return
    const range = findRangeInContainer(page.textLayerElement, match.quote, match.prefix, match.suffix)
    if (!range) return
    for (const rect of rangeToNormRects(range, page.element)) {
      const mark = el('mark', 'omni-find-hit current')
      mark.style.cssText = `position:absolute;pointer-events:none;opacity:.62;left:${rect.x * 100}%;top:${rect.y * 100}%;width:${rect.w * 100}%;height:${rect.h * 100}%`
      page.overlay.layer.append(mark)
      this.findMarks.push(mark)
    }
    this.findMarks[0]?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }

  private clearFindMarks() {
    this.findMarks.forEach(mark => mark.remove())
    this.findMarks = []
  }

  clearFind() {
    this.clearFindMarks()
    this.findQuery = ''
    this.findMatches = []
    this.currentMatch = -1
  }

  private enrichVisual(index: number, anchor: VisualAnchor): VisualAnchor {
    const page = this.pages[index]
    const content = page?.textContent
    if (!page || !content) return anchor
    const viewport = page.page.getViewport({ scale: 1 })
    const area = anchor.kind === 'pin'
      ? { left: anchor.x - 12, top: anchor.y - 12, right: anchor.x + 12, bottom: anchor.y + 12 }
      : { left: anchor.x, top: anchor.y, right: anchor.x + anchor.w, bottom: anchor.y + anchor.h }
    const snippets: string[] = []
    for (const raw of content.items) {
      const item = raw as PdfTextItem
      if (!isTextItem(item) || !item.str.trim()) continue
      const transform = pdfjsLib.Util.transform(viewport.transform, item.transform)
      const height = Math.hypot(transform[2], transform[3]) || item.height || 10
      const left = transform[4]
      const top = transform[5] - height
      const right = left + (item.width || 0)
      const bottom = top + height
      if (right > area.left && left < area.right && bottom > area.top && top < area.bottom) {
        snippets.push(item.str)
      }
    }
    const extractedText = snippets.join(' ').replace(/\s+/g, ' ').trim().slice(0, 140)
    return extractedText ? { ...anchor, extractedText } : anchor
  }

  async renderThumbnail(item: VisualItem): Promise<HTMLCanvasElement | null> {
    const pageIndex = (item.page ?? 1) - 1
    const page = this.pages[pageIndex]
    if (!page) return null
    this.renderPageSafely(pageIndex)
    await this.rendering.get(pageIndex)
    const source = page.canvas
    if (!page.rendered || !source.width || !source.height) return null

    const pad = item.kind === 'box' ? Math.max(8, Math.min(item.w, item.h) * .1) : 36
    const x = clamp(item.x - pad, 0, page.size.width)
    const y = clamp(item.y - pad, 0, page.size.height)
    const width = Math.max(1, Math.min(page.size.width - x, item.kind === 'box' ? item.w + pad * 2 : pad * 2))
    const height = Math.max(1, Math.min(page.size.height - y, item.kind === 'box' ? item.h + pad * 2 : pad * 2))
    const factor = Math.min(560 / width, 156 / height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * factor))
    canvas.height = Math.max(1, Math.round(height * factor))
    const context = canvas.getContext('2d')!
    const sx = source.width / page.size.width
    const sy = source.height / page.size.height
    context.drawImage(
      source,
      x * sx, y * sy, width * sx, height * sy,
      0, 0, canvas.width, canvas.height
    )
    context.strokeStyle = '#ffbd32'
    context.lineWidth = 2
    const markerX = (item.x - x) * factor
    const markerY = (item.y - y) * factor
    if (item.kind === 'box') {
      context.strokeRect(markerX, markerY, item.w * factor, item.h * factor)
    } else {
      context.beginPath()
      context.arc(markerX, markerY, 5, 0, Math.PI * 2)
      context.moveTo(markerX - 10, markerY)
      context.lineTo(markerX + 10, markerY)
      context.moveTo(markerX, markerY - 10)
      context.lineTo(markerX, markerY + 10)
      context.stroke()
    }
    return canvas
  }

  async renderAnnotatedPagePng(pageNumber: number, items: NumberedVisual[]): Promise<Blob> {
    const page = this.pages[pageNumber - 1]
    if (!page) throw new Error('无效页码')
    const longest = Math.max(page.size.width, page.size.height)
    const targetLongEdge = Math.min(2400, Math.max(1600, longest * 2))
    const scale = Math.min(targetLongEdge / longest, 4096 / longest)
    const viewport = page.page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(viewport.width))
    canvas.height = Math.max(1, Math.ceil(viewport.height))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建 PDF 导出画布')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const task = page.page.render({ canvasContext: context, viewport })
    await task.promise
    drawOverlaysOnCanvas(canvas, page.size, items)
    return canvasToPngBlob(canvas)
  }

  async toggleEngine(nextEngine: RenderEngine): Promise<DocumentMeta> {
    if (!this.options.onToggleEngine) throw new Error('无法切换 PDF 渲染引擎')
    return this.options.onToggleEngine(nextEngine)
  }

  private disposeView() {
    this.clearFind()
    this.renderVersion++
    this.observer?.disconnect()
    this.observer = undefined
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    this.pages.forEach(page => {
      page.renderTask?.cancel()
      page.textLayer?.cancel()
      page.overlay.dispose()
    })
    this.pages = []
    this.rendered.clear()
    this.rendering.clear()
    this.scroll?.remove()
    this.scroll = undefined
    this.pan = undefined
    this.currentPage = 0
  }

  private destroyPdf() {
    const pdfDoc = this.pdfDoc
    this.pdfDoc = undefined
    if (!pdfDoc) return
    const onToast = this.ctx?.onToast
    void pdfDoc.destroy().catch(error => {
      onToast?.('PDF 文档释放失败 · ' + String(error instanceof Error ? error.message : error))
    })
  }

  dispose() {
    this.disposeView()
    this.destroyPdf()
    this.ctx = undefined
  }
}
