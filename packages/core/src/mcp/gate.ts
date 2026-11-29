// MCP write access. The `mcp_write_mode` setting decides what a write tool
// call does: `off` refuses it, `ask` (default) queues it in pending_change for
// approval in the app, `on` runs it at once. Every request, run or queued, is
// a pending_change row; its id is the change_log batch id of the changes it
// made, so the app can show and undo each MCP call as one unit.
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { Tracker } from '../db/open.ts'
import { changeLog, pendingChange } from '../db/schema.ts'
import { MCP_WRITE_MODES, type McpWriteMode, type PendingStatus } from '../enums.ts'
import { CoreError, db, now, write, type Ctx } from '../services/context.ts'
import { undoChanges } from '../services/history.ts'
import type {
  ApproveResult,
  McpActivity,
  McpStatus,
  Page,
  PageQuery,
  PendingChange,
  UndoResult,
} from '../shared/model.ts'
import { getSetting, setSetting } from '../services/settings.ts'
import { writeOp } from './writes.ts'

export const WRITE_MODE_KEY = 'mcp_write_mode'

/** Who is calling over MCP: one server process = one session. */
export type McpSession = { sessionId: string; clientName: string | null }

export async function getWriteMode(ctx: Ctx): Promise<McpWriteMode> {
  const v = await getSetting<string>(ctx, WRITE_MODE_KEY)
  return (MCP_WRITE_MODES as readonly string[]).includes(v ?? '') ? (v as McpWriteMode) : 'ask'
}

export async function setWriteMode(ctx: Ctx, mode: McpWriteMode): Promise<McpWriteMode> {
  if (!MCP_WRITE_MODES.includes(mode)) throw new CoreError('Unknown write mode')
  await setSetting(ctx, WRITE_MODE_KEY, mode)
  return mode
}

function mcpCtx(tracker: Tracker, s: McpSession, batchId: string, base?: Ctx): Ctx {
  return {
    tracker,
    actor: 'mcp',
    clientName: s.clientName,
    sessionId: s.sessionId,
    batchId,
    ...(base?.clock ? { clock: base.clock } : {}),
  }
}

export type WriteOutcome =
  | { status: 'preview'; summary: string; result: unknown }
  | { status: 'applied'; id: string; summary: string; result: unknown }
  | { status: 'pending'; id: string; summary: string }

/**
 * Runs or queues one MCP write tool call. Input is validated (and the
 * summary built) before anything is queued, so bad calls fail right away.
 * `ctx` is the MCP caller (actor mcp, its session); it supplies the tracker and clock.
 */
export async function requestWrite(ctx: Ctx, tool: string, raw: unknown): Promise<WriteOutcome> {
  const o = writeOp(tool)
  const input = o.input.parse(raw ?? {})
  const summary = await o.summary(ctx, input)
  if (o.isWrite && !o.isWrite(input)) {
    return { status: 'preview', summary, result: await o.preview!(ctx, input) }
  }

  const mode = await getWriteMode(ctx)
  if (mode === 'off') {
    throw new CoreError(
      'Write access is off. The user can allow it in Uni Logbook → MCP (write access “Ask” or “On”).',
    )
  }
  const session: McpSession = {
    sessionId: ctx.sessionId ?? 'unknown',
    clientName: ctx.clientName ?? null,
  }
  const id = crypto.randomUUID()
  const at = now(ctx)
  const row = {
    id,
    requestedAt: at,
    clientName: session.clientName,
    sessionId: session.sessionId,
    tool,
    input,
    summary,
  }
  if (mode === 'ask') {
    await write(ctx, () => db(ctx).insert(pendingChange).values(row))
    return { status: 'pending', id, summary }
  }
  const run = mcpCtx(ctx.tracker, session, id, ctx)
  const result = await write(run, async () => {
    const result = await o.run(run, input)
    await db(run)
      .insert(pendingChange)
      .values({ ...row, status: 'applied', decidedAt: at, result: result ?? null })
    return result
  })
  return { status: 'applied', id, summary, result }
}

export async function getPendingChange(ctx: Ctx, id: string): Promise<PendingChange> {
  const [row] = await db(ctx).select().from(pendingChange).where(eq(pendingChange.id, id))
  if (!row) throw new CoreError('No such MCP change')
  return row
}

export async function listPendingChanges(ctx: Ctx): Promise<PendingChange[]> {
  return db(ctx)
    .select()
    .from(pendingChange)
    .where(and(eq(pendingChange.status, 'pending'), isNull(pendingChange.deletedAt)))
    .orderBy(asc(pendingChange.requestedAt), asc(sql`pending_change.rowid`))
}

/**
 * Approves a queued change: runs it now, attributed to the MCP client that
 * asked for it. Input is validated again, since data may have changed while
 * it waited. A failure marks the row failed instead of throwing.
 */
