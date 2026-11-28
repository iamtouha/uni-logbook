// All date and time handling goes through this module. Other code must not do
// bare JS Date arithmetic. Later phases add zoned conversion (date + time +
// IANA timezone → home timezone), countdowns and DST-safe reminders here.
import { format } from 'date-fns'

/** Current instant as an ISO-8601 UTC string, used for created_at / updated_at / at columns. */
export function nowIso(clock: () => Date = () => new Date()): string {
  return clock().toISOString()
}

/** Local wall-clock stamp for backup file names: YYYYMMDD-HHmm. */
export function backupStamp(at: Date): string {
  return format(at, 'yyyyMMdd-HHmm')
}
