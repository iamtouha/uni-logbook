// Display text for date events, shared by the renderer, notifications and the
// .ics export. Web-safe.
import { countdownText, formatZoned, type Moment, type UnverifiedReason } from '../dates.ts'
import type { DateEventKind } from '../enums.ts'
import type { EventView } from './model.ts'

export const DATE_KIND_LABELS: Record<DateEventKind, string> = {
  application_opens: 'Application opens',
  priority_deadline: 'Priority deadline',
  funding_deadline: 'Funding deadline',
  final_deadline: 'Final deadline',
  scholarship_deadline: 'Scholarship deadline',
  lor_deadline: 'Letter deadline',
  document_deadline: 'Document deadline',
  interview: 'Interview',
  test_date: 'Test date',
  decision_expected: 'Decision expected',
  offer_response: 'Offer response',
  follow_up: 'Follow-up',
  payment_due: 'Payment due',
  custom: 'Custom',
}

export const UNVERIFIED_LABELS: Record<UnverifiedReason, string> = {
  not_verified: 'Not verified',
  estimated: 'Estimated',
  timezone_assumed: 'Time zone assumed',
}

/** "Final deadline", or the event's own label when it has one. */
export function eventTitle(e: Pick<EventView, 'kind' | 'label'>): string {
  return e.label?.trim() || DATE_KIND_LABELS[e.kind]
}

/** Title for a whole span (an application window shown from open to close). */
export function spanTitle(e: Pick<EventView, 'kind' | 'label'>): string {
  if (e.label?.trim()) return e.label.trim()
  return e.kind === 'application_opens' ? 'Application window' : DATE_KIND_LABELS[e.kind]
}

/** Title for one part of an event: an application window has "opens" and "closes". */
export function partTitle(e: Pick<EventView, 'kind' | 'label'>, part: 'start' | 'end'): string {
  if (part === 'end') return e.label?.trim() ? `${e.label.trim()} closes` : 'Applications close'
  return eventTitle(e)
}

/** "University · Program", or "" for an event without a program. */
export function programName(e: Pick<EventView, 'program'>): string {
  return e.program ? `${e.program.university} · ${e.program.programName}` : ''
}

/** "Wed 2 Dec 2026, 12:59" in the moment's home zone (date only when all-day). */
export function formatHome(m: Moment, withYear = true): string {
  const at = new Date(m.instant)
  if (m.allDay) return formatZoned(at, m.local.timezone, withYear ? 'EEE d MMM yyyy' : 'EEE d MMM')
  return formatZoned(at, m.home.timezone, withYear ? 'EEE d MMM yyyy, HH:mm' : 'EEE d MMM, HH:mm')
}

/** "Tue 1 Dec 2026, 23:59 MST" in the university's zone. */
export function formatLocal(m: Moment, withYear = true): string {
  const at = new Date(m.instant)
  const pattern = withYear ? 'EEE d MMM yyyy' : 'EEE d MMM'
  if (m.allDay) return formatZoned(at, m.local.timezone, pattern)
  return `${formatZoned(at, m.local.timezone, `${pattern}, HH:mm`)} ${m.local.zone}`
}

/** City part of an IANA zone: "America/New_York" → "New York". */
export function zoneCity(timezone: string): string {
  return (timezone.split('/').pop() ?? timezone).replace(/_/g, ' ')
}

/** Desktop notification text for a reminder. */
export function reminderText(
  e: EventView,
  part: 'start' | 'end',
  daysBefore: number,
): { title: string; body: string } {
  const m = part === 'end' ? e.end! : e.start
  const c = part === 'end' ? e.endCountdown! : e.countdown
  const when = daysBefore === 0 && c.days === 0 && !c.overdue ? 'today' : countdownText(c)
  const lines = [
    programName(e),
    `${formatHome(m)}${m.allDay ? '' : ` (${zoneCity(m.home.timezone)})`}`,
  ]
  if (!m.allDay && m.local.timezone !== m.home.timezone) lines.push(`${formatLocal(m)} local`)
  return { title: `${partTitle(e, part)} ${when}`, body: lines.filter(Boolean).join('\n') }
}
