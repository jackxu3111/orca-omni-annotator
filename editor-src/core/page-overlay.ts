import { hitPin } from './pin'
import type {
  Geometry,
  Item,
  Point,
  Size,
  TextItem,
  VisualAnchor,
  VisualItem
} from '../../shared/types'
import { clamp, move, resize } from '../../shared/state'
import type { EditorTool } from './adapter'
import { badge, ink, overlay, type Rect } from './export'
import { el } from './ui'

type OverlayCallbacks = {
  getTool(): EditorTool
  getSpace(): boolean
  onSelect(id: string): void
  onHover(id: string): void
  onCreateVisual(anchor: VisualAnchor): void
  onUpdateVisual(item: VisualItem): void
  enrichVisual?(anchor: VisualAnchor): VisualAnchor
}

type Drag = {
  pointer: number
  origin: Point
  start: Point
} & (
  | { mode: 'box' | 'pin' }
  | { mode: 'edit'; item: VisualItem; corner?: string }
)

function corners(shape: Geometry) {
  if (shape.kind === 'pin') return []
  const { x, y, w, h } = shape
  return [
    { x, y, key: 'nw' },
    { x: x + w, y, key: 'ne' },
    { x, y: y + h, key: 'sw' },
    { x: x + w, y: y + h, key: 'se' }
  ]
}

function rectangle(a: Point, b: Point): Geometry {
  return {
    kind: 'box',
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y)
  }
}

const inside = (p: Point, r: Rect) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h

export class PageOverlay {
  readonly layer = el('div', 'omni-overlay-layer')
  private highlights = el('div', 'omni-text-highlights')
  private hits = el('div', 'omni-visual-hits')
  readonly canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d')!
  private cssSize: Size = { width: 1, height: 1 }
  private reviewItems?: Item[]
  private visualItems: { number: number; item: VisualItem }[] = []
  private textItems: { number: number; item: TextItem }[] = []
  private selected = ''
  private hovered = ''
  private drag?: Drag
  private preview?: VisualItem
  private draft?: Geometry
  private frame = 0
  private ro: ResizeObserver

  constructor(
    readonly page: number,
    private pageSize: Size,
    private host: HTMLElement,
    private callbacks: OverlayCallbacks
  ) {
    this.host.classList.add('omni-overlay-host')
    this.canvas.className = 'omni-visual-canvas'
    this.layer.append(this.highlights, this.canvas, this.hits)
    this.host.append(this.layer)

    this.canvas.onpointerdown = e => this.down(e)
    this.canvas.onpointermove = e => this.motion(e)
    this.canvas.onpointerup = e => this.up(e)
    this.canvas.onpointercancel = this.canvas.onlostpointercapture = () => this.cancel()
    this.canvas.onpointerleave = () => { if (!this.drag) this.callbacks.onHover('') }

    this.ro = new ResizeObserver(() => this.layout())
    this.ro.observe(this.host)
    this.layout()
    this.updateTool()
  }

  setPageSize(size: Size) {
    this.pageSize = size
    this.renderHitTargets()
    this.draw()
  }

  updateTool() {
    const tool = this.callbacks.getTool()
    const space = this.callbacks.getSpace()
    const interactive = !space && tool !== 'text'
    this.canvas.style.pointerEvents = interactive ? 'auto' : 'none'
    // Only individual badge buttons accept clicks over selectable text.
    this.hits.hidden = tool !== 'text' || space
    this.canvas.style.cursor = space ? 'grab' : tool === 'select' ? 'default' : 'crosshair'
    if (!interactive) this.cancel()
  }

