import type { Item, VisualItem } from '../../shared/types'
import type { AdapterContext, DocumentAdapter, DocumentMeta, EditorTool } from '../core/adapter'
import { Viewport } from '../core/canvas'
import { renderAnnotatedImage, thumbnail } from '../core/export'
import { decode, type Bitmap } from '../core/hash'
import type { DocumentSource } from '../core/sync'

function closeBitmap(bitmap?: Bitmap) {
  if (bitmap && 'close' in bitmap) bitmap.close()
}

export class ImageAdapter implements DocumentAdapter {
  readonly docKind = 'image' as const
  readonly expectedContentKind = 'bytes' as const
  readonly extensions = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif']

  private view?: Viewport
  private bitmap?: Bitmap
  private predecoded?: { bytes: ArrayBuffer; promise: Promise<Bitmap> }
  private ctx?: AdapterContext

  preload(bytes: ArrayBuffer, fileType?: string) {
    const prev = this.predecoded
    if (prev) {
      void prev.promise.then(b => { if (this.bitmap !== b) closeBitmap(b) }).catch(() => {})
    }
    const promise = decode(bytes, fileType)
    promise.catch(() => {})
    this.predecoded = { bytes, promise }
    if (!this.bitmap && this.view) {
      void promise.then(bitmap => {
        if (this.bitmap || this.predecoded?.bytes !== bytes) return
        this.view?.setImage(bitmap)
      }).catch(() => {})
    }
  }

  private ensureViewport(ctx: AdapterContext) {
    if (this.view) return this.view
    this.view = new Viewport({
      create: shape => ctx.onCreateAnchor(shape),
      adjust: item => ctx.onUpdateItem(item),
      select: id => ctx.onSelect(id),
      hover: id => ctx.onHover(id),
      zoom: scale => ctx.onZoomChange(scale)
    })
    ctx.stage.prepend(this.view.canvas)
    return this.view
  }

  async load(source: DocumentSource, ctx: AdapterContext): Promise<DocumentMeta> {
    if (source.kind !== 'bytes') throw new Error('需要二进制图片内容')
    this.ctx = ctx
    const view = this.ensureViewport(ctx)
    const bitmap = this.predecoded?.bytes === source.bytes
      ? await this.predecoded.promise
      : await decode(source.bytes, source.fileType)
    if (this.predecoded?.bytes === source.bytes) this.predecoded = undefined

    const prevBitmap = this.bitmap
    this.bitmap = bitmap
    view.setImage(bitmap)
    if (prevBitmap && prevBitmap !== bitmap) closeBitmap(prevBitmap)

    return {
      docKind: 'image',
      renderEngine: 'native',
      pageCount: 1,
      pages: [{ width: bitmap.width, height: bitmap.height }],
      defaultTool: 'box',
      supportsTextTool: false,
      supportsVisualTool: true,
      supportsZoom: true,
      supportsFind: false
    }
  }

  syncItems(items: Item[], selected: string, hovered: string) {
    this.view?.update(items, selected, hovered)
  }

  setTool(tool: EditorTool) {
    if (!this.view) return
    this.view.tool = tool === 'text' ? 'box' : tool
    this.view.cancel()
  }

  setSpacePan(active: boolean) {
    if (!this.view) return
    this.view.space = active
    this.view.canvas.style.cursor = active ? 'grab' : this.view.tool === 'select' ? 'default' : 'crosshair'
  }

  cancelInteraction() {
    this.view?.cancel()
  }

  revealItem(id: string) {
    this.view?.reveal(id)
  }

  zoom(factor: number) {
    this.view?.zoom(factor)
  }

  fit(actual = false) {
    this.view?.fit(actual)
  }

  renderThumbnail(item: VisualItem) {
    if (!this.bitmap) return null
    return thumbnail(this.bitmap, item)
  }

  renderAnnotatedPagePng(_page: number, items: { number: number; item: VisualItem }[]): Promise<Blob> {
    if (!this.bitmap) return Promise.reject(new Error('图片未加载'))
    const rawItems: Item[] = items.map(x => x.item)
    // Preserve exact global numbering by passing full review items when numbers match,
    // or reconstruct sparse array for single-page image.
    const full = this.ctx?.getItems()
    return renderAnnotatedImage(this.bitmap, full ?? rawItems)
  }

  dispose() {
    this.view?.dispose()
    this.view = undefined
    closeBitmap(this.bitmap)
    this.bitmap = undefined
  }
}
