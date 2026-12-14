import type {
  Anchor,
  DocKind,
  Item,
  NormRect,
  PageSize,
  RenderEngine,
  Settings,
  SourceRange,
  TextAnchor,
  VisualItem
} from '../../shared/types'
import type { DocumentSource } from './sync'

export type EditorTool = 'text' | 'box' | 'pin' | 'select'

export type DocumentMeta = {
  docKind: DocKind
  renderEngine: RenderEngine
  pageCount: number
  pages: PageSize[]
  defaultTool: EditorTool
  supportsTextTool: boolean
  supportsVisualTool: boolean
  supportsZoom: boolean
  supportsFind: boolean
  supportsEngineToggle?: boolean
  engineHint?: string
}

export type AdapterContext = {
  stage: HTMLElement
  getFilePath(): string | undefined
  getFileName(): string | undefined
  getSettings(): Partial<Settings>
  getItems(): Item[]
  getSelected(): string
  getHovered(): string
  getTool(): EditorTool
  onSelect(id: string): void
  onHover(id: string): void
  onCreateAnchor(anchor: Anchor): void
  onUpdateItem(item: Item): void
  onZoomChange(scale: number): void
  onPageChange(page: number, total: number): void
  onMetaChange(meta: DocumentMeta): void
  onToast(msg: string): void
}

export type FindResult = { count: number; current: number }

export interface DocumentAdapter {
  readonly docKind: DocKind
  readonly expectedContentKind: 'bytes' | 'text'
  readonly extensions: string[]
  load(source: DocumentSource, ctx: AdapterContext, preferEngine?: RenderEngine): Promise<DocumentMeta>
  syncItems(items: Item[], selected: string, hovered: string): void
  setTool(tool: EditorTool): void
  setSpacePan?(active: boolean): void
  cancelInteraction(): void
  revealItem(id: string): void
  resolveSelection?(sel: Selection): TextAnchor | null
  reanchorText?(anchor: TextAnchor): { page: number; rects: NormRect[]; sourceRange?: SourceRange } | null
  zoom?(factor: number): void
  fit?(actual?: boolean): void
  goToPage?(page: number): void
  find?(query: string, direction?: 1 | -1): FindResult
  clearFind?(): void
  toggleEngine?(nextEngine: RenderEngine): Promise<DocumentMeta>
  renderThumbnail(item: VisualItem): Promise<HTMLCanvasElement | null> | HTMLCanvasElement | null
  renderAnnotatedPagePng(page: number, items: { number: number; item: VisualItem }[]): Promise<Blob>
  dispose(): void
}
