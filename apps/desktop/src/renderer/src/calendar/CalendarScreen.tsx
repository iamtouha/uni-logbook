import { useMemo, useRef, useState, type ReactNode } from 'react'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import listPlugin from '@fullcalendar/list'
import interactionPlugin from '@fullcalendar/interaction'
import type { EventDropArg, EventInput } from '@fullcalendar/core'
import {
  DATE_EVENT_KINDS,
  DATE_KIND_LABELS,
  DEGREE_LEVELS,
  STAGES,
  addDaysToDate,
  formatZoned,
  isDeadlineKind,
  partTitle,
  spanTitle,
  wallClock,
  zonedInstant,
  type DateEventKind,
  type EventView,
  type FieldDefinition,
  type Stage,
} from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { KIND_COLORS, NO_VALUE_COLOR, OPTION_PALETTE } from '../lib/events.tsx'
import { LEVEL_LABELS, STAGE_LABELS } from '../lib/labels.ts'
import { calendarFeedUrl, isWeb } from '../lib/host.ts'
import { useNav } from '../lib/nav.tsx'
import {
  Button,
  ConfirmSheet,
  ErrorText,
  IconButton,
  Segmented,
  Select,
  Sheet,
  Toolbar,
  cx,
} from '../ui/controls.tsx'
import { IconBack, IconExport } from '../ui/icons.tsx'

type ViewName = 'dayGridMonth' | 'timeGridWeek' | 'listMonth'
const CLOSED_STAGES: Stage[] = ['accepted', 'rejected', 'declined', 'withdrawn']

type Filters = {
  country: string
  level: string
  /** '' = all, 'active' = not accepted/rejected/declined/withdrawn, or one stage. */
  stage: string
  /** '' = all, 'deadlines' = *_deadline and window closes, or one kind. */
  kind: string
  /** Select field key → chosen option ('' = any). */
  fields: Record<string, string>
}

type Part = 'start' | 'end' | 'span'
type Pending = { info: EventDropArg; event: EventView; part: Part; days: number; minutes: number }

const WARNING_COLOR = '#d93025'

function matches(e: EventView, f: Filters, part: 'start' | 'end' | 'span'): boolean {
  const p = e.program
  if (f.country && p?.country !== f.country) return false
  if (f.level && p?.degreeLevel !== f.level) return false
  if (f.stage === 'active' && p && CLOSED_STAGES.includes(p.stage)) return false
  if (f.stage && f.stage !== 'active' && p?.stage !== f.stage) return false
  if (f.kind === 'deadlines' && !(isDeadlineKind(e.kind) || part === 'end')) return false
  if (f.kind && f.kind !== 'deadlines' && e.kind !== f.kind) return false
  for (const [key, value] of Object.entries(f.fields)) {
    if (value && !(p?.selectValues[key] ?? []).includes(value)) return false
  }
  return true
}

/** Floating wall-clock string: the calendar runs in UTC mode and shows home times as-is. */
function floating(date: string, time: string | null): string {
  return time ? `${date}T${time}:00` : date
}

