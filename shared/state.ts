import type { Geometry, Item, Review, Size } from './types'

export const blank = (): Review => ({ items: [], globalNote: '' })
export const clamp = (n: number, max: number, min = 0) => Math.max(min, Math.min(max, n))
export const newId = (): string => globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + Math.random().toString(36).slice(2)

export function addItem(review: Review, shape: Geometry, id = newId()): Review {
  if (shape.kind === 'box' && (shape.w < 6 || shape.h < 6)) return review
  return { ...review, items: [...review.items, { ...shape, id, comments: [] }] }
}

// The array is the single source of numbering, even after deletion and undo.
export function removeItem(review: Review, id: string): Review {
  return { ...review, items: review.items.filter(i => i.id !== id) }
}

function update(review: Review, id: string, change: (item: Item) => Item): Review {
  return { ...review, items: review.items.map(item => {
    if (item.id !== id) return item
    const next = change(item)
    delete next.sentAt
    return next
  }) }
}

export function editGeometry(review: Review, shape: Item): Review {
  return update(review, shape.id, item => ({ ...shape, comments: item.comments }))
}

export function move(item: Item, dx: number, dy: number, size: Size): Item {
  const w = item.kind === 'box' ? item.w : 0
  const h = item.kind === 'box' ? item.h : 0
  return { ...item, x: clamp(item.x + dx, size.width - w), y: clamp(item.y + dy, size.height - h) }
}

export function resize(item: Item, corner: string, dx: number, dy: number, size: Size): Item {
  if (item.kind !== 'box') return item
  const right = item.x + item.w, bottom = item.y + item.h
  const x = corner.includes('w') ? clamp(item.x + dx, right - 1) : item.x
  const y = corner.includes('n') ? clamp(item.y + dy, bottom - 1) : item.y
  const w = (corner.includes('e') ? clamp(right + dx, size.width, x + 1) : right) - x
  const h = (corner.includes('s') ? clamp(bottom + dy, size.height, y + 1) : bottom) - y
  return { ...item, x, y, w, h }
}

export function remap(review: Review, from: Size, to: Size): Review {
  const scaleX = (x: number) => clamp(Math.round(x * to.width / from.width), to.width)
  const scaleY = (y: number) => clamp(Math.round(y * to.height / from.height), to.height)
  const items = review.items.map((item): Item => {
    const { sentAt, ...rest } = item
    if (rest.kind === 'pin') return { ...rest, x: scaleX(rest.x), y: scaleY(rest.y) }
    const x = Math.min(to.width - 1, scaleX(rest.x)), y = Math.min(to.height - 1, scaleY(rest.y))
    return { ...rest, x, y, w: Math.max(1, scaleX(rest.x + rest.w) - x),
      h: Math.max(1, scaleY(rest.y + rest.h) - y) }
  })
  return { globalNote: review.globalNote, items }
}

export function addComment(review: Review, id: string, text: string, commentId = newId(), now = Date.now()) {
  if (!text.trim()) return review
  return update(review, id, item => ({ ...item, comments: [
    ...item.comments, { id: commentId, text: text.trim(), createdAt: now }
  ] }))
}

export function editComment(review: Review, id: string, commentId: string, text: string, now = Date.now()) {
  if (!text.trim()) return review
  return update(review, id, item => ({ ...item, comments: item.comments.map(c =>
    c.id === commentId ? { ...c, text: text.trim(), updatedAt: now } : c) }))
}

export function removeComment(review: Review, id: string, commentId: string) {
  return update(review, id, item => ({ ...item, comments: item.comments.filter(c => c.id !== commentId) }))
}

export function sent(review: Review, label: string, keep: boolean, now = Date.now()): Review {
  return { ...(keep ? { ...review, items: review.items.map(i => ({ ...i, sentAt: now })) } : blank()),
    lastSentTarget: label, lastSentAt: now }
}

export class History {
  private past: Review[] = []
  private future: Review[] = []
  constructor(public current: Review = blank()) {}
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  commit(next: Review, merge = false) {
    if (this.current === next) return
    if (!merge || !this.canUndo || this.canRedo) this.past.push(this.current)
    if (this.past.length > 100) this.past.shift()
    this.current = next
    this.future = []
  }
  undo() {
    if (!this.canUndo) return
    this.future.push(this.current)
    this.current = this.past.pop()!
  }
  redo() {
    if (!this.canRedo) return
    this.past.push(this.current)
    this.current = this.future.pop()!
  }
}
