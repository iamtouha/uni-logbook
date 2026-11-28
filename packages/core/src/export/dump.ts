// Full JSON dump of every table, soft-deleted rows included. Values are the
// raw column values (JSON columns stay JSON text), so nothing is lost.
import type { Tracker } from '../db/open.ts'
import { TABLE_NAMES } from '../db/schema.ts'
import { nowIso, type Clock } from '../dates.ts'

export const DUMP_FORMAT = 'uni-tracker-dump'

export type DatabaseDump = {
  format: typeof DUMP_FORMAT
  formatVersion: 1
  exportedAt: string
  migrations: string[]
  tables: Record<string, Record<string, unknown>[]>
}

export function dumpDatabase(tracker: Tracker, clock?: Clock): DatabaseDump {
  const all = (sql: string) => tracker.sqlite.prepare(sql).all() as Record<string, unknown>[]
  return {
    format: DUMP_FORMAT,
    formatVersion: 1,
    exportedAt: nowIso(clock),
    migrations: all('SELECT tag FROM __migrations ORDER BY tag').map((r) => String(r.tag)),
    tables: Object.fromEntries(
      TABLE_NAMES.map((t) => [t, all(`SELECT * FROM "${t}" ORDER BY rowid`)]),
    ),
  }
}
