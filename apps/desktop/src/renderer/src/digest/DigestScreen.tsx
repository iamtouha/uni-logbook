// Today: the daily digest. The same data the morning notification summarises
// and that "Copy as Markdown" (and the MCP get_digest tool) turns into text.
import { useState, type ReactNode } from 'react'
import {
  countdownText,
  digestMarkdown,
  formatHome,
  formatLocal,
  formatMoney,
  formatZoned,
  partTitle,
  zonedInstant,
  type DashboardItem,
  type EventView,
} from '@uni/core/shared'
import { call, useQuery } from '../lib/api.ts'
import { KindDot } from '../lib/events.tsx'
import { useNav, type Route } from '../lib/nav.tsx'
import { formatDay } from '../lib/people.tsx'
import { Badge, Button, Empty, Segmented, Toolbar, ToolbarTitle } from '../ui/controls.tsx'

type Days = '3' | '7' | '14'

/** Where clicking an event goes: its email, its expense, its letters or its dates. */
export function eventRoute(e: EventView): Route | null {
  if (e.outreachId) return { name: 'outreach', outreachId: e.outreachId }
  if (e.expenseId)
    return e.programId
      ? { name: 'program', id: e.programId, tab: 'spending' }
      : { name: 'spending' }
  if (e.programId)
    return { name: 'program', id: e.programId, tab: e.letterRequestId ? 'letters' : 'dates' }
  return null
}

