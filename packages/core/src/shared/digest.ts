// Daily digest text: markdown for "Copy as Markdown" and MCP, and one line for
// the morning notification. Web-safe.
import { REMINDER_TIME, countdownText, formatZoned, todayIn, zonedInstant } from '../dates.ts'
import { formatHome, formatLocal, partTitle, programName } from './events.ts'
import type { DashboardItem, Digest, OutreachView } from './model.ts'
import { formatMoney } from './spending.ts'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Sun 29 Nov 2026" for a 'YYYY-MM-DD' date. */
function formatDay(date: string, withYear = true): string {
  return formatZoned(
    new Date(`${date}T12:00:00Z`),
    'UTC',
    withYear ? 'EEE d MMM yyyy' : 'EEE d MMM',
  )
}

function itemLine(i: DashboardItem, withDate: boolean): string {
  const m = i.moment
  const when = withDate
    ? formatHome(m, false)
    : m.allDay
      ? 'all day'
      : formatHome(m, false).split(', ')[1]!
  const local =
    !m.allDay && m.local.timezone !== m.home.timezone ? ` (${formatLocal(m, false)} local)` : ''
  const prog = programName(i.event)
  const left = withDate ? ` — ${countdownText(i.countdown)}` : ''
  return `- ${when}${local} — **${partTitle(i.event, i.part)}**${prog ? ` — ${prog}` : ''}${left}`
}

function followUpLine(o: OutreachView): string {
  const where = o.program ? ` (${o.program.university})` : ''
  const late = o.followUpDaysLeft === null ? '' : `, ${plural(-o.followUpDaysLeft, 'day')} overdue`
  return `- ${o.contact.name}${where} — emailed ${formatDay(o.sentAt, false)}${late}`
}

export function digestMarkdown(d: Digest): string {
  const out = [`# Today — ${formatDay(d.today)}`, '']
  const section = (title: string, lines: string[]) => {
    if (lines.length) out.push(`## ${title}`, '', ...lines, '')
  }
  section(
    'Due today',
    d.dueToday.map((i) => itemLine(i, false)),
  )
  section(
    `Next ${plural(d.days, 'day')}`,
    d.upcoming.map((i) => itemLine(i, true)),
  )
  section(
    'Overdue payments',
    d.overduePayments.map((x) => {
      const prog = x.program ? ` — ${x.program.university} · ${x.program.programName}` : ''
      const late = x.daysLeft === null ? '' : ` (${plural(-x.daysLeft, 'day')} overdue)`
      return `- **${x.label}**: ${formatMoney(x.amount, x.currency)}${prog} — due ${formatDay(x.dueDate!, false)}${late}`
    }),
  )
  section('Overdue follow-ups', d.overdueFollowUps.map(followUpLine))
  section(
    'Missing letters',
    d.missingLetters.map(
      (m) =>
        `- ${m.university} · ${m.programName} — ${m.received} of ${m.required} letters in, deadline ${formatDay(m.deadline.date, false)} (${plural(m.deadline.daysLeft, 'day')} left)`,
    ),
  )
  const also: string[] = []
  if (d.pendingChanges)
    also.push(`- ${plural(d.pendingChanges, 'MCP change')} waiting for approval`)
  if (d.unverifiedDates) also.push(`- ${plural(d.unverifiedDates, 'upcoming date')} not verified`)
  section('Also', also)
  if (d.isEmpty && !also.length) out.push('Nothing needs attention today.', '')
  return out.join('\n').trimEnd() + '\n'
}

/** "2 due today · 1 overdue payment · 1 follow-up overdue", for the morning notification. */
export function digestSummaryLine(d: Digest): string {
  const parts: string[] = []
  if (d.dueToday.length) parts.push(`${d.dueToday.length} due today`)
  if (d.upcoming.length) parts.push(`${d.upcoming.length} in the next ${plural(d.days, 'day')}`)
  if (d.overduePayments.length) parts.push(plural(d.overduePayments.length, 'overdue payment'))
  if (d.overdueFollowUps.length)
    parts.push(`${plural(d.overdueFollowUps.length, 'follow-up')} overdue`)
  if (d.missingLetters.length)
    parts.push(`${plural(d.missingLetters.length, 'program')} missing letters`)
  if (d.pendingChanges) parts.push(`${plural(d.pendingChanges, 'MCP change')} to approve`)
  return parts.join(' · ') || 'Nothing needs attention today.'
}

/** Settings key: the morning digest notification (on by default). */
export const DIGEST_NOTIFICATION_SETTING = 'digest_notification'

/**
 * Today's morning digest notification: due at the reminder time (09:00) in my
 * home zone. The key ends with that instant, like reminder keys, so fired keys
 * are pruned the same way.
 */
export function digestMoment(homeTz: string, at: Date): { key: string; at: Date } {
  const today = todayIn(homeTz, () => at)
  const due = zonedInstant(today, REMINDER_TIME, homeTz)
  return { key: `digest|${today}|${due.toISOString()}`, at: due }
}
