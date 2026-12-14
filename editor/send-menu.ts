import type { ImageInfo, LiveTarget, Review, Target } from '../shared/types'
import { formatAnnotationPrompt } from '../shared/prompt'
import { agentLogo, button, el, icon } from './ui'
import type { Bitmap } from './hash'
import { renderAnnotatedImage, transfer, upload } from './export'

export type Snapshot = { info: ImageInfo; bitmap: Bitmap; review: Review; resolved: Promise<void> }
type Actions = {
  snapshot(): Snapshot
  delivered(snapshot: Snapshot, label: string, keep: boolean): void
  toast(message: string): void
}

export class SendMenu {
  readonly send = button('发送给 Agent', () => this.toggle(), 'send')
  readonly copy = button('复制指令和批注图路径', () => this.run('copy'), 'copy')
  readonly save = button('导出 PNG', () => this.run('save'), 'save')
  private pop = el('div', 'popover')
  private list = el('div', 'targets')
  private now = el('input')
  private count = el('span')
  private busy = false
  private ready = false
  private generation = 0
  constructor(private actions: Actions) {
    this.send.className = 'send'
    this.send.append(this.count)
    this.send.setAttribute('aria-haspopup', 'dialog')
    this.send.setAttribute('aria-expanded', 'false')
    this.pop.hidden = true
    this.pop.setAttribute('role', 'dialog')
    this.pop.setAttribute('aria-label', '发送到 Agent')
    const head = el('header')
    head.append(el('strong', '', '发送到 Agent'), button('刷新目标', () => this.refresh(), 'refresh'))
    const label = el('label')
    this.now.type = 'checkbox'
    label.append(this.now, '忙碌时立即插队 (--now)')
    const footer = button('仅导出批注图并复制指令', () => this.run('copy'))
    footer.prepend(icon('copy'))
    this.pop.append(head, label, this.list, footer)
    document.body.append(this.pop)
    document.addEventListener('pointerdown', e => {
      if (!this.pop.contains(e.target as Node) && !this.send.contains(e.target as Node)) this.close()
    })
    if (!orca.files?.saveAs) this.save.title = '当前环境不支持另存为 PNG'
    this.update([], false)
  }
  update(items: Review['items'], ready: boolean) {
    this.ready = ready
    const pending = items.filter(i => !i.sentAt).length
    this.count.textContent = String(pending)
    this.count.hidden = pending === 0
    this.send.title = pending ? '发送给 Agent (' + pending + ') · ⌘⇧Enter' : '发送给 Agent · ⌘⇧Enter'
    this.send.setAttribute('aria-label', this.send.title)
    this.send.disabled = this.copy.disabled = this.busy || !ready
    this.save.disabled = this.busy || !ready || !orca.files?.saveAs
  }
  close() {
    this.pop.hidden = true
    this.send.setAttribute('aria-expanded', 'false')
  }
  toggle() {
    if (this.send.disabled) return
    if (!this.pop.hidden) { this.close(); return }
    this.pop.hidden = false
    this.send.setAttribute('aria-expanded', 'true')
    this.now.disabled = true
    orca.settings.get('defaultSteerNow').then(v => { this.now.checked = v === true })
      .catch(() => { this.now.checked = false }).finally(() => { this.now.disabled = false })
    this.refresh()
  }
  private async refresh() {
    const generation = ++this.generation
    const loading = el('div', 'message', '获取发送目标…')
    loading.prepend(el('span', 'spinner'))
    this.list.replaceChildren(loading)
    try {
      const { targets, warning } = await orca.plugin.request('targets.list')
      if (generation !== this.generation) return
      const local = targets.filter(t => t.current), others = targets.filter(t => !t.current)
      this.list.replaceChildren(el('h4', '', '当前工作区'))
      if (!local.length) this.list.append(el('div', 'message', '暂无可用的 Chat 或终端'))
      local.forEach(t => this.list.append(this.row(t)))
      if (others.length) {
        const details = el('details')
        details.append(el('summary', '', '其他工作区 (' + others.length + ')'))
        let group: string | undefined
        for (const t of others) {
          if (t.workspaceId !== group) {
            group = t.workspaceId
            details.append(el('h4', '', [t.repo, t.workspace].filter(Boolean).join(' / ')))
          }
          details.append(this.row(t))
        }
        this.list.append(details)
      }
      if (targets.some(t => t.kind === 'terminal')) {
        this.list.append(el('small', '', '终端会直接输入并回车，请确认目标正在运行 Agent。'))
      }
      if (warning) this.list.append(el('small', '', warning))
    } catch {
      if (generation === this.generation) this.list.replaceChildren(el('div', 'message', '无法获取目标，请刷新重试'))
    }
  }
  private row(target: LiveTarget) {
    const btn = button(target.label, () => this.run(target))
    btn.replaceChildren(agentLogo(target.agent, target.kind))
    const dot = el('i', 'dot')
    dot.dataset.state = target.state || 'idle'
    dot.title = dot.dataset.state
    btn.title = [target.label, target.state, target.workspace, target.kind === 'terminal' ? target.terminalId : 'Chat'].join(' · ')
    btn.append(el('span', 'target-label', target.label), dot)
    return btn
  }

  private async clipboard(prompt: string) {
    try { await navigator.clipboard.writeText(prompt); return true } catch {
      const field = el('textarea', 'manual')
      field.value = prompt
      field.readOnly = true
      document.body.append(field)
      field.focus()
      field.select()
      try {
        if (document.execCommand('copy')) { field.remove(); return true }
      } catch { /* Isolated frame clipboard may be disabled. */ }
      field.onblur = () => field.remove()
      this.actions.toast('剪贴板不可用，按 ⌘C 复制已选中的指令')
      return false
    }
  }

  private async run(destination: Target | 'save' | 'copy') {
    if (this.busy || !this.ready) return
    this.close()
    this.busy = true
    const snapshot = this.actions.snapshot()
    const { review, bitmap, info } = snapshot
    this.update(review.items, true)
    this.send.classList.add('busy')
    try {
      const blob = await renderAnnotatedImage(bitmap, review.items)
      if (destination === 'save') {
        const saved = await orca.files!.saveAs({
          suggestedName: (info.fileName || 'Image').replace(/\.[^.]+$/, '') + '-annotated.png',
          mimeType: 'image/png', data: await blob.arrayBuffer()
        })
        if (saved.status === 'saved') this.actions.toast('已导出批注 PNG')
        return
      }
      await snapshot.resolved
      const annotatedImagePath = await upload(blob, info.fileName || 'Image', info.filePath)
      const payload = { width: info.width, height: info.height, ...(info.filePath ? { filePath: info.filePath } : {}),
        globalNote: review.globalNote, items: review.items, annotatedImagePath }
      if (destination === 'copy') {
        if (await this.clipboard(formatAnnotationPrompt(payload))) this.actions.toast('已复制指令和批注图路径')
        return
      }
      const behavior = await orca.settings.get('afterSendBehavior')
      const request = await transfer({
        target: destination, annotatedImagePath, payload, steerNow: this.now.checked
      })
      const result = await orca.plugin.request('annotations.send', request)
      this.actions.delivered(snapshot, result.targetLabel, behavior === 'keep')
      this.actions.toast('已发送至 ' + result.targetLabel)
    } catch (error) {
      this.actions.toast('操作失败 · ' + String(error instanceof Error ? error.message : error).slice(0, 160))
    } finally {
      this.busy = false
      this.send.classList.remove('busy')
      this.send.disabled = this.copy.disabled = !this.ready
      this.save.disabled = !this.ready || !orca.files?.saveAs
    }
  }
}
