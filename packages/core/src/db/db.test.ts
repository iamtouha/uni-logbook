import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBackup, listBackups, BACKUP_KEEP } from './backup.ts'
import { describeDatabase, openTracker, DEFAULT_SETTINGS, type Tracker } from './open.ts'
import { runMigrations } from './migrate.ts'
import { migrations } from './migrations.generated.ts'
import { program, ranking, setting, myProfile, fieldDefinition, TABLE_NAMES } from './schema.ts'
import { backupsDirFor, resolveDbPath } from '../paths.ts'

let dir: string
let opened: Tracker[] = []

/** Drizzle wraps driver errors as "Failed query: …" with the SQLite error as `cause`. */
async function expectDbError(p: Promise<unknown>, pattern: RegExp) {
  const err = (await p.then(
    () => null,
    (e: unknown) => e,
  )) as (Error & { cause?: Error }) | null
  expect(err, 'expected the query to fail').not.toBeNull()
  expect(`${err?.message} ${err?.cause?.message ?? ''}`).toMatch(pattern)
}

function open(path = join(dir, 'tracker.db')) {
  const t = openTracker(path)
  opened.push(t)
  return t
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uni-core-'))
})

afterEach(() => {
  for (const t of opened) t.close()
  opened = []
  rmSync(dir, { recursive: true, force: true })
})