export async function approvePendingChange(ctx: Ctx, id: string): Promise<ApproveResult> {
  const row = await getPendingChange(ctx, id)
  if (row.status !== 'pending') throw new CoreError(`That change was already ${row.status}`)
  const session = { sessionId: row.sessionId ?? 'unknown', clientName: row.clientName }
  const run = mcpCtx(ctx.tracker, session, row.id, ctx)
  try {
    const o = writeOp(row.tool)
    const result = await write(run, async () => {
      const result = await o.run(run, o.input.parse(row.input))
      await db(run)
        .update(pendingChange)
        .set({ status: 'applied', decidedAt: now(ctx), result: result ?? null })
        .where(eq(pendingChange.id, id))
      return result
    })
    return { status: 'applied', id, result }
  } catch (err) {
    const error = errorText(err)
    await write(ctx, () =>
      db(ctx)
        .update(pendingChange)
        .set({ status: 'failed', decidedAt: now(ctx), error })
        .where(eq(pendingChange.id, id)),
    )
    return { status: 'failed', id, error }
  }
}

export async function rejectPendingChange(ctx: Ctx, id: string): Promise<void> {
  const row = await getPendingChange(ctx, id)
  if (row.status !== 'pending') throw new CoreError(`That change was already ${row.status}`)
  await write(ctx, () =>
    db(ctx)
      .update(pendingChange)
      .set({ status: 'rejected', decidedAt: now(ctx) })
      .where(eq(pendingChange.id, id)),
  )
}

/** Approves every pending change, oldest first; failures don't stop the rest. */
export async function approveAllPending(ctx: Ctx): Promise<ApproveResult[]> {
  const out: ApproveResult[] = []
  for (const p of await listPendingChanges(ctx)) out.push(await approvePendingChange(ctx, p.id))
  return out
}

/** Recent MCP calls (applied, rejected, failed), newest first. */
export async function mcpActivity(
  ctx: Ctx,
  { limit = 20, offset = 0, since }: PageQuery & { since?: string } = {},
): Promise<Page<McpActivity>> {
  const where = and(isNull(pendingChange.deletedAt), ne(pendingChange.status, 'pending'))
  const [count] = await db(ctx)
    .select({ n: sql<number>`count(*)` })
    .from(pendingChange)
    .where(where)
  const rows = await db(ctx)
    .select()
    .from(pendingChange)
    .where(where)
    .orderBy(desc(pendingChange.requestedAt), desc(sql`pending_change.rowid`))
    .limit(limit)
    .offset(offset)
  const ids = rows.map((r) => r.id)
  const counts = ids.length
    ? await db(ctx)
        .select({
          batchId: changeLog.batchId,
          changes: sql<number>`count(*)`,
          live: sql<number>`sum(CASE WHEN ${changeLog.undoneAt} IS NULL THEN 1 ELSE 0 END)`,
        })
        .from(changeLog)
        .where(inArray(changeLog.batchId, ids))
        .groupBy(changeLog.batchId)
    : []
  const by = new Map(counts.map((c) => [c.batchId, c]))
  const items = rows.map((r) => {
    const live = Number(by.get(r.id)?.live ?? 0)
    return {
      ...r,
      changes: Number(by.get(r.id)?.changes ?? 0),
      live,
      undoable: live > 0 && inSession(r.decidedAt, since),
    }
  })
  return { items, total: Number(count?.n ?? 0) }
}

function inSession(at: string | null, since: string | undefined): boolean {
  return since === undefined || (at !== null && at >= since)
}

/** Undo one MCP call (by its pending_change id) or everything one MCP session did. */
export async function undoMcp(
  ctx: Ctx,
  target: { id: string } | { sessionId: string },
  since?: string,
): Promise<UndoResult> {
  if ('sessionId' in target) return undoChanges(ctx, { sessionId: target.sessionId, since })
  if (since !== undefined) {
    const row = await getPendingChange(ctx, target.id)
    if (!inSession(row.decidedAt, since)) {
      throw new CoreError('Only MCP changes made since the app was opened can be undone here.')
    }
  }
  return undoChanges(ctx, { batchId: target.id })
}

export async function mcpStatus(ctx: Ctx): Promise<McpStatus> {
  const [row] = await db(ctx)
    .select({ n: sql<number>`count(*)` })
    .from(pendingChange)
    .where(and(eq(pendingChange.status, 'pending' satisfies PendingStatus)))
  return { mode: await getWriteMode(ctx), pending: Number(row?.n ?? 0) }
}

function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'issues' in err) {
    const issue = (err as { issues: { path: PropertyKey[]; message: string }[] }).issues[0]
    if (issue) return `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`
  }
  return err instanceof Error ? err.message : String(err)
}
