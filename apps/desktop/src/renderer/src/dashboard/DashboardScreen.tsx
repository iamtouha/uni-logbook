import { useState, type ReactNode } from 'react'
import {
  countdownSpan,
  eventTitle,
  formatHome,
  formatLocal,
  formatZoned,
  isDeadlineKind,
  partTitle,
  zoneCity,
  zonedInstant,
  type Dashboard,
  type DashboardItem,
  formatMoney,
} from '@uni/core/shared'
import { eventRoute } from '../digest/DigestScreen.tsx'
import { useQuery } from '../lib/api.ts'
import { KindDot, UnverifiedBadge, URGENCY_COLORS, When } from '../lib/events.tsx'
import { STAGE_LABELS } from '../lib/labels.ts'
import { useNav } from '../lib/nav.tsx'
import {
  Badge,
  Button,
  Empty,
  Segmented,
  Select,
  Tag,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'

type Show = 'all' | 'deadlines' | 'openings'
const TAG_FIELD_KEY = 'dashboard.tagField'

function storedTagField(): string | null {
  try {
    return localStorage.getItem(TAG_FIELD_KEY)
  } catch {
    return null
  }
}

/** Home screen: what is due in the next 30 days and what needs attention. */
export function DashboardScreen() {
  const nav = useNav()
  const [tagField, setTagField] = useState<string | null>(storedTagField)
  const q = useQuery('dashboard:get', { tagField })
  const d = q.data

  const pickTagField = (key: string) => {
    setTagField(key)
    try {
      localStorage.setItem(TAG_FIELD_KEY, key)
    } catch {
      // per-viewer convenience only
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Dashboard"
          subtitle={
            d
              ? `${formatZoned(zonedInstant(d.today, '12:00', d.homeTimezone), d.homeTimezone, 'EEEE, d MMMM')} · ${d.homeTimezone}`
              : undefined
          }
        />
        <Button onClick={() => nav.go({ name: 'calendar' })}>Open Calendar</Button>
      </Toolbar>
      {!d ? (
        <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-auto">
            <Upcoming d={d} />
            <Unverified d={d} />
          </div>
          <aside
            aria-label="Needs attention"
            className="flex w-[320px] shrink-0 flex-col gap-4 overflow-auto border-l border-line bg-surface-2 p-4"
          >
            <Tiles d={d} />
            <OpensThisMonth d={d} />
            <OverdueFollowUps d={d} />
            <MissingLetters d={d} />
            <Spending />
            <Pipeline d={d} onTagField={pickTagField} />
          </aside>
        </div>
      )}
    </div>
  )
}

function groupOf(daysLeft: number): string {
  if (daysLeft <= 6) return 'Next 7 Days'
  if (daysLeft <= 13) return 'In 1–2 Weeks'
  return 'Later This Month'
}

function dueText(i: DashboardItem): string {
  if (i.daysLeft === 0) return i.countdown.overdue ? 'Earlier today' : 'Today'
  if (i.daysLeft === 1) return 'Tomorrow'
  return `${i.daysLeft} days`
}

function Upcoming({ d }: { d: Dashboard }) {
  const nav = useNav()
  const [show, setShow] = useState<Show>('all')
  const [local, setLocal] = useState(true)
  const rows = d.upcoming.filter((i) =>
    show === 'all'
      ? true
      : show === 'deadlines'
        ? isDeadlineKind(i.event.kind) || i.part === 'end'
        : i.event.kind === 'application_opens' && i.part === 'start',
  )
  const groups: { label: string; rows: DashboardItem[] }[] = []
  for (const r of rows) {
    const label = groupOf(r.daysLeft)
    const last = groups[groups.length - 1]
    if (last?.label === label) last.rows.push(r)
    else groups.push({ label, rows: [r] })
  }

  return (
    <section aria-labelledby="upcoming" className="flex flex-col">
      <div className="flex h-11 items-center gap-3 border-b border-line px-4">
        <h2 id="upcoming" className="m-0 text-[13px] font-semibold">
          Next 30 Days
        </h2>
        <span className="text-xs text-ink-3">
          {rows.length} {rows.length === 1 ? 'date' : 'dates'}
        </span>
        <span className="flex-1" />
        <Segmented
          label="Show"
          size="sm"
          value={show}
          onChange={setShow}
          options={[
            { value: 'all', label: 'All' },
            { value: 'deadlines', label: 'Deadlines' },
            { value: 'openings', label: 'Openings' },
          ]}
        />
        <label className="flex items-center gap-1.5 text-xs text-ink-2">
          <input
            type="checkbox"
            className="accent-accent"
            checked={local}
            onChange={(e) => setLocal(e.target.checked)}
          />
          University time
        </label>
      </div>
      {rows.length === 0 ? (
        <Empty title="Nothing due in the next 30 days">
          Add dates on a program’s Dates tab; they show here and in the calendar.
        </Empty>
      ) : (
        groups.map((g) => (
          <div key={g.label}>
            <div className="border-b border-line-soft bg-surface-2 px-4 pt-2 pb-1 text-[11px] font-semibold text-ink-3">
              {g.label}
            </div>
            {g.rows.map((i) => {
              const e = i.event
              const m = i.moment
              return (
                <button
                  key={`${e.id}-${i.part}`}
                  type="button"
                  onClick={() => {
                    const r = eventRoute(e)
                    if (r) nav.go(r)
                  }}
                  className="flex w-full items-start gap-3 border-b border-line-soft px-4 py-2 text-left hover:bg-accent-soft"
                >
                  <span className="flex w-[84px] shrink-0 flex-col">
                    <span className="font-medium">{formatHome(m, false).split(',')[0]}</span>
                    <span className="text-xs text-ink-3 tabular-nums">
                      {m.allDay ? 'All day' : m.home.time}
                    </span>
                  </span>
                  <span
                    className="flex w-[96px] shrink-0 items-center gap-1.5 pt-px text-xs font-semibold"
                    style={{ color: URGENCY_COLORS[i.urgency] }}
                  >
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full"
                      style={{ background: URGENCY_COLORS[i.urgency] }}
                    />
                    {dueText(i)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">
                      <span className="font-semibold">{partTitle(e, i.part)}</span>
                      {e.program && (
                        <span>
                          {' '}
                          · {e.program.university} · {e.program.programName}
                        </span>
                      )}
                    </span>
                    {local && (
                      <span className="truncate text-xs text-ink-3">
                        {m.allDay
                          ? `All day · ${zoneCity(m.local.timezone)}`
                          : `${formatLocal(m, false)} · ${m.local.timezone}`}
                        {e.end &&
                          i.part === 'start' &&
                          ` · window closes ${formatLocal(e.end, false)}`}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">
                    {e.unverifiedReasons.length > 0 && (
                      <UnverifiedBadge reasons={e.unverifiedReasons} />
                    )}
                    {e.program?.fieldTags.slice(0, 2).map((t) => (
                      <Tag key={t}>{t}</Tag>
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
        ))
      )}
    </section>
  )
}

function Unverified({ d }: { d: Dashboard }) {
  const nav = useNav()
  const { dates, fields } = d.unverified
  if (dates.length === 0 && fields.length === 0) return null
  return (
    <section aria-labelledby="unverified" className="mt-4 flex flex-col">
      <div className="flex h-9 items-center gap-3 border-y border-line bg-surface-2 px-4">
        <h2 id="unverified" className="m-0 text-[13px] font-semibold">
          Needs Verification
        </h2>
        <span className="text-xs text-ink-3">Marked not verified, or estimated</span>
      </div>
      {dates.map((e) => (
        <button
          key={e.id}
          type="button"
          onClick={() => e.programId && nav.go({ name: 'program', id: e.programId, tab: 'dates' })}
          className="flex w-full items-center gap-3 border-b border-line-soft px-4 py-2 text-left hover:bg-accent-soft"
        >
          <KindDot kind={e.kind} />
          <span className="w-44 shrink-0 truncate font-medium">{eventTitle(e)}</span>
          <span className="min-w-0 flex-1 truncate text-ink-2">
            {e.program?.university} · {e.program?.programName}
          </span>
          <span className="w-44 shrink-0 text-xs">
            <When m={e.start} compact />
          </span>
          <span className="flex w-52 shrink-0 flex-wrap justify-end gap-1">
            <UnverifiedBadge reasons={e.unverifiedReasons} all />
          </span>
        </button>
      ))}
      {fields.map((f) => (
        <button
          key={f.programId}
          type="button"
          onClick={() => nav.go({ name: 'program', id: f.programId, tab: 'requirements' })}
          className="flex w-full items-center gap-3 border-b border-line-soft px-4 py-2 text-left hover:bg-accent-soft"
        >
          <KindDot color="#c98a2b" />
          <span className="w-44 shrink-0 truncate font-medium">
            {f.labels.length} {f.labels.length === 1 ? 'requirement' : 'requirements'}
          </span>
          <span className="min-w-0 flex-1 truncate text-ink-2">
            {f.university} · {f.programName}
          </span>
          <span className="w-96 shrink-0 truncate text-right text-xs text-ink-3">
            {f.labels.join(', ')}
          </span>
        </button>
      ))}
    </section>
  )
}

function Tile({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: ReactNode
  sub: ReactNode
  tone?: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2.5">
      <span className="text-[11px] font-semibold text-ink-3">{label}</span>
      <span className="truncate text-[20px] font-semibold tabular-nums" style={{ color: tone }}>
        {value}
      </span>
      <span className="truncate text-xs text-ink-3">{sub}</span>
    </div>
  )
}

function Tiles({ d }: { d: Dashboard }) {
  const n = d.nextDeadline
  const unverified =
    d.unverified.dates.length + d.unverified.fields.reduce((s, f) => s + f.labels.length, 0)
  return (
    <div className="grid grid-cols-2 gap-2">
      <Tile
        label="Next deadline"
        value={n ? countdownSpan(n.countdown).split(',')[0] : '—'}
        tone={n && n.countdown.days <= 7 ? 'var(--color-warning)' : undefined}
        sub={n?.program ? `${n.program.university}` : 'None upcoming'}
      />
      <Tile
        label="Overdue follow-ups"
        value={d.overdueFollowUps.length}
        tone={d.overdueFollowUps.length ? 'var(--color-danger-ink)' : undefined}
        sub={d.overdueFollowUps.length ? 'No reply yet' : 'All caught up'}
      />
      <Tile
        label="Missing letters"
        value={d.missingLetters.reduce((n, m) => n + (m.required - m.received), 0)}
        tone={d.missingLetters.length ? 'var(--color-danger-ink)' : undefined}
        sub={
          d.missingLetters.length
            ? `${d.missingLetters.length} ${d.missingLetters.length === 1 ? 'program' : 'programs'}`
            : 'None due in 14 days'
        }
      />
      <Tile
        label="Unverified"
        value={unverified}
        tone={unverified ? 'var(--color-warning)' : undefined}
        sub="Values and dates"
      />
    </div>
  )
}

function Panel({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  )
}

function OverdueFollowUps({ d }: { d: Dashboard }) {
  const nav = useNav()
  return (
    <Panel
      title="Overdue Follow-ups"
      actions={
        d.overdueFollowUps.length > 0 && <Badge tone="red">{d.overdueFollowUps.length}</Badge>
      }
    >
      {d.overdueFollowUps.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No emails waiting past their follow-up date.</p>
      ) : (
        <div className="flex flex-col rounded-lg border border-line bg-surface">
          {d.overdueFollowUps.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => nav.go({ name: 'outreach', outreachId: o.id })}
              className="flex flex-col border-b border-line-soft px-3 py-2 text-left last:border-b-0 hover:bg-accent-soft"
            >
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{o.contact.name}</span>
                <span className="shrink-0 text-xs font-semibold text-danger-ink">
                  {-(o.followUpDaysLeft ?? 0)}d overdue
                </span>
              </span>
              <span className="truncate text-xs text-ink-3">
                {[o.program?.university, o.subject].filter(Boolean).join(' · ') ||
                  `Sent ${o.sentAt}`}
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function MissingLetters({ d }: { d: Dashboard }) {
  const nav = useNav()
  return (
    <Panel
      title="Missing Letters"
      actions={d.missingLetters.length > 0 && <Badge tone="red">{d.missingLetters.length}</Badge>}
    >
      {d.missingLetters.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">
          No program is short of letters within 14 days of its deadline.
        </p>
      ) : (
        <div className="flex flex-col rounded-lg border border-line bg-surface">
          {d.missingLetters.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => nav.go({ name: 'program', id: m.id, tab: 'letters' })}
              className="flex flex-col border-b border-line-soft px-3 py-2 text-left last:border-b-0 hover:bg-accent-soft"
            >
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{m.university}</span>
                <span className="shrink-0 text-xs font-semibold text-danger-ink tabular-nums">
                  {m.received} of {m.required} in
                </span>
              </span>
              <span className="truncate text-xs text-ink-3">
                {m.programName} · deadline{' '}
                {m.deadline.daysLeft === 0 ? 'today' : `in ${m.deadline.daysLeft} days`}
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function Spending() {
  const nav = useNav()
  const q = useQuery('spending:summary', {})
  const s = q.data
  if (!s || s.count === 0) return null
  const money = (n: number) => (s.homeCurrency ? formatMoney(n, s.homeCurrency) : '—')
  const rows: [string, string, string?][] = [
    ['Paid', money(s.paid)],
    ['Planned', money(s.planned)],
  ]
  if (s.remaining !== null)
    rows.push([
      'Remaining of budget',
      money(s.remaining),
      s.remaining < 0 ? 'var(--color-danger-ink)' : undefined,
    ])
  return (
    <Panel
      title="Spending"
      actions={s.overdue > 0 && <Badge tone="red">{s.overdue} overdue</Badge>}
    >
      <button
        type="button"
        onClick={() => nav.go({ name: 'spending' })}
        className="flex flex-col rounded-lg border border-line bg-surface text-left hover:bg-accent-soft"
      >
        {rows.map(([label, value, tone]) => (
          <span
            key={label}
            className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5 last:border-b-0"
          >
            <span className="flex-1 text-xs text-ink-2">{label}</span>
            <span className="font-medium tabular-nums" style={{ color: tone }}>
              {value}
            </span>
          </span>
        ))}
        {s.unconverted.length > 0 && (
          <span className="px-3 py-1.5 text-xs text-ink-3">
            {s.homeCurrency ? `No rate for ${s.missingRates.join(', ')}` : 'No home currency set'}
          </span>
        )}
      </button>
    </Panel>
  )
}

function OpensThisMonth({ d }: { d: Dashboard }) {
  const nav = useNav()
  const month = formatZoned(zonedInstant(d.today, '12:00', d.homeTimezone), d.homeTimezone, 'MMMM')
  return (
    <Panel title={`Opening in ${month}`}>
      {d.opensThisMonth.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No application windows open this month.</p>
      ) : (
        <div className="flex flex-col rounded-lg border border-line bg-surface">
          {d.opensThisMonth.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() =>
                e.programId && nav.go({ name: 'program', id: e.programId, tab: 'dates' })
              }
              className="flex flex-col border-b border-line-soft px-3 py-2 text-left last:border-b-0 hover:bg-accent-soft"
            >
              <span className="truncate font-medium">{e.program?.university}</span>
              <span className="truncate text-xs text-ink-3">
                {formatHome(e.start, false)}
                {e.end && ` – closes ${formatHome(e.end, false)}`}
                {e.daysLeft < 0 && ' · open now'}
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function Pipeline({ d, onTagField }: { d: Dashboard; onTagField: (key: string) => void }) {
  const max = Math.max(1, ...d.stageCounts.map((s) => s.count))
  return (
    <Panel title="Pipeline">
      {d.stageCounts.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No programs yet.</p>
      ) : (
        <div className="grid grid-cols-[88px_1fr_24px] items-center gap-x-2 gap-y-1.5 text-xs">
          {d.stageCounts.map((s) => (
            <Bar key={s.stage} label={STAGE_LABELS[s.stage]} count={s.count} max={max} />
          ))}
        </div>
      )}
      {d.tagFields.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          <label className="flex items-center gap-2 text-xs text-ink-2">
            By tag
            <Select
              aria-label="Tag field to count by"
              value={d.tagField ?? ''}
              onChange={(e) => onTagField(e.target.value)}
              className="h-[22px] text-xs"
            >
              {d.tagFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {d.tagCounts.map((t) => (
              <span key={t.value} className="inline-flex items-center gap-1 text-xs">
                {t.value ? (
                  <Tag>{`${d.tagField}:${t.value}`}</Tag>
                ) : (
                  <span className="text-ink-3">No value</span>
                )}
                <strong className="tabular-nums">{t.count}</strong>
              </span>
            ))}
          </div>
        </div>
      )}
    </Panel>
  )
}

function Bar({ label, count, max }: { label: string; count: number; max: number }) {
  return (
    <>
      <span className="truncate text-ink-2">{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-track">
        <span
          className="block h-full rounded-full bg-accent"
          style={{ width: `${(count / max) * 100}%` }}
        />
      </span>
      <span className="text-right font-semibold tabular-nums">{count}</span>
    </>
  )
}
