import type { OfficeDetectResult } from '../../shared/protocol'
import type { Item, RenderEngine, Size, TextAnchor, VisualAnchor, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool } from '../core/adapter'
import { renderDomElementToAnnotatedPng, thumbnail, uploadBinary } from '../core/export'
import { decode } from '../core/hash'
import { PageOverlay } from '../core/page-overlay'
import {
  collectContainerTextWithOffsets, extractRangeContext, findRangeInContainer, rangeToNormRects
} from '../core/selection'
import type { DocumentSource } from '../core/sync'
import { el } from '../core/ui'
import { ArchiveRejectedError } from './ooxml-zip'
import { PdfAdapter } from './pdf'

export type OfficeKind = 'pptx' | 'docx'
export type BuiltinRenderResult = {
  elements: HTMLElement[]
  dispose?: () => void
  afterMount?: () => Promise<void> | void
  extraExportCss?: string
}

type OfficeLoad = { source: DocumentSource; ctx: AdapterContext; detection: Promise<OfficeDetectResult> }
type OfficeView = Omit<DocumentAdapter, 'load' | 'docKind' | 'expectedContentKind' | 'extensions'>
type NumberedVisual = { number: number; item: VisualItem }

async function readPdfChunk(jobId: string, index: number) {
  for (let retry = 0; ; retry++) {
    try {
      return await orca.plugin.request('office.readChunk', { jobId, index })
    } catch (error) {
      const failure = error as { code?: string; retryAfterMs?: number }
      if (failure?.code !== 'rate_limited' || retry >= 4) throw error
      await new Promise(resolve => setTimeout(resolve, failure.retryAfterMs || 1000))
    }
  }
}

async function convert({ source, ctx }: OfficeLoad, fileType: OfficeKind) {
  const sourcePath = ctx.getFilePath()
  const location = sourcePath ? { sourcePath } : {
    uploadId: await uploadBinary(source.bytes, ctx.getFileName() || 'document.' + fileType)
  }
  const { jobId, byteLength, chunkCount } = await orca.plugin.request('office.convertToPdf', {
    sha256: source.sha256, fileType, ...location
  })
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength > 100 * 1024 * 1024) {
    throw new Error('转换后的 PDF 体积无效或超过 100 MiB 上限')
  }
  const pdf = new Uint8Array(byteLength)
  let offset = 0
  for (let index = 0; index < chunkCount; index++) {
    const { data } = await readPdfChunk(jobId, index)
    const raw = atob(data)
    if (offset + raw.length > byteLength) throw new Error('PDF 分块超出范围')
    for (let i = 0; i < raw.length; i++) pdf[offset++] = raw.charCodeAt(i)
  }
  if (offset !== byteLength) throw new Error('PDF 分块不完整')
  return pdf.buffer
}

// Shared here so the DOCX entry never bundles pptx-renderer/ECharts and PPTX never bundles docx-preview.
export abstract class OfficeAdapter implements DocumentAdapter {
  abstract readonly docKind: OfficeKind
  abstract readonly extensions: string[]
  readonly expectedContentKind = 'bytes' as const
  private current?: OfficeLoad
  private view?: OfficeView
  private generation = 0

  protected get preferBuiltinInAuto(): boolean { return false }

  protected abstract renderBuiltin(
    source: DocumentSource,
    wrap: HTMLElement
  ): Promise<HTMLElement[] | BuiltinRenderResult>

  async load(source: DocumentSource, ctx: AdapterContext, preferEngine?: RenderEngine) {
    if (source.kind !== 'bytes') throw new Error('需要二进制 Office 文件')
    const detection = orca.plugin.request('office.detect').catch(() => ({ available: false }))
    const preference = preferEngine === 'builtin' || preferEngine === 'libreoffice'
      ? preferEngine : ctx.getSettings().officeRenderEngine || 'auto'
    return this.open({ source, ctx, detection }, preference)
  }

  async toggleEngine(nextEngine: RenderEngine) {
    if (!this.current || nextEngine === 'native') throw new Error('无法切换 Office 渲染引擎')
    return this.open(this.current, nextEngine)
  }

