import type {
  AnnotatedPageRef,
  AnnotationPromptInput,
  AnySavedReview,
  DocumentPromptInput,
  ResolvedPath,
  Target,
  TargetList
} from './types'

export type Transfer<T> = T | { uploadId: string }

export type ImageQuery = { sha256: string; byteLength: number; fileType?: string }
export type FileQuery = {
  sha256: string
  byteLength: number
  extensions?: string[]
  fileType?: string
  textLfSha256?: string
}

export type SendRequest = {
  target: Target
  annotatedImagePath: string
  steerNow?: boolean
  payload: AnnotationPromptInput
}

export type DocumentSendRequest = {
  target: Target
  steerNow?: boolean
  documentPayload: DocumentPromptInput
}

export type AnySendRequest = SendRequest | DocumentSendRequest

export type OfficeDetectResult = {
  available: boolean
  path?: string
  version?: string
}

export type OfficeConvertInput = {
  sha256: string
  fileType: 'docx' | 'pptx'
  sourcePath?: string
  uploadId?: string
}

export type OfficeConvertResult = {
  jobId: string
  byteLength: number
  chunkCount: number
  cached: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'image.resolvePath': { input: ImageQuery; output: ResolvedPath | null }
    'file.resolvePath': { input: FileQuery; output: ResolvedPath | null }
    'annotations.save': { input: Transfer<AnySavedReview>; output: null }
    'targets.list': { output: TargetList }
    'export.begin': { input: { fileName: string; byteLength: number; sourcePath?: string }; output: { uploadId: string } }
    'export.chunk': { input: { uploadId: string; index: number; data: string }; output: null }
    'export.finish': { input: { uploadId: string }; output: { annotatedImagePath: string } }
    'transfer.begin': { input: { fileName: string; byteLength: number }; output: { uploadId: string } }
    'transfer.chunk': { input: { uploadId: string; index: number; data: string }; output: null }
    'office.detect': { output: OfficeDetectResult }
    'office.convertToPdf': { input: OfficeConvertInput; output: OfficeConvertResult }
    'office.readChunk': { input: { jobId: string; index: number }; output: { data: string } }
    'annotations.send': {
      input: Transfer<AnySendRequest>
      output: {
        ok: true
        annotatedImagePath?: string
        annotatedPages?: AnnotatedPageRef[]
        prompt: string
        targetLabel: string
      }
    }
  }
}
