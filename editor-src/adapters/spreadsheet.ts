import {
  colIndexToLetters, formatCellRange, parseCellRef, parseDelimitedText, parseXlsxParts,
  type SpreadsheetSheet
} from '../../shared/spreadsheet-core'
import type { Item, Size, TextAnchor, VisualAnchor, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool, FindResult } from '../core/adapter'
import { renderDomElementToAnnotatedPng, thumbnail } from '../core/export'
import { decode } from '../core/hash'
import { PageOverlay } from '../core/page-overlay'
import { extractRangeContext, findRangeInContainer, rangeToNormRects } from '../core/selection'
import type { DocumentSource } from '../core/sync'
import { el } from '../core/ui'
import { ARCHIVE_LIMITS, ArchiveRejectedError, validateAndExtractOoxmlZip } from './ooxml-zip'

const css = `
.doc-page.sheet-page {
  overflow:visible; width:max-content; min-width:280px; margin-inline:auto;
  background:var(--orca-card,#fff); color:var(--orca-card-foreground,#182334);
  font:13px/1.5 var(--orca-font-sans,system-ui); font-variant-numeric:tabular-nums;
}
.sheet-page .sheet-title { padding:12px 14px; font-weight:600; user-select:none }
.sheet-page .sheet-note { padding:6px 14px; background:#ffbe3226; user-select:none }
.sheet-page table { border-spacing:0; table-layout:fixed; border-collapse:separate }
.sheet-page th,.sheet-page td {
  padding:5px 10px; height:30px; border:solid var(--orca-border,#dde2ea);
  border-width:1px 0 0 1px; white-space:pre-wrap; overflow-wrap:anywhere;
}
.sheet-page th {
  position:sticky; z-index:2; left:0; user-select:none; font-size:12px;
  background:var(--orca-muted,#eaf0f6); color:var(--orca-foreground,#324259);
}
.sheet-page thead th { top:0; left:auto; z-index:3 }
.sheet-page thead th:first-child { left:0; z-index:4 }
.sheet-page tr>:last-child { border-right-width:1px }
.sheet-page tbody tr:last-child>* { border-bottom-width:1px }
.sheet-page td { user-select:text }
.sheet-page td.numeric { text-align:right }
.sheet-page tbody tr:nth-child(even) { background:color-mix(in srgb,currentColor 3%,transparent) }
.sheet-page td.omni-find-hit { background:#fde68a; color:#111 }
.sheet-page td.omni-find-hit.current { background:#f97316; color:#fff }
`

type Area = { x: number; y: number; w: number; h: number }
type Page = {
  element: HTMLElement; sheet: SpreadsheetSheet; size: Size; host: HTMLElement
  cells: HTMLTableCellElement[][]; view: Area; overlay?: PageOverlay; zoom?: number
}
type Bounds = { r1: number; c1: number; r2: number; c2: number }
type Numbered = { number: number; item: VisualItem }

function renderSheet(sheet: SpreadsheetSheet) {
  const element = el('div', 'doc-page sheet-page')
  const { name, rowCount, colCount, truncatedRows, truncatedCols } = sheet
  element.append(el('div', 'sheet-title', `${name} · ${rowCount} 行 × ${colCount} 列`))
  if (truncatedRows || truncatedCols) {
    const skipped = [truncatedRows && truncatedRows + ' 行', truncatedCols && truncatedCols + ' 列'].filter(Boolean)
    element.append(el('div', 'sheet-note', '预览已截断，未显示末尾 ' + skipped.join('、')))
  }
  const table = el('table')
  table.style.width = 56 + 148 * colCount + 'px'
  const head = table.createTHead().insertRow()
  const corner = el('th')
  corner.style.width = '56px'
  head.append(corner)
  for (let c = 0; c < colCount; c++) head.append(el('th', '', colIndexToLetters(c)))
  const body = table.createTBody()
  const cells = sheet.rows.map((line, r) => {
    const tr = body.insertRow()
    tr.append(el('th', '', String(r + 1)))
    const row: HTMLTableCellElement[] = []
    for (const cell of line) {
      if (cell.merged) continue
      const td = el('td', cell.isNumeric ? 'numeric' : '')
      td.textContent = cell.text
      Object.assign(td.dataset, { sheet: name, row: String(r), col: String(cell.col), ref: cell.ref })
      if (cell.rowSpan) td.rowSpan = cell.rowSpan
      if (cell.colSpan) td.colSpan = cell.colSpan
      tr.append(td)
      row[cell.col] = td
    }
    return row
  })
  const host = el('div')
  element.append(table, host)
  return { element, cells, host, sheet }
}