  private async open(doc: OfficeLoad, preference: 'auto' | 'builtin' | 'libreoffice'): Promise<DocumentMeta> {
    const generation = ++this.generation
    const { source, ctx } = doc
    const { available } = await doc.detection
    const activate = (view: OfficeView, meta: DocumentMeta) => {
      if (generation !== this.generation) throw new Error('文档已更换')
      this.view?.dispose()
      this.view = view
      this.current = doc
      view.setTool(ctx.getTool())
      return meta
    }
    const useLibreOffice = preference === 'libreoffice' ||
      (preference === 'auto' && available && !this.preferBuiltinInAuto)
    if (useLibreOffice) {
      const pdf = new PdfAdapter({
        docKind: this.docKind,
        renderEngine: 'libreoffice',
        supportsEngineToggle: true,
        engineHint: this.docKind === 'pptx' ? '切换至内置高保真渲染' : '切换至内置渲染',
        onToggleEngine: (next: RenderEngine) => this.toggleEngine(next)
      })
      try {
        const bytes = await convert(doc, this.docKind)
        if (generation !== this.generation) throw new Error('文档已更换')
        return activate(pdf, await pdf.loadPdfBytes(bytes, source.sha256, ctx))
      } catch (err) {
        pdf.dispose()
        if (preference !== 'auto' || generation !== this.generation) throw err
        ctx.onToast('LibreOffice 转换失败，已切换至内置渲染')
      }
    }

    const builtin = new BuiltinPages(ctx, this.docKind)
    try {
      const rendered = await this.renderBuiltin(source, builtin.wrap)
      const result: BuiltinRenderResult = Array.isArray(rendered) ? { elements: rendered } : rendered
      if (generation !== this.generation) {
        result.dispose?.()
        throw new Error('文档已更换')
      }
      const pages = await builtin.mount(result)
      return activate(builtin, {
        docKind: this.docKind,
        renderEngine: 'builtin',
        pages,
        pageCount: pages.length,
        defaultTool: 'text',
        supportsTextTool: true,
        supportsVisualTool: true,
        supportsZoom: true,
        supportsFind: true,
        supportsEngineToggle: available,
        engineHint: available
          ? (this.docKind === 'pptx' ? '切换至 LibreOffice PDF 模式' : '切换至 LibreOffice 高保真渲染')
          : '未检测到 LibreOffice'
      })
    } catch (err) {
      builtin.dispose()
      throw err
    }
  }

  syncItems(items: Item[], selected: string, hovered: string) { this.view?.syncItems(items, selected, hovered) }
  setTool(tool: EditorTool) { this.view?.setTool(tool) }
  setSpacePan(active: boolean) { this.view?.setSpacePan?.(active) }
  cancelInteraction() { this.view?.cancelInteraction() }
  revealItem(id: string) { this.view?.revealItem(id) }
  resolveSelection(sel: Selection) { return this.view?.resolveSelection?.(sel) ?? null }
  reanchorText(anchor: TextAnchor) { return this.view?.reanchorText?.(anchor) ?? null }
  zoom(factor: number) { this.view?.zoom?.(factor) }
  fit(actual?: boolean) { this.view?.fit?.(actual) }
  goToPage(page: number) { this.view?.goToPage?.(page) }
  find(query: string, direction?: 1 | -1) {
    return this.view?.find?.(query, direction) ?? { count: 0, current: 0 }
  }
  clearFind() { this.view?.clearFind?.() }
  renderThumbnail(item: VisualItem) { return this.view?.renderThumbnail(item) ?? null }
  async renderAnnotatedPagePng(page: number, items: NumberedVisual[]) {
    if (!this.view) throw new Error('文档未加载')
    return this.view.renderAnnotatedPagePng(page, items)
  }
  dispose() {
    this.generation++
    this.view?.dispose()
    this.view = undefined
    this.current = undefined
  }
}

type Page = { element: HTMLElement; size: Size; host: HTMLElement; overlay: PageOverlay }

function enrichVisual(element: HTMLElement, anchor: VisualAnchor): VisualAnchor {
  if (anchor.kind !== 'box') return anchor
  const page = element.getBoundingClientRect()
  const sx = page.width / element.offsetWidth, sy = page.height / element.offsetHeight
  const left = page.left + anchor.x * sx, top = page.top + anchor.y * sy
  const right = left + anchor.w * sx, bottom = top + anchor.h * sy
  const range = document.createRange()
  const text: string[] = []
  for (const { node } of collectContainerTextWithOffsets(element).nodes) {
    if (node.parentElement?.closest('.page-chip, defs, title, desc')) continue
    range.selectNodeContents(node)
    if (Array.from(range.getClientRects()).some(r =>
      r.left < right && r.right > left && r.top < bottom && r.bottom > top
    )) text.push(node.data)
  }
  return { ...anchor, extractedText: text.join(' ').replace(/\s+/g, ' ').trim() || undefined }
}

