import { hitPin } from './pin'
import type { Geometry, Item, Point, VisualAnchor, VisualItem } from '../../shared/types'
import { clamp, move, resize } from '../../shared/state'
import { badge, ink, overlay, type Rect } from './export'
import type { Bitmap } from './hash'

export type CanvasTool = 'box' | 'pin' | 'select'

type Actions = {
  create(shape: VisualAnchor): void
  adjust(item: VisualItem): void
  select(id: string): void
  hover(id: string): void
  zoom(value: number): void
}

type Drag = {
  pointer: number
  origin: Point
  start: Point
} & ({ mode: 'pan'; offset: Point } | { mode: 'box' | 'pin' } | { mode: 'edit'; item: VisualItem; corner?: string })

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

export class Viewport {
  readonly canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d')!
  private image?: Bitmap
  private items: VisualItem[] = []
  private selected = ''
  private hovered = ''
  private width = 1
  private height = 1
  private offset = { x: 0, y: 0 }
  private scale = 1
  private fitting = true
  private drag?: Drag
  private preview?: VisualItem
  private draft?: Geometry
  private frame = 0
  private ro: ResizeObserver
  tool: CanvasTool = 'box'
  space = false

  constructor(private actions: Actions) {
    const c = this.canvas
    c.tabIndex = 0
    c.setAttribute('aria-label', '图片批注画布')
    c.onpointerdown = e => this.down(e)
    c.onpointermove = e => this.motion(e)
    c.onpointerup = e => this.up(e)
    c.onpointercancel = c.onlostpointercapture = () => this.cancel()
    c.onpointerleave = () => { if (!this.drag) this.actions.hover('') }
    c.addEventListener('wheel', e => {
      e.preventDefault()
      const factor = e.deltaMode === 1 ? 16 : 1
      this.zoom(Math.exp(-e.deltaY * factor * (e.ctrlKey ? .012 : .002)), this.point(e))
    }, { passive: false })
    this.ro = new ResizeObserver(() => this.layout())
    this.ro.observe(c)
  }

