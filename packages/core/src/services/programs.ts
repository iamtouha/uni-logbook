import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import {
  checklistItem,
  dateEvent,
  fieldDefinition,
  fieldValue,
  program,
  programTemplate,
  ranking,
  requirementTemplate,
} from '../db/schema.ts'
import { fieldTags } from '../shared/fields.ts'
import type { Program, ProgramDetail, ProgramListItem, Ranking } from '../shared/model.ts'
import { parseRankMin } from '../shared/ranking.ts'
import {
  ProgramCreate,
  ProgramFilter,
  ProgramUpdate,
  RankingInput,
  RankingUpdate,
  type FieldFilter,
} from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { eligibilityFor } from './profile.ts'

// ── Programs ───────────────────────────────────────────────────────────────

export async function createProgram(ctx: Ctx, raw: unknown): Promise<Program> {
  const input = ProgramCreate.parse(raw)
  return write(ctx, async () => {
    const [row] = await db(ctx).insert(program).values(input).returning()
    await logChange(ctx, 'program', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateProgram(ctx: Ctx, raw: unknown): Promise<Program> {
  const { id, patch } = ProgramUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireProgram(ctx, id)
    const [after] = await db(ctx).update(program).set(patch).where(eq(program.id, id)).returning()
    await logChange(ctx, 'program', id, 'update', before, after)
    return after!
  })
}

/** Soft delete. Related rows stay and are hidden with the program. */
export async function deleteProgram(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireProgram(ctx, id)
    const [after] = await db(ctx)
      .update(program)
      .set({ deletedAt: now(ctx) })
      .where(eq(program.id, id))
      .returning()
    await logChange(ctx, 'program', id, 'delete', before, after)
  })
}

export async function requireProgram(ctx: Ctx, id: string): Promise<Program> {
  const [row] = await db(ctx)
    .select()
    .from(program)
    .where(and(eq(program.id, id), isNull(program.deletedAt)))
  if (!row) throw notFound('Program')
  return row
}

/** Live field values joined with their (live) definitions. */
async function liveValues(ctx: Ctx, programIds: string[]) {
  if (programIds.length === 0) return []
  return db(ctx)
    .select({ value: fieldValue, definition: fieldDefinition })
    .from(fieldValue)
    .innerJoin(fieldDefinition, eq(fieldDefinition.id, fieldValue.fieldId))
    .where(
      and(
        inArray(fieldValue.programId, programIds),
        isNull(fieldValue.deletedAt),
        isNull(fieldDefinition.deletedAt),
      ),
    )
    .orderBy(asc(fieldDefinition.group), asc(fieldDefinition.sortOrder), asc(fieldDefinition.label))
}

function fieldFilterSql(f: FieldFilter): SQL {
  const match = sql`fv.program_id = ${program.id} AND fv.deleted_at IS NULL AND fd.deleted_at IS NULL AND fd.key = ${f.key}`
  const from = sql`FROM field_value fv JOIN field_definition fd ON fd.id = fv.field_id`
  const empty = sql`(fv.value IS NULL OR fv.value IN ('null', '""', '[]'))`
  const v = typeof f.value === 'boolean' ? (f.value ? 1 : 0) : (f.value ?? null)
  // A multi_select value is an array: match any element; otherwise the scalar itself.
  const equals = sql`(CASE json_type(fv.value) WHEN 'array' THEN EXISTS (SELECT 1 FROM json_each(fv.value) je WHERE je.value = ${v}) ELSE json_extract(fv.value, '$') = ${v} END)`
  switch (f.op) {
    case 'eq':
      return sql`EXISTS (SELECT 1 ${from} WHERE ${match} AND ${equals})`
    case 'neq':
      return sql`NOT EXISTS (SELECT 1 ${from} WHERE ${match} AND ${equals})`
    case 'contains':
      return sql`EXISTS (SELECT 1 ${from} WHERE ${match} AND lower(fv.value) LIKE ${`%${String(f.value ?? '').toLowerCase()}%`})`
    case 'empty':
      return sql`NOT EXISTS (SELECT 1 ${from} WHERE ${match} AND NOT ${empty})`
    case 'not_empty':
      return sql`EXISTS (SELECT 1 ${from} WHERE ${match} AND NOT ${empty})`
    case 'gt':
      return sql`EXISTS (SELECT 1 ${from} WHERE ${match} AND json_extract(fv.value, '$') > ${v})`
    case 'lt':
      return sql`EXISTS (SELECT 1 ${from} WHERE ${match} AND json_extract(fv.value, '$') < ${v})`
  }
}

