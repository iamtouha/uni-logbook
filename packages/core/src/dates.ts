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
