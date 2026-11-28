// Sheets for one expense, for the spending settings (home currency, exchange
// rates fetched on request or typed in, budget, categories) and the currency
// converter. Shared by the Spending screen and a program's Spending tab.
import { useState } from 'react'
import {
  convertAmount,
  EXPENSE_STATUSES,
  formatMoney,
  missingRate,
  type ExchangeRate,
  type ExpenseStatus,
  type ExpenseView,
  type SpendingSettings,
} from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { formatDay } from '../lib/people.tsx'
import {
  Badge,
  Button,
  ConfirmSheet,
  cx,
  ErrorText,
  FormRow,
  IconButton,
  Segmented,
  Select,
  Sheet,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'
import {
  IconCheck,
  IconChevronRight,
  IconPlus,
  IconRefresh,
  IconSwap,
  IconTrash,
} from '../ui/icons.tsx'

const STATUS_LABELS: Record<ExpenseStatus, string> = { planned: 'Planned', paid: 'Paid' }

export function ExpenseSheet({
  expense,
  programId,
  today,
  onClose,
}: {
  expense?: ExpenseView | null
  programId?: string
  today: string
  onClose: () => void
}) {
  const settings = useQuery('spending:getSettings')
  const programs = useQuery('programs:list', {})
  const categories = settings.data?.categories ?? []
  const [label, setLabel] = useState(expense?.label ?? '')
  const [category, setCategory] = useState(expense?.category ?? '')
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '')
  const [currency, setCurrency] = useState(expense?.currency ?? '')
  const [status, setStatus] = useState<ExpenseStatus>(expense?.status ?? 'planned')
  const [dueDate, setDueDate] = useState(expense?.dueDate ?? '')
  const [paidOn, setPaidOn] = useState(expense?.paidOn ?? today)
  const [program, setProgram] = useState(expense?.programId ?? programId ?? '')
  const [url, setUrl] = useState(expense?.url ?? '')
  const [note, setNote] = useState(expense?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const shownCategory = category || categories[0] || ''
  const shownCurrency = currency || settings.data?.homeCurrency || ''
  const value = Number(amount)
  const valid =
    label.trim() && shownCategory && amount.trim() !== '' && value >= 0 && shownCurrency.trim()
  const preview = settings.data ? homePreview(value, shownCurrency, settings.data) : null

  async function save() {
    setError(null)
    setBusy(true)
    const fields = {
      label: label.trim(),
      category: shownCategory,
      amount: value,
      currency: shownCurrency.trim(),
      status,
      dueDate: dueDate || null,
      paidOn: status === 'paid' ? paidOn || today : null,
      programId: program || null,
      url: url.trim() || null,
      note: note.trim() || null,
    }
    try {
      if (expense) await mutate('expenses:update', { id: expense.id, patch: fields })
      else await mutate('expenses:create', fields)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Sheet
        open={!confirmDelete}
        title={expense ? 'Edit Expense' : 'Add Expense'}
        subtitle="A planned expense with a due date shows on the calendar with reminders."
        onClose={onClose}
        width={520}
        footer={
          <>
            {expense && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()} disabled={!valid || busy}>
              {expense ? 'Save' : 'Add'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-line">
          <FormRow label="What" htmlFor="exp-label" hint="e.g. Application fee, IELTS, DHL">
            <TextInput
              id="exp-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              autoFocus
            />
          </FormRow>
          <FormRow label="Category" htmlFor="exp-cat">
            <Select
              id="exp-cat"
              value={shownCategory}
              onChange={(e) => setCategory(e.target.value)}
            >
              {[...new Set([...categories, ...(expense ? [expense.category] : [])])].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </FormRow>
          <FormRow label="Amount" htmlFor="exp-amount" hint={amount.trim() ? preview : null}>
            <span className="flex gap-1.5">
              <TextInput
                id="exp-amount"
                type="number"
                min={0}
                step="0.01"
                className="w-32"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <TextInput
                aria-label="Currency"
                placeholder="USD"
                maxLength={3}
                className="w-16 uppercase"
                value={shownCurrency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </span>
          </FormRow>
          <FormRow label="Status">
            <Segmented
              label="Status"
              value={status}
              onChange={setStatus}
              options={EXPENSE_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
            />
          </FormRow>
          {status === 'planned' ? (
            <FormRow label="Due" htmlFor="exp-due" hint="Optional. Adds a “Payment due” date.">
              <TextInput
                id="exp-due"
                type="date"
                className="w-40"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </FormRow>
          ) : (
            <FormRow label="Paid on" htmlFor="exp-paid">
              <TextInput
                id="exp-paid"
                type="date"
                className="w-40"
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            </FormRow>
          )}
          <FormRow label="Program" htmlFor="exp-program">
            <Select id="exp-program" value={program} onChange={(e) => setProgram(e.target.value)}>
              <option value="">None</option>
              {programs.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.university} · {p.programName}
                </option>
              ))}
            </Select>
          </FormRow>
          <FormRow label="Link" htmlFor="exp-url" hint="Payment page or receipt (http/https)">
            <TextInput id="exp-url" value={url} onChange={(e) => setUrl(e.target.value)} />
          </FormRow>
          <FormRow label="Note" htmlFor="exp-note">
            <TextArea id="exp-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </FormRow>
        </div>
      </Sheet>
      {expense && confirmDelete && (
        <ConfirmSheet
          open
          title={`Delete “${expense.label}”?`}
          message="Its payment date goes too. Everything stays in the database (soft delete) and in the change history."
          confirmLabel="Delete Expense"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('expenses:delete', { id: expense.id }).then(onClose)}
        />
      )}
    </>
  )
}

/** "≈ BDT 11,011.5 · 1 USD = 122.35 BDT, online 28 Nov", or why there is no conversion. */
function homePreview(amount: number, currency: string, s: SpendingSettings) {
  const home = s.homeCurrency
  if (!home || !/^[A-Z]{3}$/.test(currency) || currency === home || !(amount >= 0)) return null
  const c = convertAmount(amount, currency, home, s)
  if (!c)
    return (
      <span className="text-warning">
        No {currency} rate yet. Set one in Currencies &amp; Budget.
      </span>
    )
  const r = s.rates.find((x) => x.currency === currency)
  return (
    <span className="text-ink-2">
      ≈ <strong className="font-semibold text-ink">{formatMoney(c.result, home)}</strong>{' '}
      <span className="text-ink-3">
        · 1 {currency} = {c.rate} {home}, {r?.source === 'online' ? 'online' : 'typed'}{' '}
        {formatDay(c.asOf, true)}
      </span>
    </span>
  )
}

type RateRow = {
  key: string
  currency: string
  rate: string
  asOf: string
  source?: ExchangeRate['source']
}
type CategoryRow = { key: string; original: string | null; name: string }

export function SpendingSettingsSheet({
  settings,
  today,
  missingRates,
  onClose,
}: {
  settings: SpendingSettings
  today: string
  /** Currencies in use without a rate, offered as empty rows. */
  missingRates: string[]
  onClose: () => void
}) {
  const [home, setHome] = useState(settings.homeCurrency ?? '')
  const [budget, setBudget] = useState(settings.budget === null ? '' : String(settings.budget))
  const [rates, setRates] = useState<RateRow[]>([
    ...settings.rates.map((r) => ({
      key: r.currency,
      currency: r.currency,
      rate: String(r.rate),
      asOf: r.asOf,
      source: r.source,
    })),
    ...missingRates.map((c) => ({ key: `new-${c}`, currency: c, rate: '', asOf: today })),
  ])
  const [cats, setCats] = useState<CategoryRow[]>(
    settings.categories.map((c) => ({ key: c, original: c, name: c })),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [fetchNote, setFetchNote] = useState<{ ok: boolean; text: string } | null>(null)
  const homeCode = home.trim().toUpperCase()
  const codes = [
    ...new Set(
      rates.map((r) => r.currency.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c)),
    ),
  ].filter((c) => c !== homeCode)

  /** Fetches the latest rates for the listed currencies into the draft; Save keeps them. */
  async function updateRates() {
    setFetchNote(null)
    setFetching(true)
    try {
      const r = await call('spending:fetchRates', { homeCurrency: homeCode, currencies: codes })
      setRates((rs) =>
        rs.map((row) => {
          const hit = r.rates.find((x) => x.currency === row.currency.trim().toUpperCase())
          return hit ? { ...row, rate: String(hit.rate), asOf: hit.asOf, source: 'online' } : row
        }),
      )
      const n = r.rates.length
      setFetchNote({
        ok: n > 0,
        text:
          `Updated ${n} ${n === 1 ? 'rate' : 'rates'} from currency-api · as of ${formatDay(r.asOf)}.` +
          (n ? ' Save to use them.' : '') +
          (r.missing.length ? ` No rate online for ${r.missing.join(', ')}.` : ''),
      })
    } catch (err) {
      setFetchNote({ ok: false, text: errorMessage(err) })
    } finally {
      setFetching(false)
    }
  }

  async function save() {
    setError(null)
    setBusy(true)
    try {
      const filled: ExchangeRate[] = rates
        .filter((r) => r.currency.trim() && r.rate.trim())
        .map((r) => ({
          currency: r.currency.trim().toUpperCase(),
          rate: Number(r.rate),
          asOf: r.asOf || today,
          ...(r.source && { source: r.source }),
        }))
      const names = cats.map((c) => c.name.trim()).filter(Boolean)
      await mutate('spending:setSettings', {
        homeCurrency: homeCode || null,
        budget: budget.trim() === '' ? null : Number(budget),
        rates: filled,
        categories: names,
        renames: cats
          .filter((c) => c.original && c.name.trim() && c.name.trim() !== c.original)
          .map((c) => ({ from: c.original!, to: c.name.trim() })),
      })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  /** A hand edit makes the rate mine (typed) until the next Update Rates. */
  const setRate = (key: string, patch: Partial<RateRow>) =>
    setRates((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, source: 'manual' } : r)))

  return (
    <Sheet
      open
      title="Currencies & Budget"
      subtitle="Totals convert to your home currency. Fetch the latest rates, or type your own."
      onClose={onClose}
      width={560}
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="mb-3 rounded-lg border border-line">
        <FormRow label="Home currency" htmlFor="sp-home" hint="3-letter code, e.g. USD">
          <TextInput
            id="sp-home"
            className="w-20 uppercase"
            maxLength={3}
            value={home}
            onChange={(e) => setHome(e.target.value.toUpperCase())}
          />
        </FormRow>
        <FormRow label="Budget" htmlFor="sp-budget" hint="Optional, in the home currency">
          <TextInput
            id="sp-budget"
            type="number"
            min={0}
            step="1"
            className="w-36"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </FormRow>
      </div>

      <div className="mx-1 mb-1.5 flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[13px] font-semibold">Exchange rates</h3>
        <Button
          size="sm"
          onClick={() => void updateRates()}
          disabled={fetching || !/^[A-Z]{3}$/.test(homeCode) || codes.length === 0}
        >
          <IconRefresh size={12} />
          {fetching ? 'Updating…' : 'Update Rates'}
        </Button>
      </div>
      <div className="mb-1.5 rounded-lg border border-line">
        {codes.length === 0 && (
          <p className="m-0 px-3.5 py-2.5 text-xs text-ink-3">
            No rates yet. Amounts in other currencies are totalled per currency.
          </p>
        )}
        {codes.map((code) => {
          const r = rates.find((x) => x.currency.trim().toUpperCase() === code)!
          const has = r.rate.trim() !== '' && Number(r.rate) > 0
          return (
            <div
              key={code}
              className={cx(
                'grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-line-soft px-3.5 py-1.5 text-xs last:border-b-0',
                !has && 'bg-warning-soft',
              )}
            >
              <span className="font-semibold">{code}</span>
              <span className={has ? 'tabular-nums' : 'text-warning'}>
                {has ? `1 ${code} = ${r.rate} ${homeCode || '—'}` : 'No rate yet'}
              </span>
              {!has ? (
                <Badge tone="orange">Missing</Badge>
              ) : r.source === 'online' ? (
                <Badge tone="blue">Online · {formatDay(r.asOf, true)}</Badge>
              ) : (
                <Badge tone="gray">Typed · {formatDay(r.asOf, true)}</Badge>
              )}
            </div>
          )
        })}
        {fetchNote && (
          <p
            role="status"
            className={cx(
              'm-0 flex items-center gap-1.5 border-t border-line-soft px-3.5 py-1.5 text-xs',
              fetchNote.ok ? 'text-success' : 'text-warning',
            )}
          >
            {fetchNote.ok && <IconCheck size={11} />}
            {fetchNote.text}
          </p>
        )}
      </div>
      <p className="mx-1 mt-0 mb-1.5 text-xs text-ink-3">
        Update Rates asks currency-api (via jsDelivr) for the latest daily rates of these
        currencies. Only your home currency code is sent, and only when you click.
      </p>
      <button
        type="button"
        aria-expanded={manualOpen}
        aria-controls="manual-rates"
        onClick={() => setManualOpen((o) => !o)}
        className="mx-0.5 mb-1.5 inline-flex h-6 items-center gap-1 rounded-md px-1 text-xs font-medium text-ink hover:bg-fill"
      >
        <IconChevronRight
          size={11}
          className={cx('transition-transform', manualOpen && 'rotate-90')}
        />
        Edit rates manually
      </button>
      {manualOpen && (
        <div id="manual-rates">
          <div className="mb-1.5 rounded-lg border border-line">
            {rates.map((r) => (
              <div
                key={r.key}
                className="flex items-center gap-1.5 border-b border-line-soft px-3.5 py-1.5 text-xs"
              >
                <span className="text-ink-2">1</span>
                <TextInput
                  aria-label="Currency"
                  placeholder="EUR"
                  maxLength={3}
                  className="w-16 uppercase"
                  value={r.currency}
                  onChange={(e) => setRate(r.key, { currency: e.target.value.toUpperCase() })}
                />
                <span className="text-ink-2">=</span>
                <TextInput
                  aria-label={`Rate for ${r.currency || 'currency'}`}
                  type="number"
                  min={0}
                  step="any"
                  className="w-28"
                  value={r.rate}
                  onChange={(e) => setRate(r.key, { rate: e.target.value })}
                />
                <span className="w-10 text-ink-2">{homeCode || '—'}</span>
                <span className="text-ink-3">as of</span>
                <TextInput
                  aria-label="Rate date"
                  type="date"
                  className="w-36"
                  value={r.asOf}
                  onChange={(e) => setRate(r.key, { asOf: e.target.value })}
                />
                <span className="flex-1" />
                <IconButton
                  label="Remove rate"
                  onClick={() => setRates((rs) => rs.filter((x) => x.key !== r.key))}
                >
                  <IconTrash size={13} />
                </IconButton>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setRates((rs) => [
                  ...rs,
                  {
                    key: crypto.randomUUID(),
                    currency: '',
                    rate: '',
                    asOf: today,
                    source: 'manual',
                  },
                ])
              }
              className="flex h-[30px] w-full items-center gap-1.5 rounded-b-lg px-3.5 text-xs text-accent hover:bg-fill"
            >
              <IconPlus size={12} />
              Add Rate
            </button>
          </div>
          <p className="mx-1 mt-0 mb-3 text-xs text-ink-3">
            A rate you type stays yours until the next Update Rates. Currencies in use with no rate
            are listed empty; until filled, their amounts are totalled on their own.
          </p>
        </div>
      )}
      {!manualOpen && <div className="mb-3" />}

      <div className="mx-1 mb-1.5 flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[13px] font-semibold">Categories</h3>
        <IconButton
          label="Add category"
          onClick={() =>
            setCats((cs) => [...cs, { key: crypto.randomUUID(), original: null, name: '' }])
          }
        >
          <IconPlus size={14} />
        </IconButton>
      </div>
      <div className="mb-1 rounded-lg border border-line">
        {cats.map((c) => (
          <div
            key={c.key}
            className="flex items-center gap-1.5 border-b border-line-soft px-3.5 py-1.5 last:border-b-0"
          >
            <TextInput
              aria-label="Category name"
              className="flex-1"
              value={c.name}
              onChange={(e) =>
                setCats((cs) =>
                  cs.map((x) => (x.key === c.key ? { ...x, name: e.target.value } : x)),
                )
              }
            />
            <IconButton
              label="Remove category"
              onClick={() => setCats((cs) => cs.filter((x) => x.key !== c.key))}
            >
              <IconTrash size={13} />
            </IconButton>
          </div>
        ))}
      </div>
      <p className="mx-1 mt-1 mb-2 text-xs text-ink-3">
        Renaming a category renames it on your expenses. Removing one keeps it on existing expenses.
      </p>
    </Sheet>
  )
}

/** Converts any amount with the saved rates; two foreign currencies go through the home one. */
export function ConverterSheet({
  settings,
  onSettings,
  onClose,
}: {
  settings: SpendingSettings
  onSettings: () => void
  onClose: () => void
}) {
  const home = settings.homeCurrency ?? ''
  const codes = [...new Set([home, ...settings.rates.map((r) => r.currency)])]
    .filter(Boolean)
    .sort()
  const [amount, setAmount] = useState('100')
  const [from, setFrom] = useState(settings.rates[0]?.currency ?? home)
  const [to, setTo] = useState(home)
  const value = Number(amount)
  const c = convertAmount(value, from, to, settings)
  const missing = c ? null : missingRate(from, to, settings)

  let result: string
  let detail: string
  if (amount.trim() === '' || !(value >= 0)) {
    result = '—'
    detail = 'Type an amount.'
  } else if (!c) {
    result = `No ${missing ?? from} rate`
    detail = 'Add one in Currencies & Budget, or click Update Rates there.'
  } else {
    result = formatMoney(c.result, to)
    const via =
      from !== home && to !== home
        ? `via ${home}: 1 ${from} = ${settings.rates.find((r) => r.currency === from)?.rate} ${home}, 1 ${to} = ${settings.rates.find((r) => r.currency === to)?.rate} ${home}`
        : `1 ${from} = ${Number(c.rate.toPrecision(6))} ${to}`
    detail = c.asOf ? `${via} · as of ${formatDay(c.asOf, true)}` : via
  }

  const picker = (id: string, label: string, v: string, set: (c: string) => void) => (
    <Select
      id={id}
      aria-label={label}
      className="w-20 shrink-0"
      value={v}
      onChange={(e) => set(e.target.value)}
    >
      {codes.map((code) => (
        <option key={code} value={code}>
          {code}
        </option>
      ))}
    </Select>
  )

  return (
    <Sheet
      open
      title="Convert Currency"
      subtitle={`Uses your saved rates. Two foreign currencies convert through ${home || 'your home currency'}.`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button size="sm" variant="plain" onClick={onSettings}>
            Currencies &amp; Budget…
          </Button>
          <span className="flex-1" />
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="mb-2.5 rounded-lg border border-line">
        <FormRow label="Amount" htmlFor="cv-amount">
          <TextInput
            id="cv-amount"
            type="number"
            min={0}
            step="any"
            className="w-32"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoFocus
          />
        </FormRow>
        <FormRow label="From" htmlFor="cv-from">
          <span className="flex items-center gap-1.5">
            {picker('cv-from', 'From currency', from, setFrom)}
            <IconButton
              label="Swap currencies"
              onClick={() => {
                setFrom(to)
                setTo(from)
              }}
            >
              <IconSwap size={13} />
            </IconButton>
            <label htmlFor="cv-to" className="text-ink-2">
              To
            </label>
            {picker('cv-to', 'To currency', to, setTo)}
          </span>
        </FormRow>
      </div>
      <div role="status" className="mb-1 flex flex-col gap-0.5 rounded-lg bg-surface-3 px-3.5 py-3">
        <span
          className={cx(
            'text-[20px] font-semibold tabular-nums',
            !c && amount.trim() && 'text-warning',
          )}
        >
          {result}
        </span>
        <span className="text-xs text-ink-3">{detail}</span>
      </div>
    </Sheet>
  )
}
