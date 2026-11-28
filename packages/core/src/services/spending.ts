// Spending: fees and costs, planned or paid, each in its own currency. A
// planned expense with a due date keeps one generated `payment_due`
// date_event (linked by expense_id) until it is paid or deleted. Totals
// convert to the home currency with the rates in the spending settings.
import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { daysBetweenDates, todayIn } from '../dates.ts'
import { dateEvent, expense, program } from '../db/schema.ts'
import type { Expense, ExpenseView, SpendingSummary } from '../shared/model.ts'
import {
  ExpenseCreate,
  ExpenseFilter,
  ExpenseUpdate,
  MarkExpensePaid,
  SpendingSettings,
  SpendingSettingsUpdate,
  SpendingSummaryInput,
} from '../shared/schemas.ts'
import {
  DEFAULT_SPENDING_SETTINGS,
  PAYMENT_REMIND,
  SPENDING_SETTINGS_KEY,
  summarizeSpending,
  toHome,
} from '../shared/spending.ts'
import { db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { requireProgram } from './programs.ts'
import { getSetting, homeTimezone, putSetting } from './settings.ts'

// ── Settings ───────────────────────────────────────────────────────────────

export async function getSpendingSettings(ctx: Ctx): Promise<SpendingSettings> {
  const parsed = SpendingSettings.safeParse(await getSetting(ctx, SPENDING_SETTINGS_KEY))
  return parsed.success ? parsed.data : DEFAULT_SPENDING_SETTINGS
}

/** Saves a settings patch. Renamed categories are renamed on live expenses too. */
export async function updateSpendingSettings(ctx: Ctx, raw: unknown): Promise<SpendingSettings> {
  const { renames = [], ...patch } = SpendingSettingsUpdate.parse(raw)
  return write(ctx, async () => {
    const merged = { ...(await getSpendingSettings(ctx)), ...patch }
    // One rate per currency (the last one typed wins); none for the home currency itself.
    const rates = new Map(
      merged.rates.filter((r) => r.currency !== merged.homeCurrency).map((r) => [r.currency, r]),
    )
    const next: SpendingSettings = {
      ...merged,
      rates: [...rates.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      categories: [...new Set(merged.categories)],
    }
    for (const { from, to } of renames) {
      if (from === to) continue
      const rows = await db(ctx)
        .select()
        .from(expense)
        .where(and(eq(expense.category, from), isNull(expense.deletedAt)))
      for (const before of rows) {
        const [after] = await db(ctx)
          .update(expense)
          .set({ category: to })
          .where(eq(expense.id, before.id))
          .returning()
        await logChange(ctx, 'expense', before.id, 'update', before, after)
      }
    }
    await putSetting(ctx, SPENDING_SETTINGS_KEY, next)
    return next
  })
}

// ── Expenses ───────────────────────────────────────────────────────────────

export async function requireExpense(ctx: Ctx, id: string): Promise<Expense> {
  const [row] = await db(ctx)
    .select()
    .from(expense)
    .where(and(eq(expense.id, id), isNull(expense.deletedAt)))
  if (!row) throw notFound('Expense')
  return row
}

async function today(ctx: Ctx): Promise<string> {
  return todayIn(await homeTimezone(ctx), ctx.clock)
}

/** Inner (no transaction): the payment date exists while the expense is planned with a due date. */
async function syncPaymentDue(ctx: Ctx, x: Expense): Promise<void> {
  const [existing] = await db(ctx)
    .select()
    .from(dateEvent)
    .where(and(eq(dateEvent.expenseId, x.id), isNull(dateEvent.deletedAt)))
  const wanted = !x.deletedAt && x.status === 'planned' && !!x.dueDate
  if (!wanted) {
    if (existing) {
      const [after] = await db(ctx)
        .update(dateEvent)
        .set({ deletedAt: now(ctx) })
        .where(eq(dateEvent.id, existing.id))
        .returning()
      await logChange(ctx, 'date_event', existing.id, 'delete', existing, after)
    }
    return
  }
  const fields = {
    programId: x.programId,
    label: `Pay: ${x.label}`.slice(0, 100),
    date: x.dueDate!,
  }
  if (existing) {
    if (
      existing.programId === fields.programId &&
      existing.label === fields.label &&
      existing.date === fields.date
    )
      return
    const [after] = await db(ctx)
      .update(dateEvent)
      .set(fields)
      .where(eq(dateEvent.id, existing.id))
      .returning()
    await logChange(ctx, 'date_event', existing.id, 'update', existing, after)
    return
  }
  const [row] = await db(ctx)
    .insert(dateEvent)
    .values({
      ...fields,
      expenseId: x.id,
      kind: 'payment_due',
      time: null,
      timezone: await homeTimezone(ctx),
      verified: true,
      remindDaysBefore: PAYMENT_REMIND,
    })
    .returning()
  await logChange(ctx, 'date_event', row!.id, 'create', null, row)
}

export async function createExpense(ctx: Ctx, raw: unknown): Promise<Expense> {
  const input = ExpenseCreate.parse(raw)
  return write(ctx, async () => {
    if (input.programId) await requireProgram(ctx, input.programId)
    const status = input.status ?? 'planned'
    const paidOn = status === 'paid' ? (input.paidOn ?? (await today(ctx))) : null
    const [row] = await db(ctx)
      .insert(expense)
      .values({ ...input, status, paidOn })
      .returning()
    await logChange(ctx, 'expense', row!.id, 'create', null, row)
    await syncPaymentDue(ctx, row!)
    return row!
  })
}

export async function updateExpense(ctx: Ctx, raw: unknown): Promise<Expense> {
  const { id, patch } = ExpenseUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireExpense(ctx, id)
    if (patch.programId) await requireProgram(ctx, patch.programId)
    const status = patch.status ?? before.status
    const set = { ...patch }
    if (status === 'planned') set.paidOn = null
    else if (!(patch.paidOn ?? before.paidOn)) set.paidOn = await today(ctx)
    const [after] = await db(ctx).update(expense).set(set).where(eq(expense.id, id)).returning()
    await logChange(ctx, 'expense', id, 'update', before, after)
    await syncPaymentDue(ctx, after!)
    return after!
  })
}

