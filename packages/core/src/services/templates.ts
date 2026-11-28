import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  checklistItem,
  dateEvent,
  fieldDefinition,
  fieldValue,
  program,
  programTemplate,
  requirementTemplate,
} from '../db/schema.ts'
import { nextOccurrence, todayIn } from '../dates.ts'
import { isEmptyValue, parseFieldValue, sameValue } from '../shared/fields.ts'
import type {
  ApplyPreview,
  FieldDefinition,
  PushPreview,
  RequirementTemplate,
  TemplateDetail,
  TemplateSummary,
} from '../shared/model.ts'
import {
  ApplyTemplates,
  PushTemplate,
  SaveTemplateFromProgram,
  TEMPLATE_FILE_FORMAT,
  TemplateFile,
  TemplateInput,
  TemplateItems,
  TemplateUpdate,
  type Decision,
  type FieldDefinitionInput,
} from '../shared/schemas.ts'
import {
  dateKey,
  planApply,
  type ApplyPlan,
  type PlanFieldDef,
  type PlanTemplate,
  type ProgramState,
} from '../shared/templatePlan.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { fieldByKey, insertField, upsertValue } from './fields.ts'
import { getProgram, requireProgram } from './programs.ts'
import { getSetting, homeTimezone, putSetting } from './settings.ts'

type Items = RequirementTemplate['items']

// ── Reading ────────────────────────────────────────────────────────────────

export async function requireTemplate(ctx: Ctx, id: string): Promise<RequirementTemplate> {
  const [row] = await db(ctx)
    .select()
    .from(requirementTemplate)
    .where(and(eq(requirementTemplate.id, id), isNull(requirementTemplate.deletedAt)))
  if (!row) throw notFound('Template')
  return row
}

async function links(ctx: Ctx, templateIds?: string[]) {
  return db(ctx)
    .select({
      templateId: programTemplate.templateId,
      programId: program.id,
      university: program.university,
      programName: program.programName,
      appliedVersion: programTemplate.templateVersion,
    })
    .from(programTemplate)
    .innerJoin(program, eq(program.id, programTemplate.programId))
    .where(
      and(
        isNull(programTemplate.deletedAt),
        isNull(program.deletedAt),
        templateIds ? inArray(programTemplate.templateId, templateIds) : undefined,
      ),
    )
    .orderBy(asc(program.university), asc(program.programName))
}

export async function listTemplates(ctx: Ctx): Promise<TemplateSummary[]> {
  const [templates, all] = await Promise.all([
    db(ctx)
      .select()
      .from(requirementTemplate)
      .where(isNull(requirementTemplate.deletedAt))
      .orderBy(asc(requirementTemplate.name)),
    links(ctx),
  ])
  return templates.map((t) => {
    const mine = all.filter((l) => l.templateId === t.id)
    return {
      ...t,
      usedBy: mine.length,
      behind: mine.filter((l) => l.appliedVersion < t.version).length,
      fieldCount: t.items.fields.length,
    }
  })
}

export async function getTemplate(ctx: Ctx, id: string): Promise<TemplateDetail> {
  const t = await requireTemplate(ctx, id)
  const defs = await defsByKey(
    ctx,
    t.items.fields.map((f) => f.key),
  )
  const usage = (await links(ctx, [id])).map((l) => ({
    programId: l.programId,
    university: l.university,
    programName: l.programName,
    appliedVersion: l.appliedVersion,
    behind: l.appliedVersion < t.version,
  }))
  return {
    ...t,
    fields: t.items.fields.map((f) => ({ ...f, definition: defs.get(f.key) ?? null })),
    usage,
  }
}

async function defsByKey(ctx: Ctx, keys: string[]): Promise<Map<string, FieldDefinition>> {
  if (keys.length === 0) return new Map()
  const rows = await db(ctx)
    .select()
    .from(fieldDefinition)
    .where(and(inArray(fieldDefinition.key, keys), isNull(fieldDefinition.deletedAt)))
  return new Map(rows.map((r) => [r.key, r]))
}

// ── Validation ─────────────────────────────────────────────────────────────

