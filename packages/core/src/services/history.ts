// Change log reading and undo. Every write records a change_log row with the
// full row before and after; undo puts each row back the way it was, newest
// change first, and is itself logged (so it shows in History and can be
// reasoned about later).
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import * as schema from '../db/schema.ts'
import { changeLog } from '../db/schema.ts'
import type { ChangeLogRow, ChangeView, Page, PageQuery, UndoResult } from '../shared/model.ts'
import { CoreError, db, logChange, now, write, type Ctx } from './context.ts'

/** change_log.entity → table. Entities missing here (e.g. a database restore) cannot be undone. */
const TABLES: Record<string, SQLiteTable> = {
  program: schema.program,
  ranking: schema.ranking,
  contact: schema.contact,
  program_contact: schema.programContact,
  outreach: schema.outreach,
  recommender: schema.recommender,
  letter_request: schema.letterRequest,
  expense: schema.expense,
  field_definition: schema.fieldDefinition,
  field_value: schema.fieldValue,
  checklist_item: schema.checklistItem,
  requirement_template: schema.requirementTemplate,
  program_template: schema.programTemplate,
  date_event: schema.dateEvent,
  my_profile: schema.myProfile,
  saved_view: schema.savedView,
  cv: schema.cv,
  cv_section: schema.cvSection,
  cv_entry: schema.cvEntry,
  file: schema.file,
  file_link: schema.fileLink,
}

type Row = Record<string, unknown> & { id: string; updatedAt?: string; deletedAt?: string | null }

/** Words for one change, e.g. "Created date “Final deadline”". */
export function describeChange(
  c: Pick<ChangeLogRow, 'entity' | 'op' | 'before' | 'after'>,
): string {
  const verb = {
    create: 'Created',
    update: 'Updated',
    delete: 'Deleted',
    purge: 'Removed for good',
  }[c.op]
  const row = (c.after ?? c.before ?? {}) as Record<string, unknown>
  const name = [
    row.programName,
    row.name,
    row.title,
    row.label,
    row.subject,
    row.key,
    row.kind,
  ].find((v) => typeof v === 'string' && v.trim())
  const what = c.entity.replaceAll('_', ' ')
  // A date event without a label is named by its kind (final_deadline → final deadline).
  const shown = name === row.kind ? String(name).replaceAll('_', ' ') : String(name)
  return name ? `${verb} ${what} “${shown}”` : `${verb} ${what}`
}

function view(c: ChangeLogRow): ChangeView {
  return {
    ...c,
    description: describeChange(c),
    undoable: !c.undoneAt && !c.purgedAt && c.op !== 'purge' && c.entity in TABLES,
  }
}

/** Changes to a program and to rows that belong to it (values, dates, letters…), newest first. */
export async function programHistory(
  ctx: Ctx,
  programId: string,
  { limit = 50, offset = 0 }: PageQuery = {},
): Promise<Page<ChangeView>> {
  const where = or(
    and(eq(changeLog.entity, 'program'), eq(changeLog.entityId, programId)),
    sql`json_extract(${changeLog.after}, '$.programId') = ${programId}`,
    sql`json_extract(${changeLog.before}, '$.programId') = ${programId}`,
  )
  const [count] = await db(ctx)
    .select({ n: sql<number>`count(*)` })
    .from(changeLog)
    .where(where)
  const rows = await db(ctx)
    .select()
    .from(changeLog)
    .where(where)
    .orderBy(desc(sql`change_log.rowid`))
    .limit(limit)
    .offset(offset)
  return { items: rows.map(view), total: Number(count?.n ?? 0) }
}

export async function changesInBatch(ctx: Ctx, batchId: string): Promise<ChangeView[]> {
  const rows = await db(ctx)
    .select()
    .from(changeLog)
    .where(eq(changeLog.batchId, batchId))
    .orderBy(desc(sql`change_log.rowid`))
  return rows.map(view)
}

/** Every table here has an `id` column (see base() in the schema). */
function idColumn(table: SQLiteTable) {
  return (table as unknown as { id: Parameters<typeof eq>[0] }).id
}

async function currentRow(ctx: Ctx, table: SQLiteTable, id: string): Promise<Row | undefined> {
  const [row] = await db(ctx)
    .select()
    .from(table)
    .where(eq(idColumn(table), id))
  return row as Row | undefined
}

/** Puts one changed row back to its `before` state. Call inside `write`. */
async function revert(ctx: Ctx, c: ChangeLogRow): Promise<void> {
  if (c.purgedAt || c.op === 'purge') {
    throw new CoreError(`${describeChange(c)} can’t be undone: it was permanently deleted.`)
  }
  const table = TABLES[c.entity]
  if (!table) throw new CoreError(`A ${c.entity.replaceAll('_', ' ')} change cannot be undone`)
  const idCol = idColumn(table)
  const before = c.before as Row | null
  const after = c.after as Row | null
  const current = await currentRow(ctx, table, c.entityId)

  // Refuse when someone changed the row after this change: undoing would
  // silently throw their edit away.
  const expected = after?.updatedAt ?? null
  const changedSince = after
    ? !current || current.updatedAt !== expected
    : current !== undefined && !current.deletedAt
  if (changedSince) {
    throw new CoreError(
      `${describeChange(c)} can’t be undone: it was changed again later. Undo the later change first, or edit it by hand.`,
    )
  }

  if (!before) {
    // Undo a create: soft delete.
    if (!current || current.deletedAt) return
    const stamp = now(ctx)
    const [gone] = await db(ctx)
      .update(table)
      .set({ deletedAt: stamp, updatedAt: stamp })
      .where(eq(idCol, c.entityId))
      .returning()
    await logChange(ctx, c.entity, c.entityId, 'delete', current, gone)
    return
  }
  const restored = current
    ? ((await db(ctx).update(table).set(before).where(eq(idCol, c.entityId)).returning())[0] as Row)
    : ((await db(ctx).insert(table).values(before).returning())[0] as Row)
  const op = current && !current.deletedAt ? 'update' : 'create'
  await logChange(ctx, c.entity, c.entityId, op, current ?? null, restored)
}

export type UndoTarget =
  { batchId: string } | { sessionId: string; since?: string | undefined } | { changeId: string }

/**
 * Undoes a whole batch (one MCP tool call or one approved change), every MCP
 * change of a session, or a single change. All or nothing.
 */
export async function undoChanges(ctx: Ctx, target: UndoTarget): Promise<UndoResult> {
  const where =
    'batchId' in target
      ? eq(changeLog.batchId, target.batchId)
      : 'sessionId' in target
        ? and(
            eq(changeLog.sessionId, target.sessionId),
            eq(changeLog.actor, 'mcp'),
            target.since === undefined ? undefined : gte(changeLog.at, target.since),
          )
        : eq(changeLog.id, target.changeId)
  const undo: Ctx = { ...ctx, batchId: ctx.batchId ?? crypto.randomUUID() }
  return write(undo, async () => {
    const rows = await db(undo)
      .select()
      .from(changeLog)
      .where(and(where, isNull(changeLog.undoneAt)))
      .orderBy(desc(sql`change_log.rowid`))
    if (rows.length === 0) throw new CoreError('Nothing left to undo')
    for (const c of rows) await revert(undo, c)
    await db(undo)
      .update(changeLog)
      .set({ undoneAt: now(undo) })
      .where(
        inArray(
          changeLog.id,
          rows.map((r) => r.id),
        ),
      )
    return { undone: rows.length }
  })
}
