import type { ImageInfo, Review, SavedReview } from '../shared/types'
import { addItem, blank, editGeometry, History, remap, removeItem, sent } from '../shared/state'
import { Viewport, type Tool } from './canvas'
import { decode, type Bitmap } from './hash'
import { transfer } from './export'
import { SendMenu } from './send-menu'
import { Sidebar } from './sidebar'
import { styles } from './styles'
import { watchImage, type Source } from './sync'
import { button, el } from './ui'

type LoadedImage = { info: ImageInfo; bitmap: Bitmap; resolved: Promise<void>; saved: Review }
let current: LoadedImage | undefined
let pending: LoadedImage | undefined
let history = new History()
let selected = '', hover = ''
let saveTimer: number | undefined, toastTimer: number | undefined
let dirty = false
let saving = Promise.resolve()

document.head.append(el('style', '', styles))
const toolbar = el('div', 'toolbar')
const main = el('main'), stage = el('div', 'stage')
const loading = el('div', 'loading', '正在读取图片…')
const banner = el('div', 'banner')
banner.hidden = true
const message = el('div', 'toast')
message.hidden = true
message.setAttribute('role', 'status')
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
  const image = current, review = history.current
  const data: SavedReview = { ...image.info, ...review, schemaVersion: 1, updatedAt: Date.now() }
  // Keep a slow, chunked save from overwriting a newer edit.
  saving = saving.then(async () => {
    await orca.plugin.request('annotations.save', await transfer(data))
  }).catch(error => {
    if (image === current && history.current === review) dirty = true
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
  view.cancel()
  if (redo) history.redo()
  else history.undo()
  changed()
}
function highlight() {
  view.update(history.current.items, selected, hover)
  sidebar.highlight(selected, hover)
}
function select(id: string, fromCanvas: boolean) {
  selected = id
  highlight()
  if (fromCanvas) sidebar.reveal(id)
  else view.reveal(id)
}
function hovering(id: string, fromCanvas: boolean) {
  if (hover === id) return
  hover = id
  highlight()
  if (fromCanvas && id) sidebar.reveal(id)
}
function toggleSidebar(open = sidebar.node.hidden) {
  if (open) sidebar.open()
  else sidebar.node.hidden = true
  panel.setAttribute('aria-pressed', String(open))
}

const sidebar = new Sidebar({
  get: () => history.current, commit, select: id => select(id, false), hover: id => hovering(id, false)
})
const view = new Viewport({
  create(shape) {
    const next = addItem(history.current, shape)
    if (next === history.current) return
    selected = next.items.at(-1)!.id
    toggleSidebar(true)
    commit(next)
    sidebar.reveal(selected, true)
  },
  adjust: item => commit(editGeometry(history.current, item)),
  select: id => select(id, true),
  hover: id => hovering(id, true),
  zoom(scale) { percent.textContent = Number((scale * 100).toFixed(scale < .1 ? 1 : 0)) + '%' }
})
const menu = new SendMenu({
  snapshot() {
    sidebar.flushDrafts()
    void flush()
    return { ...current!, review: history.current }
  },
  delivered(snapshot, label, keep) {
    // Never clear newer edits or a different document when delivery finishes late.
    if (current?.info !== snapshot.info || snapshot.review !== history.current || sidebar.hasDrafts) return
    commit(sent(snapshot.review, label, keep), false, true)
  },
  toast
})

const tools = el('div', 'group tools')
const toolTitles = { box: '画框 · R', pin: '打点 · P', select: '选择和移动 · V' }
const toolButtons = new Map<Tool, HTMLButtonElement>()
function setTool(tool: Tool) {
  view.tool = tool
  view.cancel()
  for (const [id, btn] of toolButtons) btn.setAttribute('aria-pressed', String(id === tool))
}
for (const tool of ['box', 'pin', 'select'] as const) {
  const btn = button(toolTitles[tool], () => setTool(tool), tool)
  toolButtons.set(tool, btn)
  tools.append(btn)
}
setTool('box')
const controls = el('div', 'group')
const back = button('撤销 · ⌘Z', () => undo(), 'undo')
const forward = button('重做 · ⇧⌘Z', () => undo(true), 'redo')
controls.append(back, forward)
const zoom = el('div', 'group zoom')
const percent = button('适应窗口 · ⌘0', () => view.fit())
percent.className = 'percent'
percent.textContent = '100%'
const actual = button('原始大小 · ⌘1', () => view.fit(true))
actual.textContent = '1:1'
zoom.append(button('缩小 · ⌘−', () => view.zoom(.8), 'minus'), percent,
  button('放大 · ⌘+', () => view.zoom(1.25), 'plus'), actual)
const status = el('div', 'status'), file = el('span'), stats = el('small')
status.append(file, stats)
const actions = el('div', 'group actions')
const clear = button('清空全部批注 · 可撤销', () => {
  sidebar.flushDrafts()
  commit(blank(), false, true)
}, 'trash')
clear.className = 'danger'
const panel = button('切换批注侧栏', () => toggleSidebar(), 'panel')
panel.setAttribute('aria-pressed', 'true')
actions.append(menu.save, menu.copy, clear, panel, menu.send)
toolbar.append(tools, controls, zoom, status, actions)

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
  const { info, bitmap } = current
  file.textContent = info.fileName || 'Image'
  file.title = info.filePath || file.textContent
  stats.textContent = info.width + ' × ' + info.height + ' · ' + items.length + ' 个批注'
  sidebar.sync(bitmap)
  highlight()
}

