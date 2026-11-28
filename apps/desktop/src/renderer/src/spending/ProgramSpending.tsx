// A program's Spending tab: its expenses and subtotal.
import { useState } from 'react'
import { todayIn, type ExpenseView } from '@uni/core/shared'
import { useQuery } from '../lib/api.ts'
import { Button, Empty } from '../ui/controls.tsx'
import { ExpenseTable, SpendingTotals } from './ExpenseTable.tsx'
import { ExpenseSheet } from './SpendingSheets.tsx'

export function ProgramSpending({ programId }: { programId: string }) {
  const list = useQuery('expenses:list', { programId })
  const summary = useQuery('spending:summary', { programId })
  const profile = useQuery('profile:get')
  const [sheet, setSheet] = useState<{ expense: ExpenseView | null } | null>(null)
  const today = profile.data ? todayIn(profile.data.homeTimezone) : null
  const rows = list.data ?? []

  return (
    <div className="flex min-h-full flex-col bg-surface">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <span className="flex-1 text-xs text-ink-3">
          Fees and costs for this program. Totals use the rates on the Spending screen.
        </span>
        <Button variant="primary" onClick={() => setSheet({ expense: null })}>
          Add Expense…
        </Button>
      </div>
      {summary.data && summary.data.count > 0 && <SpendingTotals s={summary.data} />}
      {!list.data ? (
        <p className="p-6 text-ink-3">{list.error ?? 'Loading…'}</p>
      ) : rows.length === 0 ? (
        <Empty title="No expenses for this program">
          Add its application fee, score reports or courier costs.
        </Empty>
      ) : (
        <ExpenseTable
          rows={rows}
          homeCurrency={summary.data?.homeCurrency ?? null}
          showProgram={false}
          onOpen={(x) => setSheet({ expense: x })}
        />
      )}
      {sheet && today && (
        <ExpenseSheet
          expense={sheet.expense}
          programId={programId}
          today={today}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  )
}
