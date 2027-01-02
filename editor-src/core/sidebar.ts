import { formatPageLabel } from '../../shared/prompt'
import { addComment, editComment, removeComment, removeItem } from '../../shared/state'
import type { Comment, DocKind, Item, Review, TextItem, VisualItem } from '../../shared/types'
import { button, el, field, grow, icon } from './ui'

type Actions = {
  get(): Review
  getDocKind(): DocKind
  getPageLabel(page: number): string | undefined
  supportsText(): boolean
  renderThumbnail(item: VisualItem): Promise<HTMLCanvasElement | null> | HTMLCanvasElement | null
  commit(next: Review, merge?: boolean): void
  select(id: string): void
  hover(id: string): void
}

type Card = {
  node: HTMLElement
  item: Item
  input: HTMLTextAreaElement
  badge: HTMLElement
  compose: HTMLElement
  edit?: { id: string; input: HTMLTextAreaElement }
}

type Filter = 'all' | 'unsent' | 'page'

export function sidebarRows(items: Item[], filter: Filter, currentPage: number) {
  return items.map((item, i) => ({ item, number: i + 1, page: item.page ?? 1 }))
    .filter(row => filter === 'all' || (filter === 'page' ? row.page === currentPage : !row.item.sentAt))
    .sort((a, b) => a.page - b.page)
}

export function showComposer(item: Item, selected: string, draft: string) {
  return item.id === selected || !item.comments.length || !!draft.trim()
}

export function noteExpanded(value: string, editing: boolean) {
  return editing || !!value.trim()
}

export function itemSummary(item: Item, pageLabel: string) {
  const snippet = item.kind === 'text' ? item.quote : item.extractedText
  return item.semanticTarget?.trim() || item.sourceRange?.heading?.trim() || pageLabel ||
    snippet?.trim().slice(0, 60) || (item.kind === 'box' ? '框选区域' : item.kind === 'pin' ? '标记位置' : '文本选区')
}

export class Sidebar {
  readonly node = el('aside')
  private note = field('对整份文件的修改要求…')
  private addNote = button('+ 添加全局说明（可选）', () => {
    this.updateNote(true)
    grow(this.note)
    this.note.focus()
  })
  private filters = el('div', 'filters')
  private filter: Filter = 'all'
  private page = 1
  private total = 1
  private groups = new Map<number, HTMLElement>()
  private noMatches = el('div', 'no-matches')
  private list = el('section', 'list')
  private hints = el('div', 'hints')
  private selected = ''
  private cards = new Map<string, Card>()
  private docKey = ''
  private merge = false

  constructor(private actions: Actions) {
    const top = el('div', 'note')
    top.append(this.addNote, this.note)
    this.note.oninput = () => {
      this.actions.commit({ ...actions.get(), globalNote: this.note.value }, this.merge)
      this.merge = true
    }
    this.note.onblur = () => { this.merge = false; this.updateNote(false) }
    this.updateNote(false)
    this.filters.hidden = true
    for (const key of ['all', 'unsent', 'page'] as const) {
      const btn = button('', () => { this.filter = key; this.sync() })
      btn.dataset.filter = key
      this.filters.append(btn)
    }
    const empty = el('div', 'empty')
    const art = el('div', 'art')
    art.append(icon('box'), icon('pin'))
    empty.append(art, el('strong', '', '标出需要修改的位置'), this.hints)
    this.node.append(top, this.filters, this.list, empty)
  }

  private updateNote(editing: boolean) {
    this.addNote.hidden = noteExpanded(this.note.value, editing)
    this.note.hidden = !this.addNote.hidden
    this.addNote.setAttribute('aria-expanded', String(this.addNote.hidden))
  }

  reset(docKey: string, docKind: DocKind) {
    if (this.docKey === docKey && this.hints.dataset.text === String(this.actions.supportsText())) return
    if (this.docKey !== docKey) {
      this.docKey = docKey
      this.filter = 'all'
      this.list.replaceChildren()
      this.cards.clear()
      this.groups.clear()
    }
    this.note.placeholder = docKind === 'image' ? '对整张图的要求…' : '对整份文档的修改要求…'
    this.hints.dataset.text = String(this.actions.supportsText())
    this.hints.replaceChildren()
    const hint = (key: string, text: string) => {
      const row = el('div')
      row.append(text, el('kbd', '', key))
      this.hints.append(row)
    }
    hint('R', '拖拽画框')
    hint('P', '打点标记')
    if (this.actions.supportsText()) hint('T', '划选文字')
    hint('⌘⇧Enter', '发送给 Agent')
  }

  setPage(page: number, total: number) {
    if (this.total !== total || (this.page !== page && this.filter === 'page')) this.sync(page, total)
    else this.page = page
  }

