import {
  buildPresentation,
  renderSlide,
  type PresentationData,
  type SlideHandle,
  type SlideRendererOptions
} from '@aiden0z/pptx-renderer'
import { eotToTtf, parseEotMetadata } from 'mtx-decompressor'
import { buildPptxFilesFromZip } from '../../shared/pptx-files'
import type { DocumentSource } from '../core/sync'
import { el } from '../core/ui'
import { OfficeAdapter, type BuiltinRenderResult } from './office'
import { ArchiveRejectedError, validateAndExtractOoxmlZip } from './ooxml-zip'

const imageTypes: Record<string, string> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  gif: 'gif',
  bmp: 'bmp',
  webp: 'webp',
  svg: 'svg+xml'
}

const maxExportEmbeddedFontBytes = 4 * 1024 * 1024

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  }
  return btoa(chunks.join(''))
}

function buildMediaUrlCache(media: Map<string, Uint8Array>): Map<string, string> {
  const cache = new Map<string, string>()
  const encodedByBytes = new Map<Uint8Array, string>()
  for (const [path, bytes] of media) {
    const ext = path.split('.').pop()?.toLowerCase() ?? ''
    const type = imageTypes[ext]
    if (!type) continue
    let url = encodedByBytes.get(bytes)
    if (!url) {
      url = `data:image/${type};base64,${bytesToBase64(bytes)}`
      encodedByBytes.set(bytes, url)
    }
    cache.set(path, url)
  }
  return cache
}

function buildEmbeddedFontExportCss(presentation: PresentationData): string {
  const faces = presentation.embeddedFonts
  if (!faces?.length) return ''
  const seen = new Set<string>()
  const rules: string[] = []
  let totalBytes = 0

  for (const font of faces) {
    const key = `${font.renderFamily}:${font.weight}:${font.style}`
    if (seen.has(key)) continue
    seen.add(key)
    try {
      const meta = parseEotMetadata(font.data)
      if ((meta.permissions & 2) !== 0 || (meta.permissions & 512) !== 0) continue
      const sfnt = eotToTtf(font.data, { maxOutputBytes: maxExportEmbeddedFontBytes })
      if (totalBytes + sfnt.byteLength > maxExportEmbeddedFontBytes) break
      totalBytes += sfnt.byteLength
      const isOtf = sfnt[0] === 0x4f && sfnt[1] === 0x54 && sfnt[2] === 0x54 && sfnt[3] === 0x4f
      const mime = isOtf ? 'font/otf' : 'font/ttf'
      const escapedFamily = font.renderFamily.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
      rules.push(
        `@font-face{font-family:'${escapedFamily}';src:url("data:${mime};base64,${bytesToBase64(sfnt)}");` +
        `font-weight:${font.weight};font-style:${font.style};}`
      )
    } catch { /* skip unreadable or restricted embedded fonts */ }
  }
  return rules.join('\n')
}

export class PptxAdapter extends OfficeAdapter {
  readonly docKind = 'pptx' as const
  readonly extensions = ['.pptx']

  protected override get preferBuiltinInAuto() { return true }

  protected async renderBuiltin(source: DocumentSource, wrap: HTMLElement): Promise<BuiltinRenderResult> {
    const parts = validateAndExtractOoxmlZip(new Uint8Array(source.bytes))
    const files = buildPptxFilesFromZip(parts)
    const presentation = buildPresentation(files)
    if (!presentation.slides.length || presentation.width <= 0 || presentation.height <= 0) {
      throw new ArchiveRejectedError('unsupported')
    }

    const width = Math.max(1, Math.round(presentation.width))
    const height = Math.max(1, Math.round(presentation.height))
    const mediaUrlCache = buildMediaUrlCache(files.media)
    const chartInstances: NonNullable<SlideRendererOptions['chartInstances']> = new Set()
    const handles: SlideHandle[] = []
    const cards: HTMLElement[] = []

    const dispose = () => {
      for (const handle of handles) {
        try { handle.dispose() } catch { /* ignore */ }
      }
      for (const chart of chartInstances) {
        try { if (!chart.isDisposed()) chart.dispose() } catch { /* ignore */ }
      }
      chartInstances.clear()
      for (const url of mediaUrlCache.values()) {
        if (url.startsWith('blob:')) {
          try { URL.revokeObjectURL(url) } catch { /* ignore */ }
        }
      }
      mediaUrlCache.clear()
    }

    wrap.addEventListener('click', event => {
      const link = (event.target as Element | null)?.closest('a[href]')
      if (!link) return
      event.preventDefault()
      if (window.getSelection()?.isCollapsed === false) return
      const href = link.getAttribute('href')?.trim()
      if (href && /^(https?:|mailto:)/i.test(href)) {
        void orca.shell?.openExternal(href).catch(() => {})
      }
    })

    try {
      for (let index = 0; index < presentation.slides.length; index++) {
        const slide = presentation.slides[index]
        const handle = renderSlide(presentation, slide, {
          externalMedia: 'block',
          pdfjs: false,
          mediaUrlCache,
          chartInstances,
          onNavigate: target => {
            if (window.getSelection()?.isCollapsed === false) return
            if (typeof target.slideIndex === 'number') {
              cards[target.slideIndex]?.scrollIntoView({ block: 'start', inline: 'nearest' })
            } else if (target.url && /^(https?:|mailto:)/i.test(target.url)) {
              void orca.shell?.openExternal(target.url).catch(() => {})
            }
          }
        })
        handles.push(handle)

        const card = el('div', 'doc-page pptx-slide')
        card.style.width = `${width}px`
        card.style.height = `${height}px`

        const content = el('div', 'pptx-slide-content')
        content.style.width = `${width}px`
        content.style.height = `${height}px`
        content.append(handle.element)

        const chip = el('span', 'page-chip', `Slide ${index + 1}`)
        chip.style.userSelect = 'none'
        card.append(content, chip)
        cards.push(card)
      }
      wrap.append(...cards)
    } catch (err) {
      dispose()
      throw err
    }

    const extraExportCss = buildEmbeddedFontExportCss(presentation)
    const afterMount = async () => {
      await Promise.all(handles.map(handle => handle.ready))
      await Promise.all(Array.from(wrap.querySelectorAll('img'), img => img.decode().catch(() => {})))
      for (const chart of chartInstances) {
        try {
          if (!chart.isDisposed()) chart.resize()
        } catch { /* ignore */ }
      }
    }

    return { elements: cards, afterMount, dispose, extraExportCss }
  }
}
