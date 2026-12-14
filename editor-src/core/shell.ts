import {
  addItem,
  blank,
  editGeometry,
  History,
  migrateSavedReview,
  remapDocumentReview,
  removeItem,
  sent
} from '../../shared/state'
import type {
  Anchor,
  DocumentInfo,
  Item,
  RenderEngine,
  Review,
  SavedReviewV2,
  Settings
} from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool } from './adapter'
import {
  clampDockSize,
  defaultDock,
  DOCK_SIZE_STORAGE_KEY,
  DOCK_STORAGE_KEY,
  isDockPosition,
  NARROW_BREAKPOINT,
  parseDockSizes,
  serializeDockSizes,
  toggleDockPosition,
  type DockPosition,
  type DockSizes
} from './dock'
import { transfer } from './export'
import { SendMenu, type DocumentSnapshot } from './send-menu'
import { Sidebar } from './sidebar'
import { styles } from './styles'
import { watchDocument, type DocumentSource } from './sync'
import { button, el, icon } from './ui'

type LoadedDoc = {
  info: DocumentInfo
  meta: DocumentMeta
  source: DocumentSource
  resolved: Promise<void>
  saved: Review
}

export type ShellOptions = {
  adapter: DocumentAdapter
  loadingLabel?: string
  errorLabel?: string
  onEarlyBytes?: (bytes: ArrayBuffer, fileType?: string) => void
}

