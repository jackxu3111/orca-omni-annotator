import { panelRequest } from './channel'
import { formatDocumentPrompt, formatPageLabel } from '../../shared/prompt'
import type {
  AnnotatedPageRef,
  DocumentInfo,
  DocumentPromptInput,
  InstalledAgent,
  LiveTarget,
  Review,
  Target,
  VisualItem
} from '../../shared/types'
import type { DocumentAdapter } from './adapter'
import { transfer, upload } from './export'
import { describeLauncher, formatSendButtonLabel, formatTargetMeta, groupLaunchers, menuTooltipPosition } from './send-menu-format'
import { agentLogo, button, el, icon } from './ui'

export type DocumentSnapshot = {
  info: DocumentInfo
  review: Review
  adapter: DocumentAdapter
  resolved: Promise<void>
}

type Actions = {
  snapshot(): DocumentSnapshot
  delivered(snapshot: DocumentSnapshot, label: string, keep: boolean): void
  clear(): void
  toast(message: string): void
}

export class SendMenu {
  readonly send = button('发送批注', () => this.toggle(), 'send')
  readonly copy = button('复制批注指令', () => this.run('copy'), 'copy')
  readonly save = button('导出标注 PNG', () => this.run('save'), 'save')
  private pop = el('div', 'popover')
  private header = el('div', 'menu-header')
  private refreshBtn = button('刷新目标', () => void this.refresh(), 'refresh')
  private body = el('div', 'popover-body')
  private footer = el('div', 'menu-footer')
  private tooltip = el('div', 'menu-tooltip')
  private copyBtn: HTMLButtonElement
  private clearBtn: HTMLButtonElement
  private now = el('input')
  private sendLabel = el('span', 'send-label', '发送批注')
  private sendShort = el('span', 'send-short', '发送')
  private progress = el('span', 'export-progress')
  private busy = false
  private ready = false
  private hasClearable = false
  private generation = 0
  private tooltipTimer: number | undefined
  private tooltipScrollTop = 0

