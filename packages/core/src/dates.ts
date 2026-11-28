// All date and time handling goes through this module. Other code must not do
// bare JS Date arithmetic. Later phases add zoned conversion (date + time +
// IANA timezone → home timezone), countdowns and DST-safe reminders here.
import { format } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'

export type Clock = () => Date

export const systemClock: Clock = () => new Date()

/** Current instant as an ISO-8601 UTC string, used for created_at / updated_at / at columns. */
export function nowIso(clock: Clock = systemClock): string {
  return clock().toISOString()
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