/** Month / week / list of every date, in my time zone, filtered and coloured. */
export function CalendarScreen() {
  const nav = useNav()
  const q = useQuery('calendar:list')
  const fieldsQ = useQuery('fields:list')
  const cal = useRef<FullCalendar>(null)
  const [view, setView] = useState<ViewName>('dayGridMonth')
  const [title, setTitle] = useState('')
  const [range, setRange] = useState<{ start: string; end: string } | null>(null)
  const [filters, setFilters] = useState<Filters>({
    country: '',
    level: '',
    stage: 'active',
    kind: '',
    fields: {},
  })
  const [colorBy, setColorBy] = useState<string>('kind')
  const [spans, setSpans] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [liveOpen, setLiveOpen] = useState(false)

  const data = q.data
  const homeTz = data?.homeTimezone ?? 'UTC'
  const selectFields = useMemo(
    () =>
      (fieldsQ.data ?? []).filter(
        (f) => (f.type === 'select' || f.type === 'multi_select') && f.scope === 'global',
      ),
    [fieldsQ.data],
  )
  const colorField = useMemo(
    () => selectFields.find((f) => f.key === colorBy) ?? null,
    [selectFields, colorBy],
  )
  const countries = useMemo(
    () =>
      [
        ...new Set((data?.events ?? []).map((e) => e.program?.country).filter(Boolean)),
      ].sort() as string[],
    [data],
  )

  const { inputs, visibleIds } = useMemo(() => {
    const optionIndex = new Map((colorField?.options ?? []).map((o, i) => [o.value, i]))
    const colorOf = (e: EventView): string => {
      if (!colorField) return KIND_COLORS[e.kind]
      const v = e.program?.selectValues[colorField.key]?.[0]
      const i = v === undefined ? undefined : optionIndex.get(v)
      return i === undefined ? NO_VALUE_COLOR : OPTION_PALETTE[i % OPTION_PALETTE.length]!
    }
    const warnings = new Map((data?.warnings ?? []).map((w) => [w.eventId, w]))
    const inputs: EventInput[] = []
    const visible = new Set<string>()
    const inRange = (from: string, to = from) => !range || (from < range.end && to >= range.start)
    for (const e of data?.events ?? []) {
      const warning = warnings.get(e.id)
      const color = warning ? WARNING_COLOR : colorOf(e)
      const who = e.program ? ` · ${e.program.university}` : ''
      const mark = `${warning ? '⚠ ' : ''}${e.isEstimated ? '~ ' : ''}`
      const base = {
        backgroundColor: warning ? 'var(--color-danger-soft)' : `${color}26`,
        borderColor: color,
        textColor: warning ? 'var(--color-danger-ink)' : 'var(--color-ink)',
        classNames: cx(
          'uni-event',
          e.unverifiedReasons.length > 0 && 'is-unverified',
          warning && 'has-warning',
        ).split(' '),
      }
      const push = (part: Part, input: EventInput, from: string, to?: string) => {
        if (!matches(e, filters, part)) return
        inputs.push({
          ...base,
          ...input,
          id: `${e.id}:${part}`,
          extendedProps: { eventId: e.id, part },
        })
        if (inRange(from, to)) visible.add(e.id)
      }
      if (e.end && spans) {
        push(
          'span',
          {
            title: `${mark}${spanTitle(e)}${who}`,
            start: e.date,
            end: addDaysToDate(e.endDate!, 1),
            allDay: true,
          },
          e.date,
          e.endDate!,
        )
        continue
      }
      const s = e.start
      push(
        'start',
        {
          title: `${mark}${e.end ? 'Opens' : partTitle(e, 'start')}${who}`,
          start: floating(s.allDay ? s.local.date : s.home.date, s.home.time),
          allDay: s.allDay,
        },
        s.home.date,
      )
      if (e.end) {
        push(
          'end',
          {
            title: `${mark}Closes${who}`,
            start: floating(e.end.home.date, e.end.home.time),
            allDay: false,
          },
          e.end.home.date,
        )
      }
    }
    return { inputs, visibleIds: [...visible] }
  }, [data, filters, spans, colorField, range])

  const warningOf = (id: string) => data?.warnings.find((w) => w.eventId === id)?.kind
  const api = () => cal.current?.getApi()
  const byId = useMemo(() => new Map((data?.events ?? []).map((e) => [e.id, e])), [data])

  function onDrop(info: EventDropArg) {
    const { eventId, part } = info.event.extendedProps as { eventId: string; part: Part }
    const event = byId.get(eventId)
    const d = info.delta
    if (!event || d.years || d.months) {
      info.revert()
      return
    }
    setError(null)
    setPending({ info, event, part, days: d.days, minutes: Math.round(d.milliseconds / 60_000) })
  }

  async function confirmMove() {
    if (!pending) return
    setBusy(true)
    try {
      await mutate('dates:reschedule', {
        id: pending.event.id,
        edge: pending.part,
        days: pending.days,
        minutes: pending.minutes,
      })
      setPending(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function cancelMove() {
    pending?.info.revert()
    setPending(null)
  }

  async function exportIcs() {
    setError(null)
    try {
      await call('calendar:exportIcs', { eventIds: visibleIds, spans })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const setFilter = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }))

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <h1 className="m-0 min-w-[150px] text-[15px] font-semibold">{title}</h1>
        <div className="inline-flex overflow-hidden rounded-md border border-line-strong bg-surface shadow-[0_.5px_1px_rgba(0,0,0,.06)]">
          <IconButton
            label="Previous"
            className="h-6 w-[26px] rounded-none"
            onClick={() => api()?.prev()}
          >
            <IconBack size={12} />
          </IconButton>
          <button
            type="button"
            className="h-6 border-x border-line px-2.5 text-xs"
            onClick={() => api()?.today()}
          >
            Today
          </button>
          <IconButton
            label="Next"
            className="h-6 w-[26px] rounded-none"
            onClick={() => api()?.next()}
          >
            <IconBack size={12} className="rotate-180" />
          </IconButton>
        </div>
        <span className="flex-1" />
        <Segmented
          label="View"
          value={view}
          onChange={(v) => {
            setView(v)
            api()?.changeView(v)
          }}
          options={[
            { value: 'timeGridWeek', label: 'Week' },
            { value: 'dayGridMonth', label: 'Month' },
            { value: 'listMonth', label: 'List' },
          ]}
        />
        <span className="flex-1" />
        <ErrorText>{error}</ErrorText>
        <Button size="sm" onClick={() => void exportIcs()} disabled={visibleIds.length === 0}>
          <IconExport size={13} />
          Export .ics
        </Button>
        <Button size="sm" onClick={() => setLiveOpen(true)}>
          <span aria-hidden="true" className="size-[7px] rounded-full bg-[#1f8a4c]" />
          Live Feed
        </Button>
      </Toolbar>

      <div className="flex h-[34px] shrink-0 items-center gap-3.5 overflow-x-auto border-b border-line px-4 text-xs whitespace-nowrap text-ink-2">
        <FilterSelect
          label="Country"
          value={filters.country}
          onChange={(country) => setFilter({ country })}
        >
          <option value="">All</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Level"
          value={filters.level}
          onChange={(level) => setFilter({ level })}
        >
          <option value="">All</option>
          {DEGREE_LEVELS.map((l) => (
            <option key={l} value={l}>
              {LEVEL_LABELS[l]}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Stage"
          value={filters.stage}
          onChange={(stage) => setFilter({ stage })}
        >
          <option value="active">Active</option>
          <option value="">All</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABELS[s]}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="Kind" value={filters.kind} onChange={(kind) => setFilter({ kind })}>
          <option value="">All kinds</option>
          <option value="deadlines">Deadlines only</option>
          {DATE_EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {DATE_KIND_LABELS[k]}
            </option>
          ))}
        </FilterSelect>
        {selectFields.map((f) => (
          <FieldFilter
            key={f.id}
            field={f}
            value={filters.fields[f.key] ?? ''}
            onChange={(v) => setFilter({ fields: { ...filters.fields, [f.key]: v } })}
          />
        ))}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-line" />
        <label className="inline-flex items-center gap-1.5">
          <input
            type="checkbox"
            className="m-0 accent-accent"
            checked={spans}
            onChange={(e) => setSpans(e.target.checked)}
          />
          Windows as spans
        </label>
        <span className="flex-1" />
        <FilterSelect label="Colour by" value={colorBy} onChange={setColorBy}>
          <option value="kind">Kind</option>
          {selectFields.map((f) => (
            <option key={f.id} value={f.key}>
              {f.label}
            </option>
          ))}
        </FilterSelect>
      </div>

      <div className="uni-calendar min-h-0 flex-1 px-2 pt-1">
        {data ? (
          <FullCalendar
            ref={cal}
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
            initialView={view}
            headerToolbar={false}
            timeZone="UTC"
            now={() => {
              const w = wallClock(new Date(), homeTz)
              return floating(w.date, w.time)
            }}
            firstDay={1}
            height="100%"
            events={inputs}
            eventDisplay="block"
            editable
            eventDurationEditable={false}
            eventAllow={(drop, dragged) => !!dragged && drop.allDay === dragged.allDay}
            eventDrop={onDrop}
            eventClick={(arg) => {
              const e = byId.get((arg.event.extendedProps as { eventId: string }).eventId)
              if (!e) return
              if (e.outreachId) nav.go({ name: 'outreach', outreachId: e.outreachId })
              else if (e.programId)
                nav.go({
                  name: 'program',
                  id: e.programId,
                  tab:
                    e.letterRequestId || warningOf(e.id) === 'missing_letters'
                      ? 'letters'
                      : 'dates',
                })
            }}
            eventDidMount={(arg) => {
              const id = (arg.event.extendedProps as { eventId: string }).eventId
              const w = data?.warnings.find((x) => x.eventId === id)
              if (w) arg.el.title = w.text
            }}
            eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
            slotLabelFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
            dayMaxEvents={4}
            dayHeaderFormat={
              view === 'timeGridWeek' ? { weekday: 'short', day: 'numeric' } : { weekday: 'short' }
            }
            listDayFormat={{ weekday: 'long', day: 'numeric', month: 'long' }}
            listDaySideFormat={false}
            nowIndicator
            scrollTime="08:00:00"
            datesSet={(arg) => {
              setTitle(arg.view.title)
              setRange({ start: arg.startStr.slice(0, 10), end: arg.endStr.slice(0, 10) })
            }}
            noEventsContent="No dates in this period"
          />
        ) : (
          <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
        )}
      </div>

      <Legend colorField={colorField} homeTz={homeTz} />

      {pending && (
        <ConfirmSheet
          open
          title="Move this date?"
          busy={busy}
          confirmLabel="Move Date"
          onClose={cancelMove}
          onConfirm={() => void confirmMove()}
          message={<MoveSummary p={pending} error={error} />}
        />
      )}
      {liveOpen && <LiveFeedSheet onClose={() => setLiveOpen(false)} />}
    </div>
  )
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  children: ReactNode
}) {
  return (
    <label className="inline-flex items-center gap-1.5">
      {label}
      <Select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-5 w-auto max-w-[150px] text-xs"
      >
        {children}
      </Select>
    </label>
  )
}

