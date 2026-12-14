import type { AnnotationPromptInput, ResolvedPath, Target, TargetList, SavedReview } from './types'

export type Transfer<T> = T | { uploadId: string }
export type ImageQuery = { sha256: string; byteLength: number; fileType?: string }
export type SendRequest = {
  target: Target
  annotatedImagePath: string
  steerNow?: boolean
  payload: AnnotationPromptInput
}
declare module 'orca' {
  interface PluginRequests {
    'image.resolvePath': { input: ImageQuery; output: ResolvedPath | null }
    'annotations.save': { input: Transfer<SavedReview>; output: null }
    'targets.list': { output: TargetList }
    'export.begin': { input: { fileName: string; byteLength: number; sourcePath?: string }; output: { uploadId: string } }
    'export.chunk': { input: { uploadId: string; index: number; data: string }; output: null }
    'export.finish': { input: { uploadId: string }; output: { annotatedImagePath: string } }
    'annotations.send': {
      input: Transfer<SendRequest>
      output: { ok: true; annotatedImagePath: string; prompt: string; targetLabel: string }
    }
  }
}
