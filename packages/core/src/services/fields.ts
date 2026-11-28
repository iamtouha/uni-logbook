import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import { fieldDefinition, fieldValue, myProfile } from '../db/schema.ts'
import { todayIn } from '../dates.ts'
import { parseFieldValue, sameValue } from '../shared/fields.ts'
import type { FieldDefinition, FieldValueRow } from '../shared/model.ts'
import {
  AttachField,
  FieldDefinitionInput,
  FieldDefinitionUpdate,
  SetFieldValue,
} from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { requireProgram } from './programs.ts'
import { dropFieldItems, syncDocumentItem } from './checklist.ts'

// ── Definitions ────────────────────────────────────────────────────────────

/** Global fields plus, with a programId, that program's one-off fields. */
export async function listFieldDefinitions(
  ctx: Ctx,
  opts: { programId?: string; includeOneOff?: boolean } = {},
): Promise<FieldDefinition[]> {
  const scope = opts.includeOneOff
    ? undefined
    : opts.programId
      ? or(
          eq(fieldDefinition.scope, 'global'),
          eq(fieldDefinition.scope, `program:${opts.programId}`),
        )
      : eq(fieldDefinition.scope, 'global')
  return db(ctx)
    .select()
    .from(fieldDefinition)
    .where(and(isNull(fieldDefinition.deletedAt), scope))
    .orderBy(asc(fieldDefinition.group), asc(fieldDefinition.sortOrder), asc(fieldDefinition.label))
}

export async function requireField(ctx: Ctx, id: string): Promise<FieldDefinition> {
  const [row] = await db(ctx)
    .select()
    .from(fieldDefinition)
    .where(and(eq(fieldDefinition.id, id), isNull(fieldDefinition.deletedAt)))
  if (!row) throw notFound('Field')
  return row
}

export async function fieldByKey(ctx: Ctx, key: string): Promise<FieldDefinition | null> {
  const [row] = await db(ctx)
    .select()
    .from(fieldDefinition)
    .where(and(eq(fieldDefinition.key, key), isNull(fieldDefinition.deletedAt)))
  return row ?? null
}

/** Inner (no transaction): used by defineField and by template import/save. */
export async function insertField(ctx: Ctx, raw: unknown): Promise<FieldDefinition> {
  const input = FieldDefinitionInput.parse(raw)
  if (await fieldByKey(ctx, input.key)) {
    throw new CoreError(`A field with key "${input.key}" already exists`)
  }
  if (input.scope !== 'global') await requireProgram(ctx, input.scope.slice('program:'.length))
  const [row] = await db(ctx).insert(fieldDefinition).values(input).returning()
  await logChange(ctx, 'field_definition', row!.id, 'create', null, row)
  return row!
}

export async function defineField(ctx: Ctx, raw: unknown): Promise<FieldDefinition> {
  return write(ctx, () => insertField(ctx, raw))
}

export async function updateField(ctx: Ctx, raw: unknown): Promise<FieldDefinition> {
  const { id, patch } = FieldDefinitionUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireField(ctx, id)
    const merged = FieldDefinitionInput.parse({
      key: before.key,
      label: patch.label ?? before.label,
      group: patch.group ?? before.group,
      helpText: patch.helpText === undefined ? before.helpText : patch.helpText,
      type: before.type,
      options: patch.options === undefined ? before.options : patch.options,
      appliesTo: patch.appliesTo ?? before.appliesTo,
      showInTable: patch.showInTable ?? before.showInTable,
      showAsTag: patch.showAsTag ?? before.showAsTag,
      sortOrder: patch.sortOrder ?? before.sortOrder,
      scope: before.scope,
    })
    if (patch.options !== undefined) await assertOptionsStillValid(ctx, before, merged.options)
    const [after] = await db(ctx)
      .update(fieldDefinition)
      .set({
        label: merged.label,
        group: merged.group,
        helpText: merged.helpText,
        options: merged.options ?? null,
        appliesTo: merged.appliesTo,
        showInTable: merged.showInTable,
        showAsTag: merged.showAsTag,
        sortOrder: merged.sortOrder,
      })
      .where(eq(fieldDefinition.id, id))
      .returning()
    await logChange(ctx, 'field_definition', id, 'update', before, after)
    return after!
  })
}

/** Refuses to drop a select option that a program still uses. */
async function assertOptionsStillValid(
  ctx: Ctx,
  def: FieldDefinition,
  options: { value: string; label: string }[] | null | undefined,
): Promise<void> {
  const rows = await db(ctx)
    .select({ value: fieldValue.value })
    .from(fieldValue)
    .where(and(eq(fieldValue.fieldId, def.id), isNull(fieldValue.deletedAt)))
  const next = { ...def, options: options ?? null }
  const bad = rows.filter((r) => !parseFieldValue(next, r.value).ok)
  if (bad.length > 0) {
    throw new CoreError(
      `${bad.length} program(s) use an option you removed from "${def.label}". Change those values first.`,
    )
  }
}

/** Soft-deletes the field; its values disappear from every program with it. */
export async function deleteField(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireField(ctx, id)
    const [after] = await db(ctx)
      .update(fieldDefinition)
      .set({ deletedAt: now(ctx) })
      .where(eq(fieldDefinition.id, id))
      .returning()
    await logChange(ctx, 'field_definition', id, 'delete', before, after)
    if (before.type === 'document') await dropFieldItems(ctx, id)
  })
}

