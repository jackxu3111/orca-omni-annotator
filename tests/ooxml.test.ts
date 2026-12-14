import { assert, test } from 'orca/testing'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import {
  ARCHIVE_LIMITS, ArchiveRejectedError, validateAndExtractOoxmlZipWith, type ArchiveLimits
} from '../shared/ooxml-zip-core'
import { buildPptxFilesFromZip } from '../shared/pptx-files'

function validateAndExtractOoxmlZip(bytes: Uint8Array, limits?: Partial<ArchiveLimits>) {
  return validateAndExtractOoxmlZipWith(bytes, (compressed, entry, maxAllowed) => {
    const cap = Math.min(entry.size, maxAllowed)
    try {
      return new Uint8Array(inflateRawSync(compressed, { maxOutputLength: cap }))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ERR_BUFFER_TOO_LARGE') throw new ArchiveRejectedError('too-large')
      throw err
    }
  }, limits)
}

// Pure Node ZIP builder so the test suite has no build/node_modules dependency.
const crcTable = new Uint32Array(256).map((_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
  }
  return value >>> 0
})

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

type ZipInput = { name: string; data: string | Uint8Array; deflate?: boolean; encrypted?: boolean }

function makeZip(entries: ZipInput[]): Uint8Array {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const raw = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data)
    const method = entry.deflate ? 8 : 0
    const compressed = entry.deflate ? deflateRawSync(raw) : raw
    const checksum = crc32(raw)
    const flags = entry.encrypted ? 0x0001 : 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)

    offset += local.length + name.length + compressed.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralDirectory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return new Uint8Array(Buffer.concat([...localParts, centralDirectory, end]))
}

function hasArchiveReason(reason: 'too-large' | 'unsupported' | 'encrypted') {
  return (error: unknown) => error instanceof ArchiveRejectedError && error.reason === reason
}

test('validateAndExtractOoxmlZip extracts valid stored and deflated entries', () => {
  assert.equal(ARCHIVE_LIMITS.maxArchiveBytes, 50 * 1024 * 1024)
  assert.equal(ARCHIVE_LIMITS.maxEntries, 2000)
  assert.equal(ARCHIVE_LIMITS.maxTotalInflatedBytes, 256 * 1024 * 1024)
  assert.equal(ARCHIVE_LIMITS.maxMarkupPartBytes, 32 * 1024 * 1024)

  const documentXml = '<w:document><w:body>hello 世界</w:body></w:document>'
  const zip = makeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: '_rels/.rels', data: '<Relationships/>', deflate: true },
    { name: 'word/document.xml', data: documentXml, deflate: true }
  ])
  const extracted = validateAndExtractOoxmlZip(zip)
  assert.deepEqual(Object.keys(extracted).sort(), ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'])
  assert.ok(extracted['word/document.xml'] instanceof Uint8Array)
  assert.equal(Buffer.from(extracted['[Content_Types].xml']).toString('utf8'), '<Types/>')
  assert.equal(Buffer.from(extracted['_rels/.rels']).toString('utf8'), '<Relationships/>')
  assert.equal(Buffer.from(extracted['word/document.xml']).toString('utf8'), documentXml)
})

test('validateAndExtractOoxmlZip rejects oversized archives as too-large', () => {
  const zip = makeZip([{ name: 'word/document.xml', data: '<doc/>' }])
  assert.throws(
    () => validateAndExtractOoxmlZip(zip, { maxArchiveBytes: zip.byteLength - 1 }),
    hasArchiveReason('too-large')
  )
  const extracted = validateAndExtractOoxmlZip(zip, { maxArchiveBytes: zip.byteLength })
  assert.equal(Buffer.from(extracted['word/document.xml']).toString('utf8'), '<doc/>')
})

test('validateAndExtractOoxmlZip rejects encrypted entries', () => {
  const zip = makeZip([{ name: 'word/document.xml', data: '<doc/>', encrypted: true }])
  assert.throws(
    () => validateAndExtractOoxmlZip(zip),
    hasArchiveReason('encrypted')
  )
})

test('validateAndExtractOoxmlZip rejects path traversal entries as unsupported', () => {
  const zip = makeZip([{ name: '../evil.xml', data: '<evil/>' }])
  assert.throws(
    () => validateAndExtractOoxmlZip(zip),
    hasArchiveReason('unsupported')
  )
})

test('validateAndExtractOoxmlZip enforces entry count and inflated byte limits as too-large', () => {
  const many = makeZip([
    { name: 'a.xml', data: '<a/>' },
    { name: 'b.xml', data: '<b/>' },
    { name: 'c.xml', data: '<c/>' },
    { name: 'd.xml', data: '<d/>' }
  ])
  assert.throws(
    () => validateAndExtractOoxmlZip(many, { maxEntries: 3 }),
    hasArchiveReason('too-large')
  )
  const extractedMany = validateAndExtractOoxmlZip(many, { maxEntries: 4 })
  assert.equal(Object.keys(extractedMany).length, 4)

  const inflated = makeZip([
    { name: 'word/document.xml', data: 'a'.repeat(600), deflate: true },
    { name: 'word/styles.xml', data: 'b'.repeat(600), deflate: true }
  ])
  assert.throws(
    () => validateAndExtractOoxmlZip(inflated, { maxTotalInflatedBytes: 1000 }),
    hasArchiveReason('too-large')
  )
  const extractedInflated = validateAndExtractOoxmlZip(inflated, { maxTotalInflatedBytes: 1200 })
  assert.equal(Buffer.from(extractedInflated['word/document.xml']).toString('utf8'), 'a'.repeat(600))
  assert.equal(Buffer.from(extractedInflated['word/styles.xml']).toString('utf8'), 'b'.repeat(600))

  const markup = makeZip([{ name: 'word/document.xml', data: 'x'.repeat(100), deflate: true }])
  assert.throws(
    () => validateAndExtractOoxmlZip(markup, { maxMarkupPartBytes: 99 }),
    hasArchiveReason('too-large')
  )
})

