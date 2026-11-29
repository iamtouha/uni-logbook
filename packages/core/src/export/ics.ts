// iCalendar (RFC 5545) export of date events, for a one-off .ics file and the
// live calendar file Calendar.app can subscribe to. Timed events are written
// as UTC instants; all-day events as plain dates.
import { addDaysToDate, formatZoned, type Moment } from '../dates.ts'
import {
  DATE_KIND_LABELS,
  formatLocal,
  partTitle,
  programName,
  spanTitle,
} from '../shared/events.ts'
import type { EventView } from '../shared/model.ts'
import { UNVERIFIED_LABELS } from '../shared/events.ts'

function escapeText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/([,;])/g, '\\$1')
}

/** Folds a content line at 75 octets (UTF-8), continuation lines start with a space. */
function fold(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let current = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > (out.length ? 74 : 75)) {
      out.push(current)
      current = ''
      size = 0
    }
    current += ch
    size += n
  }
  out.push(current)
  return out.join('\r\n ')
}

function utcStamp(iso: string): string {
  return formatZoned(new Date(iso), 'UTC', "yyyyMMdd'T'HHmmss'Z'")
}

function dateValue(date: string): string {
  return date.replace(/-/g, '')
}

function description(e: EventView, m: Moment | null): string {
  const lines = [programName(e)]
  if (m && !m.allDay) lines.push(`Local time: ${formatLocal(m)} (${m.local.timezone})`)
  if (e.unverifiedReasons.length)
    lines.push(`Unverified: ${e.unverifiedReasons.map((r) => UNVERIFIED_LABELS[r]).join(', ')}`)
  if (e.note) lines.push('', e.note)
  if (e.sourceUrl) lines.push('', `Source: ${e.sourceUrl}`)
  return lines.filter((l, i) => l !== '' || i > 0).join('\n')
}

function vevent(
  uid: string,
  stamp: string,
  summary: string,
  e: EventView,
  timing: { allDay: true; from: string; to: string } | { allDay: false; at: string },
  m: Moment | null,
): string[] {
  const lines = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`]
  if (timing.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dateValue(timing.from)}`)
    lines.push(`DTEND;VALUE=DATE:${dateValue(timing.to)}`)
  } else {
    lines.push(`DTSTART:${utcStamp(timing.at)}`)
  }
  lines.push(`SUMMARY:${escapeText(summary)}`)
  lines.push(`DESCRIPTION:${escapeText(description(e, m))}`)
  lines.push(`CATEGORIES:${escapeText(DATE_KIND_LABELS[e.kind])}`)
  if (e.sourceUrl) lines.push(`URL:${e.sourceUrl}`)
  lines.push(`LAST-MODIFIED:${utcStamp(e.updatedAt)}`)
  lines.push('END:VEVENT')
  return lines
}

function point(m: Moment) {
  return m.allDay
    ? ({ allDay: true, from: m.local.date, to: addDaysToDate(m.local.date, 1) } as const)
    : ({ allDay: false, at: m.instant } as const)
}

/**
 * One VEVENT per event. An application window (an event with an end date) is
 * an "opens" and a "closes" event, or one all-day span when `spans` is set.
 */
export function eventsToIcs(
  events: EventView[],
  opts: { name: string; spans?: boolean; now: Date },
): string {
  const stamp = utcStamp(opts.now.toISOString())
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Uni Logbook//Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.name)}`,
  ]
  for (const e of events) {
    const who = e.program ? ` · ${e.program.university}` : ''
    if (e.end && opts.spans) {
      lines.push(
        ...vevent(
          `${e.id}@uni-logbook`,
          stamp,
          `${spanTitle(e)}${who}`,
          e,
          { allDay: true, from: e.date, to: addDaysToDate(e.endDate!, 1) },
          e.end,
        ),
      )
      continue
    }
    lines.push(
      ...vevent(
        `${e.id}@uni-logbook`,
        stamp,
        `${partTitle(e, 'start')}${who}`,
        e,
        point(e.start),
        e.start,
      ),
    )
    if (e.end) {
      lines.push(
        ...vevent(
          `${e.id}-closes@uni-logbook`,
          stamp,
          `${partTitle(e, 'end')}${who}`,
          e,
          point(e.end),
          e.end,
        ),
      )
    }
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}
