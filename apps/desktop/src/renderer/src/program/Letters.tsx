// Letters tab: letter requests for this program against its letter-count field.
import { useState } from 'react'
import { DATE_KIND_LABELS, LETTER_WINDOW_DAYS, isLetterIn, type LetterView } from '@uni/core/shared'
import { useQuery } from '../lib/api.ts'
import { LetterBadge, formatDay, relativeDays } from '../lib/people.tsx'
import { LetterSheet } from '../letters/LetterSheets.tsx'
import { LetterStatusSelect } from '../letters/RecommendersScreen.tsx'
import { Button, Empty, Group } from '../ui/controls.tsx'
import { IconWarning } from '../ui/icons.tsx'

export function Letters({ programId }: { programId: string }) {
  const q = useQuery('letters:forProgram', { programId })
  const [sheet, setSheet] = useState<{ letter?: LetterView } | null>(null)
  if (!q.data) return <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
  const d = q.data
  const required = d.required

  return (
    <div className="mx-auto flex max-w-[880px] flex-col gap-5 px-6 py-5">
      <div
        className={
          d.missing
            ? 'flex items-center gap-4 rounded-lg border border-danger-line bg-danger-soft px-4 py-3'
            : 'flex items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3'
        }
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[11px] font-semibold text-ink-3">Letters in</span>
          <span className="text-[17px] font-semibold tabular-nums">
            {d.received}
            {required !== null && <span className="text-ink-3"> of {required}</span>}
          </span>
          <span className="text-xs text-ink-3">
            {required === null
              ? `Set the “${d.countField}” requirement to say how many letters this program needs.`
              : 'Submitted or confirmed letters count as in.'}
          </span>
        </div>
        <div className="flex flex-col items-end gap-1 text-right">
          <span className="text-[11px] font-semibold text-ink-3">Earliest deadline</span>
          {d.deadline ? (
            <>
              <span>
                {d.deadline.label ?? DATE_KIND_LABELS[d.deadline.kind]} ·{' '}
                {formatDay(d.deadline.date)}
              </span>
              <span className="text-xs text-ink-3">{relativeDays(d.deadline.daysLeft)}</span>
            </>
          ) : (
            <span className="text-ink-3">None upcoming</span>
          )}
        </div>
      </div>
      {d.missing && (
        <p
          role="alert"
          className="m-0 -mt-3 flex items-center gap-1.5 px-1 text-xs font-medium text-danger-ink"
        >
          <IconWarning size={13} />
          {required! - d.received} {required! - d.received === 1 ? 'letter' : 'letters'} missing
          with the deadline {relativeDays(d.deadline!.daysLeft)} (warns {LETTER_WINDOW_DAYS} days
          ahead).
        </p>
      )}
      <Group
        title="Requests"
        actions={
          <Button size="sm" onClick={() => setSheet({})}>
            Request Letter…
          </Button>
        }
      >
        {d.letters.length === 0 ? (
          <Empty title="No letters requested">
            Ask your recommenders for a letter for this program and track each one until it is
            submitted.
          </Empty>
        ) : (
          d.letters.map((l) => (
            <div
              key={l.id}
              className="flex items-center gap-3 border-b border-line-soft px-3.5 py-2 text-xs last:border-b-0"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[13px] font-medium">{l.recommender.name}</span>
                <span className="truncate text-ink-3">
                  {[l.recommender.relation, l.recommender.email].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="w-28 shrink-0 text-ink-3">
                {l.requestedAt ? `Asked ${formatDay(l.requestedAt, true)}` : 'Not asked yet'}
              </span>
              <span className="w-32 shrink-0 text-ink-3">
                {isLetterIn(l.status) ? (
                  <LetterBadge status={l.status} />
                ) : l.reminderDue ? (
                  `Remind ${formatDay(l.reminderDue, true)}`
                ) : (
                  'No reminder'
                )}
              </span>
              <LetterStatusSelect l={l} />
              <Button size="sm" variant="plain" onClick={() => setSheet({ letter: l })}>
                Edit
              </Button>
            </div>
          ))
        )}
      </Group>
      {sheet && (
        <LetterSheet
          letter={sheet.letter}
          programId={programId}
          today={d.today}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  )
}
