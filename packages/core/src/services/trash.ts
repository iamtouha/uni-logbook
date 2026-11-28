// Recently Deleted: soft-deleted rows stay restorable for `trash_days` days;
// the app's startup cleanup then removes them for good. A removed row takes
// the rows that cannot live without it (its dates, links, entries…) along,
// and its change_log rows lose their content and can no longer be undone.
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { changeLog, TABLE_NAMES } from '../db/schema.ts'
import { daysBetweenDates, isoDaysAgo, todayIn } from '../dates.ts'
import type { PurgeResult, TrashItem, TrashList } from '../shared/model.ts'
import { TRASH_DAYS_SETTING, TrashDays, TrashRef } from '../shared/schemas.ts'
import { CoreError, db, logChange, now, write, type Ctx } from './context.ts'
import { getSetting, homeTimezone, putSetting } from './settings.ts'

/** Rows of these tables are never purged (bookkeeping, not user data). */
const KEEP = new Set(['setting', 'my_profile', 'change_log', 'pending_change'])

/**
 * Nullable references that survive their target being removed: the email log
 * stays with the contact, an expense stays spent, an exported PDF stays a file.
 * Every other reference to a removed row removes the referring row too.
 */
const SET_NULL = new Set(['outreach.program_id', 'expense.program_id', 'file.cv_id'])

type Shown = {
  type: string
  /** SQL for the name and the detail line, over the table aliased `t`. */
  name: string
  detail?: string
  /** Leaves out rows that are deleted as a side effect of something else. */
  where?: string
}

/** What Recently Deleted lists, per table. */
const SHOWN: Record<string, Shown> = {
  program: { type: 'Program', name: `t.university || ' · ' || t.program_name` },
  contact: { type: 'Contact', name: 't.name', detail: 't.lab_name' },
  outreach: {
    type: 'Email',
    name: `coalesce(t.subject, 'Email')`,
    detail: `(SELECT name FROM contact c WHERE c.id = t.contact_id)`,
  },
  recommender: { type: 'Recommender', name: 't.name', detail: 't.relation' },
  letter_request: {
    type: 'Letter request',
    name: `(SELECT name FROM recommender r WHERE r.id = t.recommender_id)`,
    detail: `(SELECT university || ' · ' || program_name FROM program p WHERE p.id = t.program_id)`,
  },
  expense: {
    type: 'Expense',
    name: 't.label',
    detail: `t.currency || ' ' || t.amount`,
  },
  field_definition: { type: 'Field', name: 't.label', detail: 't."group"' },
  requirement_template: { type: 'Template', name: 't.name' },
  date_event: {
    type: 'Date',
    name: `coalesce(t.label, replace(t.kind, '_', ' '))`,
    detail: `(SELECT university || ' · ' || program_name FROM program p WHERE p.id = t.program_id)`,
    where: 't.outreach_id IS NULL AND t.letter_request_id IS NULL AND t.expense_id IS NULL',
  },
  checklist_item: {
    type: 'Checklist item',
    name: 't.title',
    detail: `(SELECT university || ' · ' || program_name FROM program p WHERE p.id = t.program_id)`,
    where: 't.field_value_id IS NULL',
  },
  saved_view: { type: 'Saved view', name: 't.name' },
  cv: {
    type: 'CV',
    name: 't.name',
    detail: `(SELECT university || ' · ' || program_name FROM program p WHERE p.id = t.program_id)`,
  },
  cv_section: {
    type: 'CV section',
    name: 't.title',
    detail: `(SELECT name FROM cv WHERE cv.id = t.cv_id)`,
  },
  cv_entry: {
    type: 'CV entry',
    name: 't.title',
    detail: `(SELECT title FROM cv_section s WHERE s.id = t.section_id)`,
  },
  file: { type: 'File', name: 't.name', detail: 't.kind' },
}

export async function trashDays(ctx: Ctx): Promise<number> {
  const v = TrashDays.safeParse(await getSetting(ctx, TRASH_DAYS_SETTING))
  return v.success ? v.data : 30
}

export async function setTrashDays(ctx: Ctx, raw: unknown): Promise<void> {
  const days = TrashDays.parse(raw)
  await write(ctx, () => putSetting(ctx, TRASH_DAYS_SETTING, days))
}

