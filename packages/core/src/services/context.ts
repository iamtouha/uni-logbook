import { AsyncLocalStorage } from 'node:async_hooks'
import type { DatabaseSync } from 'node:sqlite'
import { changeLog } from '../db/schema.ts'
import type { Tracker, TrackerDb } from '../db/open.ts'
import { nowIso, systemClock, type Clock } from '../dates.ts'
import type { Actor, ChangeOp } from '../enums.ts'

/** Who is calling core: every write is attributed in change_log. */
export type Ctx = {
  tracker: Tracker
  actor: Actor
  clientName?: string | null
  sessionId?: string | null
  /** Groups the change_log rows of one action (e.g. one MCP tool call) for undo. */
  batchId?: string | null
  clock?: Clock
}

export function db(ctx: Ctx): TrackerDb {
  return ctx.tracker.db
}

export function now(ctx: Ctx): string {
  return nowIso(ctx.clock ?? systemClock)
}

/** A user-facing failure (bad input, missing record); the message is shown as-is. */
export class CoreError extends Error {
  override name = 'CoreError'
}

export function notFound(what: string): CoreError {
  return new CoreError(`${what} not found`)
}

// One write at a time per connection. Drizzle's sqlite-proxy driver is async,
// so without this two IPC calls could interleave statements inside one
// transaction.
const queues = new WeakMap<DatabaseSync, Promise<void>>()

/**
 * Runs `fn` after every queued write on this connection has finished, and
 * holds later writes until it is done. Used by `write` and by database
 * restore (which closes the connection).
 */
export async function serialize<T>(sqlite: DatabaseSync, fn: () => Promise<T> | T): Promise<T> {
  const previous = queues.get(sqlite) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((r) => (release = r))
  queues.set(
    sqlite,
    previous.then(() => mine),
  )
  await previous
  try {
    return await fn()
  } finally {
    release()
  }
}

/** The connection whose transaction the current async call chain is inside. */
const inTransaction = new AsyncLocalStorage<DatabaseSync>()

/**
 * Runs `fn` in a single IMMEDIATE transaction, serialised with other writes.
 * Re-entrant: a `write` inside another `write` on the same connection joins
 * the outer transaction, so composite actions (e.g. an MCP tool that creates a
 * program and sets its fields) commit or roll back as one.
 */
export async function write<T>(ctx: Ctx, fn: () => Promise<T>): Promise<T> {
  const sqlite = ctx.tracker.sqlite
  if (inTransaction.getStore() === sqlite) return fn()
  return serialize(sqlite, () =>
    inTransaction.run(sqlite, async () => {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const result = await fn()
        sqlite.exec('COMMIT')
        return result
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    }),
  )
}

/** Records one change. Call inside `write` so it commits with the change itself. */
export async function logChange(
  ctx: Ctx,
  entity: string,
  entityId: string,
  op: ChangeOp,
  before: unknown,
  after: unknown,
): Promise<void> {
  await db(ctx)
    .insert(changeLog)
    .values({
      at: now(ctx),
      actor: ctx.actor,
      clientName: ctx.clientName ?? null,
      sessionId: ctx.sessionId ?? null,
      batchId: ctx.batchId ?? null,
      entity,
      entityId,
      op,
      before: before ?? null,
      after: after ?? null,
    })
}
