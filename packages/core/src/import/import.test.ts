import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseLooseDate } from '../dates.ts'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog, contact, dateEvent, programContact } from '../db/schema.ts'
import type { Ctx } from '../services/context.ts'
import { defineField, listFieldDefinitions } from '../services/fields.ts'
import { getProgram, listPrograms } from '../services/programs.ts'
import { previewImport, runImport } from './plan.ts'
import { deleteImportPreset, listImportPresets, saveImportPreset } from './presets.ts'
import { defaultSheet, readCsv, readSpreadsheet, type SheetData } from './read.ts'
import {
  applyPreset,
  isMarkedVerified,
  parseFundingModel,
  parsePolicy,
  splitUniversityDepartment,
  suggestMapping,
} from './rules.ts'
import { guessTimezone } from './timezones.ts'

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures')
const SYNTHETIC = join(FIXTURES, 'Application_Tracker_2027.synthetic.xlsx')
const REAL = join(FIXTURES, 'Application_Tracker_2027.xlsx')

const HEADERS = [
  'Tier',
  'Country',
  'Degree',
  'University & department',
  'QS 2027',
  'Professor / supervisor',
  'Topic fit',
  'Lab',
  'Funding route: central or professor grant',
  'GRE',
  'No. of LORs',
  'Summer 2027 deadline',
  'Fall 2027 deadline',
  'Deadline note',
  'Status',
]

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

async function synthetic(): Promise<SheetData> {
  const wb = await readSpreadsheet(
    readFileSync(SYNTHETIC),
    'Application_Tracker_2027.synthetic.xlsx',
  )
  return defaultSheet(wb)!
}

describe('rules', () => {
  it('splits "University — department" on the spaced em dash only', () => {
    expect(splitUniversityDepartment('Johns Hopkins — Civil & Systems Engineering')).toEqual({
      university: 'Johns Hopkins',
      department: 'Civil & Systems Engineering',
    })
    expect(
      splitUniversityDepartment('University of Nebraska–Lincoln — Mechanical Engineering'),
    ).toEqual({
      university: 'University of Nebraska–Lincoln',
      department: 'Mechanical Engineering',
    })
    expect(splitUniversityDepartment('Plain University')).toEqual({
      university: 'Plain University',
      department: null,
    })
  })

  it('reads verified marks: "verified" yes; "confirm", "Not confirmed" no', () => {
    expect(isMarkedVerified('3 (verified)')).toBe(true)
    expect(isMarkedVerified('0 — not required (verified)')).toBe(true)
    expect(isMarkedVerified('3 (typical — confirm)')).toBe(false)
    expect(isMarkedVerified('Not confirmed — ask dept')).toBe(false)
    expect(isMarkedVerified('Confirm')).toBe(false)
    expect(isMarkedVerified('unverified')).toBe(false)
    expect(isMarkedVerified('Optional')).toBe(false)
  })

  it('parses GRE policies by the earliest phrase', () => {
    expect(parsePolicy('Not required (optional)')).toBe('not_required')
    expect(parsePolicy('Optional; skipping it won’t hurt')).toBe('optional')
    expect(parsePolicy('Not accepted or reviewed')).toBe('not_accepted')
    expect(parsePolicy('Not confirmed — ask dept (they don’t require it)')).toBe('unknown')
    expect(parsePolicy('Required')).toBe('required')
  })

  it('maps the leading funding keyword', () => {
    expect(parseFundingModel('CENTRAL: every student funded')).toBe('central')
    expect(parseFundingModel('PROFESSOR GRANT (mostly RA): …')).toBe('professor_grant')
    expect(parseFundingModel('PROFESSOR GRANT + FELLOWSHIP: …')).toBe('professor_grant')
    expect(parseFundingModel('MIXED (usually funded): …')).toBe('mixed')
    expect(parseFundingModel('PROFESSOR / DEPT RA–TA: …')).toBe('mixed')
    expect(parseFundingModel('MOSTLY FUNDED: …')).toBeNull()
  })

  it('guesses time zones from state, city or country', () => {
    expect(guessTimezone('USA', ['University of Colorado Boulder'])?.timezone).toBe(
      'America/Denver',
    )
    expect(guessTimezone('USA', ['University of Tennessee, Knoxville'])?.timezone).toBe(
      'America/New_York',
    )
    expect(guessTimezone('USA', ['University of Kansas'])?.timezone).toBe('America/Chicago')
    expect(guessTimezone('USA', ['University of Arkansas'])?.timezone).toBe('America/Chicago')
    expect(guessTimezone('USA', ['Duke University'])).toEqual({
      timezone: 'America/New_York',
      basis: 'country_multi',
    })
    expect(guessTimezone('Germany', [])).toEqual({ timezone: 'Europe/Berlin', basis: 'country' })
    expect(guessTimezone('Atlantis', [])).toBeNull()
  })

  it('finds dates in free text', () => {
    expect(parseLooseDate('Dec 15, 2026', '2026-11-28')?.date).toBe('2026-12-15')
    expect(parseLooseDate('15 December 2026 5pm', '2026-11-28')).toMatchObject({
      date: '2026-12-15',
      time: '17:00',
    })
    expect(parseLooseDate('Jan 10', '2026-11-28')).toMatchObject({
      date: '2027-01-10',
      yearGuessed: true,
    })
    expect(parseLooseDate('2027-02-30', '2026-11-28')).toBeNull()
    expect(parseLooseDate('TBA', '2026-11-28')).toBeNull()
  })
})