export async function fieldUsage(ctx: Ctx): Promise<Record<string, number>> {
  const rows = ctx.tracker.sqlite
    .prepare(
      `SELECT fv.field_id AS id, count(*) AS n FROM field_value fv JOIN program p ON p.id = fv.program_id
       WHERE fv.deleted_at IS NULL AND p.deleted_at IS NULL GROUP BY fv.field_id`,
    )
    .all() as { id: string; n: number }[]
  return Object.fromEntries(rows.map((r) => [r.id, r.n]))
}

// ── Values ─────────────────────────────────────────────────────────────────

async function homeTimezone(ctx: Ctx): Promise<string> {
  const [p] = await db(ctx).select({ tz: myProfile.homeTimezone }).from(myProfile)
  return p?.tz ?? 'UTC'
}

async function currentValue(ctx: Ctx, programId: string, fieldId: string) {
  const [row] = await db(ctx)
    .select()
    .from(fieldValue)
    .where(
      and(
        eq(fieldValue.programId, programId),
        eq(fieldValue.fieldId, fieldId),
        isNull(fieldValue.deletedAt),
      ),
    )
  return row ?? null
}

function assertFieldUsableBy(def: FieldDefinition, programId: string) {
  if (def.scope !== 'global' && def.scope !== `program:${programId}`) {
    throw new CoreError(`"${def.label}" is a one-off field of another program`)
  }
}

export type ValueWrite = {
  programId: string
  fieldId: string
  value: unknown
  sourceUrl?: string | null
  verified?: boolean
  checkedAt?: string | null
  isEstimated?: boolean
  note?: string | null
}

/** Inner (no transaction): validates and upserts one value, logging the change. */
export async function upsertValue(ctx: Ctx, w: ValueWrite): Promise<FieldValueRow> {
  const def = await requireField(ctx, w.fieldId)
  assertFieldUsableBy(def, w.programId)
  const parsed = parseFieldValue(def, w.value)
  if (!parsed.ok) throw new CoreError(parsed.error)
  const before = await currentValue(ctx, w.programId, w.fieldId)

  const valueChanged = !before || !sameValue(before.value, parsed.value)
  const verified = w.verified ?? (valueChanged ? false : (before?.verified ?? false))
  const checkedAt =
    w.checkedAt !== undefined
      ? w.checkedAt
      : verified && !before?.verified
        ? todayIn(await homeTimezone(ctx), ctx.clock)
        : (before?.checkedAt ?? null)
  const set = {
    value: parsed.value,
    sourceUrl: w.sourceUrl === undefined ? (before?.sourceUrl ?? null) : w.sourceUrl,
    verified,
    checkedAt,
    isEstimated: w.isEstimated ?? (valueChanged ? false : (before?.isEstimated ?? false)),
    note: w.note === undefined ? (before?.note ?? null) : w.note,
  }

  if (before) {
    const [after] = await db(ctx)
      .update(fieldValue)
      .set(set)
      .where(eq(fieldValue.id, before.id))
      .returning()
    await logChange(ctx, 'field_value', before.id, 'update', before, after)
    await syncDocumentItem(ctx, def, after!, before.value)
    return after!
  }
  const [row] = await db(ctx)
    .insert(fieldValue)
    .values({ programId: w.programId, fieldId: w.fieldId, ...set })
    .returning()
  await logChange(ctx, 'field_value', row!.id, 'create', null, row)
  await syncDocumentItem(ctx, def, row!, null)
  return row!
}

export async function setFieldValue(ctx: Ctx, raw: unknown): Promise<FieldValueRow> {
  const input = SetFieldValue.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, input.programId)
    return upsertValue(ctx, input)
  })
}

/** Adds a field to a program with no value yet (no-op if already attached). */
export async function attachField(ctx: Ctx, raw: unknown): Promise<FieldValueRow> {
  const { programId, fieldId } = AttachField.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, programId)
    const existing = await currentValue(ctx, programId, fieldId)
    if (existing) return existing
    return upsertValue(ctx, { programId, fieldId, value: null })
  })
}

/** Removes a field from one program (soft delete of its value). */
export async function detachField(ctx: Ctx, raw: unknown): Promise<void> {
  const { programId, fieldId } = AttachField.parse(raw)
  await write(ctx, async () => {
    const before = await currentValue(ctx, programId, fieldId)
    if (!before) return
    const [after] = await db(ctx)
      .update(fieldValue)
      .set({ deletedAt: now(ctx) })
      .where(eq(fieldValue.id, before.id))
      .returning()
    await logChange(ctx, 'field_value', before.id, 'delete', before, after)
    const def = await db(ctx).select().from(fieldDefinition).where(eq(fieldDefinition.id, fieldId))
    if (def[0]) await syncDocumentItem(ctx, def[0], after!, before.value)
  })
}

/** Number of live programs with a value for each field id (helper for tests). */
export async function countValues(ctx: Ctx, fieldId: string): Promise<number> {
  const [r] = await db(ctx)
    .select({ n: sql<number>`count(*)` })
    .from(fieldValue)
    .where(and(eq(fieldValue.fieldId, fieldId), isNull(fieldValue.deletedAt)))
  return r?.n ?? 0
}
