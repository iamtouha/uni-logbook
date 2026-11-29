// Result types of the spreadsheet importer. Type-only, web-safe.
import type { FieldType } from '../enums.ts'

export type ImportSheetSummary = {
  name: string
  headers: string[]
  rowCount: number
  /** First few rows' text per header, for the mapping sheet. */
  sample: Record<string, string>[]
  /** Headers whose cells carry hyperlinks. */
  linkedHeaders: string[]
}

/** A file opened for import, held in the main process until imported. */
export type ImportFile = {
  token: string
  fileName: string
  sheets: ImportSheetSummary[]
  /** The sheet chosen by default ("Applications" when present). */
  sheet: string
}

export type ImportPreviewRow = {
  rowNumber: number
  action: 'create' | 'skip'
  /** Why a row is skipped. */
  reason: string | null
  university: string
  department: string | null
  programName: string
  country: string | null
  /** One line per thing the row creates: ranking, contact, dates, field values. */
  details: string[]
  warnings: string[]
  /** Values the cell itself marks as unconfirmed ("confirm", "Not confirmed", "?"), and guessed years. */
  unverified: string[]
}

export type ImportPreview = {
  fileName: string
  sheet: string
  mappedColumns: string[]
  ignoredColumns: string[]
  /** Spreadsheet row numbers of blank rows that were skipped. */
  emptyRows: number[]
  newFields: {
    key: string
    label: string
    type: FieldType
    showAsTag: boolean
    options: string[]
  }[]
  optionAdds: { key: string; label: string; options: string[] }[]
  rows: ImportPreviewRow[]
  counts: { create: number; skip: number; warnings: number; unverified: number }
}

export type SpreadsheetImportResult = {
  batchId: string
  created: number
  skipped: number
  programIds: string[]
  createdFields: string[]
}
