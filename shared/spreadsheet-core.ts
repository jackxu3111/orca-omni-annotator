import { ArchiveRejectedError } from './ooxml-zip-core'

// Coordinates are zero-based until converted to Excel A1 notation.
export type SpreadsheetCell = {
  row: number; col: number; ref: string; text: string
  isNumeric?: boolean; rowSpan?: number; colSpan?: number; merged?: boolean
}
export type SpreadsheetSheet = {
  name: string; rows: SpreadsheetCell[][]; colCount: number; rowCount: number
  truncatedRows?: number; truncatedCols?: number
}
export type ParsedWorkbook = { format: 'xlsx' | 'csv' | 'tsv'; sheets: SpreadsheetSheet[] }

const maxRows = 2000, maxCols = 100
// Sparse sheets and repeated shared strings can expand far beyond the ZIP size.
const maxWorkbookCells = 400_000
const maxText = 32 * 1024 * 1024

export function colIndexToLetters(col: number): string {
  if (!Number.isSafeInteger(col) || col < 0) throw new RangeError('Invalid column')
  let letters = ''
  do {
    letters = String.fromCharCode(65 + col % 26) + letters
    col = Math.floor(col / 26) - 1
  } while (col >= 0)
  return letters
}

export function lettersToColIndex(letters: string): number {
  if (!/^[a-z]+$/i.test(letters)) return -1
  let n = 0
  for (const letter of letters.toUpperCase()) {
    n = n * 26 + letter.charCodeAt(0) - 64
    if (!Number.isSafeInteger(n)) return -1
  }
  return n - 1
}

export function parseCellRef(ref: string) {
  const match = /^\$?([a-z]+)\$?([1-9]\d*)$/i.exec(ref)
  if (!match) return null
  const col = lettersToColIndex(match[1]), row = Number(match[2]) - 1
  return col >= 0 && Number.isSafeInteger(row) ? { row, col } : null
}

function cellRef(row: number, col: number) {
  return colIndexToLetters(col) + (row + 1)
}

export function formatCellRange(sheetName: string, r1: number, c1: number, r2: number, c2: number) {
  const name = /^[a-z_][a-z0-9_.]*$/i.test(sheetName) ? sheetName : "'" + sheetName.replace(/'/g, "''") + "'"
  const start = cellRef(Math.min(r1, r2), Math.min(c1, c2))
  const end = cellRef(Math.max(r1, r2), Math.max(c1, c2))
  return (sheetName ? name + '!' : '') + start + (start === end ? '' : ':' + end)
}

class Grid {
  rows: SpreadsheetCell[][] = []
  height = 0
  width = 0
  textLength = 0

  extend(row: number, col: number) {
    this.height = Math.max(this.height, row + 1)
    this.width = Math.max(this.width, col + 1)
  }

  put(row: number, col: number, text: string, numeric = false) {
    this.extend(row, col)
    if (row >= maxRows || col >= maxCols) return
    this.textLength += text.length
    if (this.textLength > maxText) throw new ArchiveRejectedError('too-large')
    const line = this.rows[row] ??= []
    line[col] = { row, col, ref: cellRef(row, col), text, isNumeric: numeric }
  }

  finish(name: string, budget = maxWorkbookCells): SpreadsheetSheet {
    const rowCount = Math.min(maxRows, this.height), colCount = Math.min(maxCols, this.width)
    if (rowCount * colCount > budget) throw new ArchiveRejectedError('too-large')
    for (let row = 0; row < rowCount; row++) {
      const line = this.rows[row] ??= []
      for (let col = 0; col < colCount; col++) {
        line[col] ??= { row, col, ref: cellRef(row, col), text: '' }
      }
    }
    return {
      name, rows: this.rows, rowCount, colCount,
      truncatedRows: this.height - rowCount, truncatedCols: this.width - colCount
    }
  }
}

export function parseDelimitedText(text: string, delimiter: ',' | '\t', sheetName = 'Sheet1'): ParsedWorkbook {
  const grid = new Grid()
  let row = 0, col = 0, start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  let quoted = false
  for (let i = start; i <= text.length; i++) {
    const ch = text[i]
    if (ch === '"' && i === start) quoted = true
    else if (quoted && ch === '"') {
      if (text[i + 1] === '"') i++
      else quoted = false
    } else if (i === text.length || (!quoted && (ch === delimiter || ch === '\r' || ch === '\n'))) {
      if (i === text.length && start === i && !col) break
      if (row < maxRows && col < maxCols) {
        let value = text.slice(start, i)
        if (value.startsWith('"')) value = value.slice(1, quoted ? undefined : -1).replace(/""/g, '"')
        grid.put(row, col, value, !!value.trim() && Number.isFinite(Number(value)))
      } else grid.extend(row, col)
      if (ch === delimiter) col++
      else {
        if (ch === '\r' && text[i + 1] === '\n') i++
        row++
        col = 0
      }
      start = i + 1
      quoted = false
    }
  }
  return { format: delimiter === ',' ? 'csv' : 'tsv', sheets: [grid.finish(sheetName)] }
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function unescapeXml(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos|#x[\da-fA-F]+|#\d+);/g, (_, key: string) => {
    if (key[0] !== '#') return entities[key]
    const n = Number(key[1] === 'x' ? '0' + key.slice(1) : key.slice(1))
    return n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd'
  })
}