export function mountEditorShell(options: ShellOptions) {
  const { adapter } = options
  let current: LoadedDoc | undefined
  let pending: LoadedDoc | undefined
  let history = new History()
  let selected = '', hover = ''
  let activeTool: EditorTool = adapter.docKind === 'image' ? 'box' : 'text'
  let saveTimer: number | undefined, toastTimer: number | undefined
  let dirty = false
  let saving = Promise.resolve()
  let settings: Partial<Settings> = {}
  let currentPage = 1
  let dock: DockPosition = defaultDock(window.innerWidth)
  let explicitDock = false
  let dockSizes: DockSizes = {}

  document.head.append(el('style', '', styles))
  const toolbar = el('div', 'toolbar')
  const findBar = el('div', 'find-bar')
  findBar.hidden = true
  const banner = el('div', 'banner')
  banner.hidden = true
  const main = el('main'), stage = el('div', 'stage')
  const resizer = el('div', 'resizer')
  resizer.setAttribute('role', 'separator')
  resizer.title = '拖拽调整批注栏大小 · 双击重置'
  const loading = el('div', 'loading', options.loadingLabel || '正在加载文件…')
  const message = el('div', 'toast')
  message.hidden = true
  message.setAttribute('role', 'status')

  const selectionPill = el('button', 'omni-selection-pill', '# 批注选中文字')
  selectionPill.type = 'button'
  selectionPill.hidden = true
  let pendingSelectionAnchor: Anchor | null = null

  function toast(text: string) {
    message.textContent = text
    message.hidden = false
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => { message.hidden = true }, 3400)
  }

  function flush() {
    clearTimeout(saveTimer)
    if (!current || !dirty) return saving
    dirty = false
    const doc = current, review = history.current
    const data: SavedReviewV2 = {
      ...doc.info,
      ...review,
      schemaVersion: 2,
      updatedAt: Date.now()
    }
    saving = saving.then(async () => {
      await orca.plugin.request('annotations.save', await transfer(data))
    }).catch(error => {
      if (doc === current && history.current === review) dirty = true
      toast('批注未保存 · ' + String(error))
    })
    return saving
  }

  function changed(immediate = false) {
    dirty = true
    clearTimeout(saveTimer)
    if (immediate) void flush()
    else saveTimer = window.setTimeout(flush, 250)
    render()
  }

  function commit(next: Review, merge = false, immediate = false) {
    if (next === history.current) return
    history.commit(next, merge)
    changed(immediate)
  }

  function undo(redo = false) {
    if (!(redo ? history.canRedo : history.canUndo)) return
    adapter.cancelInteraction()
    if (redo) history.redo()
    else history.undo()
    changed()
  }

  function highlight() {
    adapter.syncItems(history.current.items, selected, hover)
    sidebar.highlight(selected, hover)
  }

  function select(id: string, fromDocument: boolean) {
    selected = id
    highlight()
    if (fromDocument) sidebar.reveal(id)
    else if (id) adapter.revealItem(id)
  }

  function hovering(id: string, fromDocument: boolean) {
    if (hover === id) return
    hover = id
    highlight()
    if (fromDocument && id) sidebar.reveal(id)
  }

  function toggleSidebar(open = sidebar.node.hidden) {
    if (open) sidebar.open()
    else sidebar.node.hidden = true
    resizer.hidden = !open
    panel.setAttribute('aria-pressed', String(open))
    const label = open ? '隐藏批注栏' : '显示批注栏'
    panel.title = label
    panel.setAttribute('aria-label', label)
  }

  function applyDockSize() {
    if (dockSizes.right !== undefined) main.style.setProperty('--panel-w', `${dockSizes.right}px`)
    else main.style.removeProperty('--panel-w')
    if (dockSizes.bottom !== undefined) main.style.setProperty('--panel-h', `${dockSizes.bottom}px`)
    else main.style.removeProperty('--panel-h')
  }

  function applyDock(next: DockPosition, persist = false) {
    dock = next
    main.dataset.dock = next
    resizer.setAttribute('aria-orientation', next === 'right' ? 'vertical' : 'horizontal')
    const toggleLabel = next === 'right' ? '批注栏切换到底部' : '批注栏切换到右侧'
    dockToggle.title = toggleLabel
    dockToggle.setAttribute('aria-label', toggleLabel)
    dockToggle.replaceChildren(icon(next === 'right' ? 'dockBottom' : 'dockRight'))
    panel.replaceChildren(icon(next === 'bottom' ? 'panelBottom' : 'panel'))
    hideSelectionPill()
    if (persist) void orca.storage?.set(DOCK_STORAGE_KEY, next).catch(() => {})
    requestAnimationFrame(() => sidebar.reflow())
  }

  function hideSelectionPill() {
    pendingSelectionAnchor = null
    selectionPill.hidden = true
  }

  function createAnchor(anchor: Anchor) {
    const next = addItem(history.current, anchor)
    if (next === history.current) return
    selected = next.items.at(-1)!.id
    toggleSidebar(true)
    commit(next)
    sidebar.reveal(selected, true)
  }

  const sidebar = new Sidebar({
    get: () => history.current,
    getDocKind: () => adapter.docKind,
    renderThumbnail: item => adapter.renderThumbnail(item),
    commit,
    select: id => select(id, false),
    hover: id => hovering(id, false)
  })

  const menu = new SendMenu({
    snapshot(): DocumentSnapshot {
      sidebar.flushDrafts()
      void flush()
      return {
        info: current!.info,
        review: history.current,
        adapter,
        resolved: current!.resolved
      }
    },
    delivered(snapshot, label, keep) {
      if (current?.info !== snapshot.info || snapshot.review !== history.current || sidebar.hasDrafts) return
      commit(sent(snapshot.review, label, keep), false, true)
    },
    toast
  })

  // --- Toolbar Construction ---
  const tools = el('div', 'group tools')
  const toolConfig: { id: EditorTool; title: string }[] = [
    { id: 'text', title: '划选文字批注 · T' },
    { id: 'box', title: '画框 · R' },
    { id: 'pin', title: '打点 · P' },
    { id: 'select', title: '选择和移动 · V' }
  ]
  const toolButtons = new Map<EditorTool, HTMLButtonElement>()
  function setTool(tool: EditorTool) {
    activeTool = tool
    hideSelectionPill()
    adapter.setTool(tool)
    adapter.cancelInteraction()
    for (const [id, btn] of toolButtons) btn.setAttribute('aria-pressed', String(id === tool))
  }
  for (const cfg of toolConfig) {
    const btn = button(cfg.title, () => setTool(cfg.id), cfg.id)
    toolButtons.set(cfg.id, btn)
    tools.append(btn)
  }

  const controls = el('div', 'group')
  const back = button('撤销 · ⌘Z', () => undo(), 'undo')
  const forward = button('重做 · ⇧⌘Z', () => undo(true), 'redo')
  controls.append(back, forward)

  const zoom = el('div', 'group zoom')
  const percent = button('适应窗口 · ⌘0', () => adapter.fit?.(false))
  percent.className = 'percent'
  percent.textContent = '100%'
  const actual = button('原始大小 · ⌘1', () => adapter.fit?.(true))
  actual.textContent = '1:1'
  zoom.append(
    button('缩小 · ⌘−', () => adapter.zoom?.(.85), 'minus'),
    percent,
    button('放大 · ⌘+', () => adapter.zoom?.(1.18), 'plus'),
    actual
  )

  const pageNav = el('div', 'group page-nav')
  const prevPageBtn = button('上一页', () => adapter.goToPage?.(Math.max(1, currentPage - 1)), 'prev')
  const pageInput = el('input')
  pageInput.type = 'text'
  pageInput.inputMode = 'numeric'
  pageInput.setAttribute('aria-label', '页码')
  pageInput.value = '1'
  const pageTotal = el('span', '', '/ 1')
  const nextPageBtn = button('下一页', () => adapter.goToPage?.(Math.min(current?.info.pageCount ?? 1, currentPage + 1)), 'next')
  pageInput.onkeydown = e => {
    if (e.key === 'Enter') {
      const n = parseInt(pageInput.value, 10)
      if (Number.isFinite(n) && current) {
        adapter.goToPage?.(Math.max(1, Math.min(current.info.pageCount, n)))
      }
      pageInput.blur()
    }
  }
  pageNav.append(prevPageBtn, pageInput, pageTotal, nextPageBtn)
  pageNav.hidden = true

  const engineGroup = el('div', 'group')
  const engineToggleBtn = button('切换渲染引擎', async () => {
    if (!current || !adapter.toggleEngine) return
    const nextEngine: RenderEngine = current.info.renderEngine === 'libreoffice' ? 'builtin' : 'libreoffice'
    try {
      engineToggleBtn.disabled = true
      loading.textContent = nextEngine === 'libreoffice' ? '正在切换至 LibreOffice 高保真模式…' : '正在切换至内置纯前端模式…'
      loading.hidden = false
      const prevPages = current.info.pages
      const meta = await adapter.toggleEngine(nextEngine)
      current.meta = meta
      current.info = { ...current.info, renderEngine: meta.renderEngine, pageCount: meta.pageCount, pages: meta.pages }
      const remapped = remapDocumentReview(
        history.current,
        prevPages,
        meta.pages,
        anchor => adapter.reanchorText?.(anchor) ?? null
      )
      history = new History(remapped)
      loading.hidden = true
      render()
      changed(true)
      toast(meta.renderEngine === 'libreoffice' ? '已切换为 LibreOffice 高保真模式' : '已切换为内置纯前端模式')
    } catch (err) {
      loading.hidden = true
      toast('引擎切换失败 · ' + String(err instanceof Error ? err.message : err).slice(0, 120))
    } finally {
      engineToggleBtn.disabled = false
    }
  }, 'layers')
  engineToggleBtn.className = 'engine-pill'
  engineGroup.append(engineToggleBtn)
  engineGroup.hidden = true

  const status = el('div', 'status'), file = el('span'), stats = el('small')
  status.append(file, stats)

  const actions = el('div', 'group actions')
  const findBtn = button('查找 · ⌘F', () => toggleFindBar(true), 'search')
  const clear = button('清空全部批注 · 可撤销', () => {
    sidebar.flushDrafts()
    commit(blank(), false, true)
  }, 'trash')
  clear.className = 'danger'
  const panel = button('隐藏批注栏', () => toggleSidebar(), 'panel')
  panel.setAttribute('aria-pressed', 'true')
  const dockToggle = button('批注栏切换到底部', () => {
    explicitDock = true
    applyDock(toggleDockPosition(dock), true)
    if (sidebar.node.hidden) toggleSidebar(true)
  }, 'dockBottom')
  actions.append(findBtn, menu.save, menu.copy, clear, panel, dockToggle, menu.send)
  toolbar.append(tools, controls, zoom, pageNav, engineGroup, status, actions)

  // --- Find Bar ---
  const findInput = el('input')
  findInput.type = 'search'
  findInput.placeholder = '在文档中查找…'
  findInput.setAttribute('aria-label', '在文档中查找')
  const findCount = el('span', 'find-count', '')
  const runFind = (direction: 1 | -1 = 1) => {
    if (!adapter.find) return
    const res = adapter.find(findInput.value, direction)
    findCount.textContent = findInput.value.trim()
      ? (res.count ? `${res.current} / ${res.count}` : '0 / 0')
      : ''
  }
  findInput.oninput = () => runFind(1)
  findInput.onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      runFind(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      toggleFindBar(false)
    }
  }
  findBar.append(
    findInput,
    findCount,
    button('上一个 · Shift+Enter', () => runFind(-1), 'prev'),
    button('下一个 · Enter', () => runFind(1), 'next'),
    button('关闭查找 · Esc', () => toggleFindBar(false), 'close')
  )

  function toggleFindBar(open = findBar.hidden) {
    if (!current?.meta.supportsFind) return
    findBar.hidden = !open
    if (open) {
      findInput.focus()
      findInput.select()
    } else {
      adapter.clearFind?.()
      findCount.textContent = ''
    }
  }

  function render() {
    const { items, globalNote } = history.current
    if (!items.some(i => i.id === selected)) selected = ''
    if (!items.some(i => i.id === hover)) hover = ''
    back.disabled = !history.canUndo
    forward.disabled = !history.canRedo
    clear.disabled = !items.length && !globalNote
    menu.update(items, !!current && !pending)
    sidebar.node.inert = !current
    if (!current) return

    const { info, meta } = current
    toolButtons.get('text')!.hidden = !meta.supportsTextTool
    toolButtons.get('box')!.hidden = !meta.supportsVisualTool
    toolButtons.get('pin')!.hidden = !meta.supportsVisualTool
    zoom.hidden = !meta.supportsZoom
    findBtn.hidden = !meta.supportsFind

    pageNav.hidden = info.pageCount <= 1
    pageInput.value = String(currentPage)
    pageTotal.textContent = `/ ${info.pageCount}`
    prevPageBtn.disabled = currentPage <= 1
    nextPageBtn.disabled = currentPage >= info.pageCount

    engineGroup.hidden = !meta.supportsEngineToggle
    if (meta.supportsEngineToggle) {
      const spanText = meta.renderEngine === 'libreoffice' ? '高保真 (LibreOffice)' : '内置渲染'
      engineToggleBtn.lastChild && engineToggleBtn.lastChild.nodeType === Node.TEXT_NODE
        ? (engineToggleBtn.lastChild.textContent = spanText)
        : engineToggleBtn.append(document.createTextNode(spanText))
      engineToggleBtn.title = meta.engineHint || '点击切换内置渲染 / LibreOffice 高保真模式'
    }

    file.textContent = info.fileName || adapter.docKind.toUpperCase()
    file.title = info.filePath || file.textContent
    const dimText = info.docKind === 'image' && info.pages[0]
      ? `${info.pages[0].width} × ${info.pages[0].height}`
      : info.docKind === 'markdown'
        ? 'Markdown'
        : `${info.pageCount} 页`
    stats.textContent = `${dimText} · ${items.length} 个批注`
    sidebar.reset(info.sha256, info.docKind)
    sidebar.sync()
    highlight()
  }

  function activate(doc: LoadedDoc, keep: boolean) {
    sidebar.flushDrafts()
    void flush()
    const previous = current
    const next = keep && previous
      ? remapDocumentReview(
          history.current,
          previous.info.pages,
          doc.info.pages,
          anchor => adapter.reanchorText?.(anchor) ?? null
        )
      : doc.saved
    current = doc
    pending = undefined
    history = new History(next)
    selected = hover = ''
    currentPage = 1
    loading.hidden = banner.hidden = true
    setTool(doc.meta.defaultTool)
    render()
    if (keep) changed(true)
  }

  banner.append(
    el('strong', '', '原文件已更新'),
    button('清空旧批注开始新一轮', () => { if (pending) activate(pending, false) }),
    button('保留旧批注叠加复核', () => { if (pending) activate(pending, true) })
  )
  stage.append(loading, selectionPill)
  main.append(stage, resizer, sidebar.node)
  document.body.append(toolbar, findBar, banner, main, message)
  applyDock(dock, false)
  applyDockSize()

  let resizing: { pointer: number; start: number; size: number; axis: DockPosition } | undefined
  resizer.addEventListener('pointerdown', e => {
    if (e.button !== 0 || sidebar.node.hidden) return
    e.preventDefault()
    hideSelectionPill()
    const rect = sidebar.node.getBoundingClientRect()
    resizing = {
      pointer: e.pointerId,
      start: dock === 'right' ? e.clientX : e.clientY,
      size: dock === 'right' ? rect.width : rect.height,
      axis: dock
    }
    resizer.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing')
    resizer.classList.add('active')
  })
  resizer.addEventListener('pointermove', e => {
    if (!resizing || e.pointerId !== resizing.pointer) return
    const mainRect = main.getBoundingClientRect()
    const pos = resizing.axis === 'right' ? e.clientX : e.clientY
    const span = resizing.axis === 'right' ? mainRect.width : mainRect.height
    const next = clampDockSize(resizing.axis, resizing.size - (pos - resizing.start), span)
    dockSizes = { ...dockSizes, [resizing.axis]: next }
    applyDockSize()
  })
  const finishResize = (e: PointerEvent) => {
    if (!resizing || e.pointerId !== resizing.pointer) return
    resizing = undefined
    document.body.classList.remove('resizing')
    resizer.classList.remove('active')
    sidebar.reflow()
    void orca.storage?.set(DOCK_SIZE_STORAGE_KEY, serializeDockSizes(dockSizes)).catch(() => {})
  }
  resizer.addEventListener('pointerup', finishResize)
  resizer.addEventListener('pointercancel', finishResize)
  resizer.addEventListener('lostpointercapture', finishResize)
  resizer.addEventListener('dblclick', () => {
    if (!(dock in dockSizes)) return
    const nextSizes: DockSizes = { ...dockSizes }
    delete nextSizes[dock]
    dockSizes = nextSizes
    applyDockSize()
    sidebar.reflow()
    void orca.storage?.set(DOCK_SIZE_STORAGE_KEY, serializeDockSizes(dockSizes)).catch(() => {})
  })

  const narrowQuery = window.matchMedia?.(`(max-width:${NARROW_BREAKPOINT}px)`)
  narrowQuery?.addEventListener?.('change', e => {
    if (!explicitDock) applyDock(e.matches ? 'bottom' : 'right', false)
  })
  if (orca.storage) {
    void Promise.all([
      orca.storage.get(DOCK_STORAGE_KEY).catch(() => null),
      orca.storage.get(DOCK_SIZE_STORAGE_KEY).catch(() => null)
    ]).then(([savedDock, savedSizes]) => {
      if (!explicitDock && isDockPosition(savedDock)) {
        explicitDock = true
        if (savedDock !== dock) applyDock(savedDock, false)
      }
      const parsed = parseDockSizes(savedSizes)
      if ((parsed.right !== undefined || parsed.bottom !== undefined) &&
          dockSizes.right === undefined && dockSizes.bottom === undefined) {
        dockSizes = parsed
        applyDockSize()
        requestAnimationFrame(() => sidebar.reflow())
      }
    })
  }
  render()

  // Floating selection pill handling for Text mode.
  selectionPill.onpointerdown = e => {
    e.preventDefault()
    e.stopPropagation()
  }
  selectionPill.onclick = e => {
    e.stopPropagation()
    if (!pendingSelectionAnchor) return
    const anchor = pendingSelectionAnchor
    hideSelectionPill()
    window.getSelection()?.removeAllRanges()
    createAnchor(anchor)
  }

  function checkTextSelection() {
    if (!current || activeTool !== 'text' || !adapter.resolveSelection) {
      hideSelectionPill()
      return
    }
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount || !stage.contains(sel.anchorNode)) {
      hideSelectionPill()
      return
    }
    const anchor = adapter.resolveSelection(sel)
    if (!anchor) {
      hideSelectionPill()
      return
    }
    const range = sel.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      hideSelectionPill()
      return
    }
    pendingSelectionAnchor = anchor
    selectionPill.hidden = false
    const pillW = 116
    const stageRect = stage.getBoundingClientRect()
    const left = Math.max(stageRect.left + 12, Math.min(stageRect.right - pillW - 12, rect.right - pillW / 2))
    const top = rect.bottom + 8 + 34 < stageRect.bottom ? rect.bottom + 8 : Math.max(stageRect.top + 8, rect.top - 36)
    selectionPill.style.left = `${left}px`
    selectionPill.style.top = `${top}px`
  }

  stage.addEventListener('pointerup', () => {
    window.setTimeout(checkTextSelection, 10)
  })
  stage.addEventListener('keyup', () => {
    window.setTimeout(checkTextSelection, 10)
  })
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) hideSelectionPill()
  })

  const adapterCtx: AdapterContext = {
    stage,
    getFilePath: () => current?.info.filePath,
    getFileName: () => current?.info.fileName,
    getSettings: () => settings,
    getItems: () => history.current.items,
    getSelected: () => selected,
    getHovered: () => hover,
    getTool: () => activeTool,
    onSelect: id => select(id, true),
    onHover: id => hovering(id, true),
    onCreateAnchor: anchor => createAnchor(anchor),
    onUpdateItem: item => commit(editGeometry(history.current, item)),
    onZoomChange: scale => {
      percent.textContent = Number((scale * 100).toFixed(scale < .1 ? 1 : 0)) + '%'
    },
    onPageChange: (page, total) => {
      currentPage = page
      pageInput.value = String(page)
      pageTotal.textContent = `/ ${total}`
      prevPageBtn.disabled = page <= 1
      nextPageBtn.disabled = page >= total
    },
    onMetaChange: meta => {
      if (!current) return
      current.meta = meta
      current.info = { ...current.info, renderEngine: meta.renderEngine, pageCount: meta.pageCount, pages: meta.pages }
      render()
    },
    onToast: toast
  }

  async function load(source: DocumentSource) {
    if (source.sha256 === current?.info.sha256) {
      pending = undefined
      banner.hidden = true
      render()
      return
    }
    loading.textContent = options.loadingLabel || '正在加载文件…'
    loading.hidden = false
    settings = await orca.settings.get().catch(() => ({})) as Partial<Settings>

    const query = {
      sha256: source.sha256,
      byteLength: source.bytes.byteLength,
      extensions: adapter.extensions,
      fileType: source.fileType || '',
      ...(source.kind === 'text' ? { textLfSha256: source.textLfSha256 } : {})
    }
    let resolvedFilePath: string | undefined
    let resolvedFileName: string | undefined
    let docInfo: DocumentInfo | undefined
    const resolved = orca.plugin.request('file.resolvePath', query)
      .then(res => {
        if (!res) return
        resolvedFilePath = res.absolutePath
        resolvedFileName = res.relativePath.split(/[\\/]/).pop()
        if (docInfo) {
          docInfo.filePath = resolvedFilePath
          docInfo.fileName = resolvedFileName || docInfo.fileName
        }
        if (current?.info === docInfo || current?.info.sha256 === source.sha256) {
          if (current) {
            current.info.filePath = resolvedFilePath
            current.info.fileName = resolvedFileName || current.info.fileName
          }
          render()
        }
      })
      .catch(() => {})

    // Wait briefly (up to 180ms) for local path resolution before loading heavy office converters,
    // so OfficeAdapter can pass local sourcePath directly without chunk-uploading bytes.
    if (adapter.docKind === 'docx' || adapter.docKind === 'pptx') {
      await Promise.race([resolved, new Promise(r => setTimeout(r, 180))])
    }

    const meta = await adapter.load(source, {
      ...adapterCtx,
      getFilePath: () => resolvedFilePath ?? docInfo?.filePath ?? current?.info.filePath,
      getFileName: () => resolvedFileName ?? docInfo?.fileName ?? current?.info.fileName
    })

    const info: DocumentInfo = {
      docKind: meta.docKind,
      sha256: source.sha256,
      fileName: resolvedFileName,
      filePath: resolvedFilePath,
      pageCount: meta.pageCount,
      pages: meta.pages,
      renderEngine: meta.renderEngine,
      ...(meta.pages[0] ? { width: meta.pages[0].width, height: meta.pages[0].height } : {})
    }
    docInfo = info

    await saving
    const rawSaved = await orca.storage.get('ann:hash:' + source.sha256).catch(() => {
      toast('无法读取已保存的批注')
      return null
    })
    info.filePath = resolvedFilePath ?? info.filePath
    info.fileName = resolvedFileName ?? info.fileName
    const migrated = migrateSavedReview(rawSaved)
    const saved: Review = migrated && migrated.sha256 === source.sha256
      ? {
          items: migrated.items,
          globalNote: migrated.globalNote,
          ...(migrated.lastSentAt ? { lastSentAt: migrated.lastSentAt } : {}),
          ...(migrated.lastSentTarget ? { lastSentTarget: migrated.lastSentTarget } : {})
        }
      : blank()

    const doc: LoadedDoc = { info, meta, source, resolved, saved }
    menu.close()
    if (current && (history.current.items.length || history.current.globalNote)) {
      sidebar.flushDrafts()
      void flush()
      pending = doc
      banner.hidden = false
      loading.hidden = true
      render()
    } else {
      activate(doc, false)
    }
  }

  document.addEventListener('keydown', e => {
    if (e.isComposing) return
    const key = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey
    if (key === 'escape') {
      menu.close()
      hideSelectionPill()
      if (!findBar.hidden) toggleFindBar(false)
      adapter.cancelInteraction()
      return
    }
    if (cmd && e.shiftKey && key === 'enter') {
      e.preventDefault()
      if (!e.repeat) menu.toggle()
      return
    }
    if (cmd && key === 'f' && current?.meta.supportsFind) {
      e.preventDefault()
      toggleFindBar(true)
      return
    }
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.altKey) return
    if (cmd) {
      if (key === 'z') undo(e.shiftKey)
      else if (key === '0') adapter.fit?.(false)
      else if (key === '1') adapter.fit?.(true)
      else if (key === '-' || key === '_') adapter.zoom?.(.85)
      else if (key === '=' || key === '+') adapter.zoom?.(1.18)
      else return
    } else if (key === 't' && current?.meta.supportsTextTool) setTool('text')
    else if (key === 'r' && current?.meta.supportsVisualTool) setTool('box')
    else if (key === 'p' && current?.meta.supportsVisualTool) setTool('pin')
    else if (key === 'v') setTool('select')
    else if (key === ' ') adapter.setSpacePan?.(true)
    else if (key === 'backspace' || key === 'delete') {
      if (selected) commit(removeItem(history.current, selected))
    } else return
    e.preventDefault()
  })
  window.addEventListener('keyup', e => { if (e.key === ' ') adapter.setSpacePan?.(false) })
  window.addEventListener('blur', () => {
    adapter.setSpacePan?.(false)
    adapter.cancelInteraction()
    void flush()
  })
  window.addEventListener('pagehide', () => void flush())
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flush() })
  orca.on('editor.flush', flush)
  orca.on('theme', ({ colorScheme }) => {
    document.documentElement.style.colorScheme = colorScheme
    adapter.syncItems(history.current.items, selected, hover)
  })

  void watchDocument(adapter.expectedContentKind, load, error => {
    if (!current) loading.textContent = options.errorLabel || '无法读取文件，请检查文件格式'
    toast('加载失败 · ' + String(error instanceof Error ? error.message : error))
  }, options.onEarlyBytes)
}
