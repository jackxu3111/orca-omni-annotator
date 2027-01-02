export type Point = { x: number; y: number }
export type Size = { width: number; height: number }

export type DocKind = 'image' | 'svg' | 'markdown' | 'pdf' | 'docx' | 'pptx' | 'spreadsheet' | 'html'
export type RenderEngine = 'native' | 'builtin'

export type NormRect = { x: number; y: number; w: number; h: number }
export type SourceRange = { startLine: number; endLine: number; heading?: string }

export type Geometry = Point & ({ kind: 'box'; w: number; h: number } | { kind: 'pin' })

export type VisualAnchor = Geometry & {
  page?: number
  pageWidth?: number
  pageHeight?: number
  extractedText?: string
  semanticTarget?: string
  sourceRange?: SourceRange
}

export type TextAnchor = {
  kind: 'text'
  page: number
  quote: string
  prefix: string
  suffix: string
  rects: NormRect[]
  semanticTarget?: string
  sourceRange?: SourceRange
}

export type Anchor = VisualAnchor | TextAnchor

export type Comment = { id: string; text: string; createdAt: number; updatedAt?: number }
export type Item = Anchor & { id: string; comments: Comment[]; sentAt?: number; orphaned?: boolean }
export type VisualItem = VisualAnchor & { id: string; comments: Comment[]; sentAt?: number; orphaned?: boolean }
export type TextItem = TextAnchor & { id: string; comments: Comment[]; sentAt?: number; orphaned?: boolean }

export type Review = { items: Item[]; globalNote: string; lastSentAt?: number; lastSentTarget?: string }

export type ImageInfo = Size & { sha256: string; fileName?: string; filePath?: string }
export type SavedReview = Review & ImageInfo & { schemaVersion: 1; updatedAt: number }

export type PageSize = Size & { label?: string }
export type DocumentInfo = {
  docKind: DocKind
  sha256: string
  fileName?: string
  filePath?: string
  pageCount: number
  pages: PageSize[]
  renderEngine: RenderEngine
  width?: number
  height?: number
}
export type SavedReviewV2 = Review & DocumentInfo & { schemaVersion: 2; updatedAt: number }
export type AnySavedReview = SavedReview | SavedReviewV2

export type AnnotationPromptInput = Size & Pick<Review, 'items' | 'globalNote'> & {
  filePath?: string
  annotatedImagePath: string
}

export type AnnotatedPageRef = {
  page: number
  label: string
  imagePath: string
}

export type DocumentPromptInput = {
  docKind: DocKind
  renderEngine?: RenderEngine
  fileName?: string
  filePath?: string
  pageCount: number
  pages: PageSize[]
  globalNote: string
  items: Item[]
  annotatedPages: AnnotatedPageRef[]
}

export type Settings = {
  afterSendBehavior: 'clear' | 'keep'
  exportDir: string
  maxExportFiles: number
  defaultSteerNow: boolean
}

export type LaunchSurface = 'chat' | 'terminal'

export type InstalledAgent = {
  id: string
  name: string
  default?: boolean
  surface: 'chat' | 'cli'
}

export type Target = { label: string } & (
  | { kind: 'chat'; sessionId: string }
  | { kind: 'terminal'; terminalId: string }
  | { kind: 'new'; agent: string; workspaceSelector?: string; surface?: LaunchSurface }
)
export type LiveTarget = Target & {
  current: boolean
  workspaceId: string
  workspace: string
  repo?: string
  agent?: string
  state?: string
  updatedAt: number
}
export type TargetList = {
  targets: LiveTarget[]
  launchers?: InstalledAgent[]
  currentWorkspaceSelector?: string
  warning?: string
}
export type ResolvedPath = {
  absolutePath: string
  relativePath: string
  workspaceId: string
  workspacePath: string
  workspaceName: string
}
