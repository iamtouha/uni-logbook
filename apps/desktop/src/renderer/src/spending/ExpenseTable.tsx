// The expenses list and the totals strip, shared by the Spending screen and a
// program's Spending tab.
import { formatMoney, type ExpenseView, type SpendingSummary } from '@uni/core/shared'
import { mutate } from '../lib/api.ts'
import { formatDay } from '../lib/people.tsx'
import { Badge, Button, cx } from '../ui/controls.tsx'
import { ListTable, Pager, usePaged, type Column } from '../ui/table.tsx'

function DueCell({ x }: { x: ExpenseView }) {
  if (x.status === 'paid') return <span className="text-ink-3">Paid {formatDay(x.paidOn)}</span>
  if (!x.dueDate) return <span className="text-ink-3">No due date</span>
  const d = x.daysLeft ?? 0
  return (
    <span className={cx(x.overdue && 'is-alert font-semibold text-danger-ink')}>
      {formatDay(x.dueDate)}
      <span className="text-ink-3">
        {' '}
        · {d === 0 ? 'today' : d < 0 ? `${-d}d overdue` : `in ${d}d`}
      </span>
    </span>
  )
}

export function ExpenseTable({
  rows,
  homeCurrency,
  showProgram,
  selectedId,
  onSelect,
  onOpen,
  resetKey,
}: {
  rows: ExpenseView[]
  homeCurrency: string | null
  showProgram: boolean
  selectedId?: string | null
  onSelect?: (x: ExpenseView) => void
  onOpen: (x: ExpenseView) => void
  resetKey?: string
}) {
  const page = usePaged(rows, { resetKey })
  const columns: Column<ExpenseView>[] = [
    {
      id: 'label',
      label: 'Expense',
      render: (x) => <span className="font-medium">{x.label}</span>,
    },
    ...(showProgram
      ? [
          {
            id: 'program',
            label: 'Program',
            width: 200,
            render: (x: ExpenseView) =>
              x.program ? (
                <span className="text-ink-2">{x.program.university}</span>
              ) : (
                <span className="text-ink-3">—</span>
              ),
          },
        ]
      : []),
    { id: 'category', label: 'Category', width: 130, render: (x) => x.category },
    {
      id: 'amount',
      label: 'Amount',
      width: 130,
      render: (x) => <span className="tabular-nums">{formatMoney(x.amount, x.currency)}</span>,
    },
    {
      id: 'home',
      label: homeCurrency ? `In ${homeCurrency}` : 'Converted',
      width: 110,
      render: (x) =>
        x.homeAmount === null ? (
          <span className="text-ink-3" title="No exchange rate for this currency">
            —
          </span>
        ) : (
          <span className="tabular-nums">
            {x.homeAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
        ),
    },
    { id: 'due', label: 'Due / Paid', width: 180, render: (x) => <DueCell x={x} /> },
    {
      id: 'status',
      label: '',
      width: 112,
      render: (x) =>
        x.status === 'paid' ? (
          <Badge tone="green">Paid</Badge>
        ) : (
          <Button
            size="sm"
            onClick={(e) => {
              e.stopPropagation()
              void mutate('expenses:markPaid', { id: x.id })
            }}
          >
            Mark Paid
          </Button>
        ),
    },
  ]
  return (
    <>
      <ListTable
        label="Expenses"
        columns={columns}
        rows={page.rows}
        selectedId={selectedId}
        onSelect={onSelect}
        onOpen={onOpen}
      />
      <Pager {...page.pager} className="sticky bottom-0 border-t border-line bg-surface-2" />
    </>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-[11px] font-semibold text-ink-3">{label}</span>
      <span className="truncate text-[17px] font-semibold tabular-nums" style={{ color: tone }}>
        {value}
      </span>
    </div>
  )
}

/** Paid / planned / budget / remaining in the home currency, plus what could not be converted. */
export function SpendingTotals({ s, onSettings }: { s: SpendingSummary; onSettings?: () => void }) {
  const money = (n: number) => (s.homeCurrency ? formatMoney(n, s.homeCurrency) : '—')
  return (
    <div className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-3">
      <div className="flex items-end gap-8">
        <Stat label="Paid" value={money(s.paid)} />
        <Stat label="Planned" value={money(s.planned)} />
        {s.budget !== null && <Stat label="Budget" value={money(s.budget)} />}
        {s.remaining !== null && (
          <Stat
            label="Remaining"
            value={money(s.remaining)}
            tone={s.remaining < 0 ? 'var(--color-danger-ink)' : undefined}
          />
        )}
      </div>
      {(s.unconverted.length > 0 || !s.homeCurrency) && (
        <p className="m-0 text-xs text-ink-3">
          {!s.homeCurrency
            ? 'Set a home currency to see totals in one currency. '
            : `No rate for ${s.missingRates.join(', ')}: `}
          {s.unconverted
            .map((u) =>
              [
                u.paid && `${formatMoney(u.paid, u.currency)} paid`,
                u.planned && `${formatMoney(u.planned, u.currency)} planned`,
              ]
                .filter(Boolean)
                .join(', '),
            )
            .join(' · ')}
          {onSettings && (
            <>
              {' '}
              <Button size="sm" variant="plain" onClick={onSettings}>
                Set rates…
              </Button>
            </>
          )}
        </p>
      )}
    </div>
  )
}