  sync(allItems: Item[], selected: string, hovered: string) {
    this.selected = selected
    this.hovered = hovered
    // Hover and selection must not replace the button under the pointer.
    if (this.reviewItems === allItems) {
      this.textItems.forEach(({ item }, i) => {
        const group = this.highlights.children[i]
        group.classList.toggle('selected', item.id === selected)
        group.classList.toggle('active', item.id === selected || item.id === hovered)
      })
      this.draw()
      return
    }
    this.reviewItems = allItems
    this.visualItems = []
    this.textItems = []
    allItems.forEach((item, index) => {
      if (item.orphaned) return
      const p = item.page ?? 1
      if (p !== this.page) return
      if (item.kind === 'text') this.textItems.push({ number: index + 1, item })
      else this.visualItems.push({ number: index + 1, item })
    })
    this.renderTextHighlights()
    this.renderHitTargets()
    this.draw()
  }

  private layout() {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    const dpr = window.devicePixelRatio || 1
    this.cssSize = { width: w, height: h }
    this.canvas.width = Math.max(1, Math.round(w * dpr))
    this.canvas.height = Math.max(1, Math.round(h * dpr))
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.renderHitTargets()
    this.renderTextHighlights()
    this.draw()
  }

  private get scaleX() { return this.cssSize.width / Math.max(1, this.pageSize.width) }
  private get scaleY() { return this.cssSize.height / Math.max(1, this.pageSize.height) }

  private project(shape: Geometry): Geometry {
    const sx = this.scaleX, sy = this.scaleY
    const x = shape.x * sx, y = shape.y * sy
    return shape.kind === 'box'
      ? { x, y, kind: 'box', w: shape.w * sx, h: shape.h * sy }
      : { x, y, kind: 'pin' }
  }