test('buildPptxFilesFromZip routes OOXML parts, decoded media paths, and rejects DOCTYPE', () => {
  const fontBytes = new Uint8Array([1, 2, 3, 4])
  const mediaBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  const zip = makeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'ppt/presentation.xml', data: '<p:presentation/>' },
    { name: 'ppt/_rels/presentation.xml.rels', data: '<Relationships/>' },
    { name: 'ppt/tableStyles.xml', data: '<a:tblStyleLst/>' },
    { name: 'ppt/slides/slide1.xml', data: '<p:sld/>' },
    { name: 'ppt/slides/_rels/slide1.xml.rels', data: '<Relationships/>' },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: '<p:sldLayout/>' },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: '<Relationships/>' },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: '<p:sldMaster/>' },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: '<Relationships/>' },
    { name: 'ppt/theme/theme1.xml', data: '<a:theme/>' },
    { name: 'ppt/theme/themeOverride1.xml', data: '<a:themeOverride/>' },
    { name: 'ppt/charts/chart1.xml', data: '<c:chartSpace/>' },
    { name: 'ppt/charts/_rels/chart1.xml.rels', data: '<Relationships/>' },
    { name: 'ppt/charts/style1.xml', data: '<cs:chartStyle/>' },
    { name: 'ppt/charts/colors1.xml', data: '<cs:colorStyle/>' },
    { name: 'ppt/diagrams/drawing1.xml', data: '<dsp:drawing/>' },
    { name: 'ppt/media/my%20pic.png', data: mediaBytes },
    { name: 'ppt/fonts/font1.fntdata', data: fontBytes }
  ])
  const files = buildPptxFilesFromZip(validateAndExtractOoxmlZip(zip))
  assert.equal(files.contentTypes, '<Types/>')
  assert.equal(files.presentation, '<p:presentation/>')
  assert.equal(files.presentationRels, '<Relationships/>')
  assert.equal(files.tableStyles, '<a:tblStyleLst/>')
  assert.equal(files.slides.get('ppt/slides/slide1.xml'), '<p:sld/>')
  assert.equal(files.slideRels.get('ppt/slides/_rels/slide1.xml.rels'), '<Relationships/>')
  assert.equal(files.slideLayouts.get('ppt/slideLayouts/slideLayout1.xml'), '<p:sldLayout/>')
  assert.equal(files.slideLayoutRels.get('ppt/slideLayouts/_rels/slideLayout1.xml.rels'), '<Relationships/>')
  assert.equal(files.slideMasters.get('ppt/slideMasters/slideMaster1.xml'), '<p:sldMaster/>')
  assert.equal(files.slideMasterRels.get('ppt/slideMasters/_rels/slideMaster1.xml.rels'), '<Relationships/>')
  assert.equal(files.themes.get('ppt/theme/theme1.xml'), '<a:theme/>')
  assert.equal(files.themeOverrides?.get('ppt/theme/themeOverride1.xml'), '<a:themeOverride/>')
  assert.equal(files.charts.get('ppt/charts/chart1.xml'), '<c:chartSpace/>')
  assert.equal(files.chartRels?.get('ppt/charts/_rels/chart1.xml.rels'), '<Relationships/>')
  assert.equal(files.chartStyles.get('ppt/charts/style1.xml'), '<cs:chartStyle/>')
  assert.equal(files.chartColors.get('ppt/charts/colors1.xml'), '<cs:colorStyle/>')
  assert.equal(files.diagramDrawings.get('ppt/diagrams/drawing1.xml'), '<dsp:drawing/>')
  assert.deepEqual(files.media.get('ppt/media/my%20pic.png'), mediaBytes)
  assert.deepEqual(files.media.get('ppt/media/my pic.png'), mediaBytes)
  assert.deepEqual(files.fonts?.get('ppt/fonts/font1.fntdata'), fontBytes)

  const doctypeZip = makeZip([
    { name: 'ppt/presentation.xml', data: '<p:presentation/>' },
    { name: 'ppt/slides/slide1.xml', data: '<!DOCTYPE foo><p:sld/>' }
  ])
  assert.throws(
    () => buildPptxFilesFromZip(validateAndExtractOoxmlZip(doctypeZip)),
    hasArchiveReason('unsupported')
  )

  const missingSlides = makeZip([{ name: 'ppt/presentation.xml', data: '<p:presentation/>' }])
  assert.throws(
    () => buildPptxFilesFromZip(validateAndExtractOoxmlZip(missingSlides)),
    hasArchiveReason('unsupported')
  )
})
