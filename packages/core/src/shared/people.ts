// Outreach, letters and checklist: labels and the pure rules behind the
// dashboard warnings. Web-safe.
import type { ChecklistStatus, LetterStatus, ReplyStatus } from '../enums.ts'

export const REPLY_LABELS: Record<ReplyStatus, string> = {
  waiting: 'Waiting',
  positive: 'Positive',
  no_funding: 'No funding',
  negative: 'Negative',
  no_reply: 'No reply',
}

export const LETTER_LABELS: Record<LetterStatus, string> = {
  pending: 'Pending',
  invited: 'Invited',
  submitted: 'Submitted',
  confirmed: 'Confirmed',
}

export const CHECKLIST_LABELS: Record<ChecklistStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  not_needed: 'Not needed',
}

/** Default for the follow-up-days setting. */
export const DEFAULT_FOLLOW_UP_DAYS = 10
/** Setting naming the count field that holds how many letters a program needs. */
export const LETTER_COUNT_FIELD_SETTING = 'letter_count_field'
export const DEFAULT_LETTER_COUNT_FIELD = 'lor_count'
/** Missing letters warn this many days before the earliest deadline. */
export const LETTER_WINDOW_DAYS = 14

/** A letter that has arrived. */
export function isLetterIn(status: LetterStatus): boolean {
  return status === 'submitted' || status === 'confirmed'
}

/** Letters still to come keep their reminder date. */
export function letterNeedsReminder(status: LetterStatus): boolean {
  return !isLetterIn(status)
}

/** Only an email still waiting for a reply has a follow-up date. */
export function outreachNeedsFollowUp(status: ReplyStatus): boolean {
  return status === 'waiting'
}

/**
 * Missing letters: fewer letters in than the program needs, with its
 * earliest upcoming deadline at most 14 days away.
 */
export function lettersMissing(
  required: number | null | undefined,
  received: number,
  deadlineDaysLeft: number | null,
): boolean {
  if (!required || required <= 0) return false
  if (deadlineDaysLeft === null || deadlineDaysLeft < 0) return false
  return deadlineDaysLeft <= LETTER_WINDOW_DAYS && received < required
}