export async function listPrograms(ctx: Ctx, raw: unknown = {}): Promise<ProgramListItem[]> {
  const filter = ProgramFilter.parse(raw ?? {})
  const where: SQL[] = [isNull(program.deletedAt)]
  if (filter.stage?.length) where.push(inArray(program.stage, filter.stage))
  if (filter.degreeLevel?.length) where.push(inArray(program.degreeLevel, filter.degreeLevel))
  if (filter.programType?.length) where.push(inArray(program.programType, filter.programType))
  if (filter.country?.length) where.push(inArray(program.country, filter.country))
  if (filter.text) {
    const like = `%${filter.text.toLowerCase()}%`
    where.push(
      sql`(lower(${program.university}) LIKE ${like} OR lower(${program.programName}) LIKE ${like} OR lower(coalesce(${program.department}, '')) LIKE ${like} OR lower(coalesce(${program.country}, '')) LIKE ${like})`,
    )
  }
  for (const f of filter.fields ?? []) where.push(fieldFilterSql(f))

  const programs = await db(ctx)
    .select()
    .from(program)
    .where(and(...where))
    .orderBy(asc(program.university), asc(program.programName))
  const ids = programs.map((p) => p.id)
  const [values, ranks] = await Promise.all([liveValues(ctx, ids), liveRankings(ctx, ids)])
  const eligibility = await eligibilityFor(
    ctx,
    values
      .filter((v) => v.definition.type === 'test_requirement')
      .map((v) => ({ programId: v.value.programId, key: v.definition.key, value: v.value.value })),
  )

  return programs.map((p) => {
    const mine = values.filter((v) => v.value.programId === p.id)
    return {
      ...p,
      rankings: ranks.filter((r) => r.programId === p.id),
      values: Object.fromEntries(mine.map((v) => [v.definition.key, v.value.value])),
      unverified: mine
        .filter((v) => v.value.value !== null && (!v.value.verified || v.value.isEstimated))
        .map((v) => v.definition.key),
      fieldTags: mine.flatMap((v) => fieldTags(v.definition, v.value.value)),
      eligibility: eligibility.get(p.id) ?? {},
    }
  })
}

export async function getProgram(ctx: Ctx, id: string): Promise<ProgramDetail> {
  const p = await requireProgram(ctx, id)
  const [fields, rankings, checklist, dates, templates] = await Promise.all([
    liveValues(ctx, [id]),
    liveRankings(ctx, [id]),
    db(ctx)
      .select()
      .from(checklistItem)
      .where(and(eq(checklistItem.programId, id), isNull(checklistItem.deletedAt)))
      .orderBy(asc(checklistItem.sortOrder), asc(checklistItem.createdAt)),
    db(ctx)
      .select()
      .from(dateEvent)
      .where(and(eq(dateEvent.programId, id), isNull(dateEvent.deletedAt)))
      .orderBy(asc(dateEvent.date)),
    db(ctx)
      .select({
        id: requirementTemplate.id,
        name: requirementTemplate.name,
        version: requirementTemplate.version,
        appliedVersion: programTemplate.templateVersion,
        appliedAt: programTemplate.appliedAt,
      })
      .from(programTemplate)
      .innerJoin(requirementTemplate, eq(requirementTemplate.id, programTemplate.templateId))
      .where(
        and(
          eq(programTemplate.programId, id),
          isNull(programTemplate.deletedAt),
          isNull(requirementTemplate.deletedAt),
        ),
      )
      .orderBy(asc(programTemplate.appliedAt), asc(sql`program_template.rowid`)),
  ])
  const eligibility = await eligibilityFor(
    ctx,
    fields
      .filter((f) => f.definition.type === 'test_requirement')
      .map((f) => ({ programId: id, key: f.definition.key, value: f.value.value })),
  )
  return {
    program: p,
    rankings,
    fields,
    fieldTags: fields.flatMap((f) => fieldTags(f.definition, f.value.value)),
    eligibility: eligibility.get(id) ?? {},
    checklist,
    dates,
    templates: templates.map((t) => ({
      template: { id: t.id, name: t.name, version: t.version },
      appliedVersion: t.appliedVersion,
      appliedAt: t.appliedAt,
    })),
  }
}