class BuiltinPages implements OfficeView {
  readonly wrap: HTMLElement
  private scroll = el('div', 'doc-scroll')
  private pages: Page[] = []
  private scale = 1
  private tool: EditorTool
  private space = false
  private pan?: { id: number; x: number; y: number }
  private current = 0
  private query = ''
  private matches: HTMLElement[][] = []
  private match = -1
  private cleanup?: () => void
  private extraExportCss?: string

  constructor(private ctx: AdapterContext, kind: OfficeKind) {
    this.tool = ctx.getTool()
    this.wrap = el('div', kind + '-builtin-wrap')
    this.wrap.style.cssText = 'flex:none; margin-inline:auto; width:max-content'
    if (kind === 'pptx') this.wrap.style.cssText += ';display:grid;gap:18px'
    this.scroll.style.alignItems = 'flex-start'
    this.scroll.append(this.wrap)
    this.scroll.onscroll = () => this.trackPage()
    this.scroll.onpointerdown = e => {
      if (!this.space || e.button !== 0) return
      e.preventDefault()
      this.scroll.setPointerCapture(e.pointerId)
      this.pan = { id: e.pointerId, x: e.clientX + this.scroll.scrollLeft, y: e.clientY + this.scroll.scrollTop }
    }
    this.scroll.onpointermove = e => {
      if (this.pan?.id === e.pointerId) this.scroll.scrollTo(this.pan.x - e.clientX, this.pan.y - e.clientY)
    }
    this.scroll.onlostpointercapture = () => { this.pan = undefined }
  }

  async mount(result: BuiltinRenderResult) {
    this.cleanup = result.dispose
    this.extraExportCss = result.extraExportCss
    const { elements } = result
    if (!elements.length) throw new ArchiveRejectedError('unsupported')
    this.ctx.stage.prepend(this.scroll)
    await result.afterMount?.()
    await document.fonts.ready
    for (const element of elements) {
      element.style.position = 'relative'
      const size = { width: element.offsetWidth, height: element.offsetHeight }
      if (!size.width || !size.height) throw new Error('无法获取页面尺寸')
      const host = el('div')
      host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:50'
      element.append(host)
      const overlay = new PageOverlay(this.pages.length + 1, size, host, {
        getTool: () => this.tool,
        getSpace: () => this.space,
        onSelect: id => this.ctx.onSelect(id),
        onHover: id => this.ctx.onHover(id),
        onCreateVisual: anchor => this.ctx.onCreateAnchor(anchor),
        onUpdateVisual: item => this.ctx.onUpdateItem(item),
        enrichVisual: anchor => enrichVisual(element, anchor)
      })
      this.pages.push({ element, size, host, overlay })
    }
    this.fit()
    this.trackPage()
    return this.pages.map(page => page.size)
  }

  private trackPage() {
    const center = this.scroll.getBoundingClientRect().top + this.scroll.clientHeight / 2
    const index = this.pages.findIndex(({ element }) => element.getBoundingClientRect().bottom >= center)
    const page = index < 0 ? this.pages.length : index + 1
    if (page !== this.current) this.ctx.onPageChange(this.current = page, this.pages.length)
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    for (const page of this.pages) page.overlay.sync(items, selected, hovered)
  }

  setTool(tool: EditorTool) {
    this.tool = tool
    for (const { overlay } of this.pages) {
      overlay.updateTool()
      // Only badge buttons capture clicks over selectable document text.
      const hits = overlay.layer.querySelector<HTMLElement>('.omni-visual-hits')
      if (hits) hits.style.pointerEvents = 'none'
    }
  }

  setSpacePan(active: boolean) {
    this.space = active
    if (!active) this.cancelInteraction()
    this.scroll.style.cursor = active ? 'grab' : ''
    this.setTool(this.tool)
  }

  cancelInteraction() {
    if (this.pan && this.scroll.hasPointerCapture(this.pan.id)) this.scroll.releasePointerCapture(this.pan.id)
    this.pan = undefined
    for (const page of this.pages) page.overlay.cancel()
  }

  revealItem(id: string) { this.pages.some(page => page.overlay.scrollToItem(id)) }

  resolveSelection(sel: Selection): TextAnchor | null {
    if (!sel.rangeCount || sel.isCollapsed) return null
    const range = sel.getRangeAt(0)
    const index = this.pages.findIndex(({ element }) => element.contains(range.commonAncestorContainer))
    if (index < 0) return null
    const { element } = this.pages[index]
    const context = extractRangeContext(range, element)
    const rects = rangeToNormRects(range, element)
    return context.quote && rects.length ? { kind: 'text', page: index + 1, rects, ...context } : null
  }