export function DigestScreen() {
  const nav = useNav()
  const [days, setDays] = useState<Days>('7')
  const q = useQuery('digest:get', { days: Number(days) })
  const [copied, setCopied] = useState(false)
  const d = q.data

  const copy = () => {
    if (!d) return
    void call('clipboard:writeText', { text: digestMarkdown(d) }).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Today"
          subtitle={
            d
              ? `${formatZoned(zonedInstant(d.today, '12:00', d.homeTimezone), d.homeTimezone, 'EEEE, d MMMM')} · ${d.homeTimezone}`
              : undefined
          }
        />
        <Segmented
          label="Look ahead"
          value={days}
          onChange={setDays}
          options={[
            { value: '3', label: '3 days' },
            { value: '7', label: '7 days' },
            { value: '14', label: '14 days' },
          ]}
        />
        <Button onClick={copy} disabled={!d}>
          {copied ? 'Copied' : 'Copy as Markdown'}
        </Button>
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto bg-surface-3">
        {!d ? (
          <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
        ) : d.isEmpty ? (
          <div className="min-h-full bg-surface">
            <Empty title="Nothing needs attention today">
              No dates in the next {d.days} days, no overdue payments or follow-ups, and no missing
              letters.
              {d.unverifiedDates > 0 &&
                ` ${d.unverifiedDates} upcoming ${d.unverifiedDates === 1 ? 'date is' : 'dates are'} not verified yet.`}
            </Empty>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[860px] flex-col gap-5 px-6 py-5">
            <Section title="Due Today" count={d.dueToday.length}>
              {d.dueToday.map((i) => (
                <EventRow key={`${i.event.id}-${i.part}`} i={i} onOpen={nav.go} today />
              ))}
            </Section>
            <Section title={`Next ${d.days} Days`} count={d.upcoming.length}>
              {d.upcoming.map((i) => (
                <EventRow key={`${i.event.id}-${i.part}`} i={i} onOpen={nav.go} />
              ))}
            </Section>
            <Section title="Overdue Payments" count={d.overduePayments.length} alert>
              {d.overduePayments.map((x) => (
                <Row
                  key={x.id}
                  onClick={() =>
                    nav.go(
                      x.programId
                        ? { name: 'program', id: x.programId, tab: 'spending' }
                        : { name: 'spending' },
                    )
                  }
                  title={x.label}
                  detail={[
                    formatMoney(x.amount, x.currency),
                    x.program?.university,
                    `due ${formatDay(x.dueDate)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  aside={`${-(x.daysLeft ?? 0)}d overdue`}
                />
              ))}
            </Section>
            <Section title="Overdue Follow-ups" count={d.overdueFollowUps.length} alert>
              {d.overdueFollowUps.map((o) => (
                <Row
                  key={o.id}
                  onClick={() => nav.go({ name: 'outreach', outreachId: o.id })}
                  title={o.contact.name}
                  detail={[o.program?.university, o.subject, `sent ${formatDay(o.sentAt)}`]
                    .filter(Boolean)
                    .join(' · ')}
                  aside={`${-(o.followUpDaysLeft ?? 0)}d overdue`}
                />
              ))}
            </Section>
            <Section title="Missing Letters" count={d.missingLetters.length} alert>
              {d.missingLetters.map((m) => (
                <Row
                  key={m.id}
                  onClick={() => nav.go({ name: 'program', id: m.id, tab: 'letters' })}
                  title={`${m.university} · ${m.programName}`}
                  detail={`Deadline ${m.deadline.daysLeft === 0 ? 'today' : `in ${m.deadline.daysLeft} days`}`}
                  aside={`${m.received} of ${m.required} in`}
                />
              ))}
            </Section>
            {d.pendingChanges > 0 && (
              <Section title="Waiting for Approval" count={d.pendingChanges}>
                <Row
                  onClick={() => nav.go({ name: 'mcp' })}
                  title={`${d.pendingChanges} MCP ${d.pendingChanges === 1 ? 'change' : 'changes'}`}
                  detail="Review on the MCP screen"
                />
              </Section>
            )}
            {d.unverifiedDates > 0 && (
              <p className="m-0 px-1 text-xs text-ink-3">
                {d.unverifiedDates} upcoming {d.unverifiedDates === 1 ? 'date is' : 'dates are'} not
                verified. Check them on the Dashboard.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Section({
  title,
  count,
  alert,
  children,
}: {
  title: string
  count: number
  alert?: boolean
  children: ReactNode
}) {
  if (count === 0) return null
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <div className="mx-1 flex items-center gap-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold">{title}</h2>
        <Badge tone={alert ? 'red' : 'gray'}>{count}</Badge>
      </div>
      <div className="flex flex-col rounded-lg border border-line bg-surface">{children}</div>
    </section>
  )
}

function Row({
  title,
  detail,
  aside,
  lead,
  onClick,
}: {
  title: ReactNode
  detail?: ReactNode
  aside?: ReactNode
  lead?: ReactNode
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-start gap-3 border-b border-line-soft px-3.5 py-2 text-left last:border-b-0 hover:bg-accent-soft"
    >
      {lead}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{title}</span>
        {detail && <span className="truncate text-xs text-ink-3">{detail}</span>}
      </span>
      {aside && <span className="shrink-0 text-xs font-semibold text-danger-ink">{aside}</span>}
    </button>
  )
}

function EventRow({
  i,
  onOpen,
  today,
}: {
  i: DashboardItem
  onOpen: (r: Route) => void
  today?: boolean
}) {
  const e = i.event
  const m = i.moment
  const route = eventRoute(e)
  const local = !m.allDay && m.local.timezone !== m.home.timezone ? formatLocal(m, false) : null
  return (
    <Row
      onClick={route ? () => onOpen(route) : undefined}
      lead={
        <span className="flex w-[92px] shrink-0 items-center gap-1.5 pt-px">
          <KindDot kind={e.kind} />
          <span className="text-xs text-ink-2 tabular-nums">
            {today ? (m.allDay ? 'All day' : m.home.time) : formatHome(m, false).split(',')[0]}
          </span>
        </span>
      }
      title={
        <>
          {partTitle(e, i.part)}
          {e.program && (
            <span className="font-normal text-ink-2">
              {' '}
              · {e.program.university} · {e.program.programName}
            </span>
          )}
        </>
      }
      detail={[countdownText(i.countdown), local && `${local} local`].filter(Boolean).join(' · ')}
    />
  )
}