/** Distinct non-empty values already used, for suggestions (degree, country, ranking system…). */
export async function suggestions(
  ctx: Ctx,
): Promise<{ degree: string[]; country: string[]; rankingSystem: string[]; group: string[] }> {
  const distinct = async (q: string) =>
    (ctx.tracker.sqlite.prepare(q).all() as { v: string }[]).map((r) => r.v)
  const [degree, country, rankingSystem, group] = await Promise.all([
    distinct(
      `SELECT DISTINCT degree AS v FROM program WHERE deleted_at IS NULL AND coalesce(degree,'') <> '' ORDER BY v`,
    ),
    distinct(
      `SELECT DISTINCT country AS v FROM program WHERE deleted_at IS NULL AND coalesce(country,'') <> '' ORDER BY v`,
    ),
    distinct(`SELECT DISTINCT system AS v FROM ranking WHERE deleted_at IS NULL ORDER BY v`),
    distinct(
      `SELECT DISTINCT "group" AS v FROM field_definition WHERE deleted_at IS NULL ORDER BY v`,
    ),
  ])
  return { degree, country, rankingSystem, group }
}

// ── Rankings ───────────────────────────────────────────────────────────────

async function liveRankings(ctx: Ctx, programIds: string[]): Promise<Ranking[]> {
  if (programIds.length === 0) return []
  return db(ctx)
    .select()
    .from(ranking)
    .where(and(inArray(ranking.programId, programIds), isNull(ranking.deletedAt)))
    .orderBy(asc(ranking.system), asc(ranking.year))
}

export async function addRanking(ctx: Ctx, raw: unknown): Promise<Ranking> {
  const input = RankingInput.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, input.programId)
    const [row] = await db(ctx)
      .insert(ranking)
      .values({ ...input, rankMin: parseRankMin(input.rankText) })
      .returning()
    await logChange(ctx, 'ranking', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateRanking(ctx: Ctx, raw: unknown): Promise<Ranking> {
  const { id, patch } = RankingUpdate.parse(raw)
  return write(ctx, async () => {
    const [before] = await db(ctx)
      .select()
      .from(ranking)
      .where(and(eq(ranking.id, id), isNull(ranking.deletedAt)))
    if (!before) throw notFound('Ranking')
    const set =
      patch.rankText === undefined ? patch : { ...patch, rankMin: parseRankMin(patch.rankText) }
    const [after] = await db(ctx).update(ranking).set(set).where(eq(ranking.id, id)).returning()
    await logChange(ctx, 'ranking', id, 'update', before, after)
    return after!
  })
}

export async function deleteRanking(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const [before] = await db(ctx)
      .select()
      .from(ranking)
      .where(and(eq(ranking.id, id), isNull(ranking.deletedAt)))
    if (!before) throw new CoreError('Ranking not found')
    const [after] = await db(ctx)
      .update(ranking)
      .set({ deletedAt: now(ctx) })
      .where(eq(ranking.id, id))
      .returning()
    await logChange(ctx, 'ranking', id, 'delete', before, after)
  })
}
