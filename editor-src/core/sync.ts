import type { EditorDocument } from 'orca/frame'
import { sha256 } from './hash'

export type Source = { bytes: ArrayBuffer; fileType?: string; sha256: string }

export type DocumentSource =
  | { kind: 'bytes'; bytes: ArrayBuffer; fileType?: string; sha256: string }
  | { kind: 'text'; text: string; bytes: ArrayBuffer; fileType?: string; sha256: string; textLfSha256: string }

const encoder = new TextEncoder()

// onDidChange replays the current version. Serialize replacements so a slower digest
// or decoder cannot restore an older document after a newer one.
export async function watchDocument(
  expectedKind: 'bytes' | 'text',
  load: (source: DocumentSource, replaced: boolean) => Promise<void> | void,
  onError: (error: unknown) => void,
  onEarlyBytes?: (bytes: ArrayBuffer, fileType?: string) => void
) {
  const api = orca.document
  if (!api) throw new Error('必须在 Orca 自定义编辑器中打开')
  let version = -1, hash = ''
  let queue = Promise.resolve()
  function receive(doc: EditorDocument) {
    if (doc.version <= version) return
    version = doc.version
    if (expectedKind === 'bytes' && doc.content.kind === 'bytes') {
      onEarlyBytes?.(doc.content.bytes, doc.fileType)
    }
    queue = queue.then(async () => {
      if (doc.content.kind !== expectedKind) {
        throw new Error(expectedKind === 'bytes' ? '需要二进制文件内容' : '需要文本文件内容')
      }
      if (doc.content.kind === 'bytes') {
        const bytes = doc.content.bytes
        const next = await sha256(bytes)
        if (hash === next) return
        await load({ kind: 'bytes', bytes, sha256: next, fileType: doc.fileType }, !!hash)
        hash = next
      } else {
        const text = doc.content.text
        const bytes = encoder.encode(text).buffer as ArrayBuffer
        const next = await sha256(bytes)
        if (hash === next) return
        const lf = text.replace(/\r\n?/g, '\n')
        const textLfSha256 = lf === text ? next : await sha256(encoder.encode(lf).buffer as ArrayBuffer)
        await load({ kind: 'text', text, bytes, sha256: next, textLfSha256, fileType: doc.fileType }, !!hash)
        hash = next
      }
    }).catch(onError)
  }
  const subscription = api.onDidChange(receive)
  receive(await api.get())
  await queue
  return { settled: () => queue, dispose: () => subscription.dispose() }
}

export async function watchImage(
  load: (source: Source, replaced: boolean) => Promise<void> | void,
  onError: (error: unknown) => void,
  onBytes?: (bytes: ArrayBuffer, fileType?: string) => void
) {
  return watchDocument('bytes', async (src, replaced) => {
    if (src.kind !== 'bytes') throw new Error('需要二进制图片')
    await load({ bytes: src.bytes, sha256: src.sha256, fileType: src.fileType }, replaced)
  }, onError, onBytes)
}
