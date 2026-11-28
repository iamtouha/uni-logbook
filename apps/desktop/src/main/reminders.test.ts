import { expect, it } from 'vitest'
import {
  createDateEvent,
  createExpense,
  createProgram,
  digest,
  digestSummaryLine,
  openTracker,
  reminderSource,
  type Ctx,
} from '@uni/core'
import { createReminderScheduler } from './reminders.ts'

it('fires a reminder once when the fake clock passes it', async () => {
  let now = new Date('2026-11-23T02:00:00Z') // 08:00 in Dhaka
  const tracker = openTracker(':memory:')
  const ctx: Ctx = { tracker, actor: 'ui', clock: () => now }
  const p = await createProgram(ctx, { university: 'Mountain State U', programName: 'PhD' })
  // Dec 1 23:59 Denver = Dec 2 12:59 Dhaka; the 7-day reminder is Nov 25 09:00 Dhaka.
  await createDateEvent(ctx, {
    programId: p.id,
    kind: 'final_deadline',
    date: '2026-12-01',
    timezone: 'America/Denver',
    remindDaysBefore: [7],
  })

  const sent: string[] = []
  let saved: string[] = []
  const scheduler = createReminderScheduler({
    clock: () => now,
    load: async () => ({ enabled: true, ...(await reminderSource(ctx)) }),
    notify: (due) => sent.push(...due.map((d) => `${d.event.kind}:${d.daysBefore}`)),
    store: { load: () => [], save: (keys) => (saved = keys) },
  })

  expect(await scheduler.tick()).toEqual([])
  now = new Date('2026-11-25T03:01:00Z') // 09:01 Dhaka
  await scheduler.tick()
  now = new Date('2026-11-25T04:00:00Z')
  await scheduler.tick()

  expect(sent).toEqual(['final_deadline:7'])
  expect(saved).toHaveLength(1)
  tracker.close()
})

it('sends the morning digest once a day after 09:00 home time', async () => {
  let now = new Date('2026-11-28T02:00:00Z') // 08:00 in Dhaka
  const tracker = openTracker(':memory:')
  const ctx: Ctx = { tracker, actor: 'ui', clock: () => now }
  await createExpense(ctx, {
    category: 'Visa',
    label: 'Visa fee',
    amount: 160,
    currency: 'USD',
    dueDate: '2026-11-25',
  })

  const digests: string[] = []
  const scheduler = createReminderScheduler({
    clock: () => now,
    load: async () => ({ enabled: true, ...(await reminderSource(ctx)) }),
    notify: () => undefined,
    digest: {
      enabled: async () => true,
      load: () => digest(ctx),
      notify: (d) => digests.push(digestSummaryLine(d)),
    },
    store: { load: () => [], save: () => undefined },
  })

  await scheduler.tick()
  expect(digests).toEqual([])
  now = new Date('2026-11-28T03:05:00Z') // 09:05 Dhaka
  await scheduler.tick()
  await scheduler.tick()
  expect(digests).toEqual(['1 overdue payment'])
  tracker.close()
})
