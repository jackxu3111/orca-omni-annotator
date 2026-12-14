export const ARCHIVE_LIMITS = {
  maxArchiveBytes: 50 * 1024 * 1024,
  maxEntries: 2000,
  maxTotalInflatedBytes: 256 * 1024 * 1024,
  maxMarkupPartBytes: 32 * 1024 * 1024
}

export type ArchiveRejectReason = 'too-large' | 'unsupported' | 'encrypted'

export class ArchiveRejectedError extends Error {
  readonly reason: ArchiveRejectReason
  constructor(reason: ArchiveRejectReason, message?: string) {
    super(message || reason)
    this.reason = reason
  }
}

function reject(reason: ArchiveRejectReason = 'unsupported'): never {
  throw new ArchiveRejectedError(reason)
}

export type ZipEntryMeta = {
  name: string
  start: number
  compressed: number
  size: number
  method: number
  crc: number
}
export type ArchiveLimits = typeof ARCHIVE_LIMITS

const markup = /\.(xml|rels)$/i

export function checkArchiveEntrySize(name: string, size: number, total: number, cfg: ArchiveLimits) {
  if (total > cfg.maxTotalInflatedBytes || (markup.test(name) && size > cfg.maxMarkupPartBytes)) {
    reject('too-large')
  }
}

function inspectArchive(bytes: Uint8Array, cfg: ArchiveLimits) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (i: number) => view.getUint16(i, true)
  const u32 = (i: number) => view.getUint32(i, true)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const entries = new Map<string, ZipEntryMeta>()
  let end = bytes.length - 22
  const min = Math.max(0, end - 65535)
  while (end >= min && u32(end) !== 0x06054b50) end--
  if (end < min || end + 22 + u16(end + 20) !== bytes.length) reject()
  if (end >= 20 && u32(end - 20) === 0x07064b50) reject()
  const count = u16(end + 10)
  const dir = u32(end + 16)
  if (count === 0xffff || u16(end + 8) !== count || u16(end + 4) || u16(end + 6) ||
      dir + u32(end + 12) !== end) reject()
  if (count > cfg.maxEntries) reject('too-large')

  let cursor = dir, total = 0
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) reject()
    const flags = u16(cursor + 8)
    if (flags & 1) reject('encrypted')
    const method = u16(cursor + 10)
    const crc = u32(cursor + 16)
    const compressed = u32(cursor + 20), size = u32(cursor + 24)
    const nameLength = u16(cursor + 28)
    const local = u32(cursor + 42)
    const next = cursor + 46 + nameLength + u16(cursor + 30) + u16(cursor + 32)
    if (next > end || !nameLength || u16(cursor + 34) || (method !== 0 && method !== 8) ||
        compressed === 0xffffffff || size === 0xffffffff || local + 30 > dir) reject()
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    if (/^([\\/]|[a-z]:)/i.test(name) || name.includes('\0') ||
        name.split(/[\\/]/).includes('..') || entries.has(name)) reject()
    checkArchiveEntrySize(name, size, total += size, cfg)
    if (u32(local) !== 0x04034b50) reject()
    if (u16(local + 6) & 1) reject('encrypted')
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + compressed > dir || u16(local + 8) !== method || u16(local + 26) !== nameLength ||
        u32(local + 18) === 0xffffffff || u32(local + 22) === 0xffffffff ||
        decoder.decode(bytes.subarray(local + 30, local + 30 + nameLength)) !== name) reject()
    entries.set(name, { name, start, compressed, size, method, crc })
    cursor = next
  }
  if (cursor !== end) reject()
  return entries
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function crc32(data: Uint8Array) {
  let crc = -1
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return ~crc >>> 0
}

export type RawInflater = (
  compressed: Uint8Array,
  entry: ZipEntryMeta,
  maxAllowedBytes: number
) => Uint8Array

export function validateAndExtractOoxmlZipWith(
  bytes: Uint8Array,
  inflateRaw: RawInflater,
  limits?: Partial<ArchiveLimits>
): Record<string, Uint8Array> {
  const cfg = { ...ARCHIVE_LIMITS, ...limits }
  if (bytes.byteLength > cfg.maxArchiveBytes) reject('too-large')
  try {
    const entries = inspectArchive(bytes, cfg)
    const parts: Record<string, Uint8Array> = Object.create(null)
    let total = 0
    for (const entry of entries.values()) {
      const remainingTotal = cfg.maxTotalInflatedBytes - total
      const maxPart = markup.test(entry.name) ? cfg.maxMarkupPartBytes : cfg.maxTotalInflatedBytes
      const maxAllowed = Math.min(remainingTotal, maxPart)
      let output: Uint8Array
      if (entry.method === 0) {
        if (entry.compressed !== entry.size) reject()
        checkArchiveEntrySize(entry.name, entry.size, total + entry.size, cfg)
        output = bytes.slice(entry.start, entry.start + entry.size)
      } else {
        const compressedSlice = bytes.subarray(entry.start, entry.start + entry.compressed)
        output = inflateRaw(compressedSlice, entry, maxAllowed)
        checkArchiveEntrySize(entry.name, output.length, total + output.length, cfg)
      }
      if (output.length !== entry.size || crc32(output) !== entry.crc) reject()
      total += output.length
      parts[entry.name] = output
    }
    return parts
  } catch (err) {
    if (err instanceof ArchiveRejectedError) throw err
    throw new ArchiveRejectedError('unsupported')
  }
}