describe('reading the synthetic fixture', () => {
  it('reads the Applications sheet with headers, hyperlinks, ranks and dates', async () => {
    const sheet = await synthetic()
    expect(sheet.name).toBe('Applications')
    expect(sheet.headers).toEqual(HEADERS)
    expect(sheet.rows).toHaveLength(5)
    expect(sheet.emptyRows).toEqual([4])
    const [first, second] = sheet.rows
    expect(first!.cells['Professor / supervisor']).toEqual({
      text: 'Ada Quillfeather',
      hyperlink: 'https://cs.northbridge.example.edu/people/quillfeather',
    })
    expect(first!.cells['QS 2027']!.text).toBe('20')
    expect(first!.cells['Fall 2027 deadline']!.text).toBe('2026-12-31')
    // "=228" typed in a spreadsheet app is stored as a formula without a cached result.
    expect(second!.cells['QS 2027']!.text).toBe('=228')
  })

  it('suggests the 2027 tracker mapping', async () => {
    const m = suggestMapping(HEADERS).columns
    expect(m['Tier']).toMatchObject({
      kind: 'field',
      key: 'tier',
      create: { type: 'select', showAsTag: true },
    })
    expect(m['University & department']).toEqual({
      kind: 'program',
      field: 'university_department',
    })
    expect(m['QS 2027']).toEqual({ kind: 'ranking', system: 'QS', year: 2027 })
    expect(m['Professor / supervisor']).toEqual({ kind: 'contact', field: 'name' })
    expect(m['Lab']).toEqual({ kind: 'contact', field: 'lab' })
    expect(m['Funding route: central or professor grant']).toEqual({
      kind: 'program',
      field: 'funding',
    })
    expect(m['GRE']).toMatchObject({ kind: 'field', key: 'gre', create: { type: 'policy' } })
    expect(m['No. of LORs']).toMatchObject({ kind: 'field', key: 'lor_count' })
    expect(m['Fall 2027 deadline']).toEqual({
      kind: 'date',
      eventKind: 'final_deadline',
      timezone: null,
    })
    expect(m['Summer 2027 deadline']).toEqual({ kind: 'date_note', eventKind: 'final_deadline' })
    expect(m['Deadline note']).toEqual({ kind: 'date_note', eventKind: 'final_deadline' })
    expect(m['Status']).toEqual({ kind: 'program', field: 'stage' })
    // The PLAN's header spelling matches too.
    expect(suggestMapping(['Professor / supervisor (hyperlink)']).columns).toEqual({
      'Professor / supervisor (hyperlink)': { kind: 'contact', field: 'name' },
    })
  })

  it('reads CSV with the same headers', () => {
    const csv = `\uFEFF${HEADERS.join(',')}\nReach,USA,PhD,"Example U — Physics",=12,Dr. Who,,,"CENTRAL: x",Optional,3 (verified),,2026-12-01,,Not started\n`
    const sheet = defaultSheet(readCsv(csv, 'tracker.csv'))!
    expect(sheet.headers).toEqual(HEADERS)
    expect(sheet.rows[0]!.cells['QS 2027']!.text).toBe('=12')
  })
})