function bounds(a: HTMLTableCellElement, b = a): Bounds {
  const ar = Number(a.dataset.row), ac = Number(a.dataset.col)
  const br = Number(b.dataset.row), bc = Number(b.dataset.col)
  return {
    r1: Math.min(ar, br), c1: Math.min(ac, bc),
    r2: Math.max(ar + a.rowSpan, br + b.rowSpan) - 1,
    c2: Math.max(ac + a.colSpan, bc + b.colSpan) - 1
  }
}

function target(page: Page, b: Bounds) {
  return formatCellRange(page.sheet.name, b.r1, b.c1, b.r2, b.c2)
}

function tableText(page: Page, b: Bounds, limit = Infinity) {
  let text = ''
  for (let r = b.r1; r <= b.r2 && text.length < limit; r++) {
    if (r > b.r1) text += '\n'
    for (let c = b.c1; c <= b.c2 && text.length < limit; c++) {
      if (c > b.c1) text += '\t'
      text += page.cells[r][c]?.textContent ?? ''
    }
  }
  return text.slice(0, limit)
}

function regionAnchor(page: Page, index: number, b: Bounds): TextAnchor | null {
  const quote = tableText(page, b)
  if (!quote.trim()) return null
  const box = page.element.getBoundingClientRect()
  let left = box.right, top = box.bottom, right = box.left, bottom = box.top
  for (let r = b.r1; r <= b.r2; r++) {
    for (let c = b.c1; c <= b.c2; c++) {
      const rect = page.cells[r][c]?.getBoundingClientRect()
      if (!rect) continue
      left = Math.min(left, rect.left)
      top = Math.min(top, rect.top)
      right = Math.max(right, rect.right)
      bottom = Math.max(bottom, rect.bottom)
    }
  }
  if (left >= right || top >= bottom) return null
  const rects = [{
    x: (left - box.left) / box.width, y: (top - box.top) / box.height,
    w: (right - left) / box.width, h: (bottom - top) / box.height
  }]
  return { kind: 'text', page: index, semanticTarget: target(page, b), quote, prefix: '', suffix: '', rects }
}

function enrichVisual(page: Page, local: VisualAnchor): VisualAnchor {
  const { size, view, element } = page
  const anchor = { ...local, x: local.x + view.x, y: local.y + view.y, pageWidth: size.width, pageHeight: size.height }
  delete anchor.semanticTarget
  delete anchor.extractedText
  const box = element.getBoundingClientRect()
  const sx = box.width / size.width, sy = box.height / size.height
  const x = box.left + anchor.x * sx, y = box.top + anchor.y * sy
  const right = x + (anchor.kind === 'box' ? anchor.w * sx : 0)
  const bottom = y + (anchor.kind === 'box' ? anchor.h * sy : 0)
  let hit: Bounds | undefined
  for (const row of page.cells) {
    const tr = row.find(Boolean)?.parentElement
    if (!tr) continue
    const line = tr.getBoundingClientRect()
    if (line.top > bottom) break
    for (const td of row) {
      if (!td || (line.bottom <= y && td.rowSpan === 1)) continue
      const rect = td.getBoundingClientRect()
      if (rect.right <= x || rect.bottom <= y) continue
      if (anchor.kind === 'pin' ? rect.left > x || rect.top > y : rect.left >= right || rect.top >= bottom) continue
      const b = bounds(td)
      if (!hit) hit = b
      else {
        hit.r1 = Math.min(hit.r1, b.r1)
        hit.c1 = Math.min(hit.c1, b.c1)
        hit.r2 = Math.max(hit.r2, b.r2)
        hit.c2 = Math.max(hit.c2, b.c2)
      }
      if (anchor.kind === 'pin') break
    }
    if (hit && anchor.kind === 'pin') break
  }
  if (hit) {
    anchor.semanticTarget = target(page, hit)
    anchor.extractedText = tableText(page, hit, 180)
  }
  return anchor
}

function crop(size: Size, items: Numbered[]): Area {
  if (!items.length) return { x: 0, y: 0, w: size.width, h: size.height }
  let left = size.width, top = size.height, right = 0, bottom = 0
  for (const { item } of items) {
    left = Math.min(left, item.x - 160)
    top = Math.min(top, item.y - 96)
    right = Math.max(right, item.x + (item.kind === 'box' ? item.w : 0) + 160)
    bottom = Math.max(bottom, item.y + (item.kind === 'box' ? item.h : 0) + 96)
  }
  const x = Math.max(0, left), y = Math.max(0, top)
  return { x, y, w: Math.min(size.width, right) - x, h: Math.min(size.height, bottom) - y }
}

