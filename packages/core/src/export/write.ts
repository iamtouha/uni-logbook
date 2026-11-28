// Writes an ExportTable as .xlsx (exceljs, with cell hyperlinks) or CSV.
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { cellText, isLinkCell, type ExportTable } from './table.ts'

/** Excel sheet names: at most 31 characters, none of []:*?/\ */
export function sheetName(name: string): string {
  return (
    name
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 31) || 'Programs'
  )
}

export async function tableToXlsx(table: ExportTable): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Uni Logbook'
  const ws = wb.addWorksheet(sheetName(table.name), { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.addRow(table.headers).font = { bold: true }
  for (const cells of table.rows) {
    const row = ws.addRow(cells.map((c) => (isLinkCell(c) ? null : c)))
    cells.forEach((c, i) => {
      if (!isLinkCell(c)) return
      const cell = row.getCell(i + 1)
      cell.value = { text: c.text, hyperlink: c.hyperlink }
      cell.font = { color: { argb: 'FF0563C1' }, underline: true }
    })
  }
  table.headers.forEach((h, i) => {
    const longest = Math.max(h.length, ...table.rows.map((r) => cellText(r[i] ?? null).length))
    ws.getColumn(i + 1).width = Math.min(60, Math.max(8, longest + 2))
  })
  if (table.headers.length) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.headers.length } }
  }
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

export function tableToCsv(table: ExportTable): string {
  return Papa.unparse({
    fields: table.headers,
    data: table.rows.map((r) => r.map((c) => (typeof c === 'number' ? c : cellText(c)))),
  })
}
