import type { DatabaseSync } from 'node:sqlite'
import { nowIso } from '../dates.ts'
import { migrations as bundled, type BundledMigration } from './migrations.generated.ts'

export type MigrationResult = { applied: string[]; total: number; latest: string | null }

const LEDGER = '__migrations'

/**
 * Applies drizzle-kit migrations (bundled into migrations.generated.ts by
 * `npm run db:generate`) in order. Each migration runs in its own transaction
 * and is recorded in __migrations, so running this again is a no-op.
 */
export function runMigrations(
  sqlite: DatabaseSync,
  list: readonly BundledMigration[] = bundled,
): MigrationResult {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS ${LEDGER} (tag TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)`,
  )
  const done = new Set(
    (sqlite.prepare(`SELECT tag FROM ${LEDGER}`).all() as { tag: string }[]).map((r) => r.tag),
  )
  const record = sqlite.prepare(`INSERT INTO ${LEDGER} (tag, applied_at) VALUES (?, ?)`)
  const applied: string[] = []

  // drizzle-kit rebuilds SQLite tables (create new, copy, drop old, rename) and
  // emits PRAGMA foreign_keys=OFF for it, which SQLite ignores inside a
  // transaction. So switch foreign keys off around each migration here, and
  // verify integrity with foreign_key_check before committing.
  const fkWasOn =
    (sqlite.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys === 1
  sqlite.exec('PRAGMA foreign_keys = OFF')
  try {
    for (const m of list) {
      if (done.has(m.tag)) continue
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        sqlite.exec(m.sql)
        const broken = sqlite.prepare('PRAGMA foreign_key_check').all()
        if (broken.length > 0) {
          throw new Error(`leaves ${broken.length} broken foreign key reference(s)`)
        }
        record.run(m.tag, nowIso())
        sqlite.exec('COMMIT')
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw new Error(`Migration ${m.tag} failed: ${(err as Error).message}`, { cause: err })
      }
      applied.push(m.tag)
    }
  } finally {
    if (fkWasOn) sqlite.exec('PRAGMA foreign_keys = ON')
  }

  return { applied, total: list.length, latest: list.at(-1)?.tag ?? null }
}

export function appliedMigrations(sqlite: DatabaseSync): string[] {
  return (sqlite.prepare(`SELECT tag FROM ${LEDGER} ORDER BY tag`).all() as { tag: string }[]).map(
    (r) => r.tag,
  )
}