describe('dry run', () => {
  it('previews rows, splits, ranks, verified flags, the tier field and assumed time zones', async () => {
    const sheet = await synthetic()
    const preview = await previewImport(ctx, 'synthetic.xlsx', sheet, suggestMapping(sheet.headers))
    expect(preview.counts.create).toBe(5)
    expect(preview.counts.skip).toBe(1) // the blank row
    expect(preview.emptyRows).toEqual([4])
    expect(preview.newFields.map((f) => f.key).sort()).toEqual(['gre', 'lor_count', 'tier'])
    expect(preview.newFields.find((f) => f.key === 'tier')).toMatchObject({
      type: 'select',
      showAsTag: true,
      options: ['Reach', 'Reasonable', 'Safety'],
    })

    const [r1, r2, r3, r4, r5] = preview.rows
    expect(r1).toMatchObject({
      university: 'Northbridge University',
      department: 'Department of Computational Science',
      programName: 'PhD in Computational Science',
      country: 'USA',
    })
    expect(r1!.details).toContain('QS 2027: 20')
    expect(r1!.details).toContain('Number of letters: 3 ✓')
    expect(r1!.unverified).toContain('GRE')
    expect(r1!.unverified).not.toContain('Number of letters')
    expect(r1!.unverified).toContain('Final deadline time zone')
    expect(r2!.details).toContain('QS 2027: =228')
    expect(r2!.details.some((d) => d.includes('America/Denver (time zone assumed)'))).toBe(true)
    expect(r3!.details).toContain('QS 2027: 701–710')
    expect(r3!.warnings.some((w) => w.startsWith('Number of letters: could not read'))).toBe(true)
    expect(r4!.details.some((d) => d.includes('2027-01-10 23:59 Europe/Berlin'))).toBe(true)
    expect(r4!.warnings.some((w) => w.includes('no year'))).toBe(true)
    expect(r4!.warnings.some((w) => w.includes('MOSTLY FUNDED'))).toBe(true)
    expect(r5!.details.some((d) => d.startsWith('Final deadline'))).toBe(false)

    // A dry run writes nothing.
    expect(await listPrograms(ctx)).toHaveLength(0)
    expect(await tracker.db.select().from(changeLog)).toHaveLength(0)
  })
})

