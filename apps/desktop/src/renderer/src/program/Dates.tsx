import { useMemo, useState } from 'react'
import {
  DATE_EVENT_KINDS,
  DATE_KIND_LABELS,
  countdownText,
  eventMoment,
  eventTitle,
  formatHome,
  formatLocal,
  isDeadlineKind,
  isValidTimezone,
  zoneCity,
  type DateEventKind,
  type EventView,
  type ProgramDates,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { KindDot, UnverifiedBadge, When } from '../lib/events.tsx'
import {
  Button,
  Checkbox,
  ConfirmSheet,
  Empty,
  ErrorText,
  FormRow,
  Group,
  Select,
  Sheet,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'

const ALL_ZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

/** Dates tab: every date of one program, in my time zone and the university's. */
export function Dates({ programId }: { programId: string }) {
  const q = useQuery('dates:forProgram', { programId })
  const [editing, setEditing] = useState<EventView | 'new' | null>(null)

  if (!q.data) return <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
  const d = q.data

  return (
    <div className="mx-auto flex max-w-[880px] flex-col gap-5 px-6 py-5">
      <NextDeadline data={d} />
      <Group
        title="Dates"
        actions={
          <>
            <span className="text-xs text-ink-3">
              Shown in {zoneCity(d.homeTimezone)} time; the university’s time underneath
            </span>
            <Button size="sm" onClick={() => setEditing('new')}>
              Add Date…
            </Button>
          </>
        }
      >
        {d.events.length === 0 ? (
          <Empty title="No dates yet">
            Add when applications open, each deadline, interviews and decision dates. Each is stored
            in the university’s time zone.
          </Empty>
        ) : (
          d.events.map((e) => <DateRow key={e.id} e={e} onEdit={() => setEditing(e)} />)
        )}
      </Group>
      {editing && (
        <DateSheet
          programId={programId}
          data={d}
          event={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

/** The Add Date sheet on its own, for a program picked elsewhere (command palette). */
export function AddDateSheet({ programId, onClose }: { programId: string; onClose: () => void }) {
  const q = useQuery('dates:forProgram', { programId })
  if (!q.data) return null
  return <DateSheet programId={programId} data={q.data} event={null} onClose={onClose} />
}

function NextDeadline({ data }: { data: ProgramDates }) {
  const n = data.nextDeadline
  return (
    <div className="flex items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[11px] font-semibold text-ink-3">Next deadline</span>
        {n ? (
          <>
            <span className="text-[15px] font-semibold">{eventTitle(n)}</span>
            <When m={n.start} />
          </>
        ) : (
          <span className="text-ink-3">No upcoming deadline</span>
        )}
      </div>
      {n && (
        <div className="flex flex-col items-end gap-1">
          <span className="text-[17px] font-semibold tabular-nums">
            {countdownText(n.countdown)}
          </span>
          <UnverifiedBadge reasons={n.unverified} />
        </div>
      )}
    </div>
  )
}

function DateRow({ e, onEdit }: { e: EventView; onEdit: () => void }) {
  const past = e.countdown.overdue && (!e.endCountdown || e.endCountdown.overdue)
  return (
    <button
      type="button"
      onClick={onEdit}
      className="flex w-full items-center gap-3 border-b border-line-soft px-3.5 py-2 text-left last:border-b-0 hover:bg-accent-soft"
    >
      <KindDot kind={e.kind} />
      <span className="flex w-44 shrink-0 flex-col">
        <span className={past ? 'text-ink-3' : ''}>{eventTitle(e)}</span>
        {e.label && <span className="text-[11px] text-ink-3">{DATE_KIND_LABELS[e.kind]}</span>}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {e.end ? (
          <>
            <span className="flex items-baseline gap-2">
              <span className="w-12 shrink-0 text-[11px] text-ink-3">Opens</span>
              <When m={e.start} compact />
            </span>
            <span className="flex items-baseline gap-2">
              <span className="w-12 shrink-0 text-[11px] text-ink-3">Closes</span>
              <When m={e.end} compact />
            </span>
          </>
        ) : (
          <When m={e.start} />
        )}
      </span>
      <span className="w-40 shrink-0 text-right text-xs whitespace-nowrap text-ink-2 tabular-nums">
        {e.end && !e.countdown.overdue
          ? `opens ${countdownText(e.countdown)}`
          : e.end && e.endCountdown
            ? `closes ${countdownText(e.endCountdown)}`
            : countdownText(e.countdown)}
      </span>
      <span className="flex w-40 shrink-0 flex-wrap justify-end gap-1">
        <UnverifiedBadge reasons={e.unverified} all />
      </span>
    </button>
  )
}

function parseDays(text: string): number[] | null {
  const parts = text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const days = parts.map(Number)
  return days.every((n) => Number.isInteger(n) && n >= 0) ? days : null
}

function DateSheet({
  programId,
  data,
  event,
  onClose,
}: {
  programId: string
  data: ProgramDates
  event: EventView | null
  onClose: () => void
}) {
  const fallbackZone = data.events[0]?.timezone ?? data.homeTimezone
  const [kind, setKind] = useState<DateEventKind>(event?.kind ?? 'final_deadline')
  const [label, setLabel] = useState(event?.label ?? '')
  const [date, setDate] = useState(event?.date ?? '')
  const [time, setTime] = useState(event?.time ?? '')
  const [endDate, setEndDate] = useState(event?.endDate ?? '')
  const [timezone, setTimezone] = useState(event?.timezone ?? fallbackZone)
  const [assumed, setAssumed] = useState(event?.timezoneAssumed ?? false)
  const [verified, setVerified] = useState(event?.verified ?? false)
  const [estimated, setEstimated] = useState(event?.isEstimated ?? false)
  const [sourceUrl, setSourceUrl] = useState(event?.sourceUrl ?? '')
  const [note, setNote] = useState(event?.note ?? '')
  const [remind, setRemind] = useState((event?.remindDaysBefore ?? [14, 7, 2, 0]).join(', '))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const preview = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidTimezone(timezone)) return null
    try {
      return eventMoment({ kind, date, time: time || null, timezone }, data.homeTimezone)
    } catch {
      return null
    }
  }, [kind, date, time, timezone, data.homeTimezone])

  async function save() {
    setError(null)
    const remindDaysBefore = parseDays(remind)
    if (!remindDaysBefore) {
      setError('Reminders: whole numbers of days, separated by commas')
      return
    }
    const fields = {
      kind,
      label: label.trim() || null,
      date,
      time: time || null,
      endDate: endDate || null,
      timezone: timezone.trim(),
      timezoneAssumed: assumed,
      verified,
      isEstimated: estimated,
      sourceUrl: sourceUrl.trim() || null,
      note: note.trim() || null,
      remindDaysBefore,
    }
    setBusy(true)
    try {
      if (event) await mutate('dates:update', { id: event.id, patch: fields })
      else await mutate('dates:create', { programId, ...fields })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const deadline = isDeadlineKind(kind)
  return (
    <>
      <Sheet
        open={!confirmDelete}
        title={event ? `Edit ${eventTitle(event)}` : 'Add Date'}
        subtitle="Enter the date as the university publishes it, in its own time zone."
        onClose={onClose}
        width={600}
        footer={
          <>
            {event && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()} disabled={busy || !date}>
              {event ? 'Save' : 'Add Date'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-line">
          <FormRow label="Kind" htmlFor="date-kind">
            <Select
              id="date-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as DateEventKind)}
            >
              {DATE_EVENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DATE_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </FormRow>
          <FormRow label="Label" htmlFor="date-label" hint="Optional, e.g. “Round 1”">
            <TextInput id="date-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </FormRow>
          <FormRow label={kind === 'application_opens' ? 'Opens on' : 'Date'} htmlFor="date-date">
            <span className="flex items-center gap-2">
              <TextInput
                id="date-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <TextInput
                aria-label="Time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
              {time && (
                <Button size="sm" variant="plain" onClick={() => setTime('')}>
                  No time
                </Button>
              )}
            </span>
            <span className="text-xs text-ink-3">
              {deadline
                ? 'Without a time, a deadline counts as 23:59 in its time zone.'
                : 'Without a time, it is an all-day date.'}
            </span>
          </FormRow>
          <FormRow
            label={kind === 'application_opens' ? 'Closes on' : 'End date'}
            htmlFor="date-end"
            hint={
              kind === 'application_opens'
                ? 'Last day of the application window (closes 23:59 in its time zone).'
                : 'Optional, for a span of days.'
            }
          >
            <span className="flex items-center gap-2">
              <TextInput
                id="date-end"
                type="date"
                value={endDate}
                min={date || undefined}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {endDate && (
                <Button size="sm" variant="plain" onClick={() => setEndDate('')}>
                  Clear
                </Button>
              )}
            </span>
          </FormRow>
          <FormRow label="Time zone" htmlFor="date-tz">
            <TextInput
              id="date-tz"
              list="date-tz-list"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="e.g. America/New_York"
            />
            <datalist id="date-tz-list">
              {ALL_ZONES.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <Checkbox
              label="Time zone is a guess"
              checked={assumed}
              onChange={(e) => setAssumed(e.target.checked)}
            />
          </FormRow>
          <FormRow label="In my time">
            {preview ? (
              <span className="flex flex-col">
                <span>
                  {formatHome(preview)}
                  {!preview.allDay && ` · ${zoneCity(data.homeTimezone)}`}
                </span>
                {!preview.allDay && (
                  <span className="text-xs text-ink-3">
                    {formatLocal(preview)} · {preview.local.zoneName}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-ink-3">Enter a date and a valid time zone</span>
            )}
          </FormRow>
        </div>
        <div className="my-3 rounded-lg border border-line">
          <FormRow label="Checked">
            <span className="flex flex-col gap-1">
              <Checkbox
                label="Verified"
                hint="Checked against the official page"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              <Checkbox
                label="Estimated"
                hint="E.g. inferred from last year"
                checked={estimated}
                onChange={(e) => setEstimated(e.target.checked)}
              />
            </span>
          </FormRow>
          <FormRow label="Source" htmlFor="date-src">
            <TextInput
              id="date-src"
              type="url"
              value={sourceUrl}
              placeholder="https://"
              onChange={(e) => setSourceUrl(e.target.value)}
            />
          </FormRow>
          <FormRow
            label="Remind me"
            htmlFor="date-remind"
            hint="Days before, at 09:00 my time; 0 = on the day"
          >
            <TextInput
              id="date-remind"
              value={remind}
              onChange={(e) => setRemind(e.target.value)}
            />
          </FormRow>
          <FormRow label="Note" htmlFor="date-note">
            <TextArea
              id="date-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </FormRow>
        </div>
      </Sheet>
      {event && confirmDelete && (
        <ConfirmSheet
          open
          title={`Delete ${eventTitle(event)}?`}
          message="It disappears from the program, the calendar and reminders. It stays in the database (soft delete) and in the change history."
          confirmLabel="Delete Date"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('dates:delete', { id: event.id }).then(onClose)}
        />
      )}
    </>
  )
}
