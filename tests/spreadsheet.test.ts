import { assert, test } from 'orca/testing'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { ArchiveRejectedError, validateAndExtractOoxmlZipWith } from '../shared/ooxml-zip-core'
import {
  colIndexToLetters, lettersToColIndex, parseCellRef, formatCellRange, parseDelimitedText, parseXlsxParts
} from '../shared/spreadsheet-core'

// Minimal deflated ZIP with real central directory offsets, sizes and CRCs.
function archive(files: Record<string, string>, encrypted = false) {
  const data: Buffer[] = [], directory: Buffer[] = []
  let offset = 0
  for (const [path, xml] of Object.entries(files)) {
    const name = Buffer.from(path), raw = Buffer.from(xml), compressed = deflateRawSync(raw)
    const local = Buffer.alloc(30), central = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(Number(encrypted), 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc32(raw), 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    data.push(local, name, compressed)
    directory.push(central, name)
    offset += local.length + name.length + compressed.length
  }
  const end = Buffer.alloc(22), index = Buffer.concat(directory)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...data, index, end])
}

function parse(bytes: Uint8Array, maxMarkupPartBytes = 32 * 1024 * 1024) {
  return parseXlsxParts(validateAndExtractOoxmlZipWith(bytes, (data, entry, cap) =>
    inflateRawSync(data, { maxOutputLength: Math.min(entry.size, cap) }), { maxMarkupPartBytes }))
}

const files = {
  'xl/workbook.xml': `<workbook><sheets><sheet name="R&amp;D" r:id="b"/><sheet name="Revenue" r:id="a"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships>
    <Relationship Id="a" Target="./worksheets/sheet1.xml"/>
    <Relationship Id="b" Target="/XL/worksheets/SHEET2.XML"/></Relationships>`,
  'xl/sharedStrings.xml': `<sst><si/><si><r><t>A&amp;B</t></r><r><t> &lt;&gt;&quot;&apos;&#x4e2d;&#25991;</t></r></si></sst>`,
  'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts>
    <cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet2.xml': `<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>1</x:v></x:c></x:row>
    <x:row r="4"><x:c r="B4" t="inlineStr"><x:is><x:t>一&amp;二</x:t></x:is></x:c><x:c r="D4"><x:f>2+3</x:f><x:v>5</x:v></x:c></x:row>
    </x:sheetData><x:mergeCells><x:mergeCell ref="A1:C2"/></x:mergeCells></x:worksheet>`,
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row><c s="1"><v>59</v></c><c s="1"><v>60</v></c><c s="2"><v>61.5</v></c>
    <c t="b"><v>1</v></c><c t="b"><v>0</v></c><c t="str"><v>OK</v></c><c t="e"><v>#N/A</v></c><c/><c><v>3.14</v></c></row></sheetData></worksheet>`
}

test('spreadsheet A1 coordinates normalize reversed ranges and escape sheet names', () => {
  for (const [index, letters] of [[0,'A'], [25,'Z'], [26,'AA'], [51,'AZ'], [52,'BA']] as const) {
    assert.equal(colIndexToLetters(index), letters)
    assert.equal(lettersToColIndex(letters), index)
  }
  assert.deepEqual(parseCellRef('$aa$4'), { row: 3, col: 26 })
  assert.equal(parseCellRef('A0'), null)
  assert.equal(formatCellRange('Revenue', 11, 3, 3, 1), 'Revenue!B4:D12')
  assert.equal(formatCellRange("Jack's sheet", 3, 1, 3, 1), "'Jack''s sheet'!B4")
  assert.equal(formatCellRange('', 1, 0, 4, 2), 'A2:C5')
})

test('CSV and TSV preserve BOM-stripped multiline values, quotes, separators and empty cells', () => {
  const csv = parseDelimitedText('\ufeff"a,b","a""b",\r\n"line\n2",12\n', ',', 'Data')
  assert.equal(csv.format, 'csv')
  assert.equal(csv.sheets[0].name, 'Data')
  assert.deepEqual(csv.sheets[0].rows.map(row => row.map(c => c.text)), [['a,b','a"b',''], ['line\n2','12','']])
  const tsv = parseDelimitedText('a\t"b\tc"\t', '\t')
  assert.equal(tsv.format, 'tsv')
  assert.deepEqual(tsv.sheets[0].rows[0].map(c => c.text), ['a','b\tc',''])
})

test('spreadsheet limits bound CSV and sparse XLSX dimensions', () => {
  const rows = parseDelimitedText('a\n'.repeat(2002), ',').sheets[0]
  assert.equal(rows.rowCount, 2000)
  assert.equal(rows.truncatedRows, 2)
  const cols = parseDelimitedText(','.repeat(102), ',').sheets[0]
  assert.equal(cols.colCount, 100)
  assert.equal(cols.truncatedCols, 3)
  const sparse = parse(archive({ ...files, 'xl/worksheets/sheet1.xml': '<worksheet><c r="A1048576"/></worksheet>' }))
  assert.equal(sparse.sheets[1].truncatedRows, 1046576)
})

test('XLSX relationships, rich text, sparse cells, merge spans and cached formulas', () => {
  const book = parse(archive(files))
  assert.equal(book.format, 'xlsx')
  assert.deepEqual(book.sheets.map(s => s.name), ['R&D', 'Revenue'])
  const { rows } = book.sheets[0]
  assert.equal(rows[0][0].text, "A&B <>\"'中文")
  assert.equal(rows[0][0].rowSpan, 2)
  assert.equal(rows[0][0].colSpan, 3)
  assert.equal(rows[1][2].merged, true)
  assert.equal(rows[2][2].ref, 'C3')
  assert.deepEqual(rows[3].map(c => c.text), ['', '一&二', '', '5'])
  assert.equal(rows[3][3].isNumeric, true)
  assert.deepEqual(book.sheets[1].rows[0].map(c => c.text),
    ['1900-02-28','1900-02-29','1900-03-01','TRUE','FALSE','OK','#N/A','','3.14'])
})

test('XLSX rejects encrypted and oversized ZIP parts, missing workbook and unresolved sheets', () => {
  const reason = (code: string) => (e: unknown) => e instanceof ArchiveRejectedError && e.reason === code
  assert.throws(() => parse(archive(files, true)), reason('encrypted'))
  assert.throws(() => parse(archive({ 'xl/workbook.xml': 'a'.repeat(65536) }), 1024), reason('too-large'))
  assert.throws(() => parse(archive({ 'xl/styles.xml': '<styleSheet/>' })), reason('unsupported'))
  assert.throws(() => parse(archive({ 'xl/workbook.xml': files['xl/workbook.xml'] })), reason('unsupported'))
})

test('XLSX supports the 1904 epoch and limits repeated shared-string expansion', () => {
  const dated = parse(archive({
    ...files,
    'xl/workbook.xml': files['xl/workbook.xml'].replace('<workbook>', '<workbook><workbookPr date1904="1"/>')
  }))
  assert.equal(dated.sheets[1].rows[0][0].text, '1904-02-29')
  const repeated = archive({
    ...files,
    'xl/sharedStrings.xml': '<sst><si><t>' + 'x'.repeat(65536) + '</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet>' + '<row><c t="s"><v>0</v></c></row>'.repeat(513) + '</worksheet>'
  })
  assert.throws(() => parse(repeated), (e: unknown) => e instanceof ArchiveRejectedError && e.reason === 'too-large')
})
