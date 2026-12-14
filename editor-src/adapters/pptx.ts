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
import { ArchiveRejectedError, validateAndExtractOoxmlZip } from './ooxml-zip'
import { PdfAdapter } from './pdf'

type OfficeKind = 'pptx' | 'docx'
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

// Shared here so the slide entry never imports docx-preview or its ZIP implementation.
export abstract class OfficeAdapter implements DocumentAdapter {
  abstract readonly docKind: OfficeKind
  abstract readonly extensions: string[]
  readonly expectedContentKind = 'bytes' as const
  private current?: OfficeLoad
  private view?: OfficeView
  private generation = 0

  protected abstract renderBuiltin(source: DocumentSource, wrap: HTMLElement): Promise<HTMLElement[]>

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
    if (preference === 'libreoffice' || (preference === 'auto' && available)) {
      const pdf = new PdfAdapter({
        docKind: this.docKind, renderEngine: 'libreoffice', supportsEngineToggle: true,
        engineHint: '切换至内置渲染', onToggleEngine: (next: RenderEngine) => this.toggleEngine(next)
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
      const elements = await this.renderBuiltin(source, builtin.wrap)
      if (generation !== this.generation) throw new Error('文档已更换')
      const pages = await builtin.mount(elements)
      return activate(builtin, {
        docKind: this.docKind, renderEngine: 'builtin', pages, pageCount: pages.length,
        defaultTool: 'text', supportsTextTool: true, supportsVisualTool: true,
        supportsZoom: true, supportsFind: true, supportsEngineToggle: available,
        engineHint: available ? '切换至 LibreOffice 高保真渲染' : '未检测到 LibreOffice'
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
    if (node.parentElement?.closest('.page-chip')) continue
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

  async mount(elements: HTMLElement[]) {
    if (!elements.length) throw new ArchiveRejectedError('unsupported')
    this.ctx.stage.prepend(this.scroll)
    await document.fonts.ready
    for (const element of elements) {
      element.style.position = 'relative'
      const size = { width: element.offsetWidth, height: element.offsetHeight }
      if (!size.width || !size.height) throw new Error('无法获取页面尺寸')
      const host = el('div')
      host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5'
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
        if (nodes[start].node.parentElement?.closest('.page-chip')) continue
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
    const png = await renderDomElementToAnnotatedPng(page.element, page.size, [], { scale: 1 })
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
    return renderDomElementToAnnotatedPng(target.element, target.size, items)
  }

  dispose() {
    this.clearFind()
    this.pages.forEach(page => page.overlay.dispose())
    this.pages = []
    this.scroll.remove()
  }
}

// DrawingML uses EMUs for geometry and hundredths of a point for run sizes.
const emusPerPoint = 12700
type Xml = Element | null | undefined
type Bounds = { x: number; y: number; cx: number; cy: number }
type Relationships = Map<string, string>
type Part = { root: Element; rels: Relationships }

function children(node: Xml, name: string) {
  return node ? Array.from(node.children).filter(child => child.localName === name) : []
}

function child(node: Xml, name: string) {
  return children(node, name)[0]
}

function descendant(node: Xml, name: string) {
  return node?.getElementsByTagNameNS('*', name)[0]
}

function numberAttr(node: Xml, name: string, fallback = 0) {
  const value = node?.getAttribute(name)
  return value && Number.isFinite(+value) ? +value : fallback
}

function relId(node: Xml, name = 'id') {
  return Array.from(node?.attributes ?? []).find(attr => attr.prefix && attr.localName === name)?.value || ''
}

function resolveTarget(dir: string, target: string) {
  if (/^[a-z]+:|^\/\/|\\/i.test(target)) return
  const segments = target.startsWith('/') ? [] : dir.split('/')
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!segments.pop()) return
    } else segments.push(part)
  }
  return segments.join('/')
}

function bounds(xfrm: Xml, prefix = ''): Bounds {
  const off = child(xfrm, prefix ? 'chOff' : 'off')
  const ext = child(xfrm, prefix ? 'chExt' : 'ext')
  return {
    x: numberAttr(off, 'x'), y: numberAttr(off, 'y'),
    cx: numberAttr(ext, 'cx'), cy: numberAttr(ext, 'cy')
  }
}

function position(element: HTMLElement, box: Bounds, parent: Bounds, xfrm: Xml) {
  const style = element.style
  style.left = (box.x - parent.x) * 100 / parent.cx + '%'
  style.top = (box.y - parent.y) * 100 / parent.cy + '%'
  style.width = box.cx * 100 / parent.cx + '%'
  style.height = box.cy * 100 / parent.cy + '%'
  const rotation = numberAttr(xfrm, 'rot') / 60000
  const flipX = numberAttr(xfrm, 'flipH') ? -1 : 1
  const flipY = numberAttr(xfrm, 'flipV') ? -1 : 1
  if (rotation || flipX < 0 || flipY < 0) style.transform = `rotate(${rotation}deg) scale(${flipX},${flipY})`
}

function hexColor(value?: string | null) {
  return value && /^[0-9a-f]{6}$/i.test(value) ? '#' + value : undefined
}

const imageTypes: Record<string, string> = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', bmp: 'bmp', webp: 'webp', svg: 'svg+xml'
}

class Presentation {
  private parser = new DOMParser()
  private decoder = new TextDecoder()
  private media = new Map<string, string>()
  private layouts = new Map<string, Part>()
  private palette = new Map(Object.entries({
    dk1: '#000000', lt1: '#ffffff', dk2: '#1f497d', lt2: '#eeece1', accent1: '#4f81bd',
    accent2: '#c0504d', accent3: '#9bbb59', accent4: '#8064a2', accent5: '#4bacc6', accent6: '#f79646'
  }))
  private canvas: Bounds = { x: 0, y: 0, cx: 12192000, cy: 6858000 }
  private get scale() { return 960 / this.canvas.cx }

  constructor(private files: Record<string, Uint8Array>) {}

  private xml(name: string) {
    const bytes = this.files[name]
    if (!bytes) return
    const text = this.decoder.decode(bytes)
    if (/<!DOCTYPE/i.test(text)) throw new ArchiveRejectedError('unsupported')
    const doc = this.parser.parseFromString(text, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length) throw new ArchiveRejectedError('unsupported')
    return doc.documentElement
  }

  private part(path: string): Part {
    const root = this.xml(path)
    if (!root) throw new ArchiveRejectedError('unsupported')
    const rels: Relationships = new Map()
    const dir = path.slice(0, path.lastIndexOf('/'))
    const relationships = this.xml(dir + '/_rels/' + path.slice(dir.length + 1) + '.rels')
    for (const rel of children(relationships, 'Relationship')) {
      const id = rel.getAttribute('Id'), target = rel.getAttribute('Target')
      if (!id || !target || rel.getAttribute('TargetMode') === 'External') continue
      const file = resolveTarget(dir, target)
      if (file) rels.set(id, file)
    }
    return { root, rels }
  }

  private related(part: Part | undefined, directory: string) {
    if (!part) return
    const path = Array.from(part.rels.values()).find(path => path.startsWith('ppt/' + directory + '/'))
    if (!path || !this.files[path]) return
    if (!this.layouts.has(path)) this.layouts.set(path, this.part(path))
    return this.layouts.get(path)
  }

  private image(fill: Xml, rels: Relationships) {
    const path = rels.get(relId(child(fill, 'blip'), 'embed'))
    if (!path || !this.files[path]) return
    const type = imageTypes[path.split('.').pop()!.toLowerCase()]
    if (typeof type !== 'string') return
    if (!this.media.has(path)) {
      const bytes = this.files[path]
      let binary = ''
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
      this.media.set(path, 'data:image/' + type + ';base64,' + btoa(binary))
    }
    return this.media.get(path)
  }

  private color(node: Xml) {
    const direct = hexColor(child(node, 'srgbClr')?.getAttribute('val'))
      ?? hexColor(child(node, 'sysClr')?.getAttribute('lastClr'))
    if (direct) return direct
    const scheme = child(node, 'schemeClr')
    const key = scheme?.getAttribute('val')
    if (!key) return
    const alias: Record<string, string> = { tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2' }
    const base = this.palette.get(alias[key] ?? key)
    if (!base) return
    const tint = numberAttr(child(scheme, 'tint'), 'val', 100000) / 100000
    const shade = numberAttr(child(scheme, 'shade'), 'val', 100000) / 100000
    const mod = numberAttr(child(scheme, 'lumMod'), 'val', 100000) / 100000
    const offset = numberAttr(child(scheme, 'lumOff'), 'val') / 100000
    if (tint === 1 && shade === 1 && mod === 1 && !offset) return base
    const rgb = [1, 3, 5].map(i => {
      const c = parseInt(base.slice(i, i + 2), 16)
      return Math.round(((c * tint + 255 * (1 - tint)) * shade) * mod + offset * 255)
    })
    return 'rgb(' + rgb.join(',') + ')'
  }

  private fill(node: Xml, rels: Relationships) {
    const solid = this.color(child(node, 'solidFill'))
    if (solid) return solid
    const gradient = child(node, 'gradFill')
    if (gradient) {
      const angle = 90 + numberAttr(child(gradient, 'lin'), 'ang') / 60000
      const stops = children(child(gradient, 'gsLst'), 'gs').map(stop =>
        (this.color(stop) ?? '#ffffff') + ' ' + numberAttr(stop, 'pos') / 1000 + '%')
      if (stops.length > 1) return `linear-gradient(${angle}deg,${stops.join(',')})`
    }
    const image = this.image(child(node, 'blipFill'), rels)
    if (image) return `url("${image}") center / 100% 100% no-repeat`
  }

  private text(body: Element, host: HTMLElement, scale: number, fallback: Xml = null) {
    const props = child(body, 'bodyPr')
    const container = el('div', 'pptx-slide-text')
    const anchor = props?.getAttribute('anchor')
    container.style.justifyContent = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start'
    container.style.padding = ['tIns', 'rIns', 'bIns', 'lIns'].map((name, i) =>
      numberAttr(props, name, i % 2 ? 91440 : 45720) * scale + 'px').join(' ')
    container.style.lineHeight = '1.2'
    container.style.fontSize = 18 * emusPerPoint * scale + 'px'
    for (const paragraph of children(body, 'p')) {
      const p = el('p', 'pptx-slide-p')
      const pPr = child(paragraph, 'pPr')
      const level = numberAttr(pPr, 'lvl')
      const levelName = 'lvl' + (level + 1) + 'pPr'
      const defaults = child(child(body, 'lstStyle'), levelName) ?? child(child(fallback, 'lstStyle'), levelName)
      const align = pPr?.getAttribute('algn') ?? defaults?.getAttribute('algn')
      p.style.textAlign = align === 'ctr' ? 'center' : align === 'r' ? 'right' : align === 'just' ? 'justify' : 'left'
      p.style.paddingLeft = numberAttr(pPr, 'marL', level * 228600) * scale + 'px'
      const bullet = child(pPr, 'buChar') ?? (!child(pPr, 'buNone') ? child(defaults, 'buChar') : undefined)
      if (bullet) p.append((bullet.getAttribute('char') || '•') + ' ')
      else if (child(pPr, 'buAutoNum')) p.append((container.childElementCount + 1) + '. ')
      for (const run of Array.from(paragraph.children)) {
        if (run.localName === 'br') { p.append(el('br')); continue }
        if (run.localName !== 'r' && run.localName !== 'fld') continue
        const span = el('span', '', child(run, 't')?.textContent ?? '')
        const styles = [child(run, 'rPr'), child(pPr, 'defRPr'), child(defaults, 'defRPr')]
        const attr = (key: string) => styles.find(s => s?.hasAttribute(key))?.getAttribute(key)
        const sz = Number(attr('sz'))
        if (sz > 0) span.style.fontSize = sz / 100 * emusPerPoint * scale + 'px'
        if (['1', 'true'].includes(attr('b') ?? '')) span.style.fontWeight = 'bold'
        if (['1', 'true'].includes(attr('i') ?? '')) span.style.fontStyle = 'italic'
        if (attr('u') && attr('u') !== 'none') span.style.textDecoration = 'underline'
        const color = styles.map(s => this.color(child(s, 'solidFill'))).find(Boolean)
        if (color) span.style.color = color
        p.append(span)
      }
      if (!p.childNodes.length) p.append(el('br'))
      container.append(p)
    }
    host.append(container)
  }

  private table(tbl: Element, host: HTMLElement, rels: Relationships, scale: number) {
    const table = el('table')
    table.style.cssText = 'border-collapse:collapse;table-layout:fixed;width:100%;height:100%'
    const columns = children(child(tbl, 'tblGrid'), 'gridCol')
    const width = columns.reduce((sum, col) => sum + numberAttr(col, 'w'), 0)
    if (width) {
      const group = el('colgroup')
      for (const column of columns) {
        const col = el('col')
        col.style.width = numberAttr(column, 'w') * 100 / width + '%'
        group.append(col)
      }
      table.append(group)
    }
    for (const row of children(tbl, 'tr')) {
      const tr = table.insertRow()
      tr.style.height = numberAttr(row, 'h') * scale + 'px'
      for (const cell of children(row, 'tc')) {
        if (numberAttr(cell, 'hMerge') || numberAttr(cell, 'vMerge')) continue
        const td = tr.insertCell()
        td.style.cssText = 'border:1px solid #b9c3d0;padding:0;vertical-align:middle'
        td.colSpan = numberAttr(cell, 'gridSpan', 1)
        td.rowSpan = numberAttr(cell, 'rowSpan', 1)
        const fill = this.fill(child(cell, 'tcPr'), rels)
        if (fill) td.style.background = fill
        const body = child(cell, 'txBody')
        if (body) this.text(body, td, scale)
      }
    }
    host.append(table)
  }

  private shapes(tree: Xml, host: HTMLElement, rels: Relationships, layout: Xml, parent: Bounds, scale: number) {
    if (!tree) return
    const placeholders = children(layout, 'sp')
    for (const shape of Array.from(tree.children)) {
      const kind = shape.localName
      if (!['sp', 'pic', 'graphicFrame', 'grpSp'].includes(kind)) continue
      const props = child(shape, kind === 'grpSp' ? 'grpSpPr' : 'spPr')
      const ph = descendant(shape, 'ph')
      const template = ph && placeholders.find(node => {
        const candidate = descendant(node, 'ph')
        return candidate && numberAttr(candidate, 'idx') === numberAttr(ph, 'idx')
      })
      const xfrm = child(props, 'xfrm') ?? child(shape, 'xfrm') ?? child(child(template, 'spPr'), 'xfrm')
      const box = bounds(xfrm)
      if (box.cx <= 0 || box.cy <= 0) continue
      if (kind === 'pic') {
        const source = this.image(child(shape, 'blipFill'), rels)
        if (!source) continue
        const img = el('img', 'pptx-slide-el')
        img.src = source
        img.alt = descendant(shape, 'cNvPr')?.getAttribute('descr') || ''
        img.draggable = false
        position(img, box, parent, xfrm)
        host.append(img)
        continue
      }
      const element = el('div', 'pptx-slide-el')
      position(element, box, parent, xfrm)
      if (kind === 'grpSp') {
        element.style.overflow = 'visible'
        const inner = bounds(xfrm, 'ch')
        if (!inner.cx || !inner.cy) continue
        this.shapes(shape, element, rels, null, inner, scale * box.cy / inner.cy)
      } else if (kind === 'graphicFrame') {
        const table = descendant(shape, 'tbl')
        if (!table) continue
        this.table(table, element, rels, scale)
      } else {
        const style = child(shape, 'style')
        const fill = this.fill(props, rels) ?? (!child(props, 'noFill') && this.color(child(style, 'fillRef')))
        if (fill) element.style.background = fill
        const line = child(props, 'ln')
        const stroke = this.color(child(line, 'solidFill')) ?? this.color(child(style, 'lnRef'))
        if (stroke && !child(line, 'noFill')) {
          const width = Math.max(1, numberAttr(line, 'w', emusPerPoint) * scale)
          element.style.border = `${width}px solid ${stroke}`
        }
        const geometry = child(props, 'prstGeom')?.getAttribute('prst')
        if (geometry === 'ellipse') element.style.borderRadius = '50%'
        if (geometry === 'roundRect') element.style.borderRadius = '12px'
        const body = child(shape, 'txBody')
        if (body) {
          const color = this.color(child(style, 'fontRef'))
          if (color) element.style.color = color
          this.text(body, element, scale, child(template, 'txBody'))
        }
      }
      host.append(element)
    }
  }

  private slide(path: string, index: number) {
    const slide = this.part(path)
    const layout = this.related(slide, 'slideLayouts')
    const master = this.related(layout, 'slideMasters')
    const card = el('div', 'doc-page pptx-slide')
    card.style.width = '960px'
    card.style.height = Math.max(240, Math.round(this.canvas.cy * this.scale)) + 'px'
    for (const part of [slide, layout, master]) {
      if (!part) continue
      const bg = child(child(part.root, 'cSld'), 'bg')
      const fill = this.fill(child(bg, 'bgPr'), part.rels) ?? this.color(child(bg, 'bgRef'))
      if (fill) {
        card.style.background = fill
        break
      }
    }
    const chip = el('span', 'page-chip', 'Slide ' + (index + 1))
    chip.style.userSelect = 'none'
    card.append(chip)
    this.shapes(descendant(slide.root, 'spTree'), card, slide.rels, descendant(layout?.root, 'spTree'),
      this.canvas, this.scale)
    return card
  }

  render(wrap: HTMLElement) {
    const presentation = this.part('ppt/presentation.xml')
    const size = child(presentation.root, 'sldSz')
    const cx = numberAttr(size, 'cx'), cy = numberAttr(size, 'cy')
    if (cx > 0 && cy > 0) this.canvas = { x: 0, y: 0, cx, cy }
    const colors = descendant(this.xml('ppt/theme/theme1.xml'), 'clrScheme')
    if (colors) {
      for (const slot of Array.from(colors.children)) {
        const color = this.color(slot)
        if (color) this.palette.set(slot.localName, color)
      }
    }
    const ids = children(child(presentation.root, 'sldIdLst'), 'sldId')
    const slidePath = /^ppt\/slides\/slide[^/]*\.xml$/i
    let paths = ids.map(id => presentation.rels.get(relId(id)))
      .filter((name): name is string => !!name && slidePath.test(name) && !!this.files[name])
    if (!paths.length || paths.length !== ids.length) {
      paths = Object.keys(this.files).filter(name => slidePath.test(name))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    }
    if (!paths.length || new Set(paths).size !== paths.length) throw new ArchiveRejectedError('unsupported')
    const pages = paths.map((path, i) => this.slide(path, i))
    wrap.append(...pages)
    return pages
  }
}

export class PptxAdapter extends OfficeAdapter {
  readonly docKind = 'pptx' as const
  readonly extensions = ['.pptx']

  protected async renderBuiltin(source: DocumentSource, wrap: HTMLElement) {
    const parts = validateAndExtractOoxmlZip(new Uint8Array(source.bytes))
    return new Presentation(parts).render(wrap)
  }
}