  reanchorText(anchor: TextAnchor) {
    const preferred = this.pages[anchor.page - 1]
    for (const page of [preferred, ...this.pages.filter(p => p !== preferred)]) {
      if (!page) continue
      const range = findRangeInContainer(page.element, anchor.quote, anchor.prefix, anchor.suffix)
      if (!range) continue
      const rects = rangeToNormRects(range, page.element)
      if (rects.length) return { page: page.overlay.page, rects }
    }
    return null
  }

  zoom(factor: number) {
    this.scale = Math.max(0.1, Math.min(5, this.scale * factor))
    this.wrap.style.zoom = String(this.scale)
    // PageOverlay consumes client-space pointer deltas. Keep its host in screen CSS pixels.
    for (const { host } of this.pages) host.style.zoom = String(1 / this.scale)
    this.ctx.onZoomChange(this.scale)
    this.trackPage()
  }

  fit(actual = false) {
    const width = Math.max(...this.pages.map(p => p.size.width))
    const scale = actual ? 1 : Math.min(1, (this.scroll.clientWidth - 40) / width)
    this.zoom(scale / this.scale)
  }

  goToPage(page: number) {
    this.pages[page - 1]?.element.scrollIntoView({ block: 'start', inline: 'nearest' })
  }

  private highlight(query: string) {
    for (const { element, overlay } of this.pages) {
      const { fullText, nodes } = collectContainerTextWithOffsets(element)
      const haystack = fullText.toLowerCase()
      let start = 0, end = 0
      for (let i = haystack.indexOf(query); i >= 0; i = haystack.indexOf(query, i + query.length)) {
        while (nodes[start] && nodes[start].end <= i) start++
        end = Math.max(end, start)
        while (nodes[end] && nodes[end].end < i + query.length) end++
        if (!nodes[start] || !nodes[end]) break
        if (nodes[start].node.parentElement?.closest('.page-chip, defs, title, desc')) continue
        const range = document.createRange()
        range.setStart(nodes[start].node, i - nodes[start].start)
        range.setEnd(nodes[end].node, i + query.length - nodes[end].start)
        const marks = rangeToNormRects(range, element).map(r => {
          const hit = el('span', 'omni-find-hit')
          hit.style.cssText = `position:absolute;pointer-events:none;opacity:.5;left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`
          overlay.layer.append(hit)
          return hit
        })
        if (marks.length) this.matches.push(marks)
      }
    }
  }

  find(query: string, direction: 1 | -1 = 1) {
    query = query.trim().toLowerCase()
    if (query !== this.query) {
      this.clearFind()
      this.query = query
      if (query) this.highlight(query)
    }
    const count = this.matches.length
    if (!count) return { count, current: 0 }
    this.matches[this.match]?.forEach(mark => mark.classList.remove('current'))
    this.match = this.match < 0 ? (direction > 0 ? 0 : count - 1) : (this.match + direction + count) % count
    this.matches[this.match].forEach(mark => mark.classList.add('current'))
    this.matches[this.match][0].scrollIntoView({ block: 'center', inline: 'nearest' })
    return { count, current: this.match + 1 }
  }

  clearFind() {
    this.matches.forEach(group => group.forEach(mark => mark.remove()))
    this.matches = []
    this.match = -1
    this.query = ''
  }

  async renderThumbnail(item: VisualItem) {
    const page = this.pages[(item.page ?? 1) - 1]
    if (!page) return null
    const png = await renderDomElementToAnnotatedPng(page.element, page.size, [], {
      scale: 1,
      extraCss: this.extraExportCss
    })
    const bitmap = await decode(await png.arrayBuffer(), 'png')
    try {
      const sx = bitmap.width / page.size.width, sy = bitmap.height / page.size.height
      const point = { x: item.x * sx, y: item.y * sy }
      return thumbnail(bitmap, item.kind === 'box'
        ? { ...item, ...point, w: item.w * sx, h: item.h * sy } : { ...item, ...point })
    } finally {
      if ('close' in bitmap) bitmap.close()
    }
  }

  async renderAnnotatedPagePng(page: number, items: NumberedVisual[]) {
    const target = this.pages[page - 1]
    if (!target) throw new Error('无效页码')
    return renderDomElementToAnnotatedPng(target.element, target.size, items, {
      extraCss: this.extraExportCss
    })
  }

  dispose() {
    this.clearFind()
    this.pages.forEach(page => page.overlay.dispose())
    this.pages = []
    this.scroll.remove()
    const cleanup = this.cleanup
    this.cleanup = undefined
    this.extraExportCss = undefined
    cleanup?.()
  }
}