export async function listTrash(ctx: Ctx): Promise<TrashList> {
  const days = await trashDays(ctx)
  const zone = await homeTimezone(ctx)
  const today = todayIn(zone, ctx.clock)
  const items: TrashItem[] = []
  for (const [entity, s] of Object.entries(SHOWN)) {
    const rows = ctx.tracker.sqlite
      .prepare(
        `SELECT t.id AS id, ${s.name} AS name, ${s.detail ?? 'NULL'} AS detail, t.deleted_at AS deletedAt
         FROM ${entity} t WHERE t.deleted_at IS NOT NULL${s.where ? ` AND ${s.where}` : ''}`,
      )
      .all() as { id: string; name: string | null; detail: string | null; deletedAt: string }[]
    for (const r of rows) {
      const [by] = await db(ctx)
        .select({ actor: changeLog.actor, clientName: changeLog.clientName })
        .from(changeLog)
        .where(
          and(
            eq(changeLog.entity, entity),
            eq(changeLog.entityId, r.id),
            eq(changeLog.op, 'delete'),
            isNull(changeLog.undoneAt),
          ),
        )
        .orderBy(desc(sql`change_log.rowid`))
        .limit(1)
      const deletedOn = todayIn(zone, () => new Date(r.deletedAt))
      const age = daysBetweenDates(deletedOn, today)
      items.push({
        entity,
        id: r.id,
        type: s.type,
        name: r.name?.trim() || s.type,
        detail: r.detail?.trim() || null,
        deletedAt: r.deletedAt,
        deletedBy: by ?? null,
        daysLeft: Math.max(0, days - age),
      })
    }
  }
  items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  return { days, items }
}

function assertTable(entity: string): void {
  if (!(TABLE_NAMES as readonly string[]).includes(entity) || KEEP.has(entity)) {
    throw new CoreError(`Nothing of type “${entity}” can be restored`)
  }
}

type RawRow = Record<string, unknown> & { id: string; deleted_at: string | null }

/** Row as Drizzle returns it (camelCase), for change_log. */
function camel(row: RawRow): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
      v,
    ]),
  )
}

/**
 * Brings back a deleted item, and everything deleted in the same action (a
 * section's entries, a file's links, a master CV's program CVs…).
 */
export async function restoreItem(ctx: Ctx, raw: unknown): Promise<{ restored: number }> {
  const ref = TrashRef.parse(raw)
  assertTable(ref.entity)
  return write(ctx, async () => {
    const sqlite = ctx.tracker.sqlite
    const row = sqlite.prepare(`SELECT * FROM ${ref.entity} WHERE id = ?`).get(ref.id) as
      RawRow | undefined
    if (!row?.deleted_at) throw new CoreError('That item is not in Recently Deleted')
    const targets: { entity: string; id: string }[] = [ref]
    for (const t of deletedAlongside(ctx, ref)) {
      if (!targets.some((x) => x.entity === t.entity && x.id === t.id)) targets.push(t)
    }
    let restored = 0
    const stamp = now(ctx)
    for (const t of targets) {
      if (KEEP.has(t.entity) || !(TABLE_NAMES as readonly string[]).includes(t.entity)) continue
      const before = sqlite.prepare(`SELECT * FROM ${t.entity} WHERE id = ?`).get(t.id) as
        RawRow | undefined
      if (!before?.deleted_at) continue
      try {
        sqlite
          .prepare(`UPDATE ${t.entity} SET deleted_at = NULL, updated_at = ? WHERE id = ?`)
          .run(stamp, t.id)
      } catch (err) {
        if (String(err).includes('UNIQUE')) {
          throw new CoreError(
            'It can’t be restored: something with the same name or link exists again. Rename or delete that first.',
          )
        }
        throw err
      }
      const after = sqlite.prepare(`SELECT * FROM ${t.entity} WHERE id = ?`).get(t.id) as RawRow
      await logChange(ctx, t.entity, t.id, 'update', camel(before), camel(after))
      restored++
    }
    return { restored }
  })
}

/**
 * Rows deleted by the same action as `ref`: the same change_log batch, or,
 * for writes made without one, the same moment and actor.
 */
function deletedAlongside(ctx: Ctx, ref: { entity: string; id: string }) {
  const sqlite = ctx.tracker.sqlite
  const del = sqlite
    .prepare(
      `SELECT batch_id AS b, at, actor FROM change_log
       WHERE entity = ? AND entity_id = ? AND op = 'delete' ORDER BY rowid DESC LIMIT 1`,
    )
    .get(ref.entity, ref.id) as { b: string | null; at: string; actor: string } | undefined
  if (!del) return []
  const rows = del.b
    ? sqlite
        .prepare(
          `SELECT entity, entity_id AS id FROM change_log WHERE batch_id = ? AND op = 'delete'`,
        )
        .all(del.b)
    : sqlite
        .prepare(
          `SELECT entity, entity_id AS id FROM change_log
           WHERE batch_id IS NULL AND at = ? AND actor = ? AND op = 'delete'`,
        )
        .all(del.at, del.actor)
  return rows as { entity: string; id: string }[]
}

type Fk = { child: string; column: string; parent: string }

function foreignKeys(ctx: Ctx): Fk[] {
  const out: Fk[] = []
  for (const child of TABLE_NAMES) {
    const rows = ctx.tracker.sqlite.prepare(`PRAGMA foreign_key_list(${child})`).all() as {
      table: string
      from: string
    }[]
    for (const r of rows) out.push({ child, column: r.from, parent: r.table })
  }
  return out
}

