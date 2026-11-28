// Node entry: everything in ./shared plus database access and services.
export * from './shared/index.ts'
export * from './dates.ts'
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
export { createBackup, listBackups, BACKUP_KEEP } from './db/backup.ts'
export type { BackupInfo } from './db/backup.ts'
export { CoreError, write, type Ctx } from './services/context.ts'
export * from './services/programs.ts'
export * from './services/fields.ts'
export * from './services/templates.ts'
export * from './services/views.ts'
export { getSetting, setSetting, homeTimezone } from './services/settings.ts'
