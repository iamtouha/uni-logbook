// Date events: CRUD, the calendar feed, the dashboard and reminder inputs.
// Every moment is computed by core/dates.ts for the home zone in my_profile.
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import {
  addDaysInZone,
  addMinutes,
  addDaysToDate,
  countdown,
  daysBetweenDates,
  DEADLINE_DEFAULT_TIME,
  eventMoment,
  isDeadlineKind,
  nextDeadline,
  reminderMoments,
  systemClock,
  todayIn,
  unverifiedReasons,
  urgency,
  wallClock,
  zonedInstant,
  type Moment,
} from '../dates.ts'
import { dateEvent, fieldDefinition, program } from '../db/schema.ts'
import { STAGES } from '../enums.ts'
import type {
  CalendarData,
  Dashboard,
  DashboardItem,
  DateEvent,
  EventProgram,
  EventView,
  ProgramDates,
  ProgramListItem,
} from '../shared/model.ts'
import {
  DashboardInput,
  DateEventCreate,
  DateEventUpdate,
  RescheduleDateEvent,
} from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { missingLetters } from './letters.ts'
import { overdueFollowUps } from './outreach.ts'
import { listPrograms, requireProgram } from './programs.ts'
import { homeTimezone } from './settings.ts'

const UPCOMING_DAYS = 30

function clockOf(ctx: Ctx): Date {
  return (ctx.clock ?? systemClock)()
}

// ── CRUD ───────────────────────────────────────────────────────────────────

async function requireEvent(ctx: Ctx, id: string): Promise<DateEvent> {
  const [row] = await db(ctx)
    .select()
    .from(dateEvent)
    .where(and(eq(dateEvent.id, id), isNull(dateEvent.deletedAt)))
  if (!row) throw notFound('Date')
  return row
}

function checkSpan(e: { date: string; endDate: string | null }) {
  if (e.endDate && e.endDate < e.date) throw new CoreError('The end date is before the start')
}

export async function createDateEvent(ctx: Ctx, raw: unknown): Promise<DateEvent> {
  const input = DateEventCreate.parse(raw)
  return write(ctx, async () => {
    await requireProgram(ctx, input.programId)
    const [row] = await db(ctx).insert(dateEvent).values(input).returning()
    await logChange(ctx, 'date_event', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateDateEvent(ctx: Ctx, raw: unknown): Promise<DateEvent> {
  const { id, patch } = DateEventUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireEvent(ctx, id)
    checkSpan({
      date: patch.date ?? before.date,
      endDate: patch.endDate !== undefined ? patch.endDate : before.endDate,
    })
    const [after] = await db(ctx)
      .update(dateEvent)
      .set(patch)
      .where(eq(dateEvent.id, id))
      .returning()
    await logChange(ctx, 'date_event', id, 'update', before, after)
    return after!
  })
}

/** Soft delete. */
export async function deleteDateEvent(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireEvent(ctx, id)
    const [after] = await db(ctx)
      .update(dateEvent)
      .set({ deletedAt: now(ctx) })
      .where(eq(dateEvent.id, id))
      .returning()
    await logChange(ctx, 'date_event', id, 'delete', before, after)
  })
}

/**
 * Moves an event after a calendar drag. Days are calendar days in the event's
 * own zone; minutes (week view) move a timed start and may change its date.
 */
export async function rescheduleDateEvent(ctx: Ctx, raw: unknown): Promise<DateEvent> {
  const { id, edge, days, minutes } = RescheduleDateEvent.parse(raw)
  return write(ctx, async () => {
    const before = await requireEvent(ctx, id)
    const patch: Partial<Pick<DateEvent, 'date' | 'time' | 'endDate'>> = {}
    if (edge === 'end') {
      if (!before.endDate) throw new CoreError('This date has no end to move')
      patch.endDate = addDaysToDate(before.endDate, days)
    } else {
      const time = before.time ?? (isDeadlineKind(before.kind) ? DEADLINE_DEFAULT_TIME : null)
      if (minutes !== 0 && time) {
        const moved = addDaysInZone(
          zonedInstant(before.date, time, before.timezone),
          days,
          before.timezone,
        )
        const wall = wallClock(addMinutes(moved, minutes), before.timezone)
        patch.date = wall.date
        patch.time = wall.time
      } else {
        patch.date = addDaysToDate(before.date, days)
      }
      if (edge === 'span' && before.endDate) {
        patch.endDate = addDaysToDate(before.endDate, daysBetweenDates(before.date, patch.date))
      }
    }
    checkSpan({ date: patch.date ?? before.date, endDate: patch.endDate ?? before.endDate })
    const [after] = await db(ctx)
      .update(dateEvent)
      .set(patch)
      .where(eq(dateEvent.id, id))
      .returning()
    await logChange(ctx, 'date_event', id, 'update', before, after)
    return after!
  })
}

