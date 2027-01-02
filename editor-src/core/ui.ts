import { pinIcon } from './pin'
import { agentMark } from './agent-marks'

const icons = {
  more: 'M5 12h.2M12 12h.2M19 12h.2',
  text: 'M5 7V4h14v3M12 4v16m-3 0h6',
  box: 'M9 4H6a2 2 0 0 0-2 2v3m0 6v3a2 2 0 0 0 2 2h3m6 0h3a2 2 0 0 0 2-2v-3m0-6V6a2 2 0 0 0-2-2h-3M12 4h.01M12 20h.01M4 12h.01M20 12h.01',
  pin: pinIcon,
  select: 'M4 4 20 10 13.5 12 20 18.5 18.5 20 12 13.5 10 20Z',
  undo: 'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
  redo: 'm15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  panel: 'M3 4h18v16H3zM15 4v16',
  panelBottom: 'M3 4h18v16H3zM3 15h18',
  dockBottom: 'M3 4h18v16H3zM3 15.5h18M12 6.8v4.9M9.5 9.5 12 12l2.5-2.5',
  dockRight: 'M3 4h18v16H3zM15.5 4v16M6.3 12h5.2M9.5 9.5 12 12l-2.5 2.5',
  send: 'M21.5 2.5 10 14M21.5 2.5l-7 19-4.5-7.5-7.5-4.5z',
  edit: 'm4 16 12-12 4 4L8 20l-5 1zM14 6l4 4',
  refresh: 'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 15-3l2 4M3 14l2 4a8.5 8.5 0 0 0 15-3',
  terminal: 'M4 6l6 6-6 6m8 0h8',
  terminalBox: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 4 2.5 2.5L7 12m4.5 1.5h4.5',
  chat: 'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
  chatBubble: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z',
  close: 'M5 5l14 14M5 19 19 5',
  enter: 'M20 5v10H4l5-5m-5 5 5 5',
  check: 'M4 12l5 5L20 6',
  checkCircle: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM9 12l2 2 4-4',
  chevronDown: 'm6 9 6 6 6-6',
  search: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm10 2-4.35-4.35',
  prev: 'm15 18-6-6 6-6',
  next: 'm9 18 6-6-6-6'
}
export type Icon = keyof typeof icons

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag)
  node.className = cls
  if (text) node.textContent = text
  return node
}

export function icon(name: Icon) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', icons[name])
  svg.append(path)
  return svg
}

let gradientId = 0

export function agentLogo(agent = '', fallback: Icon = 'chat') {
  const { brand, mark } = agentMark(agent)
  if (!mark) {
    const node = icon(brand === 'terminal' ? 'terminal' : fallback)
    node.classList.add('agent-logo')
    return node
  }
  if (typeof mark === 'string') {
    const img = el('img', 'agent-logo')
    img.alt = ''
    img.src = mark
    return img
  }
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.classList.add('agent-logo', 'brand', brand)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('viewBox', mark.viewBox)
  if (mark.evenOdd) svg.setAttribute('fill-rule', 'evenodd')
  let fill = 'currentColor'
  if (brand === 'omp') {
    const gradient = document.createElementNS(ns, 'linearGradient')
    gradient.id = 'omp-' + ++gradientId
    gradient.setAttribute('y2', '100%')
    const colors = ['oklch(0.7 0.24 340)', 'oklch(0.62 0.21 295)', 'oklch(0.81 0.14 200)']
    colors.forEach((color, i) => {
      const stop = document.createElementNS(ns, 'stop')
      stop.setAttribute('offset', String(i / 2))
      stop.setAttribute('stop-color', color)
      gradient.append(stop)
    })
    svg.append(gradient)
    fill = 'url(#' + gradient.id + ')'
  }
  mark.paths.forEach((d, i) => {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    path.setAttribute('fill', mark.fills?.[i] ?? fill)
    if (mark.transform) path.setAttribute('transform', mark.transform)
    if (brand === 'opencode' && i === 0) path.setAttribute('fill-opacity', '0.28')
    svg.append(path)
  })
  return svg
}

export function button(title: string, action: () => void, name?: Icon) {
  const btn = el('button')
  btn.title = title
  btn.setAttribute('aria-label', title)
  btn.onclick = action
  if (name) btn.append(icon(name))
  else btn.textContent = title
  return btn
}

export function grow(input: HTMLTextAreaElement) {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 2 + 'px'
}

export function field(label: string, value = '') {
  const input = el('textarea')
  input.rows = 1
  input.placeholder = label
  input.setAttribute('aria-label', label)
  input.value = value
  input.addEventListener('input', () => grow(input))
  return input
}

// Use the browser's top layer so toolbar overflow never clips these controls.
export function toolbarPopup(trigger: HTMLButtonElement, className: string, placement: 'above' | 'below' = 'below') {
  const popup = el('div', 'toolbar-popup ' + className)
  popup.popover = 'auto'
  trigger.popoverTargetElement = popup
  function position() {
    if (!popup.matches(':popover-open')) return
    const rect = trigger.getBoundingClientRect()
    const left = rect.left + (rect.width - popup.offsetWidth) / 2
    popup.style.left = Math.max(6, Math.min(left, innerWidth - popup.offsetWidth - 6)) + 'px'
    const top = placement === 'above' ? rect.top - popup.offsetHeight - 6 : rect.bottom + 6
    popup.style.top = Math.max(6, top) + 'px'
  }
  popup.addEventListener('beforetoggle', event => {
    if ((event as ToggleEvent).newState === 'open') requestAnimationFrame(position)
  })
  popup.addEventListener('toggle', position)
  window.addEventListener('resize', position)
  document.body.append(popup)
  return popup
}
