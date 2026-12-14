import type { Geometry, Item, Size, VisualItem } from '../../shared/types'
import { clamp } from '../../shared/state'
import type { Bitmap } from './hash'

// These ink colors belong to the exported pixels. They remain consistent on any theme.
export const ink = { accent: '#ffbd32', dark: '#191a21', light: '#ffffff', active: '#54e1ff' }
type Context = CanvasRenderingContext2D
export type Rect = { x: number; y: number; w: number; h: number }

export function badge(shape: Geometry, number: number, area: Rect, unit: number): Rect {
  const w = Math.min(area.w, (17 + String(number).length * 7) * unit), h = Math.min(area.h, 18 * unit)
  const pin = shape.kind === 'pin'
  let x = shape.x + (pin ? 10 : 0) * unit
  let y = shape.y - (pin ? h / 2 : h + 4 * unit)
  if (pin && x + w > area.x + area.w) x = shape.x - w - 10 * unit
  if (!pin && y < area.y) y = shape.y + 4 * unit
  return { x: clamp(x, area.x + area.w - w, area.x), y: clamp(y, area.y + area.h - h, area.y), w, h }
}

export function overlay(ctx: Context, shape: Geometry, number: number, area: Rect, unit: number, active = false) {
  const color = active ? ink.active : ink.accent
  const { x, y } = shape
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.beginPath()
  if (shape.kind === 'box') {
    ctx.roundRect(x, y, shape.w, shape.h, Math.min(2 * unit, shape.w / 4, shape.h / 4))
    ctx.fillStyle = color + (active ? '1c' : '0e')
    ctx.fill()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
    ctx.shadowBlur = 3 * unit
    ctx.strokeStyle = color
    ctx.lineWidth = (active ? 2 : 1.5) * unit
    ctx.stroke()
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
  } else {
    ctx.arc(x, y, 5.5 * unit, 0, Math.PI * 2)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
    ctx.shadowBlur = 3 * unit
    ctx.fillStyle = color
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.strokeStyle = ink.dark
    ctx.lineWidth = 1.2 * unit
    ctx.stroke()
    ctx.fillStyle = ink.dark
    ctx.beginPath()
    ctx.arc(x, y, 2 * unit, 0, Math.PI * 2)
    ctx.fill()
  }
  const b = badge(shape, number, area, unit)
  ctx.beginPath()
  ctx.roundRect(b.x, b.y, b.w, b.h, 4 * unit)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
  ctx.shadowBlur = 3 * unit
  ctx.fillStyle = color
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.fillStyle = ink.dark
  ctx.font = '600 ' + 11 * unit + 'px system-ui'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('#' + number, b.x + b.w / 2, b.y + b.h / 2 + 0.5 * unit, Math.max(1, b.w - 4 * unit))
  ctx.restore()
}

export function outputSize(image: Size): Size {
  const scale = Math.min(1, 4096 / Math.max(image.width, image.height))
  return { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) }
}

export function drawOverlaysOnCanvas(
  canvas: HTMLCanvasElement,
  sourceSize: Size,
  numberedItems: { number: number; item: VisualItem }[]
) {
  const ctx = canvas.getContext('2d')!
  const sx = canvas.width / Math.max(1, sourceSize.width)
  const sy = canvas.height / Math.max(1, sourceSize.height)
  const scale = Math.max(1, Math.min(canvas.width, canvas.height) / 900)
  for (const { number, item } of numberedItems) {
    const point = { x: item.x * sx, y: item.y * sy }
    const shape: Geometry = item.kind === 'pin'
      ? { ...point, kind: 'pin' }
      : { ...point, kind: 'box', w: item.w * sx, h: item.h * sy }
    overlay(ctx, shape, number, { x: 0, y: 0, w: canvas.width, h: canvas.height }, scale)
  }
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('无法编码 PNG'))
  }, 'image/png'))
}

export function renderAnnotatedImage(bitmap: Bitmap, items: Item[]): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const { width, height } = outputSize(bitmap)
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, width, height)
  const visualItems: { number: number; item: VisualItem }[] = []
  items.forEach((item, i) => {
    if (item.kind !== 'text') visualItems.push({ number: i + 1, item })
  })
  drawOverlaysOnCanvas(canvas, bitmap, visualItems)
  return canvasToPngBlob(canvas)
}

