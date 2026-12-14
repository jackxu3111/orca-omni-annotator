import { formatPageLabel } from '../../shared/prompt'
import { addComment, editComment, removeComment, removeItem } from '../../shared/state'
import type { Comment, DocKind, Item, Review, TextItem, VisualItem } from '../../shared/types'
import { button, el, field, grow, icon } from './ui'

type Actions = {
  get(): Review
  getDocKind(): DocKind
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
  edit?: { id: string; input: HTMLTextAreaElement }
}

export class Sidebar {
  readonly node = el('aside')
  private note = field('对整份文件的修改要求…')
  private list = el('section', 'list')
  private emptyTitle = el('strong', '', '在文件上标出需要修改的位置')
  private emptyHint1 = el('div', '', '划选文字添加批注 (T) · 拖拽画框 (R) · 打点 (P)')
  private emptyHint2 = el('div', '', '⌘⇧Enter 一键发送给 Agent')
  private cards = new Map<string, Card>()
  private docKey = ''
  private merge = false

  constructor(private actions: Actions) {
    const top = el('div', 'note')
    top.append(el('strong', '', '全局说明'), this.note)
    this.note.oninput = () => {
      this.actions.commit({ ...actions.get(), globalNote: this.note.value }, this.merge)
      this.merge = true
    }
    this.note.onblur = () => { this.merge = false }
    const empty = el('div', 'empty')
    const art = el('div', 'art')
    art.append(icon('box'), icon('pin'))
    empty.append(art, this.emptyTitle, this.emptyHint1, this.emptyHint2)
    this.node.append(top, this.list, empty)
  }

  reset(docKey: string, docKind: DocKind) {
    if (this.docKey !== docKey) {
      this.docKey = docKey
      this.list.replaceChildren()
      this.cards.clear()
    }
    if (docKind === 'image') {
      this.note.placeholder = '对整张图的要求…'
      this.emptyTitle.textContent = '在图上标出需要修改的位置'
      this.emptyHint1.textContent = '拖拽画框 (R) · 点选打点 (P)'
      this.emptyHint2.textContent = '空格拖动画布 · ⌘⇧Enter 发送'
    } else {
      this.note.placeholder = '对整份文档的修改要求…'
      this.emptyTitle.textContent = '划选文字或画框标出需要修改的位置'
      this.emptyHint1.textContent = '划选文字 (T) · 拖拽画框 (R) · 点选打点 (P)'
      this.emptyHint2.textContent = '⌘F 查找 · ⌘⇧Enter 发送给 Agent'
    }
  }

  sync() {
    const { items, globalNote } = this.actions.get()
    if (globalNote !== this.note.value) {
      this.note.value = globalNote
      this.merge = false
      grow(this.note)
    }
    const ids = new Set(items.map(i => i.id))
    for (const [id, card] of this.cards) {
      if (!ids.has(id)) {
        card.node.remove()
        this.cards.delete(id)
      }
    }
    items.forEach((item, i) => {
      const old = this.cards.get(item.id)
      const card = old?.item === item ? old : this.makeCard(item, old?.input.value)
      if (old && card !== old) old.node.replaceWith(card.node)
      if (this.list.children[i] !== card.node) this.list.insertBefore(card.node, this.list.children[i] || null)
      card.badge.textContent = '#' + (i + 1)
      this.cards.set(item.id, card)
      if (card !== old && card.input.value) grow(card.input)
    })
  }

  highlight(selected: string, hover: string) {
    for (const [id, { node }] of this.cards) {
      node.classList.toggle('selected', id === selected)
      node.classList.toggle('hover', id === hover)
    }
  }

  reveal(id: string, focus = false) {
    const card = this.cards.get(id)
    if (!card || this.node.hidden) return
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
    const docKind = this.actions.getDocKind()
    const pageLabel = formatPageLabel(docKind, item.page ?? 1)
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
    const badge = el('b', 'badge')
    const kindText = item.kind === 'text' ? '文本' : item.kind === 'box' ? 'Box' : 'Pin'
    const coords = this.formatReadout(item)
    const readout = el('span', 'coord', coords)
    readout.title = coords
    head.append(badge, el('span', 'kind', kindText), readout)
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
    const card: Card = { node, item, input, badge }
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
    const compose = el('div', 'compose')
    compose.append(input, button('添加批注 · Enter', submit, 'enter'))
    node.append(compose)
    node.onpointerenter = () => actions.hover(id)
    node.onpointerleave = () => actions.hover('')
    node.onpointerdown = e => { if (!(e.target as Element).closest('button')) actions.select(id) }
    input.onfocus = () => actions.select(id)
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