export class SpreadsheetAdapter implements DocumentAdapter {
  readonly docKind = 'spreadsheet' as const
  readonly expectedContentKind = 'bytes' as const
  readonly extensions = ['.xlsx', '.csv', '.tsv']
  private ctx?: AdapterContext
  private scroll?: HTMLElement
  private observer?: ResizeObserver
  private pages: Page[] = []
  private tool: EditorTool = 'box'
  private space = false
  private pan?: { id: number; x: number; y: number }
  private current = 0
  private scale = 1
  private query = ''
  private hits: HTMLTableCellElement[] = []
  private match = -1

  async load(source: DocumentSource, ctx: AdapterContext): Promise<DocumentMeta> {
    this.dispose()
    if (source.kind !== 'bytes') throw new Error('需要二进制表格内容')
    const bytes = new Uint8Array(source.bytes)
    if (bytes.length > ARCHIVE_LIMITS.maxArchiveBytes) throw new ArchiveRejectedError('too-large')
    const type = source.fileType || ''
    const extension = ctx.getFileName()?.split('.').pop()?.toLowerCase()
    const known = /^(?:\.?(?:csv|tsv|xlsx)|text\/(?:csv|tab-separated-values)|.*spreadsheetml.*)$/i.test(type)
    const zip = bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4
    const book = zip || /^(?:\.?xlsx)$|spreadsheetml/i.test(type) || (!known && extension === 'xlsx')
      ? parseXlsxParts(validateAndExtractOoxmlZip(bytes))
      : parseDelimitedText(new TextDecoder().decode(bytes), /\btsv\b|tab-separated-values/i.test(type) || (!known && extension === 'tsv') ? '\t' : ',')
    if (!document.querySelector('style[data-omni-spreadsheet]')) {
      const style = el('style', '', css)
      style.dataset.omniSpreadsheet = ''
      document.head.append(style)
    }
    this.ctx = ctx
    this.tool = ctx.getTool()
    const scroll = this.scroll = el('div', 'doc-scroll')
    scroll.style.alignItems = 'flex-start'
    const rendered = book.sheets.map(renderSheet)
    for (const { element } of rendered) scroll.append(element)
    ctx.stage.prepend(scroll)
    await document.fonts.ready
    this.pages = rendered.map(p => ({
      ...p, size: { width: p.element.offsetWidth, height: p.element.offsetHeight, label: p.sheet.name },
      view: { x: 0, y: 0, w: 0, h: 0 }
    }))
    scroll.onscroll = () => this.layout()
    scroll.onpointerdown = e => {
      if (!this.space || e.button !== 0) return
      e.preventDefault()
      scroll.setPointerCapture(e.pointerId)
      this.pan = { id: e.pointerId, x: e.clientX + scroll.scrollLeft, y: e.clientY + scroll.scrollTop }
    }
    scroll.onpointermove = e => {
      if (this.pan?.id === e.pointerId) scroll.scrollTo(this.pan.x - e.clientX, this.pan.y - e.clientY)
    }
    scroll.onlostpointercapture = () => { this.pan = undefined }
    this.observer = new ResizeObserver(() => this.layout())
    this.observer.observe(scroll)
    this.fit()
    return {
      docKind: this.docKind, renderEngine: 'builtin', pageCount: this.pages.length,
      pages: this.pages.map(p => p.size), supportsTextTool: true, supportsVisualTool: true,
      supportsZoom: true, supportsFind: true
    }
  }