export function thumbnail(bitmap: Bitmap, item: VisualItem) {
  const canvas = document.createElement('canvas')
  const box = item.kind === 'box'
  const pad = box ? Math.max(6, Math.min(item.w, item.h) * .12) : clamp(Math.min(bitmap.width, bitmap.height) / 12, 160, 36)
  const w = Math.min(bitmap.width, (box ? item.w : pad * 2) + 2 * pad)
  const h = Math.min(bitmap.height, (box ? item.h : 0) + 2 * pad)
  const x = clamp(item.x - (box ? pad : w / 2), bitmap.width - w)
  const y = clamp(item.y - (box ? pad : h / 2), bitmap.height - h)
  const scale = Math.min(560 / w, 156 / h)
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height)
  ctx.translate((item.x - x) * scale, (item.y - y) * scale)
  ctx.beginPath()
  if (box) ctx.rect(0, 0, item.w * scale, item.h * scale)
  else {
    ctx.moveTo(-22, 0); ctx.lineTo(22, 0)
    ctx.moveTo(0, -22); ctx.lineTo(0, 22)
    ctx.moveTo(12, 0); ctx.arc(0, 0, 12, 0, Math.PI * 2)
  }
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'; ctx.shadowBlur = 3
  ctx.strokeStyle = ink.accent; ctx.lineWidth = 2; ctx.stroke()
  return canvas
}

function collectCssText(rootNode?: ShadowRoot | Document): string {
  const chunks: string[] = []
  const sheets = rootNode && 'styleSheets' in rootNode ? rootNode.styleSheets : document.styleSheets
  for (const sheet of Array.from(sheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) chunks.push(rule.cssText)
    } catch { /* ignore inaccessible sheets */ }
  }
  return chunks.join('\n')
}

function inlineCanvases(original: HTMLElement, clone: HTMLElement) {
  const origImgs = original.querySelectorAll('img')
  const cloneImgs = clone.querySelectorAll('img')
  origImgs.forEach((orig, idx) => {
    const target = cloneImgs[idx]
    if (!target || !orig.src.startsWith('blob:')) return
    if (!orig.complete || orig.naturalWidth <= 0 || orig.naturalHeight <= 0) return
    try {
      const c = document.createElement('canvas')
      c.width = orig.naturalWidth
      c.height = orig.naturalHeight
      c.getContext('2d')?.drawImage(orig, 0, 0)
      target.src = c.toDataURL('image/png')
    } catch { /* ignore */ }
  })
  const origCanvases = original.querySelectorAll('canvas')
  const cloneCanvases = clone.querySelectorAll('canvas')
  origCanvases.forEach((orig, idx) => {
    const target = cloneCanvases[idx]
    if (!target || orig.classList.contains('omni-visual-canvas')) return
    try {
      const img = document.createElement('img')
      img.src = orig.toDataURL('image/png')
      img.style.cssText = orig.style.cssText
      img.width = orig.clientWidth || orig.width
      img.height = orig.clientHeight || orig.height
      target.replaceWith(img)
    } catch { /* ignore */ }
  })
  // Strip any active overlay layers from the cloned DOM before drawing raw page.
  clone.querySelectorAll('.omni-overlay-layer, .omni-selection-pill').forEach(el => el.remove())
}

