// All date and time handling goes through this module. Other code must not do
// bare JS Date arithmetic. Web-safe (no Node imports): the renderer uses it
// through '@uni/core/shared'.
//
// A date event is a calendar date, an optional wall time and an IANA zone (the
// university's). Its moment is that wall time in that zone; screens show it
// converted to the home zone from my_profile. Day counts and reminders step
// calendar days in a zone, never 24-hour blocks, so DST changes cannot shift
// them.
import { format } from 'date-fns'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'

export type Clock = () => Date

export const systemClock: Clock = () => new Date()

/** Current instant as an ISO-8601 UTC string, used for created_at / updated_at / at columns. */
export function nowIso(clock: Clock = systemClock): string {
  return clock().toISOString()
}

/** The instant `days` × 24 h before now, as an ISO-8601 UTC string (Recently Deleted cutoff). */
export function isoDaysAgo(days: number, clock: Clock = systemClock): string {
  return new Date(clock().getTime() - days * 86_400_000).toISOString()
}

/** Local wall-clock stamp for backup file names: YYYYMMDD-HHmm. */
export function backupStamp(at: Date): string {
  return format(at, 'yyyyMMdd-HHmm')
}

/** Today's calendar date ('YYYY-MM-DD') in an IANA time zone. */
export function todayIn(timezone: string, clock: Clock = systemClock): string {
  return formatInTimeZone(clock(), timezone, 'yyyy-MM-dd')
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Next calendar date with this month and day on or after `today`
 * ('YYYY-MM-DD'). A day past the end of the month is clamped (Feb 30 → Feb 28/29).
 * Used for template dates such as "final deadline ~Dec 15".
 */
export function nextOccurrence(month: number, day: number, today: string): string {
  const [y] = today.split('-').map(Number) as [number]
  const make = (year: number) =>
    `${year}-${pad(month)}-${pad(Math.min(day, daysInMonth(year, month)))}`
  const thisYear = make(y)
  return thisYear >= today ? thisYear : make(y + 1)
}

/** True when 'YYYY-MM-DD' names a real calendar day. */
export function isCalendarDate(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)
}

/**
 * Calendar date and wall time of a spreadsheet date cell. Spreadsheet dates
 * carry no time zone; readers hand them over as UTC instants, so the UTC
 * fields are the wall-clock values the sheet shows.
 */
export function sheetDateParts(d: Date): { date: string; time: string | null } {
  const date = formatInTimeZone(d, 'UTC', 'yyyy-MM-dd')
  const time = formatInTimeZone(d, 'UTC', 'HH:mm')
  return { date, time: time === '00:00' ? null : time }
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

export type LooseDate = {
  date: string
  /** The text had no year; the next occurrence after today was used. */
  yearGuessed: boolean
  /** Numeric day/month order could not be told apart; month first was used. */
  ambiguous: boolean
  /** Wall time found in the text ('HH:mm'), if any. */
  time: string | null
}

function monthNumber(word: string): number | undefined {
  return MONTHS[word.toLowerCase().slice(0, word.toLowerCase().startsWith('sept') ? 4 : 3)]
}

function parseTime(text: string): string | null {
  const t = text.toLowerCase()
  if (/\bnoon\b/.test(t)) return '12:00'
  if (/\bmidnight\b/.test(t)) return '23:59'
  const ampm = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\b/.exec(t)
  if (ampm) {
    let h = Number(ampm[1]) % 12
    if (ampm[3] === 'p') h += 12
    const min = Number(ampm[2] ?? 0)
    if (h < 24 && min < 60) return `${pad(h)}:${pad(min)}`
  }
  const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t)
  return h24 ? `${pad(Number(h24[1]))}:${h24[2]}` : null
}

/**
 * Finds a calendar date in free text such as "Dec 15, 2026", "15 December
 * 2026", "2026-12-15", "12/15/2026" or "Jan 10" (no year: the next
 * occurrence on or after `today`). Returns null when there is no date.
 */
