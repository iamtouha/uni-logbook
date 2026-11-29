import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog } from '../db/schema.ts'
import type { Ctx } from './context.ts'
import { attachField, defineField, detachField, setFieldValue, updateField } from './fields.ts'
import {
  addRanking,
  createProgram,
  deleteProgram,
  getProgram,
  listPrograms,
  updateProgram,
} from './programs.ts'
import {
  applyTemplates,
  createTemplate,
  ensureStarterTemplate,
  exportTemplate,
  getTemplate,
  importTemplate,
  listTemplates,
  previewApplyTemplates,
  previewPushTemplate,
  pushTemplate,
  saveTemplateFromProgram,
  updateTemplate,
} from './templates.ts'
import { createView, listViews } from './views.ts'

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

async function fields() {
  const gre = await defineField(ctx, { key: 'gre', label: 'GRE', type: 'policy', group: 'Tests' })
  const lor = await defineField(ctx, {
    key: 'lor_count',
    label: 'Number of letters',
    type: 'count',
    group: 'Recommendations',
  })
  const english = await defineField(ctx, {
    key: 'english',
    label: 'English test',
    type: 'test_requirement',
    group: 'Tests',
  })
  const proposal = await defineField(ctx, {
    key: 'research_proposal',
    label: 'Research proposal',
    type: 'document',
    group: 'Documents',
  })
  const tier = await defineField(ctx, {
    key: 'tier',
    label: 'Tier',
    type: 'select',
    options: [
      { value: 'high', label: 'High' },
      { value: 'medium', label: 'Medium' },
      { value: 'low', label: 'Low' },
    ],
    showAsTag: true,
    showInTable: true,
  })
  return { gre, lor, english, proposal, tier }
}

describe('programs', () => {
  it('creates, updates and soft-deletes, logging every change', async () => {
    const p = await createProgram(ctx, {
      university: 'Westmere University',
      programName: 'PhD Computer Science',
      degreeLevel: 'doctoral',
      country: 'United States',
    })
    await updateProgram(ctx, { id: p.id, patch: { stage: 'preparing', priority: 5 } })
    await addRanking(ctx, { programId: p.id, system: 'QS', year: 2027, rankText: '=142' })
    expect((await getProgram(ctx, p.id)).rankings[0]).toMatchObject({
      rankText: '=142',
      rankMin: 142,
    })

    await deleteProgram(ctx, p.id)
    expect(await listPrograms(ctx, {})).toEqual([])
    await expect(getProgram(ctx, p.id)).rejects.toThrow(/not found/)

    const log = await tracker.db.select().from(changeLog)
    expect(log.map((l) => `${l.entity}:${l.op}`)).toEqual([
      'program:create',
      'program:update',
      'ranking:create',
      'program:delete',
    ])
    expect(log.every((l) => l.actor === 'ui')).toBe(true)
  })

  it('rolls back the whole write when a step fails', async () => {
    await expect(createProgram(ctx, { university: '', programName: 'P' })).rejects.toThrow()
    const p = await createProgram(ctx, { university: 'U', programName: 'P' })
    await expect(
      setFieldValue(ctx, { programId: p.id, fieldId: crypto.randomUUID(), value: 1 }),
    ).rejects.toThrow(/Field not found/)
    expect(await tracker.db.select().from(changeLog)).toHaveLength(1)
  })
})

describe('field values', () => {
  it('validates values against the field type and tracks verification', async () => {
    const { lor, gre } = await fields()
    const p = await createProgram(ctx, { university: 'U', programName: 'P' })
    await expect(
      setFieldValue(ctx, { programId: p.id, fieldId: lor.id, value: 'three' }),
    ).rejects.toThrow(/Number of letters/)

    const v = await setFieldValue(ctx, {
      programId: p.id,
      fieldId: gre.id,
      value: 'optional',
      sourceUrl: 'https://u.example/faq',
      unverified: true,
    })
    expect(v).toMatchObject({ unverified: true, checkedAt: null })
    expect((await listPrograms(ctx))[0]?.unverified).toEqual(['gre'])

    // The flag stays until cleared by hand; clearing it records the check date.
    const changed = await setFieldValue(ctx, {
      programId: p.id,
      fieldId: gre.id,
      value: 'required',
    })
    expect(changed.unverified).toBe(true)
    const cleared = await setFieldValue(ctx, {
      programId: p.id,
      fieldId: gre.id,
      value: 'required',
      unverified: false,
    })
    expect(cleared).toMatchObject({ unverified: false, checkedAt: '2026-11-28' })
  })

  it('refuses to remove a select option that is in use', async () => {
    const { tier } = await fields()
    const p = await createProgram(ctx, { university: 'U', programName: 'P' })
    await setFieldValue(ctx, { programId: p.id, fieldId: tier.id, value: 'high' })
    await expect(
      updateField(ctx, { id: tier.id, patch: { options: [{ value: 'medium', label: 'Medium' }] } }),
    ).rejects.toThrow(/use an option you removed/)
  })

  it('attaches and detaches a field', async () => {
    const { gre } = await fields()
    const p = await createProgram(ctx, { university: 'U', programName: 'P' })
    await attachField(ctx, { programId: p.id, fieldId: gre.id })
    expect((await getProgram(ctx, p.id)).fields.map((f) => f.definition.key)).toEqual(['gre'])
    await detachField(ctx, { programId: p.id, fieldId: gre.id })
    expect((await getProgram(ctx, p.id)).fields).toEqual([])
  })
})

