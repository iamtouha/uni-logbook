import { afterEach, beforeEach, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog } from '../db/schema.ts'
import type { Ctx } from './context.ts'
import {
  createDateEvent,
  deleteDateEvent,
  listProgramDates,
  rescheduleDateEvent,
  updateDateEvent,
} from './events.ts'
import { createProgram } from './programs.ts'

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

it('creates, edits, moves and soft-deletes a date, logging each change', async () => {
  const p = await createProgram(ctx, {
    university: 'Mountain State U',
    programName: 'PhD in Geology',
  })
  const e = await createDateEvent(ctx, {
    programId: p.id,
    kind: 'final_deadline',
    date: '2026-12-01',
    timezone: 'America/Denver',
  })
  let dates = await listProgramDates(ctx, p.id)
  expect(dates.nextDeadline?.id).toBe(e.id)
  expect(dates.events[0]!.start.home).toMatchObject({ date: '2026-12-02', time: '12:59' })
  expect(dates.events[0]!.unverifiedReasons).toEqual([])

  await updateDateEvent(ctx, { id: e.id, patch: { unverified: true } })
  dates = await listProgramDates(ctx, p.id)
  expect(dates.events[0]!.unverifiedReasons).toEqual(['not_verified'])
  const moved = await rescheduleDateEvent(ctx, { id: e.id, edge: 'start', days: 14 })
  expect(moved.date).toBe('2026-12-15')
  await deleteDateEvent(ctx, e.id)

  dates = await listProgramDates(ctx, p.id)
  expect(dates.events).toEqual([])
  const log = await tracker.db
    .select()
    .from(changeLog)
    .where(and(eq(changeLog.entity, 'date_event'), eq(changeLog.entityId, e.id)))
  expect(log.map((l) => l.op)).toEqual(['create', 'update', 'update', 'delete'])
  expect(log.every((l) => l.actor === 'ui')).toBe(true)
  expect((log[2]!.after as { date: string }).date).toBe('2026-12-15')
})