/** Every field must exist and be global; default values must fit the field type. */
async function validateItems(ctx: Ctx, raw: unknown): Promise<Items> {
  const items = TemplateItems.parse(raw)
  const defs = await defsByKey(
    ctx,
    items.fields.map((f) => f.key),
  )
  for (const f of items.fields) {
    const def = defs.get(f.key)
    if (!def) throw new CoreError(`Unknown field "${f.key}". Define it first.`)
    if (def.scope !== 'global') {
      throw new CoreError(`"${def.label}" is a one-off field and cannot be in a template`)
    }
    if (f.defaultValue !== undefined) {
      const r = parseFieldValue(def, f.defaultValue)
      if (!r.ok) throw new CoreError(r.error)
      f.defaultValue = isEmptyValue(r.value) ? undefined : r.value
    }
  }
  return {
    fields: items.fields.map((f) =>
      f.defaultValue === undefined ? { key: f.key } : { key: f.key, defaultValue: f.defaultValue },
    ),
    checklist: items.checklist.map((c) =>
      c.link ? { title: c.title, link: c.link } : { title: c.title },
    ),
    dates: items.dates.map((d) => ({
      kind: d.kind,
      month: d.month,
      day: d.day,
      timezone: d.timezone,
      ...(d.label ? { label: d.label } : {}),
      ...(d.time ? { time: d.time } : {}),
    })),
  }
}

// ── Writing templates ──────────────────────────────────────────────────────

async function insertTemplate(
  ctx: Ctx,
  t: { name: string; description?: string | null; tags?: string[]; items: Items; version?: number },
): Promise<RequirementTemplate> {
  const [row] = await db(ctx)
    .insert(requirementTemplate)
    .values({
      name: t.name,
      description: t.description ?? null,
      tags: t.tags ?? [],
      items: t.items,
      version: t.version ?? 1,
    })
    .returning()
  await logChange(ctx, 'requirement_template', row!.id, 'create', null, row)
  return row!
}

export async function createTemplate(ctx: Ctx, raw: unknown): Promise<RequirementTemplate> {
  const input = TemplateInput.parse(raw)
  return write(ctx, async () =>
    insertTemplate(ctx, { ...input, items: await validateItems(ctx, input.items) }),
  )
}

/** Changing the items bumps the version, so linked programs can be offered the update. */
export async function updateTemplate(ctx: Ctx, raw: unknown): Promise<RequirementTemplate> {
  const { id, patch } = TemplateUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireTemplate(ctx, id)
    const items = patch.items ? await validateItems(ctx, patch.items) : undefined
    const itemsChanged = items !== undefined && !sameValue(items, before.items)
    const [after] = await db(ctx)
      .update(requirementTemplate)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(itemsChanged ? { items, version: before.version + 1 } : {}),
      })
      .where(eq(requirementTemplate.id, id))
      .returning()
    await logChange(ctx, 'requirement_template', id, 'update', before, after)
    return after!
  })
}

export async function duplicateTemplate(ctx: Ctx, id: string): Promise<RequirementTemplate> {
  return write(ctx, async () => {
    const t = await requireTemplate(ctx, id)
    return insertTemplate(ctx, {
      name: `${t.name} copy`,
      description: t.description,
      tags: t.tags,
      items: t.items,
    })
  })
}

export async function deleteTemplate(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireTemplate(ctx, id)
    const [after] = await db(ctx)
      .update(requirementTemplate)
      .set({ deletedAt: now(ctx) })
      .where(eq(requirementTemplate.id, id))
      .returning()
    await logChange(ctx, 'requirement_template', id, 'delete', before, after)
  })
}

/**
 * Copies a program's current field set (and optionally its values, checklist
 * and dates) into a new template, and links the program to it. One-off fields
 * of that program become global fields, since templates only hold global ones.
 */
export async function saveTemplateFromProgram(
  ctx: Ctx,
  raw: unknown,
): Promise<{ template: RequirementTemplate; promotedFields: string[] }> {
  const input = SaveTemplateFromProgram.parse(raw)
  return write(ctx, async () => {
    const detail = await getProgram(ctx, input.programId)
    const promotedFields: string[] = []
    for (const f of detail.fields) {
      if (f.definition.scope === 'global') continue
      const [after] = await db(ctx)
        .update(fieldDefinition)
        .set({ scope: 'global' })
        .where(eq(fieldDefinition.id, f.definition.id))
        .returning()
      await logChange(ctx, 'field_definition', f.definition.id, 'update', f.definition, after)
      promotedFields.push(f.definition.key)
    }
    const items: Items = {
      fields: detail.fields.map((f) =>
        input.includeValues && !isEmptyValue(f.value.value)
          ? { key: f.definition.key, defaultValue: f.value.value }
          : { key: f.definition.key },
      ),
      checklist: input.includeChecklist
        ? detail.checklist
            // Items made from document requirements come back with those fields.
            .filter((c) => !c.fieldValueId)
            .map((c) => (c.link ? { title: c.title, link: c.link } : { title: c.title }))
        : [],
      dates: input.includeDates
        ? detail.dates
            .filter((d) => d.kind !== 'follow_up' && !d.outreachId && !d.letterRequestId)
            .map((d) => {
              const [, m, day] = d.date.split('-').map(Number) as [number, number, number]
              return {
                kind: d.kind,
                month: m,
                day,
                timezone: d.timezone,
                ...(d.label ? { label: d.label } : {}),
                ...(d.time ? { time: d.time } : {}),
              }
            })
        : [],
    }
    const template = await insertTemplate(ctx, {
      name: input.name,
      description: input.description ?? null,
      items,
    })
    await linkProgram(ctx, input.programId, template)
    return { template, promotedFields }
  })
}