// ── Views ──────────────────────────────────────────────────────────────────

/** Live events whose program (if any) is live. */
async function liveEvents(ctx: Ctx, programIds?: string[]): Promise<DateEvent[]> {
  const rows = await db(ctx)
    .select({ e: dateEvent })
    .from(dateEvent)
    .leftJoin(program, eq(program.id, dateEvent.programId))
    .where(
      and(
        isNull(dateEvent.deletedAt),
        or(isNull(dateEvent.programId), isNull(program.deletedAt)),
        programIds ? inArray(dateEvent.programId, programIds) : undefined,
      ),
    )
    .orderBy(asc(dateEvent.date), asc(dateEvent.time))
  return rows.map((r) => r.e)
}

async function selectFieldKeys(ctx: Ctx): Promise<string[]> {
  const rows = await db(ctx)
    .select({ key: fieldDefinition.key })
    .from(fieldDefinition)
    .where(
      and(
        isNull(fieldDefinition.deletedAt),
        inArray(fieldDefinition.type, ['select', 'multi_select']),
      ),
    )
  return rows.map((r) => r.key)
}

function summarize(p: ProgramListItem, selectKeys: string[]): EventProgram {
  const selectValues: Record<string, string[]> = {}
  for (const key of selectKeys) {
    const v = p.values[key]
    const list = Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v]
    if (list.length) selectValues[key] = list.map(String)
  }
  return {
    id: p.id,
    university: p.university,
    programName: p.programName,
    department: p.department,
    country: p.country,
    degreeLevel: p.degreeLevel,
    stage: p.stage,
    fieldTags: p.fieldTags,
    selectValues,
  }
}

function toView(
  e: DateEvent,
  homeTz: string,
  at: Date,
  today: string,
  programs: Map<string, EventProgram>,
): EventView {
  const start = eventMoment(e, homeTz)
  const end: Moment | null = e.endDate
    ? eventMoment(
        { kind: e.kind, date: e.endDate, time: DEADLINE_DEFAULT_TIME, timezone: e.timezone },
        homeTz,
      )
    : null
  return {
    ...e,
    start,
    end,
    unverified: unverifiedReasons(e),
    countdown: countdown(new Date(start.instant), at, homeTz),
    endCountdown: end ? countdown(new Date(end.instant), at, homeTz) : null,
    daysLeft: daysBetweenDates(today, start.home.date),
    program: e.programId ? (programs.get(e.programId) ?? null) : null,
  }
}

type Loaded = { homeTz: string; at: Date; today: string; views: EventView[] }

async function loadViews(ctx: Ctx, programIds?: string[]): Promise<Loaded> {
  const homeTz = await homeTimezone(ctx)
  const at = clockOf(ctx)
  const today = todayIn(homeTz, () => at)
  const [events, list, selectKeys] = await Promise.all([
    liveEvents(ctx, programIds),
    listPrograms(ctx, {}),
    selectFieldKeys(ctx),
  ])
  const programs = new Map(list.map((p) => [p.id, summarize(p, selectKeys)]))
  const views = events
    .map((e) => toView(e, homeTz, at, today, programs))
    .sort((a, b) => a.start.instant.localeCompare(b.start.instant))
  return { homeTz, at, today, views }
}