describe('import', () => {
  it('imports every row in one transaction, logged as actor import', async () => {
    const sheet = await synthetic()
    const result = await runImport(ctx, 'synthetic.xlsx', sheet, suggestMapping(sheet.headers))
    expect(result.created).toBe(5)
    expect(result.createdFields.sort()).toEqual(['gre', 'lor_count', 'tier'])

    const log = await tracker.db.select().from(changeLog)
    expect(log.length).toBeGreaterThan(20)
    expect(new Set(log.map((l) => l.actor))).toEqual(new Set(['import']))
    expect(new Set(log.map((l) => l.sessionId))).toEqual(new Set([result.batchId]))
    expect(log.every((l) => l.clientName === 'synthetic.xlsx')).toBe(true)

    // Tier is a select field shown as a tag, with one option per value.
    const tier = (await listFieldDefinitions(ctx)).find((f) => f.key === 'tier')!
    expect(tier).toMatchObject({ type: 'select', showAsTag: true })
    expect(tier.options?.map((o) => o.value)).toEqual(['reach', 'reasonable', 'safety'])

    const programs = await listPrograms(ctx)
    const north = programs.find((p) => p.university === 'Northbridge University')!
    expect(north.fieldTags).toContain('tier:reach')
    expect(north.values).toMatchObject({ gre: 'not_required', lor_count: 3, tier: 'reach' })
    expect(north.unverified.sort()).toEqual(['gre'])
    expect(north.fundingModel).toBe('central')
    expect(north.fundingNotes).toMatch(/^CENTRAL:/)
    expect(north.degreeLevel).toBe('doctoral')
    expect(north.stage).toBe('researching')
    expect(north.rankings[0]).toMatchObject({
      system: 'QS',
      year: 2027,
      rankText: '20',
      rankMin: 20,
    })

    const frit = programs.find((p) => p.university.startsWith('Front Range'))!
    expect(frit.rankings[0]).toMatchObject({ rankText: '=228', rankMin: 228 })
    expect(frit.fundingModel).toBe('professor_grant')
    expect(frit.unverified.sort()).toEqual(['gre', 'lor_count'])

    const lakeshore = programs.find((p) => p.university.startsWith('Lakeshore'))!
    expect(lakeshore.rankings[0]).toMatchObject({ rankText: '701–710', rankMin: 701 })
    expect(lakeshore.values.lor_count).toBeNull()
    expect(lakeshore.values.gre).toBe('unknown')

    const th = programs.find((p) => p.country === 'Germany')!
    expect(th.values).toMatchObject({ gre: 'not_accepted', lor_count: 0 })
    expect(th.unverified).toEqual(['gre'])
    expect(th.degreeLevel).toBe('masters')
    expect(th.stage).toBe('preparing')
    expect(th.fundingModel).toBe('unknown')

    // Fall deadline → final_deadline with an assumed time zone; summer + note → event note.
    const detail = await getProgram(ctx, north.id)
    expect(detail.dates).toHaveLength(1)
    expect(detail.dates[0]).toMatchObject({
      kind: 'final_deadline',
      date: '2026-12-31',
      time: '23:59',
      timezone: 'America/New_York',
      timezoneAssumed: true,
      verified: false,
      isEstimated: false,
    })
    expect(detail.dates[0]!.note).toBe(
      'Summer 2027 deadline: No summer intake (Fall only)\nDeadline note: Fictional: send letters by Dec 1.',
    )
    const gre = detail.fields.find((f) => f.definition.key === 'gre')!.value
    expect(gre).toMatchObject({ verified: false, note: 'Not required (optional)' })
    const lor = detail.fields.find((f) => f.definition.key === 'lor_count')!.value
    expect(lor).toMatchObject({ verified: true, checkedAt: '2026-11-28' })

    const denver = (await getProgram(ctx, frit.id)).dates[0]!
    expect(denver).toMatchObject({ timezone: 'America/Denver', timezoneAssumed: true })
    const berlin = (await getProgram(ctx, th.id)).dates[0]!
    expect(berlin).toMatchObject({ date: '2027-01-10', isEstimated: true })

    // No fall date: the deadline note lands in the program notes.
    const knox = programs.find((p) => p.university.includes('Knoxville'))!
    expect((await getProgram(ctx, knox.id)).dates).toHaveLength(0)
    expect(knox.notes).toContain('Deadline note: Fall 2027 deadline not found')

    // Professor and lab hyperlinks → contact.profile_url and lab_url.
    const contacts = await tracker.db.select().from(contact)
    expect(contacts).toHaveLength(5)
    expect(contacts.find((c) => c.name === 'Ada Quillfeather')).toMatchObject({
      profileUrl: 'https://cs.northbridge.example.edu/people/quillfeather',
      labName: 'Quill Lab',
      labUrl: 'https://quill-lab.example.edu/',
      researchFit: 'Probabilistic surrogates for imaginary bridges',
      role: 'Professor / supervisor',
    })
    expect(contacts.find((c) => c.name === 'Rosa Ventimiglia')).toMatchObject({
      labName: 'Sensing Group',
      labUrl: null,
    })
    expect(await tracker.db.select().from(programContact)).toHaveLength(5)
    expect(await tracker.db.select().from(dateEvent)).toHaveLength(4)
  })

  it('skips rows already in the tracker on a second import', async () => {
    const sheet = await synthetic()
    const mapping = suggestMapping(sheet.headers)
    await runImport(ctx, 'a.xlsx', sheet, mapping)
    const again = await previewImport(ctx, 'a.xlsx', sheet, mapping)
    expect(again.counts.create).toBe(0)
    expect(again.newFields).toEqual([])
    expect(again.rows.every((r) => r.reason === 'Already in the tracker')).toBe(true)
    const second = await runImport(ctx, 'a.xlsx', sheet, mapping)
    expect(second.created).toBe(0)
    expect(await listPrograms(ctx)).toHaveLength(5)
  })

  it('adds missing options to an existing select field and uses existing fields', async () => {
    await defineField(ctx, {
      key: 'tier',
      label: 'Tier',
      type: 'select',
      options: [{ value: 'reach', label: 'Reach' }],
      showAsTag: true,
    })
    const sheet = await synthetic()
    const preview = await previewImport(ctx, 'x.xlsx', sheet, suggestMapping(sheet.headers))
    expect(preview.newFields.map((f) => f.key)).not.toContain('tier')
    expect(preview.optionAdds).toEqual([
      { key: 'tier', label: 'Tier', options: ['Reasonable', 'Safety'] },
    ])
    await runImport(ctx, 'x.xlsx', sheet, suggestMapping(sheet.headers))
    const tier = (await listFieldDefinitions(ctx)).find((f) => f.key === 'tier')!
    expect(tier.options?.map((o) => o.value)).toEqual(['reach', 'reasonable', 'safety'])
  })

  it('writes nothing when the mapping cannot be applied', async () => {
    const sheet = await synthetic()
    const mapping = suggestMapping(sheet.headers)
    // A new field that cannot be a tag: the whole import is refused.
    mapping.columns['Topic fit'] = {
      kind: 'field',
      key: 'topic',
      create: {
        label: 'Topic',
        type: 'money',
        group: 'Other',
        showAsTag: true,
        showInTable: false,
      },
    }
    await expect(runImport(ctx, 'x.xlsx', sheet, mapping)).rejects.toThrow(/New field “Topic”/)
    expect(await listPrograms(ctx)).toHaveLength(0)
    expect(await tracker.db.select().from(changeLog)).toHaveLength(0)
  })

  it('uses a fixed time zone for a column when one is chosen', async () => {
    const sheet = await synthetic()
    const mapping = suggestMapping(sheet.headers)
    mapping.columns['Fall 2027 deadline'] = {
      kind: 'date',
      eventKind: 'final_deadline',
      timezone: 'America/Los_Angeles',
    }
    await runImport(ctx, 'x.xlsx', sheet, mapping)
    const events = await tracker.db.select().from(dateEvent)
    expect(events.every((e) => e.timezone === 'America/Los_Angeles' && !e.timezoneAssumed)).toBe(
      true,
    )
  })
})