async function linkProgram(ctx: Ctx, programId: string, t: RequirementTemplate): Promise<void> {
  const [existing] = await db(ctx)
    .select()
    .from(programTemplate)
    .where(
      and(
        eq(programTemplate.programId, programId),
        eq(programTemplate.templateId, t.id),
        isNull(programTemplate.deletedAt),
      ),
    )
  const appliedAt = now(ctx)
  if (existing) {
    const [after] = await db(ctx)
      .update(programTemplate)
      .set({ templateVersion: t.version, appliedAt })
      .where(eq(programTemplate.id, existing.id))
      .returning()
    await logChange(ctx, 'program_template', existing.id, 'update', existing, after)
  } else {
    const [row] = await db(ctx)
      .insert(programTemplate)
      .values({ programId, templateId: t.id, templateVersion: t.version, appliedAt })
      .returning()
    await logChange(ctx, 'program_template', row!.id, 'create', null, row)
  }
}

// ── Applying ───────────────────────────────────────────────────────────────

async function programState(ctx: Ctx, programId: string): Promise<ProgramState> {
  const [values, checklist, dates] = await Promise.all([
    db(ctx)
      .select({ key: fieldDefinition.key, value: fieldValue.value })
      .from(fieldValue)
      .innerJoin(fieldDefinition, eq(fieldDefinition.id, fieldValue.fieldId))
      .where(
        and(
          eq(fieldValue.programId, programId),
          isNull(fieldValue.deletedAt),
          isNull(fieldDefinition.deletedAt),
        ),
      ),
    db(ctx)
      .select({ title: checklistItem.title })
      .from(checklistItem)
      .where(and(eq(checklistItem.programId, programId), isNull(checklistItem.deletedAt))),
    db(ctx)
      .select({ kind: dateEvent.kind, label: dateEvent.label })
      .from(dateEvent)
      .where(and(eq(dateEvent.programId, programId), isNull(dateEvent.deletedAt))),
  ])
  return {
    values: new Map(values.map((v) => [v.key, v.value])),
    checklistTitles: checklist.map((c) => c.title),
    dateKeys: dates.map((d) => dateKey(d.kind, d.label)),
  }
}

async function planFor(
  ctx: Ctx,
  programId: string,
  templates: RequirementTemplate[],
): Promise<ApplyPlan> {
  const keys = [...new Set(templates.flatMap((t) => t.items.fields.map((f) => f.key)))]
  const defs = await defsByKey(ctx, keys)
  const planDefs = new Map<string, PlanFieldDef>(
    [...defs].map(([k, d]) => [
      k,
      { id: d.id, key: d.key, label: d.label, type: d.type, options: d.options },
    ]),
  )
  const today = todayIn(await homeTimezone(ctx), ctx.clock)
  const planTemplates: PlanTemplate[] = templates.map((t) => ({
    id: t.id,
    name: t.name,
    items: t.items,
  }))
  return planApply(planTemplates, planDefs, await programState(ctx, programId), (m, d) =>
    nextOccurrence(m, d, today),
  )
}

async function templatesInOrder(ctx: Ctx, ids: string[]): Promise<RequirementTemplate[]> {
  const out: RequirementTemplate[] = []
  for (const id of ids) out.push(await requireTemplate(ctx, id))
  return out
}

export async function previewApplyTemplates(ctx: Ctx, raw: unknown): Promise<ApplyPreview> {
  const { programId, templateIds } = ApplyTemplates.parse(raw)
  await requireProgram(ctx, programId)
  const templates = await templatesInOrder(ctx, templateIds)
  const plan = await planFor(ctx, programId, templates)
  return {
    ...plan,
    programId,
    templates: templates.map((t) => ({ id: t.id, name: t.name, version: t.version })),
  }
}