function release(image?: LoadedImage) {
  if (image && 'close' in image.bitmap) image.bitmap.close()
}
function activate(image: LoadedImage, keep: boolean) {
  sidebar.flushDrafts()
  void flush()
  const previous = current
  const next = keep && previous ? remap(history.current, previous.info, image.info) : image.saved
  current = image
  pending = undefined
  history = new History(next)
  selected = hover = ''
  loading.hidden = banner.hidden = true
  view.setImage(image.bitmap)
  release(previous)
  render()
  if (keep) changed(true)
}
banner.append(el('strong', '', '原图已更新'),
  button('清空旧批注开始新一轮', () => { if (pending) activate(pending, false) }),
  button('保留旧框位叠加新图对比复核', () => { if (pending) activate(pending, true) }))
stage.append(view.canvas, loading)
main.append(stage, sidebar.node)
document.body.append(toolbar, banner, main, message)
render()

function closeBitmap(bitmap?: Bitmap) {
  if (bitmap && 'close' in bitmap) bitmap.close()
}
let predecoded: { bytes: ArrayBuffer; promise: Promise<Bitmap> } | undefined
function preload(bytes: ArrayBuffer, fileType?: string) {
  const prev = predecoded
  if (prev) void prev.promise.then(b => { if (current?.bitmap !== b && pending?.bitmap !== b) closeBitmap(b) }).catch(() => {})
  const promise = decode(bytes, fileType)
  promise.catch(() => {})
  predecoded = { bytes, promise }
  // Paint the initial image immediately as soon as browser decode completes, without waiting for SHA-256 or storage IPC.
  if (!current) {
    void promise.then(bitmap => {
      if (current || predecoded?.bytes !== bytes) return
      loading.hidden = true
      view.setImage(bitmap)
    }).catch(() => {})
  }
}

async function load(source: Source) {
  if (source.sha256 === current?.info.sha256) {
    if (predecoded?.bytes === source.bytes) {
      const unused = predecoded.promise
      predecoded = undefined
      void unused.then(b => { if (current?.bitmap !== b && pending?.bitmap !== b) closeBitmap(b) }).catch(() => {})
    }
    release(pending)
    pending = undefined
    banner.hidden = true
    render()
    return
  }
  const { sha256, bytes, fileType } = source
  const bitmap = predecoded?.bytes === bytes ? await predecoded.promise : await decode(bytes, fileType)
  if (predecoded?.bytes === bytes) predecoded = undefined
  const info: ImageInfo = { sha256, width: bitmap.width, height: bitmap.height }
  const resolved = orca.plugin.request('image.resolvePath', { sha256, byteLength: bytes.byteLength, fileType: fileType || '' })
    .then(path => {
      if (!path) return
      info.filePath = path.absolutePath
      info.fileName = path.relativePath.split(/[\\/]/).pop() || 'Image'
      if (current?.info === info) render()
    }).catch(() => { /* The annotation workflow works without a path. */ })
  await saving
  const data = await orca.storage.get('ann:hash:' + sha256).catch(() => {
    toast('无法读取已保存的批注')
    return null
  }) as SavedReview | null
  let saved = blank()
  if (data?.schemaVersion === 1 && data.sha256 === sha256 && Array.isArray(data.items)) {
    saved = { items: data.items, globalNote: data.globalNote }
    if (data.lastSentAt) saved.lastSentAt = data.lastSentAt
    if (data.lastSentTarget) saved.lastSentTarget = data.lastSentTarget
  }
  const image = { info, bitmap, resolved, saved }
  release(pending)
  menu.close()
  if (current && (history.current.items.length || history.current.globalNote)) {
    sidebar.flushDrafts()
    void flush()
    pending = image
    banner.hidden = false
    render()
  } else activate(image, false)
}

document.addEventListener('keydown', e => {
  if (e.isComposing) return
  const key = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey
  if (key === 'escape') {
    menu.close()
    view.cancel()
    view.canvas.focus()
    return
  }
  if (cmd && e.shiftKey && key === 'enter') {
    e.preventDefault()
    if (!e.repeat) menu.toggle()
    return
  }
  if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.altKey) return
  if (cmd) {
    if (key === 'z') undo(e.shiftKey)
    else if (key === '0') view.fit()
    else if (key === '1') view.fit(true)
    else if (key === '-' || key === '_') view.zoom(.8)
    else if (key === '=' || key === '+') view.zoom(1.25)
    else return
  } else if (key === 'r') setTool('box')
  else if (key === 'p') setTool('pin')
  else if (key === 'v') setTool('select')
  else if (key === ' ') {
    view.space = true
    view.canvas.style.cursor = 'grab'
  } else if (key === 'backspace' || key === 'delete') {
    if (selected) commit(removeItem(history.current, selected))
  } else return
  e.preventDefault()
})
window.addEventListener('keyup', e => { if (e.key === ' ') view.space = false })
window.addEventListener('blur', () => { view.space = false; view.cancel(); void flush() })
window.addEventListener('pagehide', () => void flush())
document.addEventListener('visibilitychange', () => { if (document.hidden) void flush() })
orca.on('editor.flush', flush)
orca.on('theme', ({ colorScheme }) => {
  document.documentElement.style.colorScheme = colorScheme
  view.draw()
})
await watchImage(load, error => {
  if (!current) loading.textContent = '无法读取图片，请检查文件格式'
  toast('无法加载图片 · ' + String(error))
}, preload)
