// Recommenders: each person with every program they're writing for and its status.
import { useState } from 'react'
import {
  LETTER_LABELS,
  LETTER_STATUSES,
  isLetterIn,
  todayIn,
  type LetterStatus,
  type LetterView,
  type Recommender,
  type RecommenderView,
} from '@uni/core/shared'
import { mutate, useQuery } from '../lib/api.ts'
import { useNav } from '../lib/nav.tsx'
import { formatDay } from '../lib/people.tsx'
import { Button, Empty, Toolbar, ToolbarTitle, cx } from '../ui/controls.tsx'
import { LetterSheet, RecommenderSheet } from './LetterSheets.tsx'

export function LetterStatusSelect({ l }: { l: LetterView }) {
  return (
    <select
      aria-label={`Status of the letter from ${l.recommender.name}`}
      value={l.status}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) =>
        void mutate('letters:update', {
          id: l.id,
          patch: { status: e.target.value as LetterStatus },
        })
      }
      className={cx(
        'h-[22px] rounded-[5px] border border-line-strong bg-surface px-1 text-xs',
        isLetterIn(l.status) && 'border-success-line bg-success-soft text-success',
      )}
    >
      {LETTER_STATUSES.map((s) => (
        <option key={s} value={s}>
          {LETTER_LABELS[s]}
        </option>
      ))}
    </select>
  )
}

export function RecommendersScreen() {
  const q = useQuery('recommenders:list')
  const profile = useQuery('profile:get')
  const [sheet, setSheet] = useState<
    | { kind: 'letter'; letter?: LetterView; recommenderId?: string }
    | { kind: 'person'; recommender: Recommender | null }
    | null
  >(null)
  const today = profile.data ? todayIn(profile.data.homeTimezone) : null
  const people = q.data ?? []
  const letters = people.flatMap((p) => p.letters)
  const received = letters.filter((l) => isLetterIn(l.status)).length

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Recommenders"
          subtitle={
            q.data
              ? `${people.length} ${people.length === 1 ? 'person' : 'people'} · ${received} of ${letters.length} letters in`
              : undefined
          }
        />
        <Button onClick={() => setSheet({ kind: 'person', recommender: null })}>
          Add Recommender…
        </Button>
        <Button variant="primary" onClick={() => setSheet({ kind: 'letter' })}>
          Request Letter…
        </Button>
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto bg-surface-3">
        {!q.data ? (
          <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
        ) : people.length === 0 ? (
          <div className="min-h-full bg-surface">
            <Empty title="No recommenders yet">
              Add the people writing your letters, then request a letter for each program. A program
              warns two weeks before its deadline if letters are still missing.
              <div className="mt-3">
                <Button variant="primary" onClick={() => setSheet({ kind: 'letter' })}>
                  Request Letter…
                </Button>
              </div>
            </Empty>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[960px] flex-col gap-5 px-6 py-5">
            {people.map((p) => (
              <Person
                key={p.id}
                p={p}
                onEdit={() => setSheet({ kind: 'person', recommender: p })}
                onRequest={() => setSheet({ kind: 'letter', recommenderId: p.id })}
                onOpenLetter={(l) => setSheet({ kind: 'letter', letter: l })}
              />
            ))}
          </div>
        )}
      </div>
      {sheet?.kind === 'letter' && today && (
        <LetterSheet
          letter={sheet.letter}
          recommenderId={sheet.recommenderId}
          today={today}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'person' && (
        <RecommenderSheet recommender={sheet.recommender} onClose={() => setSheet(null)} />
      )}
    </div>
  )
}

function Person({
  p,
  onEdit,
  onRequest,
  onOpenLetter,
}: {
  p: RecommenderView
  onEdit: () => void
  onRequest: () => void
  onOpenLetter: (l: LetterView) => void
}) {
  const nav = useNav()
  const inCount = p.letters.filter((l) => isLetterIn(l.status)).length
  return (
    <section aria-label={p.name} className="flex flex-col gap-1.5">
      <div className="mx-1 flex items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-full bg-accent-tint text-[11px] font-semibold text-accent-ink">
          {p.name
            .split(/\s+/)
            .filter((w) => /^\p{Lu}/u.test(w) && !/\.$/.test(w))
            .slice(0, 2)
            .map((w) => w[0])
            .join('') || p.name[0]}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[13px] font-semibold">{p.name}</span>
          <span className="truncate text-xs text-ink-3">
            {[p.relation, p.email].filter(Boolean).join(' · ') || 'Recommender'}
          </span>
        </span>
        <span className="text-xs text-ink-2 tabular-nums">
          {inCount} of {p.letters.length} in
        </span>
        <Button size="sm" onClick={onRequest}>
          Request…
        </Button>
        <Button size="sm" onClick={onEdit}>
          Edit
        </Button>
      </div>
      <div className="rounded-lg border border-line bg-surface">
        {p.letters.length === 0 ? (
          <p className="m-0 px-3.5 py-2.5 text-xs text-ink-3">No letters requested yet.</p>
        ) : (
          p.letters.map((l) => (
            <div
              key={l.id}
              className="flex items-center gap-3 border-b border-line-soft px-3.5 py-1.5 text-xs last:border-b-0"
            >
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-[13px] hover:text-accent"
                onClick={() => nav.go({ name: 'program', id: l.program.id, tab: 'letters' })}
              >
                <span className="font-medium">{l.program.university}</span>
                <span className="text-ink-2"> · {l.program.programName}</span>
              </button>
              <span className="w-28 shrink-0 text-ink-3">
                {l.requestedAt ? `Asked ${formatDay(l.requestedAt, true)}` : 'Not asked yet'}
              </span>
              <span className="w-28 shrink-0 text-ink-3">
                {l.reminderDue && !isLetterIn(l.status)
                  ? `Remind ${formatDay(l.reminderDue, true)}`
                  : ''}
              </span>
              <LetterStatusSelect l={l} />
              <Button size="sm" variant="plain" onClick={() => onOpenLetter(l)}>
                Edit
              </Button>
            </div>
          ))
        )}
      </div>
    </section>
  )
}