/** Inner (no transaction): performs a plan. 'existing' values change only with 'replace'. */
async function executePlan(
  ctx: Ctx,
  programId: string,
  plan: ApplyPlan,
  decisions: Record<string, Decision>,
): Promise<number> {
  let writes = 0
  for (const f of plan.fields) {
    if (f.status === 'missing_definition') {
      throw new CoreError(`Field "${f.key}" is not defined in this tracker`)
    }
    const replace = f.status === 'existing' && decisions[f.key] === 'replace'
    if (f.status === 'add' || f.status === 'fill' || replace) {
      await upsertValue(ctx, {
        programId,
        fieldId: f.fieldId!,
        value: f.value ?? null,
        verified: false,
      })
      writes++
    }
  }
  let order = plan.checklist.length
  for (const c of plan.checklist) {
    if (c.status !== 'add') continue
    const [row] = await db(ctx)
      .insert(checklistItem)
      .values({ programId, title: c.title, link: c.link, sortOrder: order++ })
      .returning()
    await logChange(ctx, 'checklist_item', row!.id, 'create', null, row)
    writes++
  }
  for (const d of plan.dates) {
    if (d.status !== 'add') continue
    const [row] = await db(ctx)
      .insert(dateEvent)
      .values({
        programId,
        kind: d.kind,
        label: d.label,
        date: d.date,
        time: d.time ?? (d.kind.endsWith('_deadline') ? '23:59' : null),
        timezone: d.timezone,
        isEstimated: true,
      })
      .returning()
    await logChange(ctx, 'date_event', row!.id, 'create', null, row)
    writes++
  }
  return writes
}

export async function applyTemplates(
  ctx: Ctx,
  raw: unknown,
): Promise<{ writes: number; preview: ApplyPreview }> {
  const { programId, templateIds, decisions } = ApplyTemplates.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, programId)
    const templates = await templatesInOrder(ctx, templateIds)
    const plan = await planFor(ctx, programId, templates)
    const writes = await executePlan(ctx, programId, plan, decisions)
    for (const t of templates) await linkProgram(ctx, programId, t)
    return {
      writes,
      preview: {
        ...plan,
        programId,
        templates: templates.map((t) => ({ id: t.id, name: t.name, version: t.version })),
      },
    }
  })
}

// ── Pushing template changes to linked programs ────────────────────────────

/** Linked programs still on an older version, each with what the push would do. */
export async function previewPushTemplate(ctx: Ctx, templateId: string): Promise<PushPreview> {
  const t = await requireTemplate(ctx, templateId)
  const behind = (await links(ctx, [templateId])).filter((l) => l.appliedVersion < t.version)
  const programs = []
  for (const l of behind) {
    programs.push({
      ...(await planFor(ctx, l.programId, [t])),
      programId: l.programId,
      university: l.university,
      programName: l.programName,
      appliedVersion: l.appliedVersion,
    })
  }
  return { templateId, templateName: t.name, version: t.version, programs }
}

export async function pushTemplate(ctx: Ctx, raw: unknown): Promise<{ writes: number }> {
  const { templateId, programIds, decisions } = PushTemplate.parse(raw)
  return write(ctx, async () => {
    const t = await requireTemplate(ctx, templateId)
    const linked = new Set((await links(ctx, [templateId])).map((l) => l.programId))
    let writes = 0
    for (const programId of programIds) {
      if (!linked.has(programId)) throw new CoreError('That program does not use this template')
      const plan = await planFor(ctx, programId, [t])
      writes += await executePlan(ctx, programId, plan, decisions[programId] ?? {})
      await linkProgram(ctx, programId, t)
    }
    return { writes }
  })
}

// ── Import / export ────────────────────────────────────────────────────────

export async function exportTemplate(ctx: Ctx, id: string): Promise<TemplateFile> {
  const t = await requireTemplate(ctx, id)
  const defs = await defsByKey(
    ctx,
    t.items.fields.map((f) => f.key),
  )
  return {
    format: TEMPLATE_FILE_FORMAT,
    formatVersion: 1,
    template: {
      name: t.name,
      description: t.description,
      tags: t.tags,
      version: t.version,
      items: t.items as TemplateFile['template']['items'],
    },
    fields: [...defs.values()].map((d) => ({
      key: d.key,
      label: d.label,
      group: d.group,
      helpText: d.helpText,
      type: d.type,
      options: d.options,
      appliesTo: d.appliesTo,
      showInTable: d.showInTable,
      showAsTag: d.showAsTag,
    })),
  }
}