type Attrs = Record<string, string>
// Visit tags once, ignoring namespace prefixes and never expanding DTD entities.
function visit(xml: string, open: (name: string, attrs: Attrs) => void,
  close?: (name: string) => void, content?: (text: string) => void) {
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<([^<>"']|"[^"]*"|'[^']*')*>|[^<]+/g
  for (const token of xml.matchAll(tokens)) {
    const raw = token[0]
    if (token[1] !== undefined) content?.(token[1])
    else if (raw[0] !== '<') content?.(unescapeXml(raw))
    else {
      const tag = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)/.exec(raw)
      if (!tag) continue
      const name = tag[2]
      if (tag[1]) close?.(name)
      else {
        const attrs: Attrs = Object.create(null)
        for (const attr of raw.matchAll(/\s(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
          attrs[attr[1]] = unescapeXml(attr[2] ?? attr[3])
        }
        open(name, attrs)
        if (raw.endsWith('/>')) close?.(name)
      }
    }
  }
}

function sharedStrings(xml: string) {
  const strings: string[] = []
  let value = '', text = false, phonetic = false
  visit(xml, name => {
    if (name === 'si') value = ''
    if (name === 'rPh') phonetic = true
    if (name === 't') text = !phonetic
  }, name => {
    if (name === 'si') strings.push(value)
    if (name === 'rPh') phonetic = false
    if (name === 't') text = false
  }, chunk => { if (text) value += chunk })
  return strings
}

function dateStyles(xml: string) {
  const custom = new Set<number>(), styles: number[] = []
  let inCellFormats = false
  visit(xml, (name, attrs) => {
    if (name === 'cellXfs') inCellFormats = true
    if (name === 'xf' && inCellFormats) styles.push(Number(attrs.numFmtId))
    if (name === 'numFmt' && /yy|mm|dd/i.test((attrs.formatCode || '').replace(/"[^"]*"|\\./g, ''))) {
      custom.add(Number(attrs.numFmtId))
    }
  }, name => { if (name === 'cellXfs') inCellFormats = false })
  return styles.map(id => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || custom.has(id))
}

function excelDate(value: string, epoch1904: boolean) {
  const days = Math.floor(Number(value))
  if (!epoch1904 && days === 60) return '1900-02-29'
  const epoch = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days > 60 ? 30 : 31)
  const date = new Date(epoch + days * 86400000)
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : value
}

function worksheet(xml: string, label: string, strings: string[], dates: boolean[], epoch1904: boolean, budget: number) {
  const grid = new Grid()
  type Point = { row: number; col: number }
  const merges: [Point, Point][] = []
  let valid = false, row = -1, col = -1, value = '', reading = false, phonetic = false
  let cell: Attrs | undefined
  visit(xml, (name, attrs) => {
    if (name === 'worksheet') valid = true
    if (name === 'row') {
      row = /^[1-9]\d{0,6}$/.test(attrs.r) ? Number(attrs.r) - 1 : row + 1
      col = -1
    }
    if (name === 'c') {
      const ref = parseCellRef(attrs.r || '')
      row = ref?.row ?? Math.max(0, row)
      col = ref?.col ?? col + 1
      cell = attrs
      value = ''
    }
    if (name === 'rPh') phonetic = true
    if (cell && (name === 'v' || (name === 't' && cell.t === 'inlineStr' && !phonetic))) reading = true
    if (name === 'mergeCell') {
      const [a, b] = (attrs.ref || '').split(':').map(parseCellRef)
      if (!a || !b || b.row < a.row || b.col < a.col) return
      grid.extend(b.row, b.col)
      if (a.row < maxRows && a.col < maxCols) merges.push([a, b])
    }
  }, name => {
    if (name === 'rPh') phonetic = false
    if (name === 'v' || name === 't') reading = false
    if (name !== 'c' || !cell) return
    let numeric = false
    if (cell.t === 's') value = value.trim() ? strings[Number(value)] ?? '' : ''
    else if (cell.t === 'b' && value) value = /^(1|true)$/i.test(value.trim()) ? 'TRUE' : 'FALSE'
    else if ((!cell.t || cell.t === 'n') && value.trim() && Number.isFinite(Number(value))) {
      if (dates[Number(cell.s ?? 0)]) value = excelDate(value, epoch1904)
      else numeric = true
    }
    grid.put(row, col, value, numeric)
    cell = undefined
  }, chunk => { if (reading) value += chunk })
  if (!valid) return null
  const sheet = grid.finish(label, budget)
  for (const [a, b] of merges) {
    const root = sheet.rows[a.row][a.col]
    if (root.merged || root.rowSpan) continue
    root.rowSpan = Math.min(b.row + 1, maxRows) - a.row
    root.colSpan = Math.min(b.col + 1, maxCols) - a.col
    for (let r = a.row; r < a.row + root.rowSpan; r++) {
      for (let c = a.col; c < a.col + root.colSpan; c++) {
        const target = sheet.rows[r][c]
        if (target === root) continue
        if (target.merged || target.rowSpan) throw new ArchiveRejectedError('unsupported')
        target.merged = true
      }
    }
  }
  return { sheet, textLength: grid.textLength }
}

function normalizePath(path: string) {
  const parts: string[] = []
  for (const part of path.toLowerCase().replace(/\\/g, '/').split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

export function parseXlsxParts(parts: Record<string, Uint8Array>): ParsedWorkbook {
  const files = new Map(Object.entries(parts).map(([path, data]) => [normalizePath(path), data]))
  const decoder = new TextDecoder()
  const read = (path: string) => decoder.decode(files.get(path))
  const workbook = read('xl/workbook.xml')
  if (!workbook) throw new ArchiveRejectedError('unsupported')
  const targets = new Map<string, string>()
  visit(read('xl/_rels/workbook.xml.rels'), (name, attrs) => {
    if (name !== 'Relationship' || !attrs.Target || attrs.TargetMode === 'External') return
    const target = attrs.Target.replace(/\\/g, '/')
    const path = normalizePath(/^(\/|xl\/)/i.test(target) ? target : 'xl/' + target)
    if (/^xl\/worksheets\/.+\.xml$/.test(path)) targets.set(attrs.Id, path)
  })
  const strings = sharedStrings(read('xl/sharedstrings.xml'))
  const dates = dateStyles(read('xl/styles.xml'))
  const sheets: SpreadsheetSheet[] = []
  const seen = new Set<string>()
  let budget = maxWorkbookCells, textLength = 0, epoch1904 = false
  visit(workbook, (name, attrs) => {
    if (name === 'workbookPr') epoch1904 = /^(1|true)$/i.test(attrs.date1904)
    if (name !== 'sheet' || !attrs.name) return
    const path = targets.get(attrs.id)
    if (!path || seen.has(path) || !files.has(path)) return
    seen.add(path)
    const result = worksheet(read(path), attrs.name, strings, dates, epoch1904, budget)
    if (!result) return
    const { sheet } = result
    budget -= sheet.rowCount * sheet.colCount
    textLength += result.textLength
    if (textLength > maxText) throw new ArchiveRejectedError('too-large')
    sheets.push(sheet)
  })
  if (!sheets.length) throw new ArchiveRejectedError('unsupported')
  return { format: 'xlsx', sheets }
}
