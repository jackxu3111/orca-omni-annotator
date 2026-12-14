import type {
  Anchor,
  AnySavedReview,
  Item,
  NormRect,
  PageSize,
  Review,
  SavedReview,
  SavedReviewV2,
  Size,
  SourceRange,
  TextAnchor,
  VisualAnchor
} from './types'

export const blank = (): Review => ({ items: [], globalNote: '' })
export const clamp = (n: number, max: number, min = 0) => Math.max(min, Math.min(max, n))
export const newId = (): string => globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + Math.random().toString(36).slice(2)

export function isVisualItem(item: Item): item is VisualAnchor & { id: string; comments: Item['comments']; sentAt?: number; orphaned?: boolean } {
  return item.kind === 'box' || item.kind === 'pin'
}

export function isTextItem(item: Item): item is TextAnchor & { id: string; comments: Item['comments']; sentAt?: number; orphaned?: boolean } {
  return item.kind === 'text'
}

export function addItem(review: Review, anchor: Anchor, id = newId()): Review {
  if (anchor.kind === 'box' && (anchor.w < 6 || anchor.h < 6)) return review
  if (anchor.kind === 'text' && !anchor.quote.trim()) return review
  return { ...review, items: [...review.items, { ...anchor, id, comments: [] }] }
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
  if (item.kind === 'text') return item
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
    if (rest.kind === 'text') return { ...rest }
    if (rest.kind === 'pin') return { ...rest, x: scaleX(rest.x), y: scaleY(rest.y) }
    const x = Math.min(to.width - 1, scaleX(rest.x)), y = Math.min(to.height - 1, scaleY(rest.y))
    return { ...rest, x, y, w: Math.max(1, scaleX(rest.x + rest.w) - x),
      h: Math.max(1, scaleY(rest.y + rest.h) - y) }
  })
  return { globalNote: review.globalNote, items }
}

export type TextReanchorResult = {
  page: number
  rects: NormRect[]
  sourceRange?: SourceRange
}

export function remapDocumentReview(
  prev: Review,
  prevPages: PageSize[],
  nextPages: PageSize[],
  reanchorText?: (anchor: TextAnchor) => TextReanchorResult | null
): Review {
  const items: Item[] = prev.items.map((item): Item => {
    const { sentAt, orphaned, ...rest } = item
    if (rest.kind === 'text') {
      const { sourceRange: _oldRange, ...base } = rest
      const found = reanchorText?.(rest)
      if (!found) return { ...rest, orphaned: true }
      return {
        ...base,
        page: found.page,
        rects: found.rects,
        ...(found.sourceRange ? { sourceRange: found.sourceRange } : {})
      }
    }
    const page = rest.page ?? 1
    const from = prevPages[page - 1] ?? (rest.pageWidth && rest.pageHeight ? { width: rest.pageWidth, height: rest.pageHeight } : undefined)
    const to = nextPages[page - 1]
    if (!to) return { ...rest, orphaned: true }
    if (!from || from.width <= 0 || from.height <= 0) {
      return { ...rest, page, pageWidth: to.width, pageHeight: to.height }
    }
    const scaleX = (x: number) => clamp(Math.round(x * to.width / from.width), to.width)
    const scaleY = (y: number) => clamp(Math.round(y * to.height / from.height), to.height)
    if (rest.kind === 'pin') {
      return { ...rest, page, pageWidth: to.width, pageHeight: to.height, x: scaleX(rest.x), y: scaleY(rest.y) }
    }
    const x = Math.min(to.width - 1, scaleX(rest.x))
    const y = Math.min(to.height - 1, scaleY(rest.y))
    return {
      ...rest,
      page,
      pageWidth: to.width,
      pageHeight: to.height,
      x,
      y,
      w: Math.max(1, scaleX(rest.x + rest.w) - x),
      h: Math.max(1, scaleY(rest.y + rest.h) - y)
    }
  })
  return { globalNote: prev.globalNote, items }
}

export function migrateSavedReview(raw: unknown): SavedReviewV2 | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Partial<AnySavedReview>
  if (!Array.isArray(data.items) || typeof data.sha256 !== 'string') return null
  const globalNote = typeof data.globalNote === 'string' ? data.globalNote : ''
  const updatedAt = typeof data.updatedAt === 'number' ? data.updatedAt : Date.now()
  if (data.schemaVersion === 1) {
    const v1 = data as SavedReview
    const width = Math.max(1, Number(v1.width) || 1)
    const height = Math.max(1, Number(v1.height) || 1)
    const items: Item[] = v1.items.map(item => isVisualItem(item) ? {
      ...item,
      page: item.page ?? 1,
      pageWidth: item.pageWidth ?? width,
      pageHeight: item.pageHeight ?? height
    } : item)
    return {
      schemaVersion: 2,
      docKind: 'image',
      renderEngine: 'native',
      sha256: v1.sha256,
      ...(v1.fileName ? { fileName: v1.fileName } : {}),
      ...(v1.filePath ? { filePath: v1.filePath } : {}),
      pageCount: 1,
      pages: [{ width, height }],
      width,
      height,
      items,
      globalNote,
      ...(v1.lastSentAt ? { lastSentAt: v1.lastSentAt } : {}),
      ...(v1.lastSentTarget ? { lastSentTarget: v1.lastSentTarget } : {}),
      updatedAt
    }
  }
  if (data.schemaVersion === 2 && data.docKind && Array.isArray(data.pages)) {
    const v2 = data as SavedReviewV2
    const renderEngine = v2.renderEngine === 'native'
      ? 'native'
      : v2.renderEngine === 'builtin'
        ? 'builtin'
        : (v2.docKind === 'docx' || v2.docKind === 'pptx' ? 'builtin' : 'native')
    return {
      ...v2,
      globalNote,
      pageCount: Math.max(1, v2.pageCount || v2.pages.length || 1),
      renderEngine,
      updatedAt
    }
  }
  return null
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
