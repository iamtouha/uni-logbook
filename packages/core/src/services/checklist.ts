// Checklist items: manual ones, and one per document-type requirement
// (linked by field_value_id) kept in step with the requirement's value.
import { and, eq, isNull, max } from 'drizzle-orm'
import { checklistItem, fieldDefinition, fieldValue, program } from '../db/schema.ts'
import type { ChecklistItem, FieldDefinition, FieldValueRow } from '../shared/model.ts'
import { ChecklistItemCreate, ChecklistItemUpdate, DocumentValue } from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { requireProgram } from './programs.ts'

type DocState = 'none' | 'needed' | 'not_needed'

/** What a document value asks for: nothing (empty), an item, or an item marked not needed. */
function docState(value: unknown): DocState {
  const r = DocumentValue.safeParse(value)
  if (!r.success) return 'none'
  return r.data.requirement === 'not_required' || r.data.requirement === 'not_accepted'
    ? 'not_needed'
    : 'needed'
}

function docTitle(def: FieldDefinition, value: unknown): string {
  const r = DocumentValue.safeParse(value)
  const details = r.success ? r.data.details?.trim() : null
  return (details ? `${def.label} (${details})` : def.label).slice(0, 200)
}

async function nextOrder(ctx: Ctx, programId: string): Promise<number> {
  const [r] = await db(ctx)
    .select({ n: max(checklistItem.sortOrder) })
    .from(checklistItem)
    .where(and(eq(checklistItem.programId, programId), isNull(checklistItem.deletedAt)))
  return (r?.n ?? -1) + 1
}

async function itemFor(ctx: Ctx, fieldValueId: string): Promise<ChecklistItem | null> {
  const [row] = await db(ctx)
    .select()
    .from(checklistItem)
    .where(and(eq(checklistItem.fieldValueId, fieldValueId), isNull(checklistItem.deletedAt)))
  return row ?? null
}

async function softDelete(ctx: Ctx, before: ChecklistItem): Promise<void> {
  const [after] = await db(ctx)
    .update(checklistItem)
    .set({ deletedAt: now(ctx) })
    .where(eq(checklistItem.id, before.id))
    .returning()
  await logChange(ctx, 'checklist_item', before.id, 'delete', before, after)
}

/**
 * Inner (no transaction): after a document value changed. An empty or removed
 * value drops its item; "not required" marks it not needed; anything else
 * makes sure it exists (back to "to do" if it had been not needed).
 */
export async function syncDocumentItem(
  ctx: Ctx,
  def: FieldDefinition,
  value: FieldValueRow,
  previous: unknown,
): Promise<void> {
  if (def.type !== 'document') return
  const existing = await itemFor(ctx, value.id)
  const state = value.deletedAt ? 'none' : docState(value.value)
  if (state === 'none') {
    if (existing) await softDelete(ctx, existing)
    return
  }
  const title = docTitle(def, value.value)
  if (!existing) {
    const [row] = await db(ctx)
      .insert(checklistItem)
      .values({
        programId: value.programId,
        title,
        fieldValueId: value.id,
        status: state === 'not_needed' ? 'not_needed' : 'todo',
        sortOrder: await nextOrder(ctx, value.programId),
      })
      .returning()
    await logChange(ctx, 'checklist_item', row!.id, 'create', null, row)
    return
  }
  const set: Partial<ChecklistItem> = {}
  if (existing.title !== title) set.title = title
  if (state === 'not_needed' && existing.status !== 'not_needed') set.status = 'not_needed'
  if (state === 'needed' && existing.status === 'not_needed' && docState(previous) === 'not_needed')
    set.status = 'todo'
  if (Object.keys(set).length === 0) return
  const [after] = await db(ctx)
    .update(checklistItem)
    .set(set)
    .where(eq(checklistItem.id, existing.id))
    .returning()
  await logChange(ctx, 'checklist_item', existing.id, 'update', existing, after)
}

/** Inner: drops the items of every value of a deleted document field. */
export async function dropFieldItems(ctx: Ctx, fieldId: string): Promise<void> {
  const rows = await db(ctx)
    .select({ item: checklistItem })
    .from(checklistItem)
    .innerJoin(fieldValue, eq(fieldValue.id, checklistItem.fieldValueId))
    .where(and(eq(fieldValue.fieldId, fieldId), isNull(checklistItem.deletedAt)))
  for (const r of rows) await softDelete(ctx, r.item)
}

/**
 * Creates the items missing for document values written before checklists
 * existed. Idempotent; returns how many items it added.
 */
export async function syncDocumentChecklists(ctx: Ctx): Promise<number> {
  const rows = await db(ctx)
    .select({ value: fieldValue, def: fieldDefinition })
    .from(fieldValue)
    .innerJoin(fieldDefinition, eq(fieldDefinition.id, fieldValue.fieldId))
    .innerJoin(program, eq(program.id, fieldValue.programId))
    .where(
      and(
        eq(fieldDefinition.type, 'document'),
        isNull(fieldDefinition.deletedAt),
        isNull(fieldValue.deletedAt),
        isNull(program.deletedAt),
      ),
    )
  let added = 0
  for (const r of rows) {
    if (docState(r.value.value) === 'none') continue
    const has = await itemFor(ctx, r.value.id)
    if (has) continue
    await write(ctx, () => syncDocumentItem(ctx, r.def, r.value, null))
    added++
  }
  return added
}

// ── Manual items ───────────────────────────────────────────────────────────

async function requireItem(ctx: Ctx, id: string): Promise<ChecklistItem> {
  const [row] = await db(ctx)
    .select()
    .from(checklistItem)
    .where(and(eq(checklistItem.id, id), isNull(checklistItem.deletedAt)))
  if (!row) throw notFound('Checklist item')
  return row
}

export async function createChecklistItem(ctx: Ctx, raw: unknown): Promise<ChecklistItem> {
  const input = ChecklistItemCreate.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, input.programId)
    const [row] = await db(ctx)
      .insert(checklistItem)
      .values({ ...input, sortOrder: await nextOrder(ctx, input.programId) })
      .returning()
    await logChange(ctx, 'checklist_item', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateChecklistItem(ctx: Ctx, raw: unknown): Promise<ChecklistItem> {
  const { id, patch } = ChecklistItemUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireItem(ctx, id)
    if (before.fieldValueId && patch.title !== undefined && patch.title !== before.title) {
      throw new CoreError('This item follows its requirement; rename the requirement instead')
    }
    const [after] = await db(ctx)
      .update(checklistItem)
      .set(patch)
      .where(eq(checklistItem.id, id))
      .returning()
    await logChange(ctx, 'checklist_item', id, 'update', before, after)
    return after!
  })
}

/** Soft delete of a manual item. Requirement items are marked not needed instead. */
export async function deleteChecklistItem(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireItem(ctx, id)
    if (before.fieldValueId) {
      throw new CoreError(
        'This item comes from a document requirement: mark it not needed, or remove the requirement',
      )
    }
    await softDelete(ctx, before)
  })
}