  private pageLabel(page: number) {
    return formatPageLabel(this.actions.getDocKind(), page, this.actions.getPageLabel(page))
  }

  sync(page = this.page, total = this.total) {
    this.page = page
    this.total = total
    const { items, globalNote } = this.actions.get()
    if (globalNote !== this.note.value) {
      this.note.value = globalNote
      this.merge = false
    }
    this.updateNote(document.activeElement === this.note)
    if (!this.note.hidden) grow(this.note)
    if (!items.length || (total <= 1 && this.filter === 'page')) this.filter = 'all'
    this.filters.hidden = !items.length
    const labels = { all: `全部 (${items.length})`, unsent: `未发送 (${items.filter(i => !i.sentAt).length})`, page: '当前页' }
    for (const btn of Array.from(this.filters.querySelectorAll('button'))) {
      const key = btn.dataset.filter as Filter
      btn.textContent = btn.title = labels[key]
      btn.setAttribute('aria-label', labels[key])
      btn.hidden = key === 'page' && total <= 1
      btn.setAttribute('aria-pressed', String(this.filter === key))
    }
    const ids = new Set(items.map(i => i.id))
    for (const [id, card] of this.cards) {
      if (!ids.has(id)) {
        card.node.remove()
        this.cards.delete(id)
      }
    }
    // Keep filtered cards and their drafts alive, but out of the layout.
    const rows = sidebarRows(items, this.filter, page)
    const visible = new Set(rows.map(row => row.item.id))
    for (const item of items) {
      const old = this.cards.get(item.id)
      const card = old?.item === item ? old : this.makeCard(item, old?.input.value)
      if (old && card !== old) old.node.replaceWith(card.node)
      card.node.hidden = !visible.has(item.id)
      this.cards.set(item.id, card)
    }
    const order: HTMLElement[] = []
    const grouped = new Set<number>()
    for (const { item, number, page } of rows) {
      if (total > 1 && !grouped.has(page)) {
        const heading = this.groups.get(page) ?? el('div', 'page-group')
        heading.textContent = this.pageLabel(page)
        this.groups.set(page, heading)
        grouped.add(page)
        order.push(heading)
      }
      const card = this.cards.get(item.id)!
      card.badge.textContent = '#' + number
      order.push(card.node)
    }
    for (const [page, heading] of this.groups) {
      if (!grouped.has(page)) { heading.remove(); this.groups.delete(page) }
    }
    if (items.length && !rows.length) {
      this.noMatches.textContent = this.filter === 'page' ? '当前页暂无批注' : '暂无未发送的批注'
      order.push(this.noMatches)
    } else this.noMatches.remove()
    order.forEach((node, i) => {
      if (this.list.children[i] !== node) this.list.insertBefore(node, this.list.children[i] ?? null)
    })
    for (const { item } of rows) {
      const card = this.cards.get(item.id)!
      if (card.input.value) grow(card.input)
    }
  }

  highlight(selected: string, hover: string) {
    this.selected = selected
    for (const [id, card] of this.cards) {
      card.node.classList.toggle('selected', id === selected)
      card.node.classList.toggle('hover', id === hover)
      card.compose.hidden = !showComposer(card.item, selected, card.input.value)
    }
  }