  // Keep the retina canvas close to the viewport even for 2,000-row sheets.
  // view is in unzoomed sheet coordinates; PageOverlay works relative to its host.
  private layout() {
    const ctx = this.ctx, scroll = this.scroll
    if (!ctx || !scroll) return
    const viewport = scroll.getBoundingClientRect()
    // Leave room to scroll even a short last sheet to the top.
    const last = this.pages.at(-1)
    if (last) last.element.style.marginBottom = Math.max(0, (scroll.clientHeight - 40 - last.element.getBoundingClientRect().height) / this.scale) + 'px'
    let active = 1
    this.pages.forEach((p, i) => {
      const rect = p.element.getBoundingClientRect()
      if (rect.top <= viewport.top + 24) active = i + 1
      const sx = rect.width / p.size.width, sy = rect.height / p.size.height
      const x = Math.max(0, Math.floor((viewport.left - rect.left - 80) / sx))
      const y = Math.max(0, Math.floor((viewport.top - rect.top - 80) / sy))
      const w = Math.min(p.size.width, Math.ceil((viewport.right - rect.left + 80) / sx)) - x
      const h = Math.min(p.size.height, Math.ceil((viewport.bottom - rect.top + 80) / sy)) - y
      if (w <= 0 || h <= 0) {
        p.overlay?.dispose()
        p.overlay = undefined
        p.host.style.display = 'none'
        return
      }
      const v = p.view
      if (p.overlay && v.x === x && v.y === y && v.w === w && v.h === h && p.zoom === this.scale) return
      p.view = { x, y, w, h }
      // CSS zoom rounds each table row independently. Use measured ratios to
      // avoid accumulating hundreds of pixels of error near the last row.
      p.zoom = this.scale
      p.host.style.cssText = `zoom:${1 / this.scale};left:${x * sx}px;top:${y * sy}px;width:${w * sx}px;height:${h * sy}px;overflow:hidden`
      if (p.overlay) p.overlay.setPageSize({ width: w, height: h })
      else p.overlay = new PageOverlay(i + 1, { width: w, height: h }, p.host, {
        getTool: () => this.tool, getSpace: () => this.space,
        onSelect: id => ctx.onSelect(id), onHover: id => ctx.onHover(id),
        onCreateVisual: anchor => ctx.onCreateAnchor(anchor),
        onUpdateVisual: item => ctx.onUpdateItem(item),
        enrichVisual: anchor => enrichVisual(p, anchor)
      })
      this.syncPage(p, ctx.getItems(), ctx.getSelected(), ctx.getHovered())
    })
    if (active !== this.current) ctx.onPageChange(this.current = active, this.pages.length)
  }

  private syncPage(p: Page, items: Item[], selected: string, hovered: string) {
    const { x, y, w, h } = p.view
    p.overlay?.sync(items.map(item => {
      if ((item.page ?? 1) !== p.overlay?.page) return item
      if (item.kind !== 'text') {
        const right = item.x + (item.kind === 'box' ? item.w : 0)
        const bottom = item.y + (item.kind === 'box' ? item.h : 0)
        if (right < x || bottom < y || item.x > x + w || item.y > y + h) return { ...item, orphaned: true }
        return { ...item, x: item.x - x, y: item.y - y }
      }
      return { ...item, rects: item.rects.map(r => ({
        x: (r.x * p.size.width - x) / w, y: (r.y * p.size.height - y) / h,
        w: r.w * p.size.width / w, h: r.h * p.size.height / h
      })) }
    }), selected, hovered)
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    for (const p of this.pages) this.syncPage(p, items, selected, hovered)
  }

  setTool(tool: EditorTool) {
    this.tool = tool
    for (const p of this.pages) p.overlay?.updateTool()
  }

  setSpacePan(active: boolean) {
    this.space = active
    if (this.scroll) this.scroll.style.cursor = active ? 'grab' : ''
    if (!active) this.cancelInteraction()
    this.setTool(this.tool)
  }

  cancelInteraction() {
    if (this.pan && this.scroll?.hasPointerCapture(this.pan.id)) this.scroll.releasePointerCapture(this.pan.id)
    this.pan = undefined
    for (const p of this.pages) p.overlay?.cancel()
  }

  revealItem(id: string) {
    const item = this.ctx?.getItems().find(i => i.id === id)
    if (!item) return
    const p = this.pages[(item.page ?? 1) - 1]
    if (!p) return
    const x = item.kind === 'text' ? item.rects[0].x * p.size.width : item.x
    const y = item.kind === 'text' ? item.rects[0].y * p.size.height : item.y
    const marker = el('div')
    marker.style.cssText = `position:absolute;left:${x / p.size.width * 100}%;top:${y / p.size.height * 100}%`
    p.element.append(marker)
    marker.scrollIntoView({ block: 'center', inline: 'center' })
    marker.remove()
  }

  goToPage(page: number) {
    const p = this.pages[page - 1]
    if (!p) return
    p.element.scrollIntoView({ block: 'start', inline: 'start' })
    this.ctx?.onPageChange(this.current = page, this.pages.length)
  }

  zoom(factor: number) {
    this.scale = Math.max(.1, Math.min(5, this.scale * factor))
    for (const p of this.pages) p.element.style.zoom = String(this.scale)
    this.layout()
    this.ctx?.onZoomChange(this.scale)
  }

  fit(actual = false) {
    if (!this.scroll || !this.pages.length) return
    const width = this.pages[this.current - 1]?.size.width ?? this.pages[0].size.width
    this.zoom((actual ? 1 : Math.min(1, (this.scroll.clientWidth - 40) / width)) / this.scale)
  }

