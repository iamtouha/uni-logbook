// Shared bits for outreach, letters, checklist and eligibility.
import {
  CHECKLIST_LABELS,
  ELIGIBILITY_LABELS,
  LETTER_LABELS,
  REPLY_LABELS,
  formatZoned,
  zonedInstant,
  type ChecklistStatus,
  type Eligibility,
  type LetterStatus,
  type ProgramRef,
  type ReplyStatus,
} from '@uni/core/shared'
import { Badge } from '../ui/controls.tsx'

const REPLY_TONES: Record<ReplyStatus, 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'orange'> = {
  waiting: 'blue',
  positive: 'green',
  no_funding: 'orange',
  negative: 'red',
  no_reply: 'gray',
}

export function ReplyBadge({ status }: { status: ReplyStatus }) {
  return <Badge tone={REPLY_TONES[status]}>{REPLY_LABELS[status]}</Badge>
}

const LETTER_TONES: Record<LetterStatus, 'gray' | 'blue' | 'green'> = {
  pending: 'gray',
  invited: 'blue',
  submitted: 'green',
  confirmed: 'green',
}

export function LetterBadge({ status }: { status: LetterStatus }) {
  return <Badge tone={LETTER_TONES[status]}>{LETTER_LABELS[status]}</Badge>
}

export const CHECKLIST_COLORS: Record<ChecklistStatus, string> = {
  todo: '#a1a1a6',
  in_progress: '#2f5bd3',
  done: '#1a6b3c',
  not_needed: '#c7c7cc',
}
export { CHECKLIST_LABELS }

/** Meets / doesn't meet / check manually, with the reasons as a tooltip. */
export function EligibilityBadge({ e, short }: { e: Eligibility; short?: boolean }) {
  const tone = e.result === 'meets' ? 'green' : e.result === 'fails' ? 'red' : 'amber'
  const label = short
    ? e.result === 'meets'
      ? '✓'
      : e.result === 'fails'
        ? '✕'
        : '?'
    : ELIGIBILITY_LABELS[e.result]
  return (
    <span
      title={`${ELIGIBILITY_LABELS[e.result]}${e.reasons.length ? `: ${e.reasons.join('; ')}` : ''}`}
    >
      <Badge tone={tone}>{label}</Badge>
    </span>
  )
}

/** "28 Nov 2026" (or "28 Nov" with `noYear`) for a plain calendar date. */
export function formatDay(date: string | null | undefined, noYear = false): string {
  if (!date) return ''
  return formatZoned(zonedInstant(date, '12:00', 'UTC'), 'UTC', noYear ? 'd MMM' : 'd MMM yyyy')
}

/** "in 3 days", "today", "2 days ago". */
export function relativeDays(days: number): string {
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}

export function programLabel(p: ProgramRef | null | undefined): string {
  return p ? `${p.university} · ${p.programName}` : ''
}
