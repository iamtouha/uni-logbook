// Node entry: everything in ./shared plus database access and services.
export * from './shared/index.ts'
export * from './paths.ts'
export * as schema from './db/schema.ts'
export type {
  AppliesTo as AppliesToJson,
  DegreeHeld,
  Gpa,
  SelectOption as SelectOptionJson,
  TemplateItems as TemplateItemsJson,
  TestScore,
} from './db/schema.ts'
export { openTracker, describeDatabase, DEFAULT_SETTINGS } from './db/open.ts'
export type { Tracker, TrackerDb, DbInfo, OpenOptions } from './db/open.ts'
export { runMigrations, appliedMigrations } from './db/migrate.ts'
export type { MigrationResult } from './db/migrate.ts'
export {
  exportArchive,
  inspectBackup,
  discardInspection,
  importBackup,
  BACKUP_FORMAT,
} from './db/archive.ts'
export type {
  BackupInspection,
  BackupManifest,
  ExportedBackup,
  ImportedBackup,
} from './db/archive.ts'
export { CoreError, write, type Ctx } from './services/context.ts'
export * from './services/programs.ts'
export * from './services/fields.ts'
export * from './services/templates.ts'
export * from './services/views.ts'
export * from './services/events.ts'
export * from './services/outreach.ts'
export * from './services/email.ts'
export * from './services/letters.ts'
export * from './services/checklist.ts'
export * from './services/spending.ts'
export * from './services/rates.ts'
export * from './services/digest.ts'
export * from './services/history.ts'
export * from './services/cv.ts'
export * from './services/files.ts'
export * from './services/trash.ts'
export * from './mcp/index.ts'
export { getProfile, updateProfile } from './services/profile.ts'
export { getSetting, setSetting, homeTimezone } from './services/settings.ts'
export { serialize } from './services/context.ts'
export { checkBackupFile, RestoreError } from './db/restore.ts'
export type { BackupCheck } from './db/restore.ts'
export {
  readSpreadsheet,
  readCsv,
  readXlsx,
  defaultSheet,
  MAX_IMPORT_FILE_BYTES,
} from './import/read.ts'
export type { SheetCell, SheetData, SheetRow, Workbook } from './import/read.ts'
export { previewImport, runImport, deriveProgramName } from './import/plan.ts'
export {
  listImportPresets,
  saveImportPreset,
  deleteImportPreset,
  IMPORT_PRESETS_KEY,
} from './import/presets.ts'
export { programsTable, cellText, isLinkCell } from './export/table.ts'
export type { ExportTable, ExportCell, LinkCell } from './export/table.ts'
export { tableToXlsx, tableToCsv, sheetName } from './export/write.ts'
export { dumpDatabase, DUMP_FORMAT } from './export/dump.ts'
export { eventsToIcs } from './export/ics.ts'
export type { DatabaseDump } from './export/dump.ts'