export function parseLooseDate(text: string, today: string): LooseDate | null {
  const s = text.replace(/(\d)(st|nd|rd|th)\b/gi, '$1')
  const time = parseTime(s)
  const done = (y: number | null, m: number, d: number, ambiguous = false): LooseDate | null => {
    const year = y ?? Number(nextOccurrence(m, d, today).slice(0, 4))
    const date = `${year}-${pad(m)}-${pad(d)}`
    if (!isCalendarDate(date)) return null
    return { date, yearGuessed: y === null, ambiguous, time }
  }

  let m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s)
  if (m) return done(Number(m[1]), Number(m[2]), Number(m[3]))

  const month =
    '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
  m = new RegExp(`\\b${month}\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`, 'i').exec(s)
  if (m) return done(m[3] ? Number(m[3]) : null, monthNumber(m[1]!)!, Number(m[2]))
  m = new RegExp(`\\b(\\d{1,2})\\s+${month}(?:,?\\s+(\\d{4}))?\\b`, 'i').exec(s)
  if (m) return done(m[3] ? Number(m[3]) : null, monthNumber(m[2]!)!, Number(m[1]))

  m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(s)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    if (a > 12) return done(Number(m[3]), b, a)
    return done(Number(m[3]), a, b, b <= 12 && a !== b)
  }
  return null
}

// ── Zoned moments ──────────────────────────────────────────────────────────

/** Wall time used for a deadline that has no time of its own. */
export const DEADLINE_DEFAULT_TIME = '23:59'
/** Home-zone wall time at which "N days before" reminders fire. */
export const REMINDER_TIME = '09:00'

/** Kinds whose name ends in `_deadline` (final, priority, funding, …). */
export function isDeadlineKind(kind: string): boolean {
  return kind.endsWith('_deadline')
}

/** 'YYYY-MM-DD' plus `days` calendar days (negative to go back). */
export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** Calendar days from `from` to `to` (both 'YYYY-MM-DD'); negative when `to` is earlier. */
export function daysBetweenDates(from: string, to: string): number {
  const utc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number]
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/** The instant at which wall-clock `date` + `time` ('HH:mm') happens in `timezone`. */
export function zonedInstant(date: string, time: string, timezone: string): Date {
  return fromZonedTime(`${date}T${time}:00`, timezone)
}

/** Wall-clock date and time of an instant in a zone. */
export function wallClock(at: Date, timezone: string): { date: string; time: string } {
  return {
    date: formatInTimeZone(at, timezone, 'yyyy-MM-dd'),
    time: formatInTimeZone(at, timezone, 'HH:mm'),
  }
}

/** Short zone name at that instant, e.g. "MST", "GMT+6". */
export function zoneAbbreviation(at: Date, timezone: string): string {
  return formatInTimeZone(at, timezone, 'zzz')
}

/** Long zone name at that instant, e.g. "Mountain Standard Time". */
export function zoneLongName(at: Date, timezone: string): string {
  return formatInTimeZone(at, timezone, 'zzzz')
}

/** Formats an instant in a zone with a date-fns pattern. */
export function formatZoned(at: Date, timezone: string, pattern: string): string {
  return formatInTimeZone(at, timezone, pattern)
}

/** `minutes` later (negative: earlier). Exact elapsed time, not wall-clock. */
export function addMinutes(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * 60_000)
}

/** The same wall-clock time `days` calendar days later in `timezone` (DST-safe). */
export function addDaysInZone(at: Date, days: number, timezone: string): Date {
  const w = wallClock(at, timezone)
  const seconds = formatInTimeZone(at, timezone, 'ss.SSS')
  return fromZonedTime(`${addDaysToDate(w.date, days)}T${w.time}:${seconds}`, timezone)
}

export type MomentInput = { kind: string; date: string; time: string | null; timezone: string }

export type Moment = {
  /** UTC instant, ISO-8601. All-day events use local midnight. */
  instant: string
  /** No wall time (and not a deadline): shown on its own date, not converted. */
  allDay: boolean
  /** Where the event happens: the university's zone. */
  local: { date: string; time: string | null; timezone: string; zone: string; zoneName: string }
  /** Converted to the home zone. All-day events keep their local date. */
  home: { date: string; time: string | null; timezone: string; zone: string }
}

/**
 * A date event's moment: `date` + `time` in its own zone (deadlines without a
 * time use 23:59), converted to the home zone.
 */
export function eventMoment(e: MomentInput, homeTz: string): Moment {
  const time = e.time ?? (isDeadlineKind(e.kind) ? DEADLINE_DEFAULT_TIME : null)
  const at = zonedInstant(e.date, time ?? '00:00', e.timezone)
  const home = wallClock(at, homeTz)
  return {
    instant: at.toISOString(),
    allDay: time === null,
    local: {
      date: e.date,
      time,
      timezone: e.timezone,
      zone: zoneAbbreviation(at, e.timezone),
      zoneName: zoneLongName(at, e.timezone),
    },
    home:
      time === null
        ? { date: e.date, time: null, timezone: homeTz, zone: zoneAbbreviation(at, homeTz) }
        : { ...home, timezone: homeTz, zone: zoneAbbreviation(at, homeTz) },
  }
}

