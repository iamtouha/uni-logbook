import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import { nowIso } from '../dates.ts'
import { DIGEST_NOTIFICATION_SETTING } from '../shared/digest.ts'
import { TRASH_DAYS_SETTING } from '../shared/schemas.ts'
import { DEFAULT_SPENDING_SETTINGS, SPENDING_SETTINGS_KEY } from '../shared/spending.ts'
import { runMigrations, type MigrationResult } from './migrate.ts'
import * as schema from './schema.ts'

export type TrackerDb = SqliteRemoteDatabase<typeof schema>

export type Tracker = {
  /** Path of the database file, or ':memory:'. */
  path: string
  /** Raw node:sqlite handle, for pragmas, transactions and diagnostics. */
  sqlite: DatabaseSync
  /** Drizzle ORM over the same connection. */
  db: TrackerDb
  migrations: MigrationResult
  close: () => void
}

/** Default settings rows created on first open. */
export const DEFAULT_SETTINGS = {
  follow_up_days: 10,
  notifications_enabled: true,
  mcp_write_mode: 'ask',
  [DIGEST_NOTIFICATION_SETTING]: true,
  [SPENDING_SETTINGS_KEY]: DEFAULT_SPENDING_SETTINGS,
  /** Days a soft-deleted row stays in Recently Deleted before the startup cleanup removes it. */
  [TRASH_DAYS_SETTING]: 30,
} as const

export type OpenOptions = { readonly?: boolean }

/**
 * Opens (creating if needed) the tracker database: WAL journal, foreign keys
 * on, busy timeout for the app + MCP server sharing the file, migrations
 * applied, default settings and the profile row ensured.
 */
export function openTracker(path: string, options: OpenOptions = {}): Tracker {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const sqlite = new DatabaseSync(path, { readOnly: options.readonly ?? false })

  sqlite.exec('PRAGMA busy_timeout = 5000')
  if (!options.readonly) {
    sqlite.exec('PRAGMA journal_mode = WAL')
    sqlite.exec('PRAGMA synchronous = NORMAL')
  }
  sqlite.exec('PRAGMA foreign_keys = ON')

  const migrations = options.readonly
    ? { applied: [], total: 0, latest: null }
    : runMigrations(sqlite)
  if (!options.readonly) ensureDefaults(sqlite)

  const db = drizzle(proxyFor(sqlite), { schema })
  return { path, sqlite, db, migrations, close: () => sqlite.close() }
}

/** Bridges drizzle's sqlite-proxy driver to a synchronous node:sqlite connection. */
function proxyFor(sqlite: DatabaseSync) {
  return async (sql: string, params: unknown[], method: 'run' | 'all' | 'values' | 'get') => {
    const stmt = sqlite.prepare(sql)
    const args = params as SQLInputValue[]
    if (method === 'run') {
      stmt.run(...args)
      return { rows: [] }
    }
    stmt.setReturnArrays(true)
    if (method === 'get') {
      const row = stmt.get(...args) as unknown[] | undefined
      return { rows: row ?? [] }
    }
    return { rows: stmt.all(...args) as unknown as unknown[][] }
  }
}

function ensureDefaults(sqlite: DatabaseSync): void {
  const at = nowIso()
  const insertSetting = sqlite.prepare(
    `INSERT OR IGNORE INTO setting (id, created_at, updated_at, key, value) VALUES (?, ?, ?, ?, ?)`,
  )
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(crypto.randomUUID(), at, at, key, JSON.stringify(value))
  }
  sqlite
    .prepare(`INSERT OR IGNORE INTO my_profile (id, created_at, updated_at) VALUES ('me', ?, ?)`)
    .run(at, at)
}

export type DbInfo = {
  path: string
  journalMode: string
  foreignKeys: boolean
  sqliteVersion: string
  migrations: string[]
  tables: string[]
}

export function describeDatabase(t: Tracker): DbInfo {
  const one = <T>(sql: string) => t.sqlite.prepare(sql).get() as T
  return {
    path: t.path,
    journalMode: one<{ journal_mode: string }>('PRAGMA journal_mode').journal_mode,
    foreignKeys: one<{ foreign_keys: number }>('PRAGMA foreign_keys').foreign_keys === 1,
    sqliteVersion: one<{ v: string }>('SELECT sqlite_version() AS v').v,
    migrations: (
      t.sqlite.prepare('SELECT tag FROM __migrations ORDER BY tag').all() as { tag: string }[]
    ).map((r) => r.tag),
    tables: (
      t.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' ORDER BY name",
        )
        .all() as { name: string }[]
    ).map((r) => r.name),
  }
}
