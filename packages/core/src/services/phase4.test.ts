// Outreach follow-ups, missing letters and the document checklist.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { and, eq, isNull } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog, dateEvent } from '../db/schema.ts'
import type { Ctx } from './context.ts'
import { createDateEvent, dashboard, listCalendarEvents } from './events.ts'
import { defineField, detachField, setFieldValue } from './fields.ts'
import { createLetterRequest, createRecommender, updateLetterRequest } from './letters.ts'
import { createContact, logOutreach, updateOutreach } from './outreach.ts'
import { createProgram, getProgram } from './programs.ts'
import { setSetting } from './settings.ts'

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  // 10:00 on 28 Nov 2026 in Asia/Dhaka (the default home zone).
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

async function followUps(outreachId: string) {
  return tracker.db
    .select()
    .from(dateEvent)
    .where(and(eq(dateEvent.outreachId, outreachId), isNull(dateEvent.deletedAt)))
}

it('creates a follow-up after the follow-up days, moves it with the email and clears it on reply', async () => {
  const p = await createProgram(ctx, { university: 'Northfield U', programName: 'PhD in Optics' })
  const c = await createContact(ctx, { name: 'Dr. Ada Quill' })
  const o = await logOutreach(ctx, { contactId: c.id, programId: p.id, sentAt: '2026-11-20' })

  expect(o.followUpDue).toBe('2026-11-30')
  let events = await followUps(o.id)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    kind: 'follow_up',
    date: '2026-11-30',
    programId: p.id,
    contactId: c.id,
    timezone: 'Asia/Dhaka',
    verified: true,
  })

  // Moving the sent date moves the follow-up with it.
  await updateOutreach(ctx, { id: o.id, patch: { sentAt: '2026-11-10' } })
  events = await followUps(o.id)
  expect(events.map((e) => e.date)).toEqual(['2026-11-20'])

  // Overdue now: on the dashboard and marked in the calendar.
  const d = await dashboard(ctx)
  expect(d.overdueFollowUps.map((x) => x.id)).toEqual([o.id])
  const cal = await listCalendarEvents(ctx)
  expect(cal.warnings).toContainEqual(
    expect.objectContaining({ eventId: events[0]!.id, kind: 'overdue_follow_up' }),
  )

  // A reply clears it and sets the reply date.
  const replied = await updateOutreach(ctx, { id: o.id, patch: { replyStatus: 'positive' } })
  expect(replied.repliedAt).toBe('2026-11-28')
  expect(await followUps(o.id)).toEqual([])
  expect((await dashboard(ctx)).overdueFollowUps).toEqual([])

  // Every step is in the change log, attributed to the UI.
  const log = await tracker.db.select().from(changeLog).where(eq(changeLog.entity, 'outreach'))
  expect(log.map((l) => l.op)).toEqual(['create', 'update', 'update'])
  expect(log.every((l) => l.actor === 'ui')).toBe(true)
  const eventLog = await tracker.db
    .select()
    .from(changeLog)
    .where(and(eq(changeLog.entity, 'date_event'), eq(changeLog.entityId, events[0]!.id)))
  expect(eventLog.map((l) => l.op)).toEqual(['create', 'update', 'delete'])
})

it('uses the follow-up-days setting', async () => {
  await setSetting(ctx, 'follow_up_days', 5)
  const c = await createContact(ctx, { name: 'Prof. Lin Oduya' })
  const o = await logOutreach(ctx, { contactId: c.id, sentAt: '2026-11-27' })
  expect(o.followUpDue).toBe('2026-12-02')
  expect((await followUps(o.id))[0]?.programId).toBeNull()
})

it('warns about missing letters within 14 days of the earliest deadline', async () => {
  const p = await createProgram(ctx, { university: 'Lakeview U', programName: 'MSc Data' })
  const lor = await defineField(ctx, { key: 'lor_count', label: 'Letters', type: 'count' })
  await setFieldValue(ctx, { programId: p.id, fieldId: lor.id, value: 2 })
  const deadline = await createDateEvent(ctx, {
    programId: p.id,
    kind: 'final_deadline',
    date: '2026-12-15',
    timezone: 'America/New_York',
  })
  const r1 = await createRecommender(ctx, { name: 'Dr. Mira Sol' })
  const r2 = await createRecommender(ctx, { name: 'Prof. Teo Varga' })
  const a = await createLetterRequest(ctx, {
    recommenderId: r1.id,
    programId: p.id,
    status: 'submitted',
  })
  const b = await createLetterRequest(ctx, {
    recommenderId: r2.id,
    programId: p.id,
    status: 'invited',
    reminderDue: '2026-12-05',
  })

  // 1 of 2 in, deadline 17 days away: not yet a warning.
  expect((await dashboard(ctx)).missingLetters).toEqual([])

  // Deadline moves to 10 days away: warning, on the dashboard and in the calendar.
  await tracker.db
    .update(dateEvent)
    .set({ date: '2026-12-08' })
    .where(eq(dateEvent.id, deadline.id))
  const d = await dashboard(ctx)
  expect(d.missingLetters).toMatchObject([
    { id: p.id, required: 2, received: 1, deadline: { eventId: deadline.id } },
  ])
  const cal = await listCalendarEvents(ctx)
  expect(cal.warnings).toContainEqual(
    expect.objectContaining({ eventId: deadline.id, kind: 'missing_letters' }),
  )

  // The pending letter has a reminder date event until it is in.
  const reminder = () =>
    tracker.db
      .select()
      .from(dateEvent)
      .where(and(eq(dateEvent.letterRequestId, b.id), isNull(dateEvent.deletedAt)))
  expect((await reminder()).map((e) => e.date)).toEqual(['2026-12-05'])
  await updateLetterRequest(ctx, { id: b.id, patch: { reminderDue: '2026-12-03' } })
  expect((await reminder()).map((e) => e.date)).toEqual(['2026-12-03'])
  await updateLetterRequest(ctx, { id: b.id, patch: { status: 'confirmed' } })
  expect(await reminder()).toEqual([])
  expect((await dashboard(ctx)).missingLetters).toEqual([])
  expect(a.status).toBe('submitted')
})

it('keeps a checklist item in step with a document requirement', async () => {
  const p = await createProgram(ctx, { university: 'Hillcrest U', programName: 'MA Design' })
  const sop = await defineField(ctx, { key: 'sop', label: 'Statement', type: 'document' })
  const items = async () => (await getProgram(ctx, p.id)).checklist

  await setFieldValue(ctx, {
    programId: p.id,
    fieldId: sop.id,
    value: { requirement: 'required', details: '2 pages' },
  })
  let list = await items()
  expect(list).toMatchObject([{ title: 'Statement (2 pages)', status: 'todo' }])
  expect(list[0]!.fieldValueId).not.toBeNull()

  await setFieldValue(ctx, {
    programId: p.id,
    fieldId: sop.id,
    value: { requirement: 'not_required' },
  })
  list = await items()
  expect(list).toMatchObject([{ title: 'Statement', status: 'not_needed' }])

  await setFieldValue(ctx, { programId: p.id, fieldId: sop.id, value: { requirement: 'optional' } })
  expect((await items())[0]!.status).toBe('todo')

  await detachField(ctx, { programId: p.id, fieldId: sop.id })
  expect(await items()).toEqual([])
})
