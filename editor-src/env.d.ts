/// <reference types="orca/frame" />

declare module 'omni:pdf-assets' {
  export const pdfAssetsBase64: string
}

declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown
}