export type Countdown = {
  /** Whole calendar days left, stepping days in `timezone` (DST-safe). */
  days: number
  hours: number
  minutes: number
  overdue: boolean
}

/**
 * Time left from `now` until `target`. Days are counted by stepping calendar
 * days at the same wall time in `timezone`, so a day that is 23 or 25 hours
 * long across a DST change still counts as one day.
 */
export function countdown(target: Date, now: Date, timezone: string): Countdown {
  const overdue = target.getTime() < now.getTime()
  const [from, to] = overdue ? [target, now] : [now, target]
  const fromWall = wallClock(from, timezone)
  const toWall = wallClock(to, timezone)
  let days = daysBetweenDates(fromWall.date, toWall.date)
  let anchor = addDaysInZone(from, days, timezone)
  while (days > 0 && anchor.getTime() > to.getTime()) {
    days -= 1
    anchor = addDaysInZone(from, days, timezone)
  }
  const rest = Math.floor((to.getTime() - anchor.getTime()) / 60_000)
  return { days, hours: Math.floor(rest / 60), minutes: rest % 60, overdue }
}

/** "4 days, 3 hours", "5 h 20 min", "12 min" (no "in"/"ago"). */
export function countdownSpan(c: Countdown): string {
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  if (c.days > 0)
    return c.hours > 0 ? `${unit(c.days, 'day')}, ${unit(c.hours, 'hour')}` : unit(c.days, 'day')
  if (c.hours > 0) return c.minutes > 0 ? `${c.hours} h ${c.minutes} min` : `${c.hours} h`
  return `${Math.max(c.minutes, 1)} min`
}

/** "in 4 days, 3 hours" or "2 days ago". */
export function countdownText(c: Countdown): string {
  return c.overdue ? `${countdownSpan(c)} ago` : `in ${countdownSpan(c)}`
}

// ── Rules on date events ───────────────────────────────────────────────────

export type VerifyInput = { verified: boolean; isEstimated: boolean; timezoneAssumed: boolean }
export type UnverifiedReason = 'not_verified' | 'estimated' | 'timezone_assumed'

/** Why a date event counts as unverified; empty = verified. */
export function unverifiedReasons(e: VerifyInput): UnverifiedReason[] {
  const out: UnverifiedReason[] = []
  if (!e.verified) out.push('not_verified')
  if (e.isEstimated) out.push('estimated')
  if (e.timezoneAssumed) out.push('timezone_assumed')
  return out
}

export function isUnverified(e: VerifyInput): boolean {
  return unverifiedReasons(e).length > 0
}

/**
 * The next deadline: the earliest event whose kind ends in `_deadline` and
 * whose moment is at or after `now`.
 */
export function nextDeadline<T extends MomentInput>(
  events: T[],
  now: Date,
  homeTz: string,
): T | null {
  let best: { e: T; at: number } | null = null
  for (const e of events) {
    if (!isDeadlineKind(e.kind)) continue
    const at = Date.parse(eventMoment(e, homeTz).instant)
    if (at < now.getTime()) continue
    if (!best || at < best.at) best = { e, at }
  }
  return best?.e ?? null
}

export type Urgency = 'overdue' | 'critical' | 'soon' | 'upcoming' | 'later'

/** Urgency by calendar days left in the home zone. */
export function urgency(daysLeft: number): Urgency {
  if (daysLeft < 0) return 'overdue'
  if (daysLeft <= 2) return 'critical'
  if (daysLeft <= 7) return 'soon'
  if (daysLeft <= 14) return 'upcoming'
  return 'later'
}

export type ReminderMoment = {
  /** Days before the event, from remind_days_before. */
  daysBefore: number
  /** When the reminder is due (UTC ISO). */
  at: string
}

/**
 * When each `remind_days_before` reminder is due: 09:00 home time, that many
 * calendar days before the event's home-zone date. A reminder never falls
 * after the event itself (a same-day event at 08:00 is reminded at 08:00).
 */
export function reminderMoments(
  eventInstant: string,
  daysBefore: number[],
  homeTz: string,
): ReminderMoment[] {
  const event = new Date(eventInstant)
  const homeDate = wallClock(event, homeTz).date
  const seen = new Set<number>()
  return daysBefore
    .filter((n) => Number.isInteger(n) && n >= 0 && !seen.has(n) && seen.add(n))
    .sort((a, b) => b - a)
    .map((n) => {
      const at = zonedInstant(addDaysToDate(homeDate, -n), REMINDER_TIME, homeTz)
      return { daysBefore: n, at: (at.getTime() > event.getTime() ? event : at).toISOString() }
    })
}
