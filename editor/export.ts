import type { Geometry, Item, Size } from '../shared/types'
import { clamp } from '../shared/state'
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

export function renderAnnotatedImage(bitmap: Bitmap, items: Item[]): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const { width, height } = outputSize(bitmap)
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, width, height)
  const sx = width / bitmap.width, sy = height / bitmap.height
  const scale = Math.max(1, Math.min(width, height) / 900)
  items.forEach((item, i) => {
    const point = { x: item.x * sx, y: item.y * sy }
    const shape: Geometry = item.kind === 'pin' ? { ...point, kind: 'pin' } :
      { ...point, kind: 'box', w: item.w * sx, h: item.h * sy }
    overlay(ctx, shape, i + 1, { x: 0, y: 0, w: width, h: height }, scale)
  })
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('无法编码 PNG'))
  }, 'image/png'))
}

export function thumbnail(bitmap: Bitmap, item: Item) {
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

// Leave room for the request envelope. Each part is independently decodable.
async function uploadBytes(blob: Blob, fileName: string, sourcePath?: string) {
  const { uploadId } = await uploadRequest(() => orca.plugin.request('export.begin', {
    fileName, byteLength: blob.size, ...(sourcePath ? { sourcePath } : {})
  }))
  // Keep the Base64 payload plus its request envelope below Orca's 64 KiB frame limit.
  const step = 36 * 1024
  for (let start = 0, index = 0; start < blob.size; start += step, index++) {
    const part = new Uint8Array(await blob.slice(start, start + step).arrayBuffer())
    let raw = ''
    for (let j = 0; j < part.length; j += 8192) raw += String.fromCharCode(...part.subarray(j, j + 8192))
    const data = btoa(raw)
    await uploadRequest(() => orca.plugin.request('export.chunk', { uploadId, index, data }))
  }
  return { uploadId }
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
