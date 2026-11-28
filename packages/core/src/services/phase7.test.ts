// Spending (payment dates, conversion, budget) and the daily digest.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { and, eq, isNull } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog, dateEvent } from '../db/schema.ts'
import { digestMarkdown } from '../shared/digest.ts'
import type { Ctx } from './context.ts'
import { digest } from './digest.ts'
import { undoChanges } from './history.ts'
import { createContact, logOutreach } from './outreach.ts'
import { createProgram } from './programs.ts'
import {
  createExpense,
  markExpensePaid,
  spendingSummary,
  updateExpense,
  updateSpendingSettings,
} from './spending.ts'

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  // 10:00 on 28 Nov 2026 in Asia/Dhaka (the default home zone).
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

async function paymentDates(expenseId: string) {
  return tracker.db
    .select()
    .from(dateEvent)
    .where(and(eq(dateEvent.expenseId, expenseId), isNull(dateEvent.deletedAt)))
}

it('keeps one payment date while a planned expense is due, and undo brings it back', async () => {
  const p = await createProgram(ctx, { university: 'Northfield U', programName: 'PhD in Optics' })
  const x = await createExpense(ctx, {
    programId: p.id,
    category: 'Application fee',
    label: 'Application fee',
    amount: 90,
    currency: 'usd',
    dueDate: '2026-12-03',
  })
  expect(x).toMatchObject({ status: 'planned', currency: 'USD', paidOn: null })
  let events = await paymentDates(x.id)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    kind: 'payment_due',
    date: '2026-12-03',
    programId: p.id,
    label: 'Pay: Application fee',
    timezone: 'Asia/Dhaka',
  })

  await updateExpense(ctx, { id: x.id, patch: { dueDate: '2026-12-05' } })
  events = await paymentDates(x.id)
  expect(events.map((e) => e.date)).toEqual(['2026-12-05'])

  // Paying it (today by default) removes the date, in one undoable batch.
  const batch = { ...ctx, batchId: crypto.randomUUID() }
  const paid = await markExpensePaid(batch, { id: x.id })
  expect(paid).toMatchObject({ status: 'paid', paidOn: '2026-11-28' })
  expect(await paymentDates(x.id)).toEqual([])

  await undoChanges(ctx, { batchId: batch.batchId })
  expect((await paymentDates(x.id)).map((e) => e.date)).toEqual(['2026-12-05'])

  const log = await tracker.db.select().from(changeLog).where(eq(changeLog.entity, 'expense'))
  expect(log.map((l) => l.op)).toEqual(['create', 'update', 'update', 'update'])
})

it('converts with my rates, compares with the budget and never guesses a missing rate', async () => {
  await updateSpendingSettings(ctx, {
    homeCurrency: 'BDT',
    budget: 50_000,
    rates: [{ currency: 'USD', rate: 120, asOf: '2026-11-28' }],
  })
  await createExpense(ctx, {
    category: 'Application fee',
    label: 'Fee',
    amount: 90,
    currency: 'USD',
    dueDate: '2026-12-03',
  })
  await createExpense(ctx, {
    category: 'Test',
    label: 'IELTS',
    amount: 28_500,
    currency: 'BDT',
    status: 'paid',
  })
  await createExpense(ctx, { category: 'Courier', label: 'DHL', amount: 40, currency: 'EUR' })

  const s = await spendingSummary(ctx)
  expect(s).toMatchObject({ homeCurrency: 'BDT', paid: 28_500, planned: 10_800, budget: 50_000 })
  expect(s.remaining).toBe(10_700)
  expect(s.unconverted).toEqual([{ currency: 'EUR', paid: 0, planned: 40 }])
  expect(s.missingRates).toEqual(['EUR'])
})

it('builds the digest from due dates, overdue payments and follow-ups', async () => {
  expect((await digest(ctx)).isEmpty).toBe(true)

  await createExpense(ctx, {
    category: 'Application fee',
    label: 'Fee',
    amount: 90,
    currency: 'USD',
    dueDate: '2026-12-01',
  })
  await createExpense(ctx, {
    category: 'Visa',
    label: 'Visa fee',
    amount: 160,
    currency: 'USD',
    dueDate: '2026-11-25',
  })
  const c = await createContact(ctx, { name: 'Dr. Ada Quill' })
  await logOutreach(ctx, { contactId: c.id, sentAt: '2026-11-01' })

  const d = await digest(ctx)
  expect(d.isEmpty).toBe(false)
  expect(d.upcoming.map((i) => i.event.label)).toEqual(['Pay: Fee'])
  expect(d.overduePayments.map((x) => x.label)).toEqual(['Visa fee'])
  expect(d.overdueFollowUps.map((o) => o.contact.name)).toEqual(['Dr. Ada Quill'])
  const md = digestMarkdown(d)
  expect(md).toContain('## Overdue payments')
  expect(md).toContain('**Visa fee**: USD 160')
})
