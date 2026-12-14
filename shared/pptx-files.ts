import type { PptxFiles } from '@aiden0z/pptx-renderer'
import { ArchiveRejectedError } from './ooxml-zip-core'

function decodeOpcPath(path: string): string {
  return path.split('/').map(segment => {
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  }).join('/')
}

function setPart<T>(map: Map<string, T>, path: string, value: T) {
  map.set(path, value)
  const decoded = decodeOpcPath(path)
  if (decoded !== path && !map.has(decoded)) map.set(decoded, value)
}

function decodeXml(bytes: Uint8Array, decoder: TextDecoder): string {
  const text = decoder.decode(bytes)
  if (/<!DOCTYPE/i.test(text)) throw new ArchiveRejectedError('unsupported')
  return text
}

/**
 * Converts validated OOXML ZIP entries into the PptxFiles structure consumed by @aiden0z/pptx-renderer,
 * keeping ZIP decompression bound to our hardened inflate limits and rejecting DOCTYPE declarations.
 */
export function buildPptxFilesFromZip(parts: Record<string, Uint8Array>): PptxFiles {
  const decoder = new TextDecoder()
  const files: PptxFiles = {
    contentTypes: '',
    presentation: '',
    presentationRels: '',
    slides: new Map(),
    slideRels: new Map(),
    slideLayouts: new Map(),
    slideLayoutRels: new Map(),
    slideMasters: new Map(),
    slideMasterRels: new Map(),
    themes: new Map(),
    themeOverrides: new Map(),
    media: new Map(),
    fonts: new Map(),
    charts: new Map(),
    chartRels: new Map(),
    chartStyles: new Map(),
    chartColors: new Map(),
    diagramDrawings: new Map()
  }

  for (const [rawPath, bytes] of Object.entries(parts)) {
    const path = rawPath.replace(/\\/g, '/')
    if (path === '[Content_Types].xml') {
      files.contentTypes = decodeXml(bytes, decoder)
    } else if (path === 'ppt/presentation.xml') {
      files.presentation = decodeXml(bytes, decoder)
    } else if (path === 'ppt/_rels/presentation.xml.rels') {
      files.presentationRels = decodeXml(bytes, decoder)
    } else if (path === 'ppt/tableStyles.xml') {
      files.tableStyles = decodeXml(bytes, decoder)
    } else if (path.startsWith('ppt/media/')) {
      setPart(files.media, path, bytes)
    } else if (/^ppt\/fonts\/[^/]+\.fntdata$/i.test(path)) {
      setPart(files.fonts!, path, bytes)
    } else if (/^ppt\/slides\/_rels\/[^/]+\.xml\.rels$/.test(path)) {
      setPart(files.slideRels, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/slides\/[^/]+\.xml$/.test(path)) {
      setPart(files.slides, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/slideLayouts\/_rels\/[^/]+\.xml\.rels$/.test(path)) {
      setPart(files.slideLayoutRels, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/slideLayouts\/[^/]+\.xml$/.test(path)) {
      setPart(files.slideLayouts, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/slideMasters\/_rels\/[^/]+\.xml\.rels$/.test(path)) {
      setPart(files.slideMasterRels, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/slideMasters\/[^/]+\.xml$/.test(path)) {
      setPart(files.slideMasters, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/theme\/(?!themeOverride[^/]*\.xml$)[^/]+\.xml$/.test(path)) {
      setPart(files.themes, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/theme\/themeOverride[^/]*\.xml$/.test(path)) {
      setPart(files.themeOverrides!, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/charts\/_rels\/[^/]+\.xml\.rels$/.test(path)) {
      setPart(files.chartRels!, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/charts\/(?!style[^/]*\.xml$)(?!colors[^/]*\.xml$)[^/]+\.xml$/.test(path)) {
      setPart(files.charts, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/charts\/style[^/]*\.xml$/.test(path)) {
      setPart(files.chartStyles, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/charts\/colors[^/]*\.xml$/.test(path)) {
      setPart(files.chartColors, path, decodeXml(bytes, decoder))
    } else if (/^ppt\/diagrams\/[^/]+\.xml$/.test(path)) {
      setPart(files.diagramDrawings, path, decodeXml(bytes, decoder))
    } else if (/\.(xml|rels)$/i.test(path)) {
      decodeXml(bytes, decoder)
    }
  }

  if (!files.presentation || !files.slides.size) {
    throw new ArchiveRejectedError('unsupported')
  }
  return files
}