describe('Phase 1 done-when scenario', () => {
  it('builds US programs from a program, stacks PhD on another, previews conflicts, offers pushes, one-off fields, filters and tags', async () => {
    const f = await fields()

    // 1. Set up program A's requirements by hand.
    const a = await createProgram(ctx, {
      university: 'Westmere University',
      programName: 'PhD Computer Science',
      degreeLevel: 'doctoral',
      country: 'United States',
    })
    await setFieldValue(ctx, { programId: a.id, fieldId: f.gre.id, value: 'required' })
    await setFieldValue(ctx, { programId: a.id, fieldId: f.lor.id, value: 3 })
    await setFieldValue(ctx, {
      programId: a.id,
      fieldId: f.english.id,
      value: { test: 'IELTS', overall: 7, min_band: 6.5 },
    })
    await setFieldValue(ctx, { programId: a.id, fieldId: f.tier.id, value: 'high' })

    // 2. Save as "US programs" (links A to it).
    const { template: us } = await saveTemplateFromProgram(ctx, {
      programId: a.id,
      name: 'US programs',
      includeValues: true,
    })
    expect(us.items.fields.map((x) => x.key).sort()).toEqual([
      'english',
      'gre',
      'lor_count',
      'tier',
    ])

    // A separate PhD template that disagrees on GRE and letters.
    const phd = await createTemplate(ctx, {
      name: 'PhD',
      items: {
        fields: [
          { key: 'gre', defaultValue: 'optional' },
          { key: 'lor_count', defaultValue: 4 },
          { key: 'research_proposal', defaultValue: { requirement: 'required' } },
        ],
        checklist: [{ title: 'Draft research proposal' }],
        dates: [{ kind: 'final_deadline', month: 12, day: 15, timezone: 'America/New_York' }],
      },
    })

    // 3. Apply US programs + PhD to program B: the preview shows the conflicts.
    const b = await createProgram(ctx, {
      university: 'Northvale University',
      programName: 'PhD Bioinformatics',
      degreeLevel: 'doctoral',
    })
    await setFieldValue(ctx, { programId: b.id, fieldId: f.tier.id, value: 'medium' })
    const preview = await previewApplyTemplates(ctx, {
      programId: b.id,
      templateIds: [us.id, phd.id],
    })
    const byKey = Object.fromEntries(preview.fields.map((x) => [x.key, x]))
    expect(byKey.gre).toMatchObject({
      conflict: true,
      value: 'optional',
      from: 'PhD',
      status: 'add',
    })
    expect(byKey.lor_count).toMatchObject({ conflict: true, value: 4, from: 'PhD' })
    expect(byKey.tier).toMatchObject({
      conflict: false,
      status: 'existing',
      existingValue: 'medium',
    })
    expect(preview.summary).toMatchObject({ conflicts: 2, existing: 1, checklist: 1, dates: 1 })
    expect(preview.dates[0]).toMatchObject({ date: '2026-12-15', status: 'add' })

    // Preview writes nothing; apply keeps B's own tier by default.
    expect((await getProgram(ctx, b.id)).fields).toHaveLength(1)
    await applyTemplates(ctx, { programId: b.id, templateIds: [us.id, phd.id] })
    const bAfter = await getProgram(ctx, b.id)
    const bValues = Object.fromEntries(bAfter.fields.map((x) => [x.definition.key, x.value.value]))
    expect(bValues).toMatchObject({ gre: 'optional', lor_count: 4, tier: 'medium' })
    expect(bAfter.fields.find((x) => x.definition.key === 'gre')?.value.unverified).toBe(false)
    // The document requirement adds its own item (Phase 4), the template its manual one.
    expect(bAfter.checklist.map((c) => c.title)).toEqual([
      'Research proposal',
      'Draft research proposal',
    ])
    expect(bAfter.dates[0]).toMatchObject({
      kind: 'final_deadline',
      time: '23:59',
      isEstimated: true,
    })
    expect(bAfter.templates.map((t) => t.template.name)).toEqual(['US programs', 'PhD'])

    // 4. Editing US programs offers to update both A and B.
    const usV2 = await updateTemplate(ctx, {
      id: us.id,
      patch: {
        items: {
          fields: [
            ...us.items.fields,
            { key: 'research_proposal', defaultValue: { requirement: 'optional' } },
          ],
        },
      },
    })
    expect(usV2.version).toBe(2)
    const push = await previewPushTemplate(ctx, us.id)
    expect(push.programs.map((p) => p.university).sort()).toEqual([
      'Northvale University',
      'Westmere University',
    ])
    const forA = push.programs.find((p) => p.programId === a.id)!
    expect(forA.fields.find((x) => x.key === 'research_proposal')?.status).toBe('add')
    const forB = push.programs.find((p) => p.programId === b.id)!
    expect(forB.fields.find((x) => x.key === 'research_proposal')?.status).toBe('existing')

    await pushTemplate(ctx, { templateId: us.id, programIds: [a.id, b.id] })
    expect((await listTemplates(ctx)).find((t) => t.id === us.id)).toMatchObject({
      usedBy: 2,
      behind: 0,
    })
    const bProposal = (await getProgram(ctx, b.id)).fields.find(
      (x) => x.definition.key === 'research_proposal',
    )
    expect(bProposal?.value.value).toEqual({ requirement: 'required' })

    // 5. A one-off field on a third program (a scholarship).
    const c = await createProgram(ctx, {
      university: 'Aldridge College London',
      programName: 'Global Excellence Scholarship',
      programType: 'scholarship',
      degreeLevel: 'none',
    })
    const essay = await defineField(ctx, {
      key: 'essay_prompt',
      label: 'Essay prompt',
      type: 'long_text',
      scope: `program:${c.id}`,
    })
    await setFieldValue(ctx, { programId: c.id, fieldId: essay.id, value: 'Why this field?' })
    await expect(
      setFieldValue(ctx, { programId: a.id, fieldId: essay.id, value: 'x' }),
    ).rejects.toThrow(/one-off field of another program/)

    // 6. The table filters on a custom field, and tier shows as a tag.
    const noGre = await listPrograms(ctx, {
      fields: [{ key: 'gre', op: 'neq', value: 'required' }],
    })
    expect(noGre.map((p) => p.university).sort()).toEqual([
      'Aldridge College London',
      'Northvale University',
    ])
    const high = await listPrograms(ctx, { fields: [{ key: 'tier', op: 'eq', value: 'high' }] })
    expect(high.map((p) => p.university)).toEqual(['Westmere University'])
    expect(high[0]?.fieldTags).toEqual(['tier:high'])
    const fourLetters = await listPrograms(ctx, {
      fields: [{ key: 'lor_count', op: 'gt', value: 3 }],
    })
    expect(fourLetters.map((p) => p.university)).toEqual(['Northvale University'])

    await createView(ctx, {
      name: 'No GRE',
      filter: { fields: [{ key: 'gre', op: 'neq', value: 'required' }] },
      columns: ['university', 'field:gre'],
    })
    expect((await listViews(ctx))[0]).toMatchObject({
      name: 'No GRE',
      columns: ['university', 'field:gre'],
    })
  })
})

