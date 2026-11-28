import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBackup, listBackups } from '../db/backup.ts'
import { openTracker, type Tracker } from '../db/open.ts'
import { checkBackupFile, restoreDatabase } from '../db/restore.ts'
import { TABLE_NAMES } from '../db/schema.ts'
import { previewImport, runImport } from '../import/plan.ts'
import { defaultSheet, readCsv, readSpreadsheet } from '../import/read.ts'
import { suggestMapping } from '../import/rules.ts'
import type { Ctx } from '../services/context.ts'
import { defineField, setFieldValue } from '../services/fields.ts'
import { createProgram, listPrograms } from '../services/programs.ts'
import { createView } from '../services/views.ts'
import { dumpDatabase } from './dump.ts'
import { programsTable } from './table.ts'
import { tableToCsv, tableToXlsx } from './write.ts'

const SYNTHETIC = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'fixtures',
  'Application_Tracker_2027.synthetic.xlsx',
)

let tracker: Tracker
let ctx: Ctx

async function importSynthetic(c: Ctx) {
  const sheet = defaultSheet(await readSpreadsheet(readFileSync(SYNTHETIC), 'synthetic.xlsx'))!
  return runImport(c, 'synthetic.xlsx', sheet, suggestMapping(sheet.headers))
}

describe('export', () => {
  beforeEach(() => {
    tracker = openTracker(':memory:')
    ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
  })
  afterEach(() => tracker.close())

  it('exports a saved view with custom fields as columns and keeps hyperlinks in xlsx', async () => {
    await importSynthetic(ctx)
    const site = await defineField(ctx, { key: 'site', label: 'Site', type: 'url' })
    const north = (await listPrograms(ctx)).find((p) => p.university === 'Northbridge University')!
    await setFieldValue(ctx, {
      programId: north.id,
      fieldId: site.id,
      value: 'https://northbridge.example.edu/phd',
    })
    const view = await createView(ctx, {
      name: 'Reach: tier',
      filter: { fields: [{ key: 'tier', op: 'eq', value: 'reach' }] },
      columns: [
        'university',
        'programName',
        'contacts',
        'ranking',
        'field:tier',
        'field:gre',
        'field:lor_count',
        'field:site',
      ],
      sort: [{ id: 'ranking', desc: true }],
    })

    const table = await programsTable(ctx, { format: 'xlsx', viewId: view.id })
    expect(table.name).toBe('Reach: tier')
    expect(table.headers).toEqual([
      'University',
      'Program',
      'Contacts',
      'Ranking',
      'Tier',
      'GRE',
      'Number of letters',
      'Site',
    ])
    expect(table.rows).toHaveLength(2)
    // Sorted by rank, descending: =228 before 20.
    expect(table.rows.map((r) => r[3])).toEqual(['QS 2027: =228', 'QS 2027: 20'])

    // Round trip through a real .xlsx file and the importer's reader.
    const xlsx = await tableToXlsx(table)
    const back = defaultSheet(await readSpreadsheet(xlsx, 'export.xlsx'))!
    expect(back.name).toBe('Reach tier')
    expect(back.headers).toEqual(table.headers)
    expect(back.rows).toHaveLength(2)
    const northRow = back.rows.find(
      (r) => r.cells['University']!.text === 'Northbridge University',
    )!
    expect(northRow.cells['Contacts']).toEqual({
      text: 'Ada Quillfeather',
      hyperlink: 'https://cs.northbridge.example.edu/people/quillfeather',
    })
    expect(northRow.cells['Site']).toEqual({
      text: 'https://northbridge.example.edu/phd',
      hyperlink: 'https://northbridge.example.edu/phd',
    })
    expect(northRow.cells['Tier']!.text).toBe('Reach')
    expect(northRow.cells['GRE']!.text).toBe('Not required')
    expect(northRow.cells['Number of letters']!.text).toBe('3')
  })

  it('exports the current table to CSV and every column on request', async () => {
    await importSynthetic(ctx)
    const table = await programsTable(ctx, {
      format: 'csv',
      filter: { country: ['Germany'] },
      columns: ['university', 'department', 'field:tier'],
    })
    const csv = tableToCsv(table)
    expect(csv.split('\r\n')[0]).toBe('University,Department,Tier')
    const back = defaultSheet(readCsv(csv, 'export.csv'))!
    expect(back.rows.map((r) => r.cells['Department']!.text)).toEqual(['Informatik'])

    const all = await programsTable(ctx, { format: 'csv', allColumns: true })
    expect(all.headers).toContain('Funding notes')
    expect(all.headers).toContain('Tier')
    expect(all.headers).toContain('Number of letters')
    expect(all.rows).toHaveLength(5)
  })

  it('re-imports its own export', async () => {
    await importSynthetic(ctx)
    const table = await programsTable(ctx, { format: 'xlsx', allColumns: true })
    const xlsx = await tableToXlsx(table)
    const sheet = defaultSheet(await readSpreadsheet(xlsx, 'export.xlsx'))!

    const fresh = openTracker(':memory:')
    try {
      const c2: Ctx = { tracker: fresh, actor: 'ui' }
      const preview = await previewImport(c2, 'export.xlsx', sheet, suggestMapping(sheet.headers))
      expect(preview.counts.create).toBe(5)
      expect(preview.rows.map((r) => r.programName).sort()).toEqual(
        (await listPrograms(ctx)).map((p) => p.programName).sort(),
      )
    } finally {
      fresh.close()
    }
  })

  it('dumps every table as JSON', async () => {
    await importSynthetic(ctx)
    const dump = dumpDatabase(tracker)
    expect(Object.keys(dump.tables)).toEqual([...TABLE_NAMES])
    expect(dump.tables.program).toHaveLength(5)
    expect(dump.tables.contact).toHaveLength(5)
    expect(dump.migrations.length).toBeGreaterThan(0)
    const parsed = JSON.parse(JSON.stringify(dump)) as typeof dump
    expect(parsed.tables.change_log!.length).toBe(dump.tables.change_log!.length)
  })
})

