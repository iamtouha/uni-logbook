// Reads .xlsx (exceljs) and .csv (papaparse) files into plain rows of text
// cells with their hyperlinks. Node-only (exceljs needs Buffer/streams).
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { sheetDateParts } from '../dates.ts'
import { CoreError } from '../services/context.ts'

export type SheetCell = { text: string; hyperlink?: string }

export type SheetRow = {
  /** 1-based row number as the spreadsheet shows it. */
  rowNumber: number
  cells: Record<string, SheetCell>
}

export type SheetData = {
  name: string
  headers: string[]
  rows: SheetRow[]
  /** Blank rows between the header and the last data row (skipped). */
  emptyRows: number[]
}

export type Workbook = { fileName: string; sheets: SheetData[] }

/** Largest spreadsheet the importer reads. */
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024
const MAX_ROWS = 5000

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !(v instanceof Date)
}

function richText(v: unknown): string | null {
  if (isRecord(v) && Array.isArray(v.richText)) {
    return (v.richText as { text?: string }[]).map((r) => r.text ?? '').join('')
  }
  return null
}

/** Plain text of an exceljs cell value; dates become 'YYYY-MM-DD' (or 'YYYY-MM-DD HH:mm'). */
function valueText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) {
    const { date, time } = sheetDateParts(v)
    return time ? `${date} ${time}` : date
  }
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const rich = richText(v)
  if (rich !== null) return rich
  if (isRecord(v)) {
    if ('hyperlink' in v) {
      const t = v.text as ExcelJS.CellValue
      return typeof t === 'string' ? t : valueText(t)
    }
    if ('formula' in v || 'sharedFormula' in v) {
      // A cell typed as "=228" in a spreadsheet app is stored as a formula. Use
      // the cached result when there is one, else the formula text itself.
      const result = v.result as ExcelJS.CellValue | undefined
      if (result !== undefined && result !== null && !isRecord(result)) return valueText(result)
      return `=${String(v.formula ?? v.sharedFormula ?? '')}`
    }
    if ('error' in v) return ''
  }
  return String(v as unknown)
}

function cellOf(cell: ExcelJS.Cell): SheetCell {
  const text = valueText(cell.value).replace(/\r\n?/g, '\n').trim()
  const v = cell.value
  const link =
    isRecord(v) && typeof v.hyperlink === 'string'
      ? v.hyperlink
      : typeof cell.hyperlink === 'string' && cell.hyperlink
        ? cell.hyperlink
        : undefined
  return link ? { text, hyperlink: link.trim() } : { text }
}

/** Turns raw rows (cells by column index) into header-keyed rows. */
function shape(name: string, raw: { rowNumber: number; cells: SheetCell[] }[]): SheetData {
  const headerAt = raw.findIndex((r) => r.cells.filter((c) => c.text).length >= 2)
  if (headerAt < 0) return { name, headers: [], rows: [], emptyRows: [] }
  const headerRow = raw[headerAt]!
  const seen = new Map<string, number>()
  const headers = headerRow.cells.map((c, i) => {
    const base = c.text.replace(/\s+/g, ' ').trim() || `Column ${i + 1}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base} (${n})`
  })
  while (headers.length && headerRow.cells[headers.length - 1]?.text === '') headers.pop()

  const rows: SheetRow[] = []
  const emptyRows: number[] = []
  for (const r of raw.slice(headerAt + 1)) {
    const cells: Record<string, SheetCell> = {}
    let any = false
    headers.forEach((h, i) => {
      const c = r.cells[i] ?? { text: '' }
      cells[h] = c
      if (c.text || c.hyperlink) any = true
    })
    if (any) rows.push({ rowNumber: r.rowNumber, cells })
    else emptyRows.push(r.rowNumber)
  }
  // Blank rows after the last data row are not "empty rows", just the end.
  const last = rows.at(-1)?.rowNumber ?? 0
  return { name, headers, rows, emptyRows: emptyRows.filter((n) => n < last) }
}

export async function readXlsx(data: Uint8Array, fileName: string): Promise<Workbook> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(Buffer.from(data) as unknown as ExcelJS.Buffer)
  } catch {
    throw new CoreError('That file could not be read as an Excel workbook (.xlsx)')
  }
  const sheets = wb.worksheets.map((ws) => {
    const raw: { rowNumber: number; cells: SheetCell[] }[] = []
    const width = ws.columnCount
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      if (rowNumber > MAX_ROWS + 1) return
      const cells: SheetCell[] = []
      for (let i = 1; i <= width; i++) cells.push(cellOf(row.getCell(i)))
      raw.push({ rowNumber, cells })
    })
    return shape(ws.name, raw)
  })
  return { fileName, sheets }
}

export function readCsv(text: string, fileName: string): Workbook {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: false })
  const raw = parsed.data.slice(0, MAX_ROWS + 1).map((cells, i) => ({
    rowNumber: i + 1,
    cells: cells.map((t) => ({ text: String(t ?? '').trim() })),
  }))
  const name = fileName.replace(/\.[^.]+$/, '') || 'Sheet1'
  return { fileName, sheets: [shape(name, raw)] }
}

/** Reads a spreadsheet by extension (.xlsx or .csv). */
export async function readSpreadsheet(data: Uint8Array, fileName: string): Promise<Workbook> {
  if (data.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new CoreError('That file is too large to import (over 10 MB)')
  }
  const ext = fileName.toLowerCase().split('.').pop()
  if (ext === 'xlsx') return readXlsx(data, fileName)
  if (ext === 'csv' || ext === 'txt') return readCsv(new TextDecoder().decode(data), fileName)
  throw new CoreError('Choose an Excel (.xlsx) or CSV (.csv) file')
}

/** The sheet to import by default: "Applications" if present, else the first with data. */
export function defaultSheet(wb: Workbook): SheetData | undefined {
  return (
    wb.sheets.find((s) => s.name.toLowerCase() === 'applications' && s.rows.length) ??
    wb.sheets.find((s) => s.rows.length) ??
    wb.sheets[0]
  )
}