export async function listProgramDates(ctx: Ctx, programId: string): Promise<ProgramDates> {
  await requireProgram(ctx, programId)
  const { homeTz, at, today, views } = await loadViews(ctx, [programId])
  return {
    homeTimezone: homeTz,
    today,
    nextDeadline: nextDeadline(views, at, homeTz),
    events: views,
  }
}

/** Every live event, for the calendar (filters and colours are applied on screen). */
export async function listCalendarEvents(ctx: Ctx): Promise<CalendarData> {
  const { homeTz, today, views } = await loadViews(ctx)
  const [overdue, missing] = await Promise.all([overdueFollowUps(ctx), missingLetters(ctx)])
  const overdueIds = new Set(overdue.map((o) => o.id))
  const warnings: CalendarData['warnings'] = []
  for (const v of views) {
    if (v.kind === 'follow_up' && v.outreachId && overdueIds.has(v.outreachId)) {
      const days = -v.daysLeft
      warnings.push({
        eventId: v.id,
        kind: 'overdue_follow_up',
        text: `Overdue follow-up (${days} ${days === 1 ? 'day' : 'days'})`,
      })
    }
  }
  for (const m of missing) {
    warnings.push({
      eventId: m.deadline.eventId,
      kind: 'missing_letters',
      text: `Missing letters: ${m.received} of ${m.required} in`,
    })
  }
  return { homeTimezone: homeTz, today, events: views, warnings }
}

/** Live events by id (for the .ics export of what the calendar shows). */
export async function eventViews(ctx: Ctx, ids?: string[]): Promise<EventView[]> {
  const { views } = await loadViews(ctx)
  if (!ids) return views
  const wanted = new Set(ids)
  return views.filter((v) => wanted.has(v.id))
}

// ── Dashboard ──────────────────────────────────────────────────────────────

function items(views: EventView[], today: string): DashboardItem[] {
  const out: DashboardItem[] = []
  for (const event of views) {
    const parts: ['start' | 'end', Moment, EventView['countdown']][] = [
      ['start', event.start, event.countdown],
    ]
    if (event.end && event.endCountdown) parts.push(['end', event.end, event.endCountdown])
    for (const [part, moment, c] of parts) {
      const daysLeft = daysBetweenDates(today, moment.home.date)
      out.push({ event, part, moment, daysLeft, countdown: c, urgency: urgency(daysLeft) })
    }
  }
  return out.sort((a, b) => a.moment.instant.localeCompare(b.moment.instant))
}

