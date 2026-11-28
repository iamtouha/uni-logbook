// Sheets for one expense and for the spending settings (home currency, my
// exchange rates, budget, categories). Shared by the Spending screen and a
// program's Spending tab.
import { useState } from 'react'
import {
  EXPENSE_STATUSES,
  type ExchangeRate,
  type ExpenseStatus,
  type ExpenseView,
  type SpendingSettings,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import {
  Button,
  ConfirmSheet,
  ErrorText,
  FormRow,
  IconButton,
  Segmented,
  Select,
  Sheet,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'
import { IconPlus, IconTrash } from '../ui/icons.tsx'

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
          <FormRow label="Amount" htmlFor="exp-amount">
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

type RateRow = { key: string; currency: string; rate: string; asOf: string }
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
    })),
    ...missingRates.map((c) => ({ key: `new-${c}`, currency: c, rate: '', asOf: today })),
  ])
  const [cats, setCats] = useState<CategoryRow[]>(
    settings.categories.map((c) => ({ key: c, original: c, name: c })),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const homeCode = home.trim().toUpperCase()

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

  const setRate = (key: string, patch: Partial<RateRow>) =>
    setRates((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <Sheet
      open
      title="Currencies & Budget"
      subtitle="Totals convert to your home currency with the rates you enter here. Nothing is fetched online."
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
        <IconButton
          label="Add rate"
          onClick={() =>
            setRates((rs) => [
              ...rs,
              { key: crypto.randomUUID(), currency: '', rate: '', asOf: today },
            ])
          }
        >
          <IconPlus size={14} />
        </IconButton>
      </div>
      <div className="mb-3 rounded-lg border border-line">
        {rates.length === 0 && (
          <p className="m-0 px-3.5 py-2.5 text-xs text-ink-3">
            No rates yet. Amounts in other currencies are totalled per currency.
          </p>
        )}
        {rates.map((r) => (
          <div
            key={r.key}
            className="flex items-center gap-1.5 border-b border-line-soft px-3.5 py-1.5 text-xs last:border-b-0"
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
      </div>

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
