import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTracker, type Tracker } from '../db/open.ts'
import { TABLE_NAMES } from '../db/schema.ts'
import { previewImport, runImport } from '../import/plan.ts'
import { defaultSheet, readCsv, readSpreadsheet } from '../import/read.ts'
import { suggestMapping } from '../import/rules.ts'
import type { Ctx } from '../services/context.ts'
import { defineField, setFieldValue } from '../services/fields.ts'
import { listPrograms } from '../services/programs.ts'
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