  private point(e: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private canonicalPoint(p: Point): Point {
    return {
      x: clamp(Math.round(p.x / Math.max(0.001, this.scaleX)), this.pageSize.width),
      y: clamp(Math.round(p.y / Math.max(0.001, this.scaleY)), this.pageSize.height)
    }
  }

  private renderTextHighlights() {
    this.highlights.replaceChildren()
    for (const { number, item } of this.textItems) {
      const active = item.id === this.selected || item.id === this.hovered
      const group = el('div', 'omni-text-group' + (item.id === this.selected ? ' selected' : '') + (active ? ' active' : ''))
      item.rects.forEach((r, idx) => {
        const mark = el('div', 'omni-text-rect')
        mark.style.left = `${r.x * 100}%`
        mark.style.top = `${r.y * 100}%`
        mark.style.width = `${r.w * 100}%`
        mark.style.height = `${r.h * 100}%`
        mark.onpointerenter = () => this.callbacks.onHover(item.id)
        mark.onpointerleave = () => this.callbacks.onHover('')
        mark.onclick = e => { e.stopPropagation(); this.callbacks.onSelect(item.id) }
        if (idx === item.rects.length - 1) {
          const textBadge = el('button', 'omni-text-badge', '#' + number)
          // Stay on the selected line and pull the badge inside at the right edge.
          if ((1 - r.x - r.w) * this.cssSize.width < 12 + String(number).length * 7) {
            textBadge.style.right = '0'
            textBadge.style.left = 'auto'
          }
          textBadge.type = 'button'
          textBadge.title = `选中文本批注 #${number}`
          textBadge.onpointerenter = () => this.callbacks.onHover(item.id)
          textBadge.onpointerleave = () => this.callbacks.onHover('')
          textBadge.onclick = e => { e.stopPropagation(); this.callbacks.onSelect(item.id) }
          mark.append(textBadge)
        }
        group.append(mark)
      })
      this.highlights.append(group)
    }
  }

  private renderHitTargets() {
    this.hits.replaceChildren()
    const area: Rect = { x: 0, y: 0, w: this.cssSize.width, h: this.cssSize.height }
    for (const { number, item } of this.visualItems) {
      const shape = this.project(item)
      const b = badge(shape, number, area, 1)
      const hitBtn = el('button', 'omni-visual-badge-hit')
      hitBtn.type = 'button'
      hitBtn.style.left = `${(b.x / Math.max(1, area.w)) * 100}%`
      hitBtn.style.top = `${(b.y / Math.max(1, area.h)) * 100}%`
      hitBtn.style.width = `${(b.w / Math.max(1, area.w)) * 100}%`
      hitBtn.style.height = `${(b.h / Math.max(1, area.h)) * 100}%`
      hitBtn.title = `查看批注 #${number}`
      hitBtn.onpointerenter = () => this.callbacks.onHover(item.id)
      hitBtn.onpointerleave = () => this.callbacks.onHover('')
      hitBtn.onclick = e => { e.stopPropagation(); this.callbacks.onSelect(item.id) }
      this.hits.append(hitBtn)
    }
  }

  private hit(p: Point): { item: VisualItem; corner?: string } | undefined {
    const area: Rect = { x: 0, y: 0, w: this.cssSize.width, h: this.cssSize.height }
    const selected = this.visualItems.find(v => v.item.id === this.selected)?.item
    if (selected) {
      const corner = corners(this.project(selected)).find(c => Math.abs(p.x - c.x) <= 7 && Math.abs(p.y - c.y) <= 7)
      if (corner) return { item: selected, corner: corner.key }
    }
    for (let i = this.visualItems.length - 1; i >= 0; i--) {
      const { number, item } = this.visualItems[i]
      const shape = this.project(item)
      if (inside(p, badge(shape, number, area, 1))) return { item }
      if (shape.kind === 'pin' ? hitPin(shape, p, area.y) : inside(p, shape)) return { item }
    }
  }

  private down(e: PointerEvent) {
    if (this.drag || e.button !== 0 || this.callbacks.getSpace()) return
    const tool = this.callbacks.getTool()
    if (tool === 'text') return
    e.preventDefault()
    const origin = this.point(e)
    const start = this.canonicalPoint(origin)
    const base = { origin, start, pointer: e.pointerId }
    const hit = e.altKey && tool !== 'select' ? undefined : this.hit(origin)
    this.callbacks.onSelect(hit?.item.id || '')
    if (hit) {
      this.drag = { ...base, mode: 'edit', ...hit }
    } else if (tool === 'box' || tool === 'pin') {
      this.drag = { ...base, mode: tool }
    }
    if (this.drag) this.canvas.setPointerCapture(e.pointerId)
  }

  private motion(e: PointerEvent) {
    const p = this.point(e)
    const drag = this.drag
    const tool = this.callbacks.getTool()
    if (!drag) {
      const hit = this.hit(p)
      this.callbacks.onHover(hit?.item.id || '')
      this.canvas.style.cursor = this.callbacks.getSpace()
        ? 'grab'
        : hit?.corner ? hit.corner + '-resize' : hit ? 'move' : tool === 'select' ? 'default' : 'crosshair'
      return
    }
    if (e.pointerId !== drag.pointer) return
    const end = this.canonicalPoint(p)
    if (drag.mode === 'box') {
      this.draft = rectangle(drag.start, end)
    } else if (drag.mode === 'edit') {
      const dx = Math.round((p.x - drag.origin.x) / Math.max(0.001, this.scaleX))
      const dy = Math.round((p.y - drag.origin.y) / Math.max(0.001, this.scaleY))
      this.preview = !dx && !dy
        ? undefined
        : drag.corner
          ? resize(drag.item, drag.corner, dx, dy, this.pageSize) as VisualItem
          : move(drag.item, dx, dy, this.pageSize) as VisualItem
    }
    this.draw()
  }

  private up(e: PointerEvent) {
    if (e.pointerId !== this.drag?.pointer) return
    this.motion(e)
    const drag = this.drag, draft = this.draft, preview = this.preview
    this.cancel()
    if (drag.mode === 'pin') {
      let anchor: VisualAnchor = {
        kind: 'pin',
        page: this.page,
        x: drag.start.x,
        y: drag.start.y,
        pageWidth: this.pageSize.width,
        pageHeight: this.pageSize.height
      }
      if (this.callbacks.enrichVisual) anchor = this.callbacks.enrichVisual(anchor)
      this.callbacks.onCreateVisual(anchor)
    } else if (draft) {
      let anchor: VisualAnchor = {
        ...draft,
        page: this.page,
        pageWidth: this.pageSize.width,
        pageHeight: this.pageSize.height
      }
      if (this.callbacks.enrichVisual) anchor = this.callbacks.enrichVisual(anchor)
      this.callbacks.onCreateVisual(anchor)
    } else if (preview) {
      const next = this.callbacks.enrichVisual ? (this.callbacks.enrichVisual(preview) as VisualItem) : preview
      this.callbacks.onUpdateVisual(next)
    }
  }

  cancel() {
    this.drag = this.preview = this.draft = undefined
    const tool = this.callbacks.getTool()
    this.canvas.style.cursor = this.callbacks.getSpace() ? 'grab' : tool === 'select' ? 'default' : 'crosshair'
    this.draw()
  }

  draw() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.paint() })
  }

  private paint() {
    const ctx = this.ctx
    ctx.clearRect(0, 0, this.cssSize.width, this.cssSize.height)
    const area: Rect = { x: 0, y: 0, w: this.cssSize.width, h: this.cssSize.height }
    ctx.save()
    for (const { number, item } of this.visualItems) {
      const shape = this.project(this.preview?.id === item.id ? this.preview : item)
      overlay(ctx, shape, number, area, 1, item.id === this.selected || item.id === this.hovered)
      if (item.id === this.selected) {
        for (const corner of corners(shape)) {
          ctx.beginPath()
          ctx.arc(corner.x, corner.y, 3.5, 0, Math.PI * 2)
          ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'; ctx.shadowBlur = 2
          ctx.fillStyle = ink.light; ctx.fill()
          ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0
          ctx.strokeStyle = ink.active; ctx.lineWidth = 1.5; ctx.stroke()
        }
      }
    }
    if (this.draft) {
      const d = this.project(this.draft)
      if (d.kind === 'box') {
        ctx.beginPath()
        ctx.roundRect(d.x, d.y, d.w, d.h, Math.min(2, d.w / 4, d.h / 4))
        ctx.fillStyle = ink.active + '14'; ctx.fill()
        ctx.shadowColor = 'rgba(0, 0, 0, 0.4)'; ctx.shadowBlur = 2
        ctx.setLineDash([4, 3]); ctx.strokeStyle = ink.active; ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.setLineDash([])
        ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0
      }
    }
    ctx.restore()
  }

  scrollToItem(id: string): boolean {
    const v = this.visualItems.find(x => x.item.id === id)
    if (v) {
      const shape = this.project(v.item)
      const rect = this.host.getBoundingClientRect()
      const target = el('div')
      target.style.position = 'absolute'
      target.style.left = `${shape.x}px`
      target.style.top = `${shape.y}px`
      target.style.width = `${shape.kind === 'box' ? shape.w : 10}px`
      target.style.height = `${shape.kind === 'box' ? shape.h : 10}px`
      target.style.pointerEvents = 'none'
      this.host.append(target)
      if (rect.height > 0) target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
      target.remove()
      return true
    }
    const t = this.textItems.find(x => x.item.id === id)
    if (t && t.item.rects[0]) {
      const r = t.item.rects[0]
      const target = el('div')
      target.style.position = 'absolute'
      target.style.left = `${r.x * 100}%`
      target.style.top = `${r.y * 100}%`
      target.style.width = `${r.w * 100}%`
      target.style.height = `${r.h * 100}%`
      target.style.pointerEvents = 'none'
      this.host.append(target)
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
      target.remove()
      return true
    }
    return false
  }

  dispose() {
    if (this.frame) cancelAnimationFrame(this.frame)
    this.ro.disconnect()
    this.layer.remove()
  }
}