/** Marks an expense paid (today in my home zone unless a date is given). */
export async function markExpensePaid(ctx: Ctx, raw: unknown): Promise<Expense> {
  const { id, paidOn } = MarkExpensePaid.parse(raw)
  return updateExpense(ctx, { id, patch: { status: 'paid', paidOn: paidOn ?? null } })
}

/** Soft delete, with its payment date. */
export async function deleteExpense(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireExpense(ctx, id)
    const [after] = await db(ctx)
      .update(expense)
      .set({ deletedAt: now(ctx) })
      .where(eq(expense.id, id))
      .returning()
    await logChange(ctx, 'expense', id, 'delete', before, after)
    await syncPaymentDue(ctx, after!)
  })
}

// ── Views ──────────────────────────────────────────────────────────────────

/** Live expenses (those of deleted programs are hidden), due first, then newest paid. */
export async function listExpenses(ctx: Ctx, raw: unknown = {}): Promise<ExpenseView[]> {
  const filter = ExpenseFilter.parse(raw ?? {})
  const [settings, day] = await Promise.all([getSpendingSettings(ctx), today(ctx)])
  const rows = await db(ctx)
    .select({
      x: expense,
      p: {
        id: program.id,
        university: program.university,
        programName: program.programName,
        department: program.department,
      },
    })
    .from(expense)
    .leftJoin(program, eq(program.id, expense.programId))
    .where(
      and(
        isNull(expense.deletedAt),
        or(isNull(expense.programId), isNull(program.deletedAt)),
        filter.programId ? eq(expense.programId, filter.programId) : undefined,
        filter.status ? eq(expense.status, filter.status) : undefined,
      ),
    )
    .orderBy(asc(expense.createdAt))
  const views = rows.map(({ x, p }): ExpenseView => {
    const daysLeft = x.status === 'planned' && x.dueDate ? daysBetweenDates(day, x.dueDate) : null
    return {
      ...x,
      program: x.programId && p ? p : null,
      homeAmount: toHome(x.amount, x.currency, settings),
      daysLeft,
      overdue: daysLeft !== null && daysLeft < 0,
    }
  })
  // Planned first (soonest due, undated last), then paid (most recent first).
  return views.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'planned' ? -1 : 1
    if (a.status === 'planned') return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
    return (b.paidOn ?? '').localeCompare(a.paidOn ?? '')
  })
}

export async function spendingSummary(ctx: Ctx, raw: unknown = {}): Promise<SpendingSummary> {
  const { programId } = SpendingSummaryInput.parse(raw ?? {})
  const [settings, list] = await Promise.all([
    getSpendingSettings(ctx),
    listExpenses(ctx, programId ? { programId } : {}),
  ])
  return summarizeSpending(list, settings)
}
