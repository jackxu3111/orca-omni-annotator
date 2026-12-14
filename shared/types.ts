export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Geometry = Point & ({ kind: 'box'; w: number; h: number } | { kind: 'pin' })
export type Comment = { id: string; text: string; createdAt: number; updatedAt?: number }
export type Item = Geometry & { id: string; comments: Comment[]; sentAt?: number }
export type Review = { items: Item[]; globalNote: string; lastSentAt?: number; lastSentTarget?: string }
export type ImageInfo = Size & { sha256: string; fileName?: string; filePath?: string }
export type SavedReview = Review & ImageInfo & { schemaVersion: 1; updatedAt: number }
export type AnnotationPromptInput = Size & Pick<Review, 'items' | 'globalNote'> & {
  filePath?: string
  annotatedImagePath: string
}
export type Settings = {
  afterSendBehavior: 'clear' | 'keep'
  exportDir: string
  maxExportFiles: number
  defaultSteerNow: boolean
}
export type Target = { label: string } & (
  { kind: 'chat'; sessionId: string } | { kind: 'terminal'; terminalId: string }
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
export type TargetList = { targets: LiveTarget[]; warning?: string }
export type ResolvedPath = {
  absolutePath: string
  relativePath: string
  workspaceId: string
  workspacePath: string
  workspaceName: string
}
