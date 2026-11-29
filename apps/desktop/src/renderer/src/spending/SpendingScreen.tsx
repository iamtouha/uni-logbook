// Spending: every fee and cost, planned or paid, with totals in my home
// currency against an optional budget.
import { useState } from 'react'
import { todayIn, type ExpenseStatus, type ExpenseView } from '@uni/core/shared'
import { useQuery } from '../lib/api.ts'
import { Button, Empty, Segmented, Toolbar, ToolbarTitle } from '../ui/controls.tsx'
import { ExpenseTable, SpendingTotals } from './ExpenseTable.tsx'
import { ConverterSheet, ExpenseSheet, SpendingSettingsSheet } from './SpendingSheets.tsx'
import { IconSwap } from '../ui/icons.tsx'

type Filter = 'all' | ExpenseStatus

export function SpendingScreen({ add }: { add?: boolean }) {
  const [filter, setFilter] = useState<Filter>('all')
  const list = useQuery('expenses:list', filter === 'all' ? {} : { status: filter })
  const summary = useQuery('spending:summary', {})
  const settings = useQuery('spending:getSettings')
  const profile = useQuery('profile:get')
  const [selected, setSelected] = useState<string | null>(null)
  const [sheet, setSheet] = useState<
    | { kind: 'expense'; expense: ExpenseView | null }
    | { kind: 'settings' }
    | { kind: 'convert' }
    | null
  >(add ? { kind: 'expense', expense: null } : null)
  const today = profile.data ? todayIn(profile.data.homeTimezone) : null
  const s = summary.data
  const rows = list.data ?? []

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Spending"
          subtitle={
            s
              ? `${s.count} ${s.count === 1 ? 'expense' : 'expenses'}${s.overdue ? ` · ${s.overdue} overdue` : ''}`
              : undefined
          }
        />
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'planned', label: 'Planned' },
            { value: 'paid', label: 'Paid' },
          ]}
        />
        <Button
          onClick={() => setSheet({ kind: 'convert' })}
          disabled={!settings.data?.homeCurrency}
          title={settings.data?.homeCurrency ? undefined : 'Set a home currency first'}
        >
          <IconSwap size={13} />
          Convert…
        </Button>
        <Button onClick={() => setSheet({ kind: 'settings' })} disabled={!settings.data}>
          Currencies &amp; Budget…
        </Button>
        <Button variant="primary" onClick={() => setSheet({ kind: 'expense', expense: null })}>
          Add Expense…
        </Button>
      </Toolbar>
      {s && s.count > 0 && (
        <SpendingTotals s={s} onSettings={() => setSheet({ kind: 'settings' })} />
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {!list.data ? (
          <p className="p-6 text-ink-3">{list.error ?? 'Loading…'}</p>
        ) : rows.length === 0 ? (
          <Empty title={filter === 'all' ? 'No expenses yet' : `No ${filter} expenses`}>
            Add application fees, test fees, courier and visa costs. A planned expense with a due
            date shows on the calendar and in Today, with reminders.
            {!settings.data?.homeCurrency && (
              <div className="mt-3">
                <Button onClick={() => setSheet({ kind: 'settings' })}>Set Home Currency…</Button>
              </div>
            )}
          </Empty>
        ) : (
          <ExpenseTable
            rows={rows}
            resetKey={filter}
            homeCurrency={s?.homeCurrency ?? null}
            showProgram
            selectedId={selected}
            onSelect={(x) => setSelected(x.id)}
            onOpen={(x) => setSheet({ kind: 'expense', expense: x })}
          />
        )}
      </div>
      {sheet?.kind === 'expense' && today && (
        <ExpenseSheet expense={sheet.expense} today={today} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'convert' && settings.data && (
        <ConverterSheet
          settings={settings.data}
          onSettings={() => setSheet({ kind: 'settings' })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'settings' && settings.data && today && (
        <SpendingSettingsSheet
          settings={settings.data}
          today={today}
          missingRates={s?.missingRates ?? []}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  )
}