/**
 * Removes for good: every row deleted before `olderThan` (the startup
 * cleanup), or one item from Recently Deleted (`only`). Rows that depend on a
 * removed row go too, except the references in SET_NULL, which are cleared.
 */
export async function purgeDeleted(
  ctx: Ctx,
  opts: { olderThan?: string; only?: { entity: string; id: string } },
): Promise<PurgeResult> {
  if (!opts.olderThan && !opts.only) throw new CoreError('Say what to remove')
  if (opts.only) assertTable(opts.only.entity)
  return write(ctx, async () => {
    const sqlite = ctx.tracker.sqlite
    const ids = new Map<string, Set<string>>()
    const queue: [string, string[]][] = []
    const add = (table: string, list: string[]) => {
      const set = ids.get(table) ?? new Set()
      const fresh = list.filter((id) => !set.has(id))
      if (fresh.length === 0) return
      fresh.forEach((id) => set.add(id))
      ids.set(table, set)
      queue.push([table, fresh])
    }
    if (opts.only) {
      const row = sqlite
        .prepare(`SELECT id FROM ${opts.only.entity} WHERE id = ? AND deleted_at IS NOT NULL`)
        .get(opts.only.id)
      if (!row) throw new CoreError('That item is not in Recently Deleted')
      add(opts.only.entity, [opts.only.id])
      // Rows deleted in the same action go with it.
      for (const t of deletedAlongside(ctx, opts.only)) {
        if (KEEP.has(t.entity) || !(TABLE_NAMES as readonly string[]).includes(t.entity)) continue
        const still = sqlite
          .prepare(`SELECT 1 FROM ${t.entity} WHERE id = ? AND deleted_at IS NOT NULL`)
          .get(t.id)
        if (still) add(t.entity, [t.id])
      }
    } else {
      for (const t of TABLE_NAMES) {
        if (KEEP.has(t)) continue
        const rows = sqlite
          .prepare(`SELECT id FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < ?`)
          .all(opts.olderThan!) as { id: string }[]
        add(
          t,
          rows.map((r) => r.id),
        )
      }
    }

    const fks = foreignKeys(ctx)
    const nulls: { table: string; column: string; ids: string[] }[] = []
    while (queue.length) {
      const [parent, list] = queue.shift()!
      const json = JSON.stringify(list)
      for (const fk of fks.filter((f) => f.parent === parent)) {
        const children = (
          sqlite
            .prepare(
              `SELECT id FROM ${fk.child} WHERE ${fk.column} IN (SELECT value FROM json_each(?))`,
            )
            .all(json) as { id: string }[]
        ).map((r) => r.id)
        if (children.length === 0) continue
        if (SET_NULL.has(`${fk.child}.${fk.column}`)) {
          nulls.push({ table: fk.child, column: fk.column, ids: children })
        } else {
          add(fk.child, children)
        }
      }
    }

    const stamp = now(ctx)
    sqlite.exec('PRAGMA defer_foreign_keys = ON')
    // Clear surviving references first (rows being removed anyway are skipped).
    for (const n of nulls) {
      const gone = ids.get(n.table)
      for (const id of n.ids.filter((x) => !gone?.has(x))) {
        const before = sqlite.prepare(`SELECT * FROM ${n.table} WHERE id = ?`).get(id) as RawRow
        sqlite
          .prepare(`UPDATE ${n.table} SET ${n.column} = NULL, updated_at = ? WHERE id = ?`)
          .run(stamp, id)
        const after = sqlite.prepare(`SELECT * FROM ${n.table} WHERE id = ?`).get(id) as RawRow
        await logChange(ctx, n.table, id, 'update', camel(before), camel(after))
      }
    }
    const removed: Record<string, number> = {}
    let total = 0
    for (const [table, set] of ids) {
      const json = JSON.stringify([...set])
      sqlite.prepare(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).run(json)
      sqlite
        .prepare(
          `UPDATE change_log SET purged_at = ?, before = NULL, after = NULL
           WHERE entity = ? AND entity_id IN (SELECT value FROM json_each(?))`,
        )
        .run(stamp, table, json)
      removed[table] = set.size
      total += set.size
    }
    if (total > 0) {
      await logChange(ctx, 'trash', crypto.randomUUID(), 'purge', null, { removed, total })
    }
    return { removed, total }
  })
}

/** The startup cleanup: removes what has been in Recently Deleted for `trash_days` days. */
export async function runTrashCleanup(ctx: Ctx): Promise<PurgeResult> {
  const days = await trashDays(ctx)
  return purgeDeleted(ctx, { olderThan: isoDaysAgo(days, ctx.clock) })
}

/** Empties Recently Deleted now ("Empty Now…"). */
export async function emptyTrash(ctx: Ctx): Promise<PurgeResult> {
  return purgeDeleted(ctx, { olderThan: isoDaysAgo(-1, ctx.clock) })
}