function FieldFilter({
  field,
  value,
  onChange,
}: {
  field: FieldDefinition
  value: string
  onChange: (v: string) => void
}) {
  return (
    <FilterSelect label={field.label} value={value} onChange={onChange}>
      <option value="">All</option>
      {(field.options ?? []).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </FilterSelect>
  )
}

function MoveSummary({ p, error }: { p: Pending; error: string | null }) {
  const e = p.event
  const what = `${p.part === 'end' ? partTitle(e, 'end') : p.part === 'span' ? 'Application window' : partTitle(e, 'start')}${e.program ? ` · ${e.program.university}` : ''}`
  const fromDate = p.part === 'end' ? e.endDate! : e.date
  const toDate = addDaysToDate(fromDate, p.days)
  const fmt = (d: string) => formatZoned(zonedInstant(d, '12:00', 'UTC'), 'UTC', 'EEE d MMM yyyy')
  const shift =
    p.minutes !== 0
      ? ` and ${p.minutes > 0 ? 'later' : 'earlier'} by ${Math.abs(p.minutes) >= 60 ? `${Math.abs(p.minutes) / 60} h` : `${Math.abs(p.minutes)} min`}`
      : ''
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0">
        <strong>{what}</strong>
      </p>
      <p className="m-0">
        {p.days !== 0 ? (
          <>
            From {fmt(fromDate)} to <strong>{fmt(toDate)}</strong>
          </>
        ) : (
          'Same day'
        )}
        {shift}, in the university’s time zone ({e.timezone}).
        {p.part === 'span' &&
          e.endDate &&
          ` The window then closes on ${fmt(addDaysToDate(e.endDate, p.days))}.`}
      </p>
      <p className="m-0 text-xs text-ink-3">The change is written to the change history.</p>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

function Legend({ colorField, homeTz }: { colorField: FieldDefinition | null; homeTz: string }) {
  const entries: { label: string; color: string }[] = colorField
    ? [
        ...(colorField.options ?? []).map((o, i) => ({
          label: `${colorField.key}:${o.value}`,
          color: OPTION_PALETTE[i % OPTION_PALETTE.length]!,
        })),
        { label: 'No value', color: NO_VALUE_COLOR },
      ]
    : (
        [
          'application_opens',
          'final_deadline',
          'priority_deadline',
          'funding_deadline',
          'scholarship_deadline',
          'interview',
          'decision_expected',
          'follow_up',
          'payment_due',
        ] as DateEventKind[]
      ).map((k) => ({ label: DATE_KIND_LABELS[k], color: KIND_COLORS[k] }))
  entries.push({ label: '⚠ Overdue follow-up · missing letters', color: WARNING_COLOR })
  return (
    <div className="flex h-8 shrink-0 items-center gap-3 overflow-x-auto border-t border-line bg-surface-2 px-4 text-[11px] whitespace-nowrap text-ink-2">
      {entries.map((e) => (
        <span key={e.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-2.5 w-3 rounded-sm border"
            style={{ background: `${e.color}26`, borderColor: e.color }}
          />
          {e.label}
        </span>
      ))}
      <span className="flex-1" />
      <span className="text-ink-3">Times in {homeTz} · ~ estimated · drag to reschedule</span>
    </div>
  )
}

function LiveFeedSheet({ onClose }: { onClose: () => void }) {
  const q = useQuery('calendar:liveFile')
  const info = q.data
  return (
    <Sheet
      open
      title="Live Calendar Feed"
      subtitle="An .ics file of every date, rewritten after each change."
      onClose={onClose}
      width={520}
      footer={
        <>
          <span className="flex-1" />
          {isWeb ? (
            <Button onClick={() => void call('clipboard:writeText', { text: calendarFeedUrl() })}>
              Copy URL
            </Button>
          ) : (
            <Button onClick={() => void call('calendar:revealLiveFile')} disabled={!info}>
              Show in Finder
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {info ? (
        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-line px-3.5 py-2.5">
            <div className="selectable font-mono text-xs break-all">
              {isWeb ? calendarFeedUrl() : info.path}
            </div>
            <div className="mt-1 text-xs text-ink-3">
              {info.updatedAt
                ? `Updated ${formatZoned(new Date(info.updatedAt), Intl.DateTimeFormat().resolvedOptions().timeZone, 'd MMM yyyy, HH:mm')} · ${info.events} dates`
                : 'Not written yet'}
            </div>
          </div>
          {isWeb ? (
            <p className="m-0 text-ink-2">
              Subscribe to this URL in your calendar app (Calendar.app: File › New Calendar
              Subscription; Google Calendar: Other calendars › From URL). If the server sits behind
              a login, the calendar app must be able to pass it.
            </p>
          ) : (
            <p className="m-0 text-ink-2">
              In Calendar.app choose File › New Calendar Subscription and enter{' '}
              <span className="selectable font-mono text-xs">file://{info.path}</span>. Calendar.app
              then follows the file as the tracker changes.
            </p>
          )}
        </div>
      ) : (
        <p className="text-ink-3">{q.error ?? 'Loading…'}</p>
      )}
    </Sheet>
  )
}
