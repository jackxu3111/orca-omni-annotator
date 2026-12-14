import { Inflate } from 'fflate'
import {
  ARCHIVE_LIMITS,
  ArchiveRejectedError,
  validateAndExtractOoxmlZipWith,
  type ArchiveLimits,
  type ZipEntryMeta
} from '../../shared/ooxml-zip-core'

export { ARCHIVE_LIMITS, ArchiveRejectedError }

function inflateWithFflate(compressed: Uint8Array, entry: ZipEntryMeta, maxAllowed: number): Uint8Array {
  if (entry.size > maxAllowed) throw new ArchiveRejectedError('too-large')
  const output = new Uint8Array(entry.size)
  let offset = 0
  const stream = new Inflate(chunk => {
    if (offset + chunk.length > maxAllowed || offset + chunk.length > output.length) {
      throw new ArchiveRejectedError('too-large')
    }
    output.set(chunk, offset)
    offset += chunk.length
  })
  for (let i = 0; i < compressed.length; i += 4096) {
    const stop = Math.min(i + 4096, compressed.length)
    stream.push(compressed.subarray(i, stop), stop === compressed.length)
  }
  if (offset !== output.length) throw new ArchiveRejectedError('unsupported')
  return output
}

export function validateAndExtractOoxmlZip(
  bytes: Uint8Array,
  limits?: Partial<ArchiveLimits>
): Record<string, Uint8Array> {
  return validateAndExtractOoxmlZipWith(bytes, inflateWithFflate, limits)
}
