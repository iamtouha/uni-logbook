// Shared bits for showing date events: kind colours, badges and the
// "home time / university time" pair.
import {
  UNVERIFIED_LABELS,
  formatHome,
  formatLocal,
  zoneCity,
  type DateEventKind,
  type Moment,
  type UnverifiedReason,
  type Urgency,
} from '@uni/core/shared'
import { Badge } from '../ui/controls.tsx'

export const KIND_COLORS: Record<DateEventKind, string> = {
  application_opens: '#2f9e44',
  priority_deadline: '#e8710a',
  funding_deadline: '#8e44ad',
  final_deadline: '#d93025',
  scholarship_deadline: '#b07d00',
  lor_deadline: '#0f8f8c',
  document_deadline: '#a0522d',
  interview: '#2f5bd3',
  test_date: '#5856d6',
  decision_expected: '#5f7d8e',
  offer_response: '#c2307a',
  follow_up: '#8e8e93',
  payment_due: '#6b8e23',
  custom: '#6e6e73',
}

/** Colours for the options of a select field, in option order. */
export const OPTION_PALETTE = [
  '#2f5bd3',
  '#e8710a',
  '#2f9e44',
  '#8e44ad',
  '#d93025',
  '#0f8f8c',
  '#b07d00',
  '#c2307a',
]
export const NO_VALUE_COLOR = '#a1a1a6'

export const URGENCY_TONES: Record<Urgency, 'red' | 'orange' | 'amber' | 'blue' | 'gray'> = {
  overdue: 'red',
  critical: 'red',
  soon: 'orange',
  upcoming: 'blue',
  later: 'gray',
}

export const URGENCY_COLORS: Record<Urgency, string> = {
  overdue: 'var(--color-danger-ink)',
  critical: '#d93025',
  soon: '#e8710a',
  upcoming: '#2f5bd3',
  later: '#a1a1a6',
}

/** Verified, or why not: one badge for all reasons, or one per reason with `all`. */
export function UnverifiedBadge({ reasons, all }: { reasons: UnverifiedReason[]; all?: boolean }) {
  if (reasons.length === 0) return <Badge tone="green">Verified</Badge>
  if (all) {
    return (
      <>
        {reasons.map((r) => (
          <Badge key={r} tone="amber">
            {UNVERIFIED_LABELS[r]}
          </Badge>
        ))}
      </>
    )
  }
  return (
    <span title={reasons.map((r) => UNVERIFIED_LABELS[r]).join(', ')}>
      <Badge tone="amber">
        {reasons.length === 1 ? UNVERIFIED_LABELS[reasons[0]!] : 'Unverified'}
      </Badge>
    </span>
  )
}

/** Home time first; the university's own time and zone underneath. */
export function When({ m, compact }: { m: Moment; compact?: boolean }) {
  const differs = !m.allDay && m.local.timezone !== m.home.timezone
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">
        {formatHome(m, !compact)}
        {!m.allDay && <span className="text-ink-3"> · {zoneCity(m.home.timezone)}</span>}
      </span>
      {differs ? (
        <span
          className="truncate text-[11px] text-ink-3"
          title={`${m.local.zoneName} (${m.local.timezone})`}
        >
          {formatLocal(m, !compact)} · {zoneCity(m.local.timezone)}
        </span>
      ) : m.allDay ? (
        <span className="truncate text-[11px] text-ink-3">
          All day · {zoneCity(m.local.timezone)}
        </span>
      ) : null}
    </span>
  )
}

export function KindDot({ kind, color }: { kind?: DateEventKind; color?: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ background: color ?? (kind ? KIND_COLORS[kind] : NO_VALUE_COLOR) }}
    />
  )
}