  resolveSelection(sel: Selection): TextAnchor | null {
    if (sel.isCollapsed || !sel.rangeCount) return null
    const range = sel.getRangeAt(0)
    const cell = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLTableCellElement>('td[data-ref]')
    const a = cell(range.startContainer), b = cell(range.endContainer)
    if (!a || !b) return null
    const index = this.pages.findIndex(p => p.element.contains(a) && p.element.contains(b))
    if (index < 0) return null
    const p = this.pages[index]
    if (a !== b) return regionAnchor(p, index + 1, bounds(a, b))
    const context = extractRangeContext(range, a)
    const rects = rangeToNormRects(range, p.element)
    return context.quote && rects.length
      ? { kind: 'text', page: index + 1, ...context, rects, semanticTarget: target(p, bounds(a)) }
      : null
  }

  reanchorText(anchor: TextAnchor) {
    const ref = anchor.semanticTarget
    if (!ref) return null
    const [a, b] = ref.slice(ref.lastIndexOf('!') + 1).split(':').map(parseCellRef)
    if (!a) return null
    const region = { r1: a.row, c1: a.col, r2: b?.row ?? a.row, c2: b?.col ?? a.col }
    const index = this.pages.findIndex(p => target(p, region) === ref)
    const p = this.pages[index]
    const cell = p?.cells[a.row]?.[a.col]
    if (!cell || region.r2 >= p.sheet.rowCount || region.c2 >= p.sheet.colCount) return null
    if (b) {
      const restored = regionAnchor(p, index + 1, region)
      if (restored?.quote === anchor.quote) return restored
    }
    if (target(p, bounds(cell)) !== ref) return null
    const range = findRangeInContainer(cell, anchor.quote, anchor.prefix, anchor.suffix)
    if (!range) return null
    const rects = rangeToNormRects(range, p.element)
    return rects.length ? { page: index + 1, rects } : null
  }

  find(query: string, direction: 1 | -1 = 1): FindResult {
    const normalized = query.trim().toLocaleLowerCase()
    if (normalized !== this.query) {
      this.clearFind()
      this.query = normalized
      if (normalized) {
        for (const p of this.pages) {
          for (const row of p.cells) {
            for (const cell of row) {
              if (!cell?.textContent?.toLocaleLowerCase().includes(normalized)) continue
              cell.classList.add('omni-find-hit')
              this.hits.push(cell)
            }
          }
        }
      }
    }
    const count = this.hits.length
    if (!count) return { count, current: 0 }
    this.hits[this.match]?.classList.remove('current')
    this.match = this.match < 0 ? (direction > 0 ? 0 : count - 1) : (this.match + direction + count) % count
    const hit = this.hits[this.match]
    hit.classList.add('current')
    hit.scrollIntoView({ block: 'center', inline: 'center' })
    return { count, current: this.match + 1 }
  }

  clearFind() {
    for (const hit of this.hits) hit.classList.remove('omni-find-hit', 'current')
    this.query = ''
    this.match = -1
    this.hits = []
  }

  async renderThumbnail(item: VisualItem) {
    const p = this.pages[(item.page ?? 1) - 1]
    if (!p) return null
    const rect = crop(p.size, [{ item, number: 1 }])
    const png = await renderDomElementToAnnotatedPng(p.element, p.size, [], { cropRect: rect, extraCss: css, scale: 1 })
    const bitmap = await decode(await png.arrayBuffer(), 'png')
    try {
      const sx = bitmap.width / rect.w, sy = bitmap.height / rect.h
      const point = { x: (item.x - rect.x) * sx, y: (item.y - rect.y) * sy }
      return thumbnail(bitmap, item.kind === 'box'
        ? { ...item, ...point, w: item.w * sx, h: item.h * sy } : { ...item, ...point })
    } finally {
      if ('close' in bitmap) bitmap.close()
    }
  }

  async renderAnnotatedPagePng(page: number, items: Numbered[]) {
    const p = this.pages[page - 1]
    if (!p) throw new Error('无效工作表')
    return renderDomElementToAnnotatedPng(p.element, p.size, items, { cropRect: crop(p.size, items), extraCss: css })
  }

  dispose() {
    this.clearFind()
    this.observer?.disconnect()
    for (const p of this.pages) p.overlay?.dispose()
    this.scroll?.remove()
    this.scroll = undefined
    this.ctx = undefined
    this.pages = []
    this.scale = 1
    this.current = 0
    this.space = false
    this.pan = undefined
  }
}
