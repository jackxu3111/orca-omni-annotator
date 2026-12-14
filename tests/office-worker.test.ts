import { assert, test } from 'orca/testing'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { detectLibreOffice, OfficeConverter, type ExecRunner } from '../worker/office'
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

type RunnerCall = { bin: string; args: string[]; timeout: number }

function makeFiles(created: string[] = [], allowedAccess: string[] = []): typeof fs {
  const allowed = new Set(allowedAccess)
  const shim = {
    ...fs,
    async mkdtemp(prefix: string | URL, options?: unknown) {
      const base = typeof prefix === 'string' ? prefix : fileURLToPath(prefix)
      const dir = options === undefined
        ? await fs.mkdtemp(base)
        : await (fs.mkdtemp as unknown as (p: string, o: unknown) => Promise<string>)(base, options)
      created.push(dir)
      return dir
    },
    async access(file: string | URL, mode?: number) {
      const name = typeof file === 'string' ? file : fileURLToPath(file)
      if (allowed.has(name)) return
      return fs.access(name, mode)
    }
  }
  return shim as unknown as typeof fs
}

async function withTempDir(run: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-office-test-'))
  try { await run(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

function makePdf(size: number): Buffer {
  assert.ok(size >= 8)
  const pdf = Buffer.alloc(size)
  for (let i = 0; i < size; i++) pdf[i] = (i * 31 + 17) & 0xff
  Buffer.from('%PDF-1.7\n').copy(pdf, 0)
  return pdf
}

test('detectLibreOffice resolves a custom path through the runner and files shim', async () => {
  const calls: RunnerCall[] = []
  const custom = '/mock/tools/soffice'
  const runner: ExecRunner = async (bin, args, opts) => {
    calls.push({ bin, args, timeout: opts.timeout })
    if (bin === custom) return { stdout: 'LibreOffice 24.8.4.2 420(Build:2)\n', stderr: '' }
    throw new Error('ENOENT')
  }
  const result = await detectLibreOffice(custom, runner, makeFiles())
  assert.equal(result.available, true)
  assert.equal(result.path, custom)
  assert.ok(result.version?.includes('24.8.4.2'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].bin, custom)
  assert.ok(calls[0].args.includes('--version'))
  assert.ok(calls[0].timeout > 0)
})

test('detectLibreOffice probes standard paths through the runner and files shim', async () => {
  const calls: RunnerCall[] = []
  const standard = '/usr/local/bin/soffice'
  const runner: ExecRunner = async (bin, args, opts) => {
    calls.push({ bin, args, timeout: opts.timeout })
    if (bin === standard) return { stdout: 'LibreOffice 7.6.7.2 42(Build:2)\n', stderr: '' }
    throw new Error('not found')
  }
  const result = await detectLibreOffice(undefined, runner, makeFiles())
  assert.equal(result.available, true)
  assert.equal(result.path, standard)
  assert.ok(result.version?.includes('7.6.7.2'))
  assert.ok(calls.some(call => call.bin === standard && call.args.includes('--version')))
  assert.ok(calls.every(call => call.args.includes('--version')))
  assert.ok(calls.length >= 2)
})

test('detectLibreOffice reports unavailable when every runner probe fails', async () => {
  const calls: RunnerCall[] = []
  const runner: ExecRunner = async (bin, args, opts) => {
    calls.push({ bin, args, timeout: opts.timeout })
    throw new Error('runner failed')
  }
  const result = await detectLibreOffice('/mock/soffice', runner, makeFiles())
  assert.deepEqual(result, { available: false })
  assert.ok(calls.length > 0)
  assert.ok(calls.some(call => call.bin === '/mock/soffice'))
})

test('OfficeConverter.detect delegates to detectLibreOffice with the configured path', async () => {
  const calls: RunnerCall[] = []
  const custom = '/custom/bin/soffice'
  const runner: ExecRunner = async (bin, args, opts) => {
    calls.push({ bin, args, timeout: opts.timeout })
    if (bin === custom) return { stdout: 'LibreOffice 24.8.4.2\n', stderr: '' }
    throw new Error('missing')
  }
  const converter = new OfficeConverter({ runner, files: makeFiles() })
  try {
    const result = await converter.detect({ libreofficePath: custom })
    assert.equal(result.available, true)
    assert.equal(result.path, custom)
    assert.ok(result.version?.includes('24.8.4.2'))
    assert.equal(calls[0].bin, custom)
  } finally {
    converter.dispose()
  }
})

test('OfficeConverter uses an isolated profile, caches the PDF, chunks every byte and cleans temp dirs', async () => {
  await withTempDir(async root => {
    const exportDir = path.join(root, 'exports')
    const sha = '1'.repeat(64)
    const pdf = makePdf(130 * 1024 + 37)
    const uploadedBytes = Buffer.from('fake docx payload for conversion')
    const created: string[] = []
    const calls: RunnerCall[] = []
    let convertedInput: Buffer | undefined
    const runner: ExecRunner = async (bin, args, opts) => {
      calls.push({ bin, args, timeout: opts.timeout })
      if (args.includes('--version')) return { stdout: 'LibreOffice 24.8.4.2 420(Build:2)\n', stderr: '' }
      if (!args.includes('--convert-to')) throw new Error('unexpected soffice invocation')
      const inputPath = args[args.length - 1]
      convertedInput = await fs.readFile(inputPath)
      const outDir = args[args.indexOf('--outdir') + 1]
      const output = path.join(outDir, path.basename(inputPath, path.extname(inputPath)) + '.pdf')
      await fs.writeFile(output, pdf)
      return { stdout: 'converted\n', stderr: '' }
    }
    const converter = new OfficeConverter({
      runner,
      files: makeFiles(created, ['/mock/soffice']),
      timeoutMs: 12345
    })
    try {
      const settings = { exportDir, libreofficePath: '/mock/soffice' }
      const input = { sha256: sha, fileType: 'docx' as const }
      const first = await converter.convertToPdf('owner-1', input, settings, uploadedBytes)

      assert.equal(first.cached, false)
      assert.equal(first.byteLength, pdf.byteLength)
      assert.ok(first.chunkCount > 1)

      const convertCall = calls.find(call => call.args.includes('--convert-to'))
      assert.ok(convertCall, 'conversion should invoke soffice')
      const args = convertCall.args
      assert.ok(args.includes('--headless'))
      const convertIndex = args.indexOf('--convert-to')
      assert.equal(args[convertIndex + 1], 'pdf')
      const outIndex = args.indexOf('--outdir')
      assert.ok(outIndex > 0)

      const profileArg = args.find(arg => arg.startsWith('-env:UserInstallation=file://'))
      assert.ok(profileArg, 'isolated profile flag expected')
      const profileDir = fileURLToPath(profileArg.slice('-env:UserInstallation='.length))
      assert.ok(path.basename(path.dirname(profileDir)).startsWith('omni-lo-'))
      assert.equal(convertCall.timeout, 12345)
      assert.deepEqual(convertedInput, uploadedBytes)

      const cacheFile = path.join(exportDir, 'cache', sha + '.pdf')
      const cachedPdf = await fs.readFile(cacheFile)
      assert.deepEqual(cachedPdf, pdf)
      assert.equal(cachedPdf.subarray(0, 5).toString(), '%PDF-')

      assert.ok(created.length >= 1)
      assert.ok(created.some(dir => path.basename(dir).startsWith('omni-lo-')))
      for (const dir of created) await assert.rejects(fs.stat(dir))

      const chunks: Buffer[] = []
      for (let index = 0; index < first.chunkCount; index++) {
        const decoded = Buffer.from(converter.readChunk('owner-1', first.jobId, index).data, 'base64')
        assert.ok(decoded.length > 0)
        chunks.push(decoded)
      }
      assert.deepEqual(Buffer.concat(chunks), pdf)

      assert.throws(() => converter.readChunk('wrong-owner', first.jobId, 0))
      assert.throws(() => converter.readChunk('owner-1', first.jobId, -1))
      assert.throws(() => converter.readChunk('owner-1', first.jobId, first.chunkCount))
      assert.throws(() => converter.readChunk('owner-1', first.jobId, 1.5))

      const callsAfterFirst = calls.length
      const createdAfterFirst = created.length
      const second = await converter.convertToPdf('owner-1', input, settings, uploadedBytes)
      assert.equal(second.cached, true)
      assert.equal(second.byteLength, pdf.byteLength)
      assert.equal(second.chunkCount, first.chunkCount)
      assert.equal(calls.length, callsAfterFirst)
      assert.equal(created.length, createdAfterFirst)

      const secondChunks: Buffer[] = []
      for (let index = 0; index < second.chunkCount; index++) {
        secondChunks.push(Buffer.from(converter.readChunk('owner-1', second.jobId, index).data, 'base64'))
      }
      assert.deepEqual(Buffer.concat(secondChunks), pdf)
    } finally {
      converter.dispose()
    }
  })
})

test('OfficeConverter cleans up omni-lo temp directories after conversion failure', async () => {
  await withTempDir(async root => {
    const exportDir = path.join(root, 'exports')
    const sha = '2'.repeat(64)
    const created: string[] = []
    let sawConvert = false
    const runner: ExecRunner = async (_bin, args) => {
      if (args.includes('--version')) return { stdout: 'LibreOffice 24.8.4.2\n', stderr: '' }
      sawConvert = true
      throw new Error('soffice crashed')
    }
    const converter = new OfficeConverter({
      runner,
      files: makeFiles(created, ['/mock/soffice'])
    })
    try {
      await assert.rejects(converter.convertToPdf(
        'owner-fail',
        { sha256: sha, fileType: 'pptx' },
        { exportDir, libreofficePath: '/mock/soffice' },
        Buffer.from('fake pptx payload')
      ))
      assert.equal(sawConvert, true)
      assert.ok(created.length >= 1)
      assert.ok(created.some(dir => path.basename(dir).startsWith('omni-lo-')))
      for (const dir of created) await assert.rejects(fs.stat(dir))
      await assert.rejects(fs.stat(path.join(exportDir, 'cache', sha + '.pdf')))
    } finally {
      converter.dispose()
    }
  })
})

test('OfficeConverter rejects non-PDF output and cleans up temp directories', async () => {
  await withTempDir(async root => {
    const exportDir = path.join(root, 'exports')
    const sha = '3'.repeat(64)
    const created: string[] = []
    const runner: ExecRunner = async (_bin, args) => {
      if (args.includes('--version')) return { stdout: 'LibreOffice 24.8.4.2\n', stderr: '' }
      const outDir = args[args.indexOf('--outdir') + 1]
      const inputPath = args[args.length - 1]
      const output = path.join(outDir, path.basename(inputPath, path.extname(inputPath)) + '.pdf')
      await fs.writeFile(output, Buffer.from('this is not a PDF'))
      return { stdout: '', stderr: '' }
    }
    const converter = new OfficeConverter({
      runner,
      files: makeFiles(created, ['/mock/soffice'])
    })
    try {
      await assert.rejects(converter.convertToPdf(
        'owner-bad-output',
        { sha256: sha, fileType: 'docx' },
        { exportDir, libreofficePath: '/mock/soffice' },
        Buffer.from('fake docx payload')
      ))
      assert.ok(created.length >= 1)
      for (const dir of created) await assert.rejects(fs.stat(dir))
      await assert.rejects(fs.stat(path.join(exportDir, 'cache', sha + '.pdf')))
    } finally {
      converter.dispose()
    }
  })
})

test('OfficeConverter rejects invalid sha256 and relative exportDir before running soffice', async () => {
  await withTempDir(async root => {
    const exportDir = path.join(root, 'exports')
    const created: string[] = []
    const calls: RunnerCall[] = []
    const runner: ExecRunner = async (bin, args, opts) => {
      calls.push({ bin, args, timeout: opts.timeout })
      return { stdout: 'LibreOffice 24.8.4.2\n', stderr: '' }
    }
    const converter = new OfficeConverter({
      runner,
      files: makeFiles(created, ['/mock/soffice'])
    })
    try {
      const settings = { exportDir, libreofficePath: '/mock/soffice' }
      for (const badSha of ['', 'abc', 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
        await assert.rejects(converter.convertToPdf(
          'owner-invalid',
          { sha256: badSha, fileType: 'docx' },
          settings,
          Buffer.from('docx bytes')
        ))
      }
      await assert.rejects(converter.convertToPdf(
        'owner-invalid',
        { sha256: '4'.repeat(64), fileType: 'docx' },
        { exportDir: 'relative/exports', libreofficePath: '/mock/soffice' },
        Buffer.from('docx bytes')
      ))
      assert.equal(calls.length, 0)
      assert.equal(created.length, 0)
    } finally {
      converter.dispose()
    }
  })
})

test('OfficeConverter rejects converted PDFs exceeding maxPdfBytes and cleans up temp directories', async () => {
  await withTempDir(async root => {
    const exportDir = path.join(root, 'exports')
    const sha = '5'.repeat(64)
    const created: string[] = []
    const runner: ExecRunner = async (_bin, args) => {
      if (args.includes('--version')) return { stdout: 'LibreOffice 24.8.4.2\n', stderr: '' }
      const outDir = args[args.indexOf('--outdir') + 1]
      const inputPath = args[args.length - 1]
      const output = path.join(outDir, path.basename(inputPath, path.extname(inputPath)) + '.pdf')
      await fs.writeFile(output, makePdf(2048))
      return { stdout: '', stderr: '' }
    }
    const converter = new OfficeConverter({
      runner,
      files: makeFiles(created, ['/mock/soffice']),
      maxPdfBytes: 1024
    })
    try {
      await assert.rejects(converter.convertToPdf(
        'owner-too-big',
        { sha256: sha, fileType: 'pptx' },
        { exportDir, libreofficePath: '/mock/soffice' },
        Buffer.from('fake pptx payload')
      ))
      assert.ok(created.length >= 1)
      for (const dir of created) await assert.rejects(fs.stat(dir))
      await assert.rejects(fs.stat(path.join(exportDir, 'cache', sha + '.pdf')))
    } finally {
      converter.dispose()
    }
  })
})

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