export async function dashboard(ctx: Ctx, raw: unknown = {}): Promise<Dashboard> {
  const input = DashboardInput.parse(raw ?? {})
  const { homeTz, at, today, views } = await loadViews(ctx)
  const list = await listPrograms(ctx, {})
  const lastDay = addDaysToDate(today, UPCOMING_DAYS)
  const month = today.slice(0, 7)

  const upcoming = items(views, today).filter(
    (i) => i.daysLeft >= 0 && i.moment.home.date <= lastDay,
  )
  const opensThisMonth = views.filter(
    (v) => v.kind === 'application_opens' && v.program && v.start.home.date.slice(0, 7) === month,
  )

  const stageCounts = STAGES.map((stage) => ({
    stage,
    count: list.filter((p) => p.stage === stage).length,
  })).filter((s) => s.count > 0)

  const tagDefs = await db(ctx)
    .select()
    .from(fieldDefinition)
    .where(and(isNull(fieldDefinition.deletedAt), eq(fieldDefinition.showAsTag, true)))
    .orderBy(asc(fieldDefinition.sortOrder), asc(fieldDefinition.label))
  const tagFields = tagDefs
    .filter((d) => d.scope === 'global')
    .map((d) => ({ key: d.key, label: d.label }))
  const chosen = tagDefs.find((d) => d.key === input.tagField) ?? tagDefs[0] ?? null
  const tagCounts: Dashboard['tagCounts'] = []
  if (chosen) {
    const counts = new Map<string, number>()
    let none = 0
    for (const p of list) {
      const v = p.values[chosen.key]
      const vals = Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v]
      if (vals.length === 0) none += 1
      for (const x of vals) counts.set(String(x), (counts.get(String(x)) ?? 0) + 1)
    }
    const labelOf = (value: string) =>
      chosen.options?.find((o) => o.value === value)?.label ?? value
    const order = chosen.options?.map((o) => o.value) ?? []
    for (const value of [...order, ...[...counts.keys()].filter((k) => !order.includes(k))]) {
      const count = counts.get(value) ?? 0
      if (count) tagCounts.push({ value, label: labelOf(value), count })
    }
    if (none) tagCounts.push({ value: '', label: 'No value', count: none })
  }

  const nowIso = at.toISOString()
  const unverifiedDates = views.filter(
    (v) =>
      v.program &&
      v.unverified.length > 0 &&
      (v.start.instant >= nowIso || (v.end !== null && v.end.instant >= nowIso)),
  )
  const labels = new Map<string, string>()
  const defs = await db(ctx)
    .select({ key: fieldDefinition.key, label: fieldDefinition.label })
    .from(fieldDefinition)
    .where(isNull(fieldDefinition.deletedAt))
  for (const d of defs) labels.set(d.key, d.label)
  const unverifiedFields = list
    .filter((p) => p.unverified.length > 0)
    .map((p) => ({
      programId: p.id,
      university: p.university,
      programName: p.programName,
      labels: p.unverified.map((k) => labels.get(k) ?? k),
    }))

  const [overdue, missing] = await Promise.all([overdueFollowUps(ctx), missingLetters(ctx)])

  return {
    homeTimezone: homeTz,
    today,
    nextDeadline: nextDeadline(
      views.filter((v) => v.program),
      at,
      homeTz,
    ),
    upcoming,
    opensThisMonth,
    stageCounts,
    tagFields,
    tagField: chosen?.key ?? null,
    tagCounts,
    unverified: { dates: unverifiedDates, fields: unverifiedFields },
    overdueFollowUps: overdue,
    missingLetters: missing,
    programCount: list.length,
  }
}

// ── Reminders ──────────────────────────────────────────────────────────────

export type DueReminder = {
  /** Stable id of this reminder; a moved event gets new keys. */
  key: string
  event: EventView
  part: 'start' | 'end'
  daysBefore: number
  at: string
}

/**
 * Reminders that are due at `at` and not yet in `fired`. For each event (and
 * each window close) only the latest reminder that has passed counts, and
 * only while the event itself is still ahead: an app that was closed for a
 * week sends one "in 3 days" notice, not the 14- and 7-day ones as well.
 */
export function dueReminders(
  views: EventView[],
  homeTz: string,
  at: Date,
  fired: ReadonlySet<string>,
): DueReminder[] {
  const out: DueReminder[] = []
  const nowMs = at.getTime()
  for (const event of views) {
    const parts: ['start' | 'end', Moment][] = [['start', event.start]]
    if (event.end) parts.push(['end', event.end])
    for (const [part, m] of parts) {
      if (Date.parse(m.instant) <= nowMs) continue
      const passed = reminderMoments(m.instant, event.remindDaysBefore, homeTz).filter(
        (r) => Date.parse(r.at) <= nowMs,
      )
      const latest = passed[passed.length - 1]
      if (!latest) continue
      const key = `${event.id}|${part}|${latest.daysBefore}|${m.instant}`
      if (!fired.has(key))
        out.push({ key, event, part, daysBefore: latest.daysBefore, at: latest.at })
    }
  }
  return out
}

/** Fired-reminder keys end with the event instant; keep those not more than a day past. */
export function pruneFiredReminders(keys: Iterable<string>, at: Date): string[] {
  const cutoff = addMinutes(at, -24 * 60).toISOString()
  return [...keys].filter((k) => {
    const instant = k.slice(k.lastIndexOf('|') + 1)
    return !/^\d{4}-/.test(instant) || instant >= cutoff
  })
}

/** What the reminder scheduler needs: live events and the home zone. */
export async function reminderSource(
  ctx: Ctx,
): Promise<{ homeTimezone: string; events: EventView[] }> {
  const { homeTz, views } = await loadViews(ctx)
  return { homeTimezone: homeTz, events: views }
}