describe('openTracker', () => {
  it('creates the file, applies migrations and creates every table', () => {
    const t = open()
    const info = describeDatabase(t)
    expect(info.migrations).toEqual(migrations.map((m) => m.tag))
    expect(info.tables).toEqual([...TABLE_NAMES].sort())
  })

  it('uses WAL journaling and enforces foreign keys', () => {
    const t = open()
    const info = describeDatabase(t)
    expect(info.journalMode).toBe('wal')
    expect(info.foreignKeys).toBe(true)
    expect(() =>
      t.sqlite
        .prepare(
          `INSERT INTO ranking (id, created_at, updated_at, program_id, system, rank_text) VALUES ('r1', 'x', 'x', 'missing', 'QS', '1')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY/)
  })

  it('is idempotent: reopening applies nothing new and keeps one settings row per key', async () => {
    open().close()
    opened = []
    const again = open()
    expect(again.migrations.applied).toEqual([])
    const rows = await again.db.select().from(setting)
    expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
    expect(runMigrations(again.sqlite).applied).toEqual([])
  })

  it('seeds default settings (MCP ask mode) and the single profile row', async () => {
    const t = open()
    const [mode] = await t.db.select().from(setting).where(eq(setting.key, 'mcp_write_mode'))
    expect(mode?.value).toBe('ask')
    const profiles = await t.db.select().from(myProfile)
    expect(profiles).toHaveLength(1)
    expect(profiles[0]).toMatchObject({ id: 'me', homeTimezone: 'Asia/Dhaka', testScores: [] })
    expect(() =>
      t.sqlite
        .prepare(`INSERT INTO my_profile (id, created_at, updated_at) VALUES ('other', 'x', 'x')`)
        .run(),
    ).toThrow(/CHECK/)
  })
})

describe('upgrading an existing database', () => {
  it('rebuilds tables without losing rows or breaking foreign keys', async () => {
    const path = join(dir, 'old.db')
    const old = new DatabaseSync(path)
    runMigrations(old, migrations.slice(0, 1))
    const t = "'2026-01-01T00:00:00.000Z'"
    old.exec(`
      INSERT INTO program (id, created_at, updated_at, university, program_name) VALUES ('p1', ${t}, ${t}, 'U', 'P');
      INSERT INTO field_definition (id, created_at, updated_at, key, label, type) VALUES ('f1', ${t}, ${t}, 'cv', 'CV', 'document');
      INSERT INTO field_value (id, created_at, updated_at, program_id, field_id, value) VALUES ('v1', ${t}, ${t}, 'p1', 'f1', '{"requirement":"required"}');
      INSERT INTO checklist_item (id, created_at, updated_at, program_id, title, field_value_id) VALUES ('c1', ${t}, ${t}, 'p1', 'CV', 'v1');
    `)
    old.close()

    const upgraded = open(path)
    expect(upgraded.migrations.applied).toEqual(migrations.slice(1).map((m) => m.tag))
    expect(describeDatabase(upgraded).foreignKeys).toBe(true)
    const row = upgraded.sqlite.prepare('SELECT value FROM field_value WHERE id = ?').get('v1')
    expect(row).toEqual({ value: '{"requirement":"required"}' })
    expect(upgraded.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    upgraded.sqlite.prepare("UPDATE field_value SET value = NULL WHERE id = 'v1'").run()
  })
})

describe('drizzle over node:sqlite', () => {
  it('round-trips defaults, JSON and booleans', async () => {
    const t = open()
    const [p] = await t.db
      .insert(program)
      .values({ university: 'Example University', programName: 'MSc Example', tags: ['a', 'b'] })
      .returning()
    expect(p).toMatchObject({
      stage: 'researching',
      fundingModel: 'unknown',
      priority: 3,
      tags: ['a', 'b'],
      deletedAt: null,
    })
    expect(p?.id).toMatch(/^[0-9a-f-]{36}$/)

    await t.db
      .insert(ranking)
      .values({ programId: p!.id, system: 'QS', rankText: '=228', rankMin: 228 })
    const rows = await t.db.select().from(ranking).where(eq(ranking.programId, p!.id))
    expect(rows[0]).toMatchObject({ system: 'QS', rankText: '=228', rankMin: 228 })

    const [f] = await t.db
      .insert(fieldDefinition)
      .values({
        key: 'tier',
        label: 'Tier',
        type: 'select',
        showAsTag: true,
        options: [{ value: 'high', label: 'High' }],
      })
      .returning()
    expect(f).toMatchObject({ showAsTag: true, showInTable: false, scope: 'global', appliesTo: {} })
  })

  it('rejects a priority outside 1–5', async () => {
    const t = open()
    await expectDbError(
      t.db.insert(program).values({ university: 'U', programName: 'P', priority: 9 }),
      /CHECK/,
    )
  })

  it('allows a field key again only after the old one is soft-deleted', async () => {
    const t = open()
    const def = { key: 'gre', label: 'GRE', type: 'policy' as const }
    const [first] = await t.db.insert(fieldDefinition).values(def).returning()
    await expectDbError(t.db.insert(fieldDefinition).values(def), /UNIQUE/)
    await t.db
      .update(fieldDefinition)
      .set({ deletedAt: '2026-11-28T00:00:00.000Z' })
      .where(eq(fieldDefinition.id, first!.id))
    await expect(t.db.insert(fieldDefinition).values(def)).resolves.toBeDefined()
  })
})

describe('backups', () => {
  it('returns null when there is no database yet', () => {
    expect(createBackup(join(dir, 'nope.db'), join(dir, 'backups'))).toBeNull()
  })

  it('writes a readable copy that includes uncheckpointed WAL data', async () => {
    const dbPath = join(dir, 'tracker.db')
    const t = open(dbPath)
    await t.db.insert(program).values({ university: 'Kept University', programName: 'PhD' })

    const b = createBackup(dbPath, backupsDirFor(dbPath), new Date(2026, 10, 28, 9, 5))
    expect(b?.name).toBe('tracker-20261128-0905.db')

    const copy = open(b!.path)
    const rows = await copy.db.select().from(program)
    expect(rows.map((r) => r.university)).toEqual(['Kept University'])
  })

  it('does not overwrite a backup from the same minute', () => {
    const dbPath = join(dir, 'tracker.db')
    open(dbPath)
    const at = new Date(2026, 10, 28, 9, 5)
    const a = createBackup(dbPath, join(dir, 'b'), at)
    const b = createBackup(dbPath, join(dir, 'b'), at)
    expect([a?.name, b?.name]).toEqual(['tracker-20261128-0905.db', 'tracker-20261128-0905-2.db'])
  })

  it(`keeps only the newest ${BACKUP_KEEP}`, () => {
    const dbPath = join(dir, 'tracker.db')
    open(dbPath)
    const backups = join(dir, 'backups')
    for (let i = 0; i < BACKUP_KEEP + 5; i++) {
      createBackup(dbPath, backups, new Date(2026, 0, 1, 0, i))
    }
    writeFileSync(join(backups, 'notes.txt'), 'not a backup')
    const kept = listBackups(backups)
    expect(kept).toHaveLength(BACKUP_KEEP)
    expect(kept[0]?.name).toBe('tracker-20260101-0024.db')
    expect(kept.at(-1)?.name).toBe('tracker-20260101-0005.db')
  })
})

describe('resolveDbPath', () => {
  it('prefers TRACKER_DB and falls back to the app data folder', () => {
    expect(resolveDbPath({ TRACKER_DB: '/tmp/x.db' })).toBe('/tmp/x.db')
    expect(resolveDbPath({}, 'darwin')).toMatch(
      /Library\/Application Support\/Uni Logbook\/tracker\.db$/,
    )
    expect(resolveDbPath({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32')).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\Uni Logbook\\tracker.db',
    )
  })
})
