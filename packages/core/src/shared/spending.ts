// Spending rules shared by core services and the renderer. Web-safe.
// Amounts keep their own currency; totals convert to the home currency with
// the saved rates (typed in, or fetched when I ask), and never guess a missing rate.
import type {
  Conversion,
  ExpenseView,
  ProgramRef,
  SpendingSummary,
  SpendingTotals,
} from './model.ts'
import type { SpendingSettings } from './schemas.ts'

export const SPENDING_SETTINGS_KEY = 'spending_settings'

/** Generic starting categories; the list is mine to edit. */
export const DEFAULT_EXPENSE_CATEGORIES = [
  'Application fee',
  'Test',
  'Score report',
  'Courier',
  'Visa',
  'Other',
]

export const DEFAULT_SPENDING_SETTINGS: SpendingSettings = {
  homeCurrency: null,
  rates: [],
  budget: null,
  categories: DEFAULT_EXPENSE_CATEGORIES,
}

/** Reminders for generated "Payment due" dates: a week, two days and the day itself. */
export const PAYMENT_REMIND = [7, 2, 0]

/** Rounds to cents, so float sums print cleanly. */
export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100
}

/** "USD 1,234.5". */
export function formatMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}

/** The amount in the home currency, or null when there is no home currency or rate. */
export function toHome(amount: number, currency: string, s: SpendingSettings): number | null {
  if (!s.homeCurrency) return null
  if (currency === s.homeCurrency) return amount
  const r = s.rates.find((x) => x.currency === currency)
  return r ? roundMoney(amount * r.rate) : null
}

/** Home units per one `currency`: 1 for the home currency itself, else the saved rate. */
function leg(currency: string, s: SpendingSettings): { rate: number; asOf: string | null } | null {
  if (currency === s.homeCurrency) return { rate: 1, asOf: null }
  const r = s.rates.find((x) => x.currency === currency)
  return r ? { rate: r.rate, asOf: r.asOf } : null
}

/** The currency (from, then to) that has no rate, or null when both convert. */
export function missingRate(from: string, to: string, s: SpendingSettings): string | null {
  if (from === to) return null
  return [from, to].find((c) => !leg(c, s)) ?? null
}

/** Converts between any two currencies; two foreign ones go through the home currency. */
export function convertAmount(
  amount: number,
  from: string,
  to: string,
  s: SpendingSettings,
): Conversion | null {
  if (from === to) return { amount, from, to, result: amount, rate: 1, asOf: null }
  if (!s.homeCurrency) return null
  const a = leg(from, s)
  const b = leg(to, s)
  if (!a || !b) return null
  const rate = a.rate / b.rate
  const dates = [a.asOf, b.asOf].filter((d): d is string => d !== null).sort()
  return { amount, from, to, result: roundMoney(amount * rate), rate, asOf: dates[0] ?? null }
}

type Bucket = SpendingTotals

function add(b: Bucket, e: Pick<ExpenseView, 'status'>, n: number): void {
  if (e.status === 'paid') b.paid += n
  else b.planned += n
}

function rounded<T extends Bucket>(b: T): T {
  return { ...b, paid: roundMoney(b.paid), planned: roundMoney(b.planned) }
}

const bySize = (a: Bucket, b: Bucket) => b.paid + b.planned - (a.paid + a.planned)

/** Totals for a list of live expenses. */
export function summarizeSpending(
  expenses: Pick<
    ExpenseView,
    'status' | 'amount' | 'currency' | 'category' | 'program' | 'homeAmount' | 'overdue'
  >[],
  s: SpendingSettings,
): SpendingSummary {
  const total: Bucket = { paid: 0, planned: 0 }
  const cats = new Map<string, Bucket & { category: string }>()
  const progs = new Map<string, Bucket & { program: ProgramRef | null }>()
  const loose = new Map<string, Bucket & { currency: string }>()
  for (const e of expenses) {
    if (e.homeAmount === null) {
      const u = loose.get(e.currency) ?? { currency: e.currency, paid: 0, planned: 0 }
      add(u, e, e.amount)
      loose.set(e.currency, u)
      continue
    }
    add(total, e, e.homeAmount)
    const c = cats.get(e.category) ?? { category: e.category, paid: 0, planned: 0 }
    add(c, e, e.homeAmount)
    cats.set(e.category, c)
    const key = e.program?.id ?? ''
    const p = progs.get(key) ?? { program: e.program, paid: 0, planned: 0 }
    add(p, e, e.homeAmount)
    progs.set(key, p)
  }
  const paid = roundMoney(total.paid)
  const planned = roundMoney(total.planned)
  const budget = s.homeCurrency ? s.budget : null
  return {
    homeCurrency: s.homeCurrency,
    paid,
    planned,
    budget,
    remaining: budget === null ? null : roundMoney(budget - paid - planned),
    byCategory: [...cats.values()].map(rounded).sort(bySize),
    byProgram: [...progs.values()].map(rounded).sort(bySize),
    unconverted: [...loose.values()]
      .map(rounded)
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    missingRates: s.homeCurrency ? [...loose.keys()].sort() : [],
    count: expenses.length,
    overdue: expenses.filter((e) => e.overdue).length,
  }
}
