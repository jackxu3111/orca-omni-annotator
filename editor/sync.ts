import type { EditorDocument } from 'orca/frame'
import { sha256 } from './hash'

export type Source = { bytes: ArrayBuffer; fileType?: string; sha256: string }

// onDidChange replays the current version. Serialize replacements so a slower digest
// or decoder cannot restore an older image after a newer one.
export async function watchImage(
  load: (source: Source, replaced: boolean) => Promise<void> | void,
  onError: (error: unknown) => void,
  onBytes?: (bytes: ArrayBuffer, fileType?: string) => void
) {
  const api = orca.document
  if (!api) throw new Error('必须在 Orca 图片编辑器中打开')
  let version = -1, hash = ''
  let queue = Promise.resolve()
  function receive(doc: EditorDocument) {
    if (doc.version <= version) return
    version = doc.version
    if (doc.content.kind === 'bytes') onBytes?.(doc.content.bytes, doc.fileType)
    queue = queue.then(async () => {
      if (doc.content.kind !== 'bytes') throw new Error('需要二进制图片')
      const bytes = doc.content.bytes
      const next = await sha256(bytes)
      if (hash === next) return
      await load({ bytes, sha256: next, fileType: doc.fileType }, !!hash)
      hash = next
    }).catch(onError)
  }
  const subscription = api.onDidChange(receive)
  receive(await api.get())
  await queue
  return { settled: () => queue, dispose: () => subscription.dispose() }
}