export type ImportResult = {
  template: RequirementTemplate
  createdFields: string[]
  reusedFields: string[]
}

/** Inner (no transaction). Reuses fields with the same key and type; creates missing ones. */
async function importInner(
  ctx: Ctx,
  file: TemplateFile,
  renameOnClash: boolean,
): Promise<ImportResult> {
  const createdFields: string[] = []
  const reusedFields: string[] = []
  for (const f of file.fields) {
    const existing = await fieldByKey(ctx, f.key)
    if (existing) {
      if (existing.type !== f.type) {
        throw new CoreError(
          `Field "${f.key}" already exists here as ${existing.type}, but the file has it as ${f.type}`,
        )
      }
      reusedFields.push(f.key)
      continue
    }
    const def: FieldDefinitionInput = { ...f, scope: 'global' }
    await insertField(ctx, def)
    createdFields.push(f.key)
  }
  const items = await validateItems(ctx, file.template.items)
  let name = file.template.name
  if (renameOnClash) {
    const names = new Set((await listTemplates(ctx)).map((t) => t.name.toLowerCase()))
    while (names.has(name.toLowerCase())) name = `${name} (imported)`
  }
  const template = await insertTemplate(ctx, {
    name,
    description: file.template.description ?? null,
    tags: file.template.tags,
    items,
  })
  return { template, createdFields, reusedFields }
}

export async function importTemplate(ctx: Ctx, raw: unknown): Promise<ImportResult> {
  const r = TemplateFile.safeParse(raw)
  if (!r.success) {
    throw new CoreError(
      `Not a Uni Logbook template file: ${r.error.issues[0]?.message ?? 'invalid'}`,
    )
  }
  return write(ctx, () => importInner(ctx, r.data, true))
}

// ── Starter seed ───────────────────────────────────────────────────────────

const STARTER: TemplateFile = {
  format: TEMPLATE_FILE_FORMAT,
  formatVersion: 1,
  template: {
    name: 'Basic application',
    description: 'A neutral starting point: CV, transcripts, an English test, letters and the fee.',
    tags: [],
    version: 1,
    items: {
      fields: [
        { key: 'cv', defaultValue: { requirement: 'required' } },
        { key: 'transcripts', defaultValue: { requirement: 'required' } },
        { key: 'english_test' },
        { key: 'lor_count' },
        { key: 'application_fee' },
      ],
      checklist: [],
      dates: [],
    },
  },
  fields: [
    {
      key: 'cv',
      label: 'CV',
      group: 'Documents',
      type: 'document',
      appliesTo: {},
      showInTable: false,
      showAsTag: false,
    },
    {
      key: 'transcripts',
      label: 'Transcripts',
      group: 'Documents',
      type: 'document',
      appliesTo: {},
      showInTable: false,
      showAsTag: false,
    },
    {
      key: 'english_test',
      label: 'English test',
      group: 'Tests',
      type: 'test_requirement',
      appliesTo: {},
      showInTable: true,
      showAsTag: false,
    },
    {
      key: 'lor_count',
      label: 'Number of letters',
      group: 'Recommendations',
      type: 'count',
      appliesTo: {},
      showInTable: true,
      showAsTag: false,
    },
    {
      key: 'application_fee',
      label: 'Application fee',
      group: 'Funding',
      type: 'money',
      appliesTo: {},
      showInTable: false,
      showAsTag: false,
    },
  ],
}

/**
 * Creates the optional "Basic application" starter once per database. If the
 * user deletes it, it is not recreated.
 */
export async function ensureStarterTemplate(ctx: Ctx): Promise<boolean> {
  if (await getSetting<boolean>(ctx, 'starter_template_seeded')) return false
  return write(ctx, async () => {
    if (await getSetting<boolean>(ctx, 'starter_template_seeded')) return false
    // The user already has a same-key field of another type: skip the starter.
    const existing = await Promise.all(STARTER.fields.map((f) => fieldByKey(ctx, f.key)))
    if (existing.some((d, i) => d && d.type !== STARTER.fields[i]!.type)) {
      await putSetting(ctx, 'starter_template_seeded', true)
      return false
    }
    await importInner(ctx, STARTER, true)
    await putSetting(ctx, 'starter_template_seeded', true)
    return true
  })
}