  reveal(id: string, focus = false, explicit = false) {
    const card = this.cards.get(id)
    if (!card || this.node.hidden) return
    if (card.node.hidden) {
      if (!focus && !explicit) return
      this.filter = 'all'
      this.sync()
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    card.node.scrollIntoView({ behavior: reduced || focus ? 'instant' : 'smooth', block: 'nearest', inline: 'nearest' })
    if (focus) {
      card.input.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      card.input.focus({ preventScroll: true })
    }
  }

  /** Recomputes textarea heights after the sidebar becomes visible or changes width. */
  reflow() {
    if (this.node.hidden) return
    grow(this.note)
    this.node.querySelectorAll('article textarea').forEach(input => grow(input as HTMLTextAreaElement))
  }

  open() {
    this.node.hidden = false
    this.reflow()
  }

  get hasDrafts() {
    return Array.from(this.cards.values()).some(card => !!card.input.value.trim() || !!card.edit)
  }

  flushDrafts() {
    let next = this.actions.get()
    for (const [id, card] of this.cards) {
      if (card.edit) next = editComment(next, id, card.edit.id, card.edit.input.value)
      if (card.input.value.trim()) {
        next = addComment(next, id, card.input.value)
        card.input.value = ''
      }
    }
    if (next !== this.actions.get()) this.actions.commit(next)
  }

  private formatReadout(item: Item): string {
    const pageLabel = this.pageLabel(item.page ?? 1)
    const lineLabel = item.sourceRange
      ? (item.sourceRange.startLine === item.sourceRange.endLine
          ? `L${item.sourceRange.startLine}`
          : `L${item.sourceRange.startLine}–${item.sourceRange.endLine}`)
      : ''
    if (item.kind === 'text') {
      return [pageLabel, lineLabel, item.sourceRange?.heading].filter(Boolean).join(' · ') || '文本选区'
    }
    const box = item.kind === 'box'
    const coords = `${item.x},${item.y}${box ? ` · ${item.w}×${item.h}` : ''}`
    return [pageLabel, lineLabel, coords].filter(Boolean).join(' · ')
  }

  private makeCard(item: Item, draft = '') {
    const { actions } = this, id = item.id
    const node = el('article')
    const head = el('header')
    const badge = el('b', 'badge badge-' + item.kind)
    const summary = itemSummary(item, this.pageLabel(item.page ?? 1))
    const readout = el('span', 'coord', summary)
    readout.title = [...new Set([summary, this.formatReadout(item)])].join(' · ')
    head.append(badge, readout)
    if (item.orphaned) head.append(el('span', 'orphan-badge', '已变动'))
    if (item.sentAt) head.append(el('span', 'sent', '已发送'))
    const del = button('删除批注', () => actions.commit(removeItem(actions.get(), id)), 'trash')
    del.className = 'danger'
    head.append(del)
    node.append(head)

    if (item.kind === 'text') {
      const preview = this.buildTextPreview(item)
      node.append(preview)
    } else {
      const preview = el('div', 'preview')
      node.append(preview)
      void Promise.resolve(actions.renderThumbnail(item)).then(canvas => {
        if (canvas) preview.replaceChildren(canvas)
        else preview.hidden = true
      }).catch(() => { preview.hidden = true })
      if (item.extractedText?.trim()) {
        const snippet = el('div', 'extracted-snippet', item.extractedText.trim())
        snippet.title = item.extractedText.trim()
        node.append(snippet)
      }
    }

    const input = field('添加批注…', draft)
    const compose = el('div', 'compose')
    compose.hidden = !showComposer(item, this.selected, draft)
    const card: Card = { node, item, input, badge, compose }
    for (const comment of item.comments) this.comment(card, comment)
    const submit = () => {
      if (!input.value.trim()) return
      const next = addComment(actions.get(), id, input.value)
      input.value = ''
      actions.commit(next)
      this.reveal(id, true)
    }
    input.onkeydown = e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.isComposing) {
        e.preventDefault()
        submit()
      }
    }
    compose.append(input, button('添加批注 · Enter', submit, 'enter'))
    node.append(compose)
    node.onpointerenter = () => actions.hover(id)
    node.onpointerleave = () => actions.hover('')
    node.onpointerdown = e => { if (!(e.target as Element).closest('button')) actions.select(id) }
    node.onclick = e => {
      if (!(e.target as Element).closest('button, textarea') && !window.getSelection()?.toString()) {
        input.focus({ preventScroll: true })
      }
    }
    input.onfocus = () => { if (this.selected !== id) actions.select(id) }
    return card
  }

  private buildTextPreview(item: TextItem) {
    const box = el('div', 'quote-preview')
    const text = el('blockquote', '', item.quote)
    box.append(text)
    if (item.sourceRange?.heading) {
      box.append(el('small', '', item.sourceRange.heading))
    }
    return box
  }

  private comment(card: Card, comment: Comment) {
    const id = card.item.id
    const { actions } = this
    const row = el('div', 'comment')
    const tools = el('div', 'comment-tools')
    const text = el('p', '', comment.text)
    const edit = () => {
      if (card.edit) { card.edit.input.focus(); return }
      const input = field('编辑批注', comment.text)
      card.edit = { id: comment.id, input }
      const save = () => {
        if (!input.value.trim()) return
        actions.commit(editComment(actions.get(), id, comment.id, input.value))
      }
      const cancel = () => {
        card.edit = undefined
        row.replaceChildren(text, tools)
      }
      const buttons = el('div', 'edit-buttons')
      buttons.append(button('取消', cancel), button('保存', save))
      row.replaceChildren(input, buttons)
      grow(input)
      input.focus()
      input.onkeydown = e => {
        if (e.key === 'Escape') { e.stopPropagation(); cancel() }
        if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          save()
        }
      }
    }
    tools.append(button('编辑批注', edit, 'edit'), button('删除批注', () =>
      actions.commit(removeComment(actions.get(), id, comment.id)), 'trash'))
    row.append(text, tools)
    card.node.append(row)
  }
}