  private layout() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1
    const w = c.clientWidth, h = c.clientHeight
    if (!w || !h) return
    this.offset.x += (w - this.width) / 2
    this.offset.y += (h - this.height) / 2
    this.width = w; this.height = h
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (this.fitting) this.fit()
    else this.draw()
  }

  setImage(bitmap: Bitmap) {
    this.cancel()
    this.image = bitmap
    this.layout()
    this.fit()
  }

  update(items: Item[], selected: string, hovered: string) {
    this.items = items.filter((i): i is VisualItem => i.kind !== 'text')
    this.selected = selected
    this.hovered = hovered
    this.draw()
  }

  fit(actual = false) {
    if (!this.image) return
    this.fitting = !actual
    this.scale = actual ? 1 : Math.min(2, Math.max(1, this.width - 48) / this.image.width,
      Math.max(1, this.height - 48) / this.image.height)
    this.offset = {
      x: (this.width - this.image.width * this.scale) / 2,
      y: (this.height - this.image.height * this.scale) / 2
    }
    this.actions.zoom(this.scale)
    this.draw()
  }

  zoom(factor: number, p = { x: this.width / 2, y: this.height / 2 }) {
    if (!this.image || this.drag) return
    this.fitting = false
    const next = clamp(this.scale * factor, 64, .001)
    this.offset = {
      x: p.x - (p.x - this.offset.x) * next / this.scale,
      y: p.y - (p.y - this.offset.y) * next / this.scale
    }
    this.scale = next
    this.actions.zoom(next)
    this.draw()
  }

  reveal(id: string) {
    const item = this.items.find(i => i.id === id)
    if (!item) return
    const s = this.project(item)
    const w = s.kind === 'box' ? s.w : 0, h = s.kind === 'box' ? s.h : 0
    if (s.x >= 10 && s.y >= 10 && s.x + w < this.width - 10 && s.y + h < this.height - 10) return
    this.offset.x += this.width / 2 - s.x - w / 2
    this.offset.y += this.height / 2 - s.y - h / 2
    this.fitting = false
    this.draw()
  }

  private project(item: Geometry): Geometry {
    const x = this.offset.x + item.x * this.scale, y = this.offset.y + item.y * this.scale
    return item.kind === 'box'
      ? { x, y, kind: 'box', w: item.w * this.scale, h: item.h * this.scale }
      : { x, y, kind: 'pin' }
  }

  private area(): Rect {
    return { ...this.offset, w: this.image!.width * this.scale, h: this.image!.height * this.scale }
  }

  private point(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private pixel(p: Point) {
    return {
      x: clamp(Math.round((p.x - this.offset.x) / this.scale), this.image!.width),
      y: clamp(Math.round((p.y - this.offset.y) / this.scale), this.image!.height)
    }
  }

  private hit(p: Point): { item: VisualItem; corner?: string } | undefined {
    const selected = this.items.find(item => item.id === this.selected)
    if (selected) {
      const corner = corners(this.project(selected)).find(c => Math.abs(p.x - c.x) <= 7 && Math.abs(p.y - c.y) <= 7)
      if (corner) return { item: selected, corner: corner.key }
    }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i], shape = this.project(item)
      if (inside(p, badge(shape, i + 1, this.area(), 1))) return { item }
      if (shape.kind === 'pin' ? hitPin(shape, p, this.area().y) : inside(p, shape)) return { item }
    }
  }

  private down(e: PointerEvent) {
    if (!this.image || this.drag || e.button > 1) return
    e.preventDefault()
    this.canvas.focus({ preventScroll: true })
    const origin = this.point(e), start = this.pixel(origin)
    const base = { origin, start, pointer: e.pointerId }
    if (this.space || e.button === 1) {
      this.drag = { ...base, mode: 'pan', offset: { ...this.offset } }
      this.canvas.style.cursor = 'grabbing'
    } else {
      const hit = e.altKey && this.tool !== 'select' ? undefined : this.hit(origin)
      this.actions.select(hit?.item.id || '')
      if (hit) this.drag = { ...base, mode: 'edit', ...hit }
      else if (this.tool !== 'select' && inside(origin, this.area())) this.drag = { ...base, mode: this.tool }
    }
    if (this.drag) this.canvas.setPointerCapture(e.pointerId)
  }

  private motion(e: PointerEvent) {
    if (!this.image) return
    const p = this.point(e), drag = this.drag
    if (!drag) {
      const hit = this.hit(p)
      this.actions.hover(hit?.item.id || '')
      this.canvas.style.cursor = this.space ? 'grab' : hit?.corner ? hit.corner + '-resize' :
        hit ? 'move' : this.tool === 'select' ? 'default' : 'crosshair'
      return
    }
    if (e.pointerId !== drag.pointer) return
    const end = this.pixel(p)
    if (drag.mode === 'pan') {
      this.fitting = false
      this.offset = { x: drag.offset.x + p.x - drag.origin.x, y: drag.offset.y + p.y - drag.origin.y }
    } else if (drag.mode === 'box') {
      this.draft = rectangle(drag.start, end)
    } else if (drag.mode === 'edit') {
      const dx = Math.round((p.x - drag.origin.x) / this.scale)
      const dy = Math.round((p.y - drag.origin.y) / this.scale)
      this.preview = !dx && !dy ? undefined : drag.corner
        ? resize(drag.item, drag.corner, dx, dy, this.image) as VisualItem
        : move(drag.item, dx, dy, this.image) as VisualItem
    }
    this.draw()
  }

  private up(e: PointerEvent) {
    if (e.pointerId !== this.drag?.pointer) return
    this.motion(e)
    const drag = this.drag, draft = this.draft, preview = this.preview
    this.cancel()
    if (drag.mode === 'pin') {
      this.actions.create({
        kind: 'pin',
        page: 1,
        pageWidth: this.image?.width,
        pageHeight: this.image?.height,
        ...drag.start
      })
    }
    if (draft) {
      this.actions.create({
        ...draft,
        page: 1,
        pageWidth: this.image?.width,
        pageHeight: this.image?.height
      })
    }
    if (preview) this.actions.adjust(preview)
  }

  cancel() {
    this.drag = this.preview = this.draft = undefined
    this.canvas.style.cursor = this.space ? 'grab' : this.tool === 'select' ? 'default' : 'crosshair'
    this.draw()
  }

  draw() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.paint() })
  }

  private paint() {
    const ctx = this.ctx
    ctx.clearRect(0, 0, this.width, this.height)
    if (!this.image) return
    const a = this.area()
    ctx.save()
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--orca-card').trim()
    ctx.fillRect(a.x, a.y, a.w, a.h)
    ctx.imageSmoothingEnabled = this.scale < 4
    ctx.drawImage(this.image, a.x, a.y, a.w, a.h)
    this.items.forEach((item, i) => {
      const shape = this.project(this.preview?.id === item.id ? this.preview : item)
      overlay(ctx, shape, i + 1, a, 1, item.id === this.selected || item.id === this.hovered)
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
    })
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

  dispose() {
    if (this.frame) cancelAnimationFrame(this.frame)
    this.ro.disconnect()
    this.canvas.remove()
  }
}