describe('template files and the starter', () => {
  it('exports with field definitions and imports into another tracker', async () => {
    await fields()
    const t = await createTemplate(ctx, {
      name: 'PhD',
      items: { fields: [{ key: 'gre', defaultValue: 'optional' }, { key: 'tier' }] },
    })
    const file = JSON.parse(JSON.stringify(await exportTemplate(ctx, t.id)))

    const other = openTracker(':memory:')
    try {
      const octx: Ctx = { tracker: other, actor: 'import' }
      const r = await importTemplate(octx, file)
      expect(r.createdFields.sort()).toEqual(['gre', 'tier'])
      const again = await importTemplate(octx, file)
      expect(again.reusedFields.sort()).toEqual(['gre', 'tier'])
      expect(again.template.name).toBe('PhD (imported)')
      expect((await getTemplate(octx, r.template.id)).fields[1]?.definition?.showAsTag).toBe(true)
    } finally {
      other.close()
    }
    await expect(importTemplate(ctx, { hello: 'world' })).rejects.toThrow(
      /Not a Uni Logbook template/,
    )
  })

  it('seeds "Basic application" once', async () => {
    expect(await ensureStarterTemplate(ctx)).toBe(true)
    expect(await ensureStarterTemplate(ctx)).toBe(false)
    const all = await listTemplates(ctx)
    expect(all.map((t) => t.name)).toEqual(['Basic application'])
    expect(all[0]?.fieldCount).toBe(5)
  })
})