export async function renderDomElementToAnnotatedPng(
  element: HTMLElement,
  pageSize: Size,
  items: { number: number; item: VisualItem }[],
  options: {
    cropRect?: Rect
    extraCss?: string
    background?: string
    shadowRoot?: ShadowRoot
    scale?: number
  } = {}
): Promise<Blob> {
  const rect = options.cropRect ?? { x: 0, y: 0, w: pageSize.width, h: pageSize.height }
  const outScale = Math.min(options.scale ?? 2, 4096 / Math.max(1, rect.w, rect.h))
  const outW = Math.max(1, Math.round(rect.w * outScale))
  const outH = Math.max(1, Math.round(rect.h * outScale))

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = options.background ?? '#ffffff'
  ctx.fillRect(0, 0, outW, outH)

  try {
    const clone = element.cloneNode(true) as HTMLElement
    inlineCanvases(element, clone)
    const rootStyle = getComputedStyle(document.documentElement)
    const varNames = [
      '--orca-background', '--orca-foreground', '--orca-card', '--orca-card-foreground',
      '--orca-border', '--orca-muted', '--orca-muted-foreground', '--orca-primary',
      '--orca-font-sans', '--orca-font-mono', '--orca-radius'
    ]
    const varsCss = varNames
      .map(v => `${v}:${rootStyle.getPropertyValue(v) || 'initial'};`)
      .join('')
    const css = [
      `:root{${varsCss}}`,
      collectCssText(document),
      options.shadowRoot ? collectCssText(options.shadowRoot) : '',
      options.extraCss ?? ''
    ].join('\n').replace(/<\/style/gi, '<\\/style')

    const wrapper = document.createElement('div')
    wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml')
    wrapper.style.width = `${pageSize.width}px`
    wrapper.style.height = `${pageSize.height}px`
    wrapper.style.margin = '0'
    wrapper.style.padding = '0'
    wrapper.style.overflow = 'hidden'
    wrapper.style.transformOrigin = 'top left'
    if (rect.x !== 0 || rect.y !== 0) {
      clone.style.margin = '0'
      clone.style.transform = `translate(${-rect.x}px, ${-rect.y}px)`
    }
    clone.style.zoom = '1'
    wrapper.append(clone)

    const serialized = new XMLSerializer().serializeToString(wrapper)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(rect.w)}" height="${Math.ceil(rect.h)}">
      <foreignObject x="0" y="0" width="100%" height="100%">
        <div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${serialized}</div>
      </foreignObject>
    </svg>`
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await img.decode()
    ctx.drawImage(img, 0, 0, outW, outH)
    // Verify canvas is untainted before returning.
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1)
  } catch {
    // Graceful fallback: draw readable wireframe snapshot so export never crashes on exotic CSS/images.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, outW, outH)
    ctx.fillStyle = '#1f2328'
    ctx.font = `${Math.round(14 * outScale)}px system-ui`
    const previewText = (element.innerText || '').trim().slice(0, 600)
    const lines = previewText.split(/\n+/).slice(0, 22)
    lines.forEach((line, i) => {
      ctx.fillText(line.slice(0, 90), 20 * outScale, (34 + i * 22) * outScale)
    })
  }

  const shifted = items.map(({ number, item }) => {
    const shiftedItem: VisualItem = item.kind === 'pin'
      ? { ...item, x: item.x - rect.x, y: item.y - rect.y }
      : { ...item, x: item.x - rect.x, y: item.y - rect.y }
    return { number, item: shiftedItem }
  })
  drawOverlaysOnCanvas(canvas, { width: rect.w, height: rect.h }, shifted)
  return canvasToPngBlob(canvas)
}

// Only retry an explicit rejection from the frame, never an ambiguous delivery failure.
async function uploadRequest<T>(request: () => Promise<T>) {
  for (let retry = 0; ; retry++) {
    try {
      return await request()
    } catch (err) {
      const error = err as { code?: string; retryAfterMs?: number }
      if (error?.code !== 'rate_limited' || retry >= 4) throw err
      await new Promise(resolve => setTimeout(resolve, error.retryAfterMs || 1000))
    }
  }
}

async function uploadChunks(
  bytesOrBlob: Blob | ArrayBuffer,
  begin: (byteLength: number) => Promise<{ uploadId: string }>,
  sendChunk: (uploadId: string, index: number, data: string) => Promise<null>
) {
  const blob = bytesOrBlob instanceof Blob ? bytesOrBlob : new Blob([bytesOrBlob])
  const { uploadId } = await uploadRequest(() => begin(blob.size))
  // Keep the Base64 payload plus its request envelope below Orca's 64 KiB frame limit.
  const step = 36 * 1024
  for (let start = 0, index = 0; start < blob.size; start += step, index++) {
    const part = new Uint8Array(await blob.slice(start, start + step).arrayBuffer())
    let raw = ''
    for (let j = 0; j < part.length; j += 8192) raw += String.fromCharCode(...part.subarray(j, j + 8192))
    const data = btoa(raw)
    await uploadRequest(() => sendChunk(uploadId, index, data))
  }
  return { uploadId }
}

// Leave room for the request envelope. Each part is independently decodable.
async function uploadBytes(blob: Blob, fileName: string, sourcePath?: string) {
  return uploadChunks(
    blob,
    byteLength => orca.plugin.request('export.begin', {
      fileName, byteLength, ...(sourcePath ? { sourcePath } : {})
    }),
    (uploadId, index, data) => orca.plugin.request('export.chunk', { uploadId, index, data })
  )
}

export async function uploadBinary(bytes: ArrayBuffer, fileName: string): Promise<string> {
  const { uploadId } = await uploadChunks(
    bytes,
    byteLength => orca.plugin.request('transfer.begin', { fileName, byteLength }),
    (uploadId, index, data) => orca.plugin.request('transfer.chunk', { uploadId, index, data })
  )
  return uploadId
}

export async function upload(blob: Blob, fileName: string, sourcePath?: string) {
  const ref = await uploadBytes(blob, fileName, sourcePath)
  return (await uploadRequest(() => orca.plugin.request('export.finish', ref))).annotatedImagePath
}

// Small reviews travel inline. Size the serialized UTF-8 bytes, including multibyte comments.
export async function transfer<T extends object>(data: T) {
  const json = new Blob([JSON.stringify(data)])
  return json.size <= 32 * 1024 ? data : uploadBytes(json, 'annotations.json')
}