describe('restore', () => {
  let dir: string
  let dbPath: string
  let backups: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uni-restore-'))
    dbPath = join(dir, 'tracker.db')
    backups = join(dir, 'backups')
    tracker = openTracker(dbPath)
    ctx = { tracker, actor: 'ui' }
  })
  afterEach(() => {
    try {
      tracker.close()
    } catch {
      // already closed by a test
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('backs up the current file, swaps in the backup and reopens', async () => {
    await createProgram(ctx, { university: 'Kept University', programName: 'PhD' })
    const backup = createBackup(dbPath, backups, new Date('2026-11-01T10:00:00Z'))!
    await createProgram(ctx, { university: 'Later University', programName: 'MSc' })
    expect(checkBackupFile(backup.path).programs).toBe(1)

    const result = await restoreDatabase({ tracker, from: backup.path, backupsDir: backups })
    tracker = result.tracker
    ctx = { tracker, actor: 'ui' }
    expect((await listPrograms(ctx)).map((p) => p.university)).toEqual(['Kept University'])

    // The replaced data is in the safety backup.
    expect(result.safetyBackup).not.toBeNull()
    expect(checkBackupFile(result.safetyBackup!.path).programs).toBe(2)
    expect(listBackups(backups)).toHaveLength(2)

    // The restored database works and the restore is logged.
    await createProgram(ctx, { university: 'After Restore', programName: 'BSc' })
    const log = tracker.sqlite
      .prepare(`SELECT entity, entity_id FROM change_log WHERE entity = 'database'`)
      .all()
    expect(log).toEqual([{ entity: 'database', entity_id: 'restore' }])
  })

  it('refuses files that are not tracker databases and leaves the current one alone', async () => {
    await createProgram(ctx, { university: 'Current University', programName: 'PhD' })
    const junk = join(dir, 'junk.db')
    writeFileSync(junk, 'not a database at all, just text')
    await expect(restoreDatabase({ tracker, from: junk, backupsDir: backups })).rejects.toThrow(
      /not a SQLite database/,
    )
    const other = join(dir, 'other.db')
    const plain = new (await import('node:sqlite')).DatabaseSync(other)
    plain.exec('CREATE TABLE x (a)')
    plain.close()
    await expect(restoreDatabase({ tracker, from: other, backupsDir: backups })).rejects.toThrow(
      /not a Uni Tracker database/,
    )
    expect((await listPrograms(ctx)).map((p) => p.university)).toEqual(['Current University'])
    expect(listBackups(backups)).toHaveLength(0)
  })
})