describe('mapping presets', () => {
  it('saves, lists, replaces and deletes presets in the setting table', async () => {
    const mapping = suggestMapping(HEADERS)
    await saveImportPreset(ctx, { name: 'Tracker 2027', mapping })
    await saveImportPreset(ctx, {
      name: 'tracker 2027',
      mapping: { ...mapping, fallbackTimezone: 'UTC' },
    })
    const list = await listImportPresets(ctx)
    expect(list).toHaveLength(1)
    expect(list[0]!.mapping.fallbackTimezone).toBe('UTC')
    // Applying a preset to another file keeps targets by header and suggests the rest.
    const applied = applyPreset(['tier', 'Website'], list[0]!.mapping)
    expect(applied.columns['tier']).toMatchObject({ kind: 'field', key: 'tier' })
    expect(applied.columns['Website']).toEqual({ kind: 'program', field: 'programUrl' })
    expect(await deleteImportPreset(ctx, 'TRACKER 2027')).toEqual([])
  })
})

// The user's real spreadsheet is kept out of git; this runs when it is present.
describe.skipIf(!existsSync(REAL))('the real Application_Tracker_2027.xlsx', () => {
  it('imports all 20 rows with links, verified flags and tier tags', async () => {
    const wb = await readSpreadsheet(readFileSync(REAL), 'Application_Tracker_2027.xlsx')
    const sheet = defaultSheet(wb)!
    expect(sheet.name).toBe('Applications')
    const mapping = suggestMapping(sheet.headers)
    expect(Object.values(mapping.columns).filter((t) => t.kind === 'ignore')).toEqual([])
    const preview = await previewImport(ctx, 'real.xlsx', sheet, mapping)
    expect(preview.counts.create).toBe(20)
    const result = await runImport(ctx, 'real.xlsx', sheet, mapping)
    expect(result.created).toBe(20)

    const programs = await listPrograms(ctx)
    expect(programs).toHaveLength(20)
    for (const p of programs) {
      expect(p.department).toBeTruthy()
      expect(p.rankings).toHaveLength(1)
      expect(p.rankings[0]!.rankMin).toBeGreaterThan(0)
      expect(p.fieldTags.filter((t) => t.startsWith('tier:'))).toHaveLength(1)
    }
    const contacts = await tracker.db.select().from(contact)
    expect(contacts.length).toBeGreaterThanOrEqual(19)
    expect(contacts.every((c) => c.profileUrl?.startsWith('http'))).toBe(true)
    expect(contacts.every((c) => c.labUrl?.startsWith('http'))).toBe(true)

    const tier = (await listFieldDefinitions(ctx)).find((f) => f.key === 'tier')!
    expect(tier.options?.map((o) => o.label)).toEqual(['Reach', 'Reasonable', 'Safety'])

    // LOR "(verified)" rows are verified; "confirm" rows are not. GRE has no verified marks.
    const lorVerified = programs.filter(
      (p) => p.values.lor_count !== null && !p.unverified.includes('lor_count'),
    )
    expect(lorVerified.length).toBe(6)
    expect(programs.every((p) => p.unverified.includes('gre'))).toBe(true)
    const uf = programs.find((p) => p.university === 'University of Florida')!
    expect(uf.rankings[0]).toMatchObject({ rankText: '=228', rankMin: 228 })
    const events = await tracker.db.select().from(dateEvent)
    expect(events).toHaveLength(19)
    expect(events.every((e) => e.timezoneAssumed && e.kind === 'final_deadline')).toBe(true)
  })
})