  constructor(private actions: Actions) {
    this.send.className = 'send'
    const chevron = icon('chevronDown')
    chevron.classList.add('send-chevron')
    this.progress.hidden = true
    this.progress.setAttribute('aria-live', 'polite')
    this.send.append(this.sendLabel, this.sendShort, this.progress, chevron)
    this.send.setAttribute('aria-haspopup', 'dialog')
    this.send.setAttribute('aria-expanded', 'false')

    this.pop.hidden = true
    this.pop.setAttribute('role', 'dialog')
    this.pop.setAttribute('aria-label', '发送批注')
    this.now.type = 'checkbox'

    this.refreshBtn.className = 'menu-refresh'
    this.header.append(el('span', '', '发送批注至'), this.refreshBtn)

    this.tooltip.hidden = true
    this.tooltip.setAttribute('role', 'tooltip')

    this.copyBtn = button('复制批注', () => this.run('copy'), 'copy')
    this.copyBtn.className = 'menu-action'
    this.copyBtn.title = '复制结构化批注指令（按需导出 PNG）'
    this.copyBtn.replaceChildren(icon('copy'), el('span', '', '复制批注'))

    this.clearBtn = button('清除批注…', () => {
      if (this.clearBtn.disabled) return
      this.close()
      this.actions.clear()
    }, 'trash')
    this.clearBtn.className = 'menu-action danger-text'
    this.clearBtn.title = '清除全部批注 · 可按 ⌘Z 撤销'
    this.clearBtn.replaceChildren(icon('trash'), el('span', '', '清除批注…'))

    this.footer.append(this.copyBtn, this.clearBtn)
    this.pop.append(this.header, this.body, this.footer)
    document.body.append(this.pop, this.tooltip)
    this.pop.addEventListener('keydown', e => this.navigate(e))
    window.addEventListener('blur', () => this.hideTooltip())
    window.addEventListener('resize', () => this.hideTooltip())
    this.body.addEventListener('scroll', () => {
      // scrollIntoView can dispatch after the newly focused row has shown its tip.
      if (this.body.scrollTop !== this.tooltipScrollTop) this.hideTooltip()
    }, { passive: true })
    const closeOutside = (e: Event) => {
      if (this.pop.hidden || !(e.target instanceof Node)) return
      if (!this.pop.contains(e.target) && !this.send.contains(e.target)) this.close()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    // Consume Escape before the editor's document shortcuts cancel a selection or search.
    document.addEventListener('keydown', e => {
      if (this.pop.hidden || e.isComposing || e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      this.close()
      this.send.focus({ preventScroll: true })
    }, true)
    if (!orca.files?.saveAs) this.save.title = '当前环境不支持另存为 PNG'
    this.update([], false, false)
  }

  private syncControls() {
    this.send.disabled = this.copy.disabled = this.copyBtn.disabled = this.busy || !this.ready
    this.save.disabled = this.busy || !this.ready || !orca.files?.saveAs
    this.clearBtn.disabled = this.busy || !this.ready || !this.hasClearable
  }

  update(items: Review['items'], ready: boolean, hasGlobalNote = false) {
    this.ready = ready
    this.hasClearable = items.length > 0 || hasGlobalNote
    const pending = items.filter(i => !i.sentAt).length
    const { text, shortText } = formatSendButtonLabel(pending, items.length, hasGlobalNote)
    this.sendLabel.textContent = text
    this.sendShort.textContent = shortText
    this.send.title = `${text} · ⌘⇧Enter`
    this.send.setAttribute('aria-label', this.send.title)
    this.syncControls()
  }

  close() {
    this.hideTooltip()
    this.pop.hidden = true
    this.send.setAttribute('aria-expanded', 'false')
  }

  private navigate(e: KeyboardEvent) {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const active = e.target
    if (!(active instanceof HTMLElement)) return
    // Keep native Space/Enter activation without triggering canvas shortcuts.
    e.stopPropagation()
    const row = active.closest('.launcher-item')
    let next: HTMLElement | null | undefined
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      next = row?.querySelector<HTMLElement>(e.key === 'ArrowLeft' ? '.launcher-main' : '.launcher-alt')
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rows = Array.from(this.pop.querySelectorAll<HTMLElement>(
        'button:enabled:not(.launcher-alt, details:not([open]) *), input:enabled, summary'
      ))
      const current = row?.querySelector<HTMLElement>('.launcher-main') ?? active
      const step = e.key === 'ArrowDown' ? 1 : -1
      next = rows[(rows.indexOf(current) + step + rows.length) % rows.length]
    }
    if (next) {
      e.preventDefault()
      next.scrollIntoView({ block: 'nearest' })
      next.focus({ preventScroll: true })
    }
  }

  private positionTooltip(anchor: HTMLElement) {
    const { left, top } = menuTooltipPosition(anchor.getBoundingClientRect(), this.tooltip.getBoundingClientRect(), {
      width: window.innerWidth, height: window.innerHeight
    })
    this.tooltip.style.left = `${left}px`
    this.tooltip.style.top = `${top}px`
  }

  private showTooltip(anchor: HTMLElement, text: string, immediate = false) {
    clearTimeout(this.tooltipTimer)
    this.tooltipScrollTop = this.body.scrollTop
    const showNow = () => {
      if (this.pop.hidden || !anchor.isConnected) return
      this.tooltip.textContent = text
      this.tooltip.hidden = false
      this.positionTooltip(anchor)
    }
    if (immediate) {
      showNow()
    } else {
      this.tooltip.hidden = true
      this.tooltipTimer = window.setTimeout(showNow, 180)
    }
  }

  private hideTooltip() {
    clearTimeout(this.tooltipTimer)
    this.tooltipTimer = undefined
    this.tooltip.hidden = true
  }

  toggle() {
    if (this.send.disabled) return
    if (!this.pop.hidden) { this.close(); this.send.focus(); return }
    this.pop.hidden = false
    this.send.setAttribute('aria-expanded', 'true')
    this.refreshBtn.focus({ preventScroll: true })
    this.now.disabled = true
    const steerReady = orca.settings.get('defaultSteerNow')
      .then(v => { this.now.checked = v === true })
      .catch(() => { this.now.checked = false })
      .finally(() => { this.now.disabled = false })
    void this.refresh(steerReady)
  }

  private sectionHead(title: string) {
    const head = el('div', 'menu-section-head')
    head.append(el('span', '', title))
    return head
  }

  private async refresh(steerReady: Promise<void> = Promise.resolve()) {
    this.hideTooltip()
    const generation = ++this.generation
    const loading = el('div', 'message', '获取发送目标…')
    loading.prepend(el('span', 'spinner'))
    this.body.replaceChildren(loading)
    try {
      const [{ targets, launchers = [], currentWorkspaceSelector, warning }] = await Promise.all([
        panelRequest(() => orca.plugin.request('targets.list')),
        steerReady
      ])
      if (generation !== this.generation) return

      const sections: HTMLElement[] = []
      const local = targets.filter(t => t.current)
      const others = targets.filter(t => !t.current)
      const hasWorkingChat = targets.some(t => t.kind === 'chat' && t.state === 'working')
      const showTargetSection =
        local.length > 0 || others.length > 0 || hasWorkingChat || this.now.checked || !!warning || launchers.length === 0

      if (showTargetSection) {
        const targetSection = el('section', 'menu-section')
        if (local.length) {
          local.forEach(t => targetSection.append(this.targetRow(t)))
        } else if (others.length === 0 && launchers.length === 0) {
          targetSection.append(el('div', 'menu-empty', '暂无可用的发送目标'))
        }

        if (hasWorkingChat || this.now.checked) {
          const steer = el('label', 'steer-row')
          steer.append(this.now, el('span', '', '忙碌时立即插队 (--now)'))
          targetSection.append(steer)
        }

        if (others.length) {
          const details = el('details', 'other-workspaces')
          details.append(el('summary', '', `其他工作区 (${others.length})`))
          let group: string | undefined
          for (const t of others) {
            if (t.workspaceId !== group) {
              group = t.workspaceId
              const heading = el('h4', '', [t.repo, t.workspace].filter(Boolean).join(' / ') || '其他工作区')
              heading.title = heading.textContent ?? ''
              details.append(heading)
            }
            details.append(this.targetRow(t))
          }
          targetSection.append(details)
        }

        if (warning) targetSection.append(el('small', 'menu-hint', warning))
        sections.push(targetSection)
      }

      if (launchers.length) {
        const launcherSection = el('section', 'menu-section')
        launcherSection.append(this.sectionHead('新智能体'))
        const { chat, cli } = groupLaunchers(launchers)
        chat.forEach(agent => launcherSection.append(this.launcherRow(agent, currentWorkspaceSelector)))
        if (chat.length && cli.length) launcherSection.append(el('div', 'menu-subdivider'))
        cli.forEach(agent => launcherSection.append(this.launcherRow(agent, currentWorkspaceSelector)))
        sections.push(launcherSection)
      }

      this.body.replaceChildren(...sections)
    } catch {
      if (generation !== this.generation) return
      const errSection = el('section', 'menu-section')
      errSection.append(el('div', 'message', '无法获取目标，请刷新重试'))
      this.body.replaceChildren(errSection)
    }
  }

  private targetRow(target: LiveTarget) {
    const dest: Target = target.kind === 'chat'
      ? { kind: 'chat', sessionId: target.sessionId, label: target.label }
      : target.kind === 'terminal'
        ? { kind: 'terminal', terminalId: target.terminalId, label: target.label }
        : target
    const btn = button(target.label, () => this.run(dest))
    btn.className = 'target-row'
    const state = target.state || 'idle'
    const status = el('span', 'target-status')
    status.dataset.state = state
    if (state === 'done') status.append(icon('checkCircle'))
    else if (state === 'working') status.append(el('span', 'status-spin'))
    else if (state === 'waiting' || state === 'blocked') status.append(el('span', 'status-warn'))
    else status.append(el('span', 'status-idle'))

    const logo = agentLogo(target.agent, target.kind === 'terminal' ? 'terminal' : 'chat')
    const info = el('span', 'target-info')
    const meta = formatTargetMeta(target)
    info.append(el('span', 'target-title', target.label), el('span', 'target-meta', meta))
    btn.title = [target.label, meta, target.workspace].filter(Boolean).join(' · ')
    btn.setAttribute('aria-label', btn.title)
    btn.replaceChildren(status, logo, info)
    return btn
  }

  private launcherRow(agent: InstalledAgent, workspaceSelector?: string) {
    const desc = describeLauncher(agent)
    const row = el('div', 'launcher-item')
    row.dataset.surface = agent.surface

    const main = el('button', 'launcher-main')
    main.type = 'button'
    main.setAttribute('aria-label', desc.primaryTooltip)
    main.onclick = () => this.run({
      kind: 'new',
      agent: agent.id,
      surface: desc.primarySurface,
      ...(workspaceSelector ? { workspaceSelector } : {}),
      label: desc.primaryLabel
    })
    const logo = agentLogo(agent.id, agent.surface === 'chat' ? 'chat' : 'terminal')
    const name = el('span', 'launcher-name', agent.name)
    if (agent.surface === 'cli') {
      main.append(logo, name, el('span', 'launcher-tag', '（CLI）'))
    } else {
      main.append(logo, name)
    }

    const alt = el('button', 'launcher-alt')
    alt.type = 'button'
    alt.setAttribute('aria-label', desc.altTooltip)
    alt.append(icon(agent.surface === 'chat' ? 'terminalBox' : 'chatBubble'))
    alt.onclick = e => {
      e.stopPropagation()
      this.run({
        kind: 'new',
        agent: agent.id,
        surface: desc.altSurface,
        ...(workspaceSelector ? { workspaceSelector } : {}),
        label: desc.altLabel
      })
    }
    for (const [control, text] of [[main, desc.primaryTooltip], [alt, desc.altTooltip]] as const) {
      control.addEventListener('pointerenter', e => {
        const withinRow = e.relatedTarget instanceof Node && row.contains(e.relatedTarget)
        this.showTooltip(row, text, withinRow || control === alt)
      })
      control.addEventListener('pointerleave', () => this.hideTooltip())
      control.addEventListener('focus', () => {
        if (control.matches(':focus-visible')) this.showTooltip(row, text, true)
      })
      control.addEventListener('blur', () => this.hideTooltip())
    }
    row.append(main, alt)
    return row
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

  private groupVisualPages(review: Review): Map<number, { number: number; item: VisualItem }[]> {
    const byPage = new Map<number, { number: number; item: VisualItem }[]>()
    review.items.forEach((item, index) => {
      if (item.kind === 'text' || item.orphaned) return
      const page = item.page ?? 1
      const list = byPage.get(page) ?? []
      list.push({ number: index + 1, item })
      byPage.set(page, list)
    })
    return byPage
  }

  private async run(destination: Target | 'save' | 'copy') {
    if (this.busy || !this.ready) return
    this.close()
    this.busy = true
    const snapshot = this.actions.snapshot()
    const { review, info, adapter } = snapshot
    this.update(review.items, true, !!review.globalNote.trim())
    this.send.classList.add('busy')
    try {
      const byPage = this.groupVisualPages(review)

      if (destination === 'save') {
        const targetPage = byPage.size ? [...byPage.keys()].sort((a, b) => a - b)[0] : 1
        const pageItems = byPage.get(targetPage) ?? []
        const blob = await adapter.renderAnnotatedPagePng(targetPage, pageItems)
        const baseName = (info.fileName || 'Document').replace(/\.[^.]+$/, '')
        const pageSuffix = info.pageCount > 1 ? `-p${targetPage}` : ''
        const saved = await orca.files!.saveAs({
          suggestedName: `${baseName}${pageSuffix}-annotated.png`,
          mimeType: 'image/png',
          data: await blob.arrayBuffer()
        })
        if (saved.status === 'saved') this.actions.toast('已导出批注 PNG')
        return
      }

      await snapshot.resolved
      const annotatedPages: AnnotatedPageRef[] = []

      // Smart on-demand export: export PNGs ONLY for pages with visual box/pin markers
      // (or always export the single image for image documents so globalNote-only reviews keep v0.1.0 behavior).
      const pagesToExport = info.docKind === 'image' && byPage.size === 0
        ? [1]
        : [...byPage.keys()].sort((a, b) => a - b)

      if (pagesToExport.length > 1) this.progress.hidden = false
      for (const page of pagesToExport) {
        this.progress.textContent = `导出 ${annotatedPages.length + 1}/${pagesToExport.length}`
        const pageItems = byPage.get(page) ?? []
        const blob = await adapter.renderAnnotatedPagePng(page, pageItems)
        const baseName = (info.fileName || 'Document').replace(/\.[^.]+$/, '')
        const exportName = info.pageCount > 1 ? `${baseName}-p${page}.png` : (info.fileName || 'Image.png')
        const imagePath = await upload(blob, exportName, info.filePath)
        const label = formatPageLabel(info.docKind, page, info.pages[page - 1]?.label) || '全文'
        annotatedPages.push({ page, label, imagePath })
      }

      this.progress.textContent = destination === 'copy' ? '复制中' : '发送中'
      const documentPayload: DocumentPromptInput = {
        docKind: info.docKind,
        renderEngine: info.renderEngine,
        ...(info.fileName ? { fileName: info.fileName } : {}),
        ...(info.filePath ? { filePath: info.filePath } : {}),
        pageCount: info.pageCount,
        pages: info.pages,
        globalNote: review.globalNote,
        items: review.items,
        annotatedPages
      }

      if (destination === 'copy') {
        if (await this.clipboard(formatDocumentPrompt(documentPayload))) {
          this.actions.toast(annotatedPages.length ? '已复制批注指令和标注图路径' : '已复制结构化批注指令')
        }
        return
      }

      const behavior = await orca.settings.get('afterSendBehavior')
      const request = await transfer({
        target: destination,
        steerNow: this.now.checked,
        documentPayload
      })
      const result = await panelRequest(() => orca.plugin.request('annotations.send', request))
      this.actions.delivered(snapshot, result.targetLabel, behavior === 'keep')
      this.actions.toast(destination.kind === 'new'
        ? `已启动 ${result.targetLabel} 并发送批注`
        : '已发送至 ' + result.targetLabel)
    } catch (error) {
      this.actions.toast('操作失败 · ' + String(error instanceof Error ? error.message : error).slice(0, 160))
    } finally {
      this.progress.hidden = true
      this.busy = false
      this.send.classList.remove('busy')
      this.syncControls()
    }
  }
}
