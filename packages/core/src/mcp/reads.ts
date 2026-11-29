// The read tools the MCP server offers. They return compact JSON shaped for an
// LLM: ids kept, timestamps and internal columns dropped, dates already in
// the home time zone next to the university's own.
import { and, asc, desc, isNull, like, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { todayIn } from '../dates.ts'
import { DATE_EVENT_KINDS, DEGREE_LEVELS, STAGES, type FieldType } from '../enums.ts'
import { contact, outreach, program } from '../db/schema.ts'
import type { EventView, FieldDefinition, ProgramListItem } from '../shared/model.ts'
import {
  ConvertInput,
  DigestInput,
  ExpenseFilter,
  FieldKey,
  Id,
  type FieldFilter,
} from '../shared/schemas.ts'
import { convertAmount, missingRate } from '../shared/spending.ts'
import { digestMarkdown } from '../shared/digest.ts'
import { digest } from '../services/digest.ts'
import { getSpendingSettings, listExpenses, spendingSummary } from '../services/spending.ts'
import { CoreError, db, type Ctx } from '../services/context.ts'
import { eventViews, dashboard } from '../services/events.ts'
import { listFieldDefinitions } from '../services/fields.ts'
import { programLetters } from '../services/letters.ts'
import { listContacts, programPeople } from '../services/outreach.ts'
import { getProfile, nextDeadlines } from '../services/profile.ts'
import { getProgram, listPrograms } from '../services/programs.ts'
import { homeTimezone } from '../services/settings.ts'
import { listTemplates, getTemplate } from '../services/templates.ts'
import { getPendingChange, getWriteMode } from './gate.ts'
import { CV_READ_OPS } from './cvOps.ts'

export type ReadOp<S extends z.ZodType = z.ZodType> = {
  description: string
  input: S
  run: (ctx: Ctx, input: z.infer<S>) => Promise<unknown>
}

function op<S extends z.ZodType>(o: ReadOp<S>): ReadOp<S> {
  return o
}

/** What a field's JSON value looks like, for set_field_value. */
export const VALUE_SHAPES: Record<FieldType, string> = {
  text: 'string',
  long_text: 'string',
  number: 'number',
  boolean: 'true | false',
  date: '"YYYY-MM-DD"',
  url: '"https://…"',
  select: 'one option value (string)',
  multi_select: 'array of option values',
  count: 'integer ≥ 0',
  money: '{ "amount": number, "currency": "USD" }',
  test_requirement:
    '{ "test": "IELTS", "overall": 6.5, "min_band": 6.0, "bands": { "W": 6.0 }, "note"?: string }',
  document:
    '{ "requirement": "required | optional | not_required | not_accepted | unknown", "details"?: string }',
  policy: '"required" | "optional" | "not_required" | "not_accepted" | "unknown"',
}

/** One value or a list (kept as a plain union: tool schemas become JSON Schema). */
const oneOrMany = <T extends z.ZodType>(t: T) => z.union([t, z.array(t)])
const asList = <T>(v: T | T[] | undefined): T[] | undefined =>
  v === undefined ? undefined : Array.isArray(v) ? v : [v]

const ListProgramsInput = z.strictObject({
  filter: z
    .strictObject({
      country: oneOrMany(z.string()).optional(),
      degreeLevel: oneOrMany(z.enum(DEGREE_LEVELS)).optional(),
      stage: oneOrMany(z.enum(STAGES)).optional(),
      tag: z.string().optional().describe('A tag chip such as "tier:high"'),
      text: z.string().max(200).optional(),
      fields: z
        .record(FieldKey, z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe('Custom field values that must match, by key'),
    })
    .optional(),
  fields: z
    .array(FieldKey)
    .max(50)
    .optional()
    .describe('Custom field keys to include in each row (default: tag fields only)'),
})

function compactProgram(p: ProgramListItem, keys: string[] | undefined) {
  const values = keys ? Object.fromEntries(keys.map((k) => [k, p.values[k] ?? null])) : undefined
  const failing = Object.entries(p.eligibility)
    .filter(([, e]) => e.result === 'fails')
    .map(([k, e]) => ({ field: k, test: e.test, reasons: e.reasons }))
  return {
    id: p.id,
    university: p.university,
    department: p.department,
    programName: p.programName,
    country: p.country,
    degree: p.degree,
    degreeLevel: p.degreeLevel,
    stage: p.stage,
    priority: p.priority,
    tags: [...p.tags, ...p.fieldTags],
    ...(values ? { values } : {}),
    ...(p.unverified.length ? { unverified: p.unverified } : {}),
    ...(failing.length ? { notEligible: failing } : {}),
  }
}

function compactEvent(e: EventView) {
  return {
    id: e.id,
    kind: e.kind,
    label: e.label,
    program: e.program
      ? { id: e.program.id, university: e.program.university, programName: e.program.programName }
      : null,
    local: { date: e.start.local.date, time: e.start.local.time, timezone: e.timezone },
    home: { date: e.start.home.date, time: e.start.home.time },
    ...(e.end ? { endsHome: { date: e.end.home.date, time: e.end.home.time } } : {}),
    daysLeft: e.daysLeft,
    ...(e.unverifiedReasons.length ? { unverified: e.unverifiedReasons } : {}),
    ...(e.note ? { note: e.note } : {}),
  }
}

function compactField(f: FieldDefinition) {
  return {
    key: f.key,
    label: f.label,
    group: f.group,
    type: f.type,
    valueShape: VALUE_SHAPES[f.type],
    ...(f.options?.length ? { options: f.options.map((o) => o.value) } : {}),
    ...(f.showAsTag ? { showAsTag: true } : {}),
    ...(f.scope !== 'global' ? { scope: f.scope } : {}),
    ...(f.helpText ? { help: f.helpText } : {}),
  }
}

/** Finds one program by id or by words in its name; several matches → CoreError listing them. */
export async function resolveProgram(
  ctx: Ctx,
  ref: { id?: string; nameQuery?: string },
): Promise<string> {
  if (ref.id) return ref.id
  const q = ref.nameQuery?.trim()
  if (!q) throw new CoreError('Give id or nameQuery')
  const words = q.toLowerCase().split(/\s+/)
  const all = await listPrograms(ctx, {})
  const hits = all.filter((p) => {
    const hay = [p.university, p.department, p.programName, p.country, p.degree]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return words.every((w) => hay.includes(w))
  })
  if (hits.length === 1) return hits[0]!.id
  if (hits.length === 0) throw new CoreError(`No program matches “${q}”`)
  const list = hits
    .slice(0, 10)
    .map((p) => `${p.id}: ${p.university} — ${p.programName}`)
    .join('; ')
  throw new CoreError(`“${q}” matches ${hits.length} programs; pass an id. ${list}`)
}

/** Program detail for get_program and the tracker://programs/{id} resource. */
export async function programSummary(ctx: Ctx, id: string) {
  const [d, people, letters, views] = await Promise.all([
    getProgram(ctx, id),
    programPeople(ctx, id),
    programLetters(ctx, id),
    eventViews(ctx),
  ])
  const p = d.program
  return {
    program: {
      id: p.id,
      university: p.university,
      department: p.department,
      programName: p.programName,
      country: p.country,
      city: p.city,
      degree: p.degree,
      degreeLevel: p.degreeLevel,
      programType: p.programType,
      intake: p.intake,
      stage: p.stage,
      priority: p.priority,
      fundingModel: p.fundingModel,
      fundingNotes: p.fundingNotes,
      tuition: p.tuitionAmount
        ? { amount: p.tuitionAmount, currency: p.tuitionCurrency, period: p.tuitionPeriod }
        : null,
      programUrl: p.programUrl,
      portalUrl: p.portalUrl,
      tags: [...p.tags, ...d.fieldTags],
      notes: p.notes,
    },
    rankings: d.rankings.map((r) => ({ system: r.system, year: r.year, rank: r.rankText })),
    requirements: d.fields.map((f) => ({
      key: f.definition.key,
      label: f.definition.label,
      group: f.definition.group,
      type: f.definition.type,
      value: f.value.value,
      ...(f.value.unverified ? { unverified: true } : {}),
      ...(f.value.isEstimated ? { estimated: true } : {}),
      ...(f.value.sourceUrl ? { sourceUrl: f.value.sourceUrl } : {}),
      ...(f.value.note ? { note: f.value.note } : {}),
      ...(d.eligibility[f.definition.key] ? { eligibility: d.eligibility[f.definition.key] } : {}),
    })),
    dates: views.filter((v) => v.programId === id).map(compactEvent),
    contacts: people.contacts.map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      role: c.role,
      lab: c.labName,
      researchFit: c.researchFit,
      outreach: c.outreach.map((o) => ({
        id: o.id,
        sentAt: o.sentAt,
        subject: o.subject,
        replyStatus: o.replyStatus,
        followUpDue: o.followUpDue,
        overdue: o.overdue,
      })),
    })),
    letters: {
      required: letters.required,
      received: letters.received,
      missing: letters.missing,
      requests: letters.letters.map((l) => ({
        id: l.id,
        recommender: l.recommender.name,
        status: l.status,
        requestedAt: l.requestedAt,
      })),
    },
    checklist: d.checklist.map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      dueDate: c.dueDate,
    })),
    templates: d.templates.map((t) => t.template.name),
  }
}

export async function upcomingEvents(ctx: Ctx, opts: { days?: number; kinds?: string[] } = {}) {
  const days = opts.days ?? 30
  const homeTz = await homeTimezone(ctx)
  const today = todayIn(homeTz, ctx.clock)
  const views = await eventViews(ctx)
  // Starts within the next `days`, or a window that opened earlier and is still open.
  const events = views
    .filter((v) => {
      if (opts.kinds?.length && !opts.kinds.includes(v.kind)) return false
      const startsSoon = v.daysLeft >= 0 && v.daysLeft <= days
      const stillOpen = v.daysLeft < 0 && v.end !== null && v.end.home.date >= today
      return startsSoon || stillOpen
    })
    .sort((a, b) => a.start.instant.localeCompare(b.start.instant))
  return { homeTimezone: homeTz, today, days, events: events.map(compactEvent) }
}

export async function missingItems(ctx: Ctx) {
  const [d, programs] = await Promise.all([dashboard(ctx, {}), listPrograms(ctx, {})])
  return {
    today: d.today,
    overdueFollowUps: d.overdueFollowUps.map((o) => ({
      outreachId: o.id,
      contact: o.contact.name,
      program: o.program ? `${o.program.university} — ${o.program.programName}` : null,
      sentAt: o.sentAt,
      followUpDue: o.followUpDue,
      daysOverdue: o.followUpDaysLeft === null ? null : -o.followUpDaysLeft,
    })),
    missingLetters: d.missingLetters.map((m) => ({
      programId: m.id,
      program: `${m.university} — ${m.programName}`,
      required: m.required,
      received: m.received,
      deadline: m.deadline.date,
      daysLeft: m.deadline.daysLeft,
    })),
    eligibilityFailures: programs.flatMap((p) =>
      Object.entries(p.eligibility)
        .filter(([, e]) => e.result === 'fails')
        .map(([key, e]) => ({
          programId: p.id,
          program: `${p.university} — ${p.programName}`,
          field: key,
          test: e.test,
          reasons: e.reasons,
        })),
    ),
    unverifiedValues: d.unverified.fields,
    unverifiedDates: d.unverified.dates.map(compactEvent),
  }
}

async function search(ctx: Ctx, text: string) {
  const q = `%${text.toLowerCase()}%`
  const programs = await listPrograms(ctx, { text })
  const byNotes = await db(ctx)
    .select({ id: program.id })
    .from(program)
    .where(and(isNull(program.deletedAt), sql`lower(coalesce(${program.notes}, '')) LIKE ${q}`))
  const ids = new Set([...programs.map((p) => p.id), ...byNotes.map((r) => r.id)])
  const all = ids.size > programs.length ? await listPrograms(ctx, {}) : programs
  const contacts = await db(ctx)
    .select()
    .from(contact)
    .where(
      and(
        isNull(contact.deletedAt),
        or(
          like(sql`lower(${contact.name})`, q),
          like(sql`lower(coalesce(${contact.email}, ''))`, q),
          like(sql`lower(coalesce(${contact.labName}, ''))`, q),
          like(sql`lower(coalesce(${contact.researchFit}, ''))`, q),
        ),
      ),
    )
    .orderBy(asc(contact.name))
    .limit(50)
  const emails = await db(ctx)
    .select()
    .from(outreach)
    .where(
      and(
        isNull(outreach.deletedAt),
        or(
          like(sql`lower(coalesce(${outreach.subject}, ''))`, q),
          like(sql`lower(coalesce(${outreach.summary}, ''))`, q),
          like(sql`lower(coalesce(${outreach.nextStep}, ''))`, q),
        ),
      ),
    )
    .orderBy(desc(outreach.sentAt))
    .limit(50)
  return {
    programs: all.filter((p) => ids.has(p.id)).map((p) => compactProgram(p, undefined)),
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      lab: c.labName,
      researchFit: c.researchFit,
    })),
    outreach: emails.map((o) => ({
      id: o.id,
      contactId: o.contactId,
      programId: o.programId,
      sentAt: o.sentAt,
      subject: o.subject,
      replyStatus: o.replyStatus,
    })),
  }
}

export const READ_OPS = {
  ...CV_READ_OPS,
  list_programs: op({
    description:
      'List programs, optionally filtered by country, degree level, stage, tag chip (e.g. "tier:high"), text, or custom field values. Each row has the next deadline.',
    input: ListProgramsInput,
    run: async (ctx, { filter = {}, fields }) => {
      const fieldFilters: FieldFilter[] = Object.entries(filter.fields ?? {}).map(
        ([key, value]) => ({ key, op: 'eq', value }),
      )
      if (filter.tag) {
        const [key, ...rest] = filter.tag.split(':')
        if (!key || rest.length === 0)
          throw new CoreError('Write a tag as key:value, e.g. tier:high')
        fieldFilters.push({ key, op: 'eq', value: rest.join(':') })
      }
      const rows = await listPrograms(ctx, {
        text: filter.text,
        country: asList(filter.country),
        degreeLevel: asList(filter.degreeLevel),
        stage: asList(filter.stage),
        fields: fieldFilters,
      })
      const deadlines = await nextDeadlines(
        ctx,
        rows.map((r) => r.id),
        await homeTimezone(ctx),
      )
      return {
        count: rows.length,
        programs: rows.map((p) => {
          const d = deadlines.get(p.id)
          return {
            ...compactProgram(p, fields),
            nextDeadline: d
              ? {
                  kind: d.kind,
                  label: d.label,
                  date: d.date,
                  timezone: d.timezone,
                  daysLeft: d.daysLeft,
                }
              : null,
          }
        }),
      }
    },
  }),

  get_program: op({
    description:
      'One program in full: built-ins, requirements (with unverified flags and eligibility), dates, contacts and emails, letters, checklist. Pass id, or nameQuery (words from the university or program name).',
    input: z.strictObject({ id: Id.optional(), nameQuery: z.string().max(200).optional() }),
    run: async (ctx, i) => programSummary(ctx, await resolveProgram(ctx, i)),
  }),

  search: op({
    description:
      'Search programs (names, notes), contacts (name, email, lab, research fit) and emails.',
    input: z.strictObject({ text: z.string().trim().min(1).max(200) }),
    run: (ctx, i) => search(ctx, i.text),
  }),

  list_contacts: op({
    description:
      'Every contact with their email address, linked programs and the emails logged to them ' +
      '(sent date, subject, reply status). Use it to know whose mail to look for in my mailbox before calling log_email.',
    input: z.strictObject({}),
    run: async (ctx) =>
      (await listContacts(ctx)).map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        role: c.role,
        programs: c.programs.map((p) => ({ id: p.id, name: `${p.university} — ${p.programName}` })),
        emails: c.outreach.map((o) => ({
          id: o.id,
          sentAt: o.sentAt,
          subject: o.subject,
          replyStatus: o.replyStatus,
          repliedAt: o.repliedAt,
          followUpDue: o.followUpDue,
        })),
      })),
  }),

  upcoming_events: op({
    description:
      "Dates in the next N days (default 30), soonest first, in the university's time zone and converted to mine.",
    input: z.strictObject({
      days: z.int().min(0).max(366).optional(),
      kinds: z.array(z.enum(DATE_EVENT_KINDS)).optional(),
    }),
    run: (ctx, i) => upcomingEvents(ctx, i),
  }),

  list_fields: op({
    description:
      'Custom field definitions: key, type, the JSON value shape set_field_value expects, and select options.',
    input: z.strictObject({}),
    run: async (ctx) =>
      (await listFieldDefinitions(ctx, { includeOneOff: true })).map(compactField),
  }),

  list_templates: op({
    description: 'Requirement templates (reusable setups) with their fields.',
    input: z.strictObject({}),
    run: async (ctx) => {
      const all = await listTemplates(ctx)
      return Promise.all(
        all.map(async (t) => {
          const d = await getTemplate(ctx, t.id)
          return {
            id: t.id,
            name: t.name,
            description: t.description,
            version: t.version,
            usedBy: t.usedBy,
            fields: d.fields.map((f) => ({
              key: f.key,
              ...(f.defaultValue !== undefined ? { default: f.defaultValue } : {}),
            })),
            checklist: d.items.checklist.map((c) => c.title),
            dates: d.items.dates.map((x) => `${x.kind} ~${x.month}/${x.day} ${x.timezone}`),
          }
        }),
      )
    },
  }),

  missing_items: op({
    description:
      'What needs attention: overdue follow-ups, missing recommendation letters, failed eligibility checks, unverified values and dates.',
    input: z.strictObject({}),
    run: (ctx) => missingItems(ctx),
  }),

  get_profile: op({
    description: 'My home time zone, test scores (with bands and expiry), GPA(s) and degrees held.',
    input: z.strictObject({}),
    run: async (ctx) => {
      const p = await getProfile(ctx)
      return {
        homeTimezone: p.homeTimezone,
        testScores: p.testScores,
        gpas: p.gpas,
        degreesHeld: p.degreesHeld,
      }
    },
  }),

  list_expenses: op({
    description:
      'Fees and costs (planned or paid), each in its own currency with homeAmount converted by my own rates (null when there is no rate). Filter by programId or status.',
    input: ExpenseFilter,
    run: async (ctx, i) =>
      (await listExpenses(ctx, i)).map((x) => ({
        id: x.id,
        label: x.label,
        category: x.category,
        amount: x.amount,
        currency: x.currency,
        homeAmount: x.homeAmount,
        status: x.status,
        dueDate: x.dueDate,
        paidOn: x.paidOn,
        overdue: x.overdue,
        programId: x.programId,
        program: x.program ? `${x.program.university} — ${x.program.programName}` : null,
        url: x.url,
        note: x.note,
      })),
  }),

  spending_summary: op({
    description:
      'Spending totals in my home currency (paid, planned, budget, remaining, by category and program), amounts with no exchange rate by currency, plus my categories and rates.',
    input: z.strictObject({ programId: Id.optional() }),
    run: async (ctx, i) => {
      const [s, settings] = await Promise.all([spendingSummary(ctx, i), getSpendingSettings(ctx)])
      return {
        ...s,
        byProgram: s.byProgram.map((p) => ({
          programId: p.program?.id ?? null,
          program: p.program ? `${p.program.university} — ${p.program.programName}` : null,
          paid: p.paid,
          planned: p.planned,
        })),
        categories: settings.categories,
        rates: settings.rates,
      }
    },
  }),

  convert_currency: op({
    description:
      'Convert an amount between two currencies with my saved exchange rates (two foreign currencies go through my home currency). `to` defaults to my home currency. Fails, naming the currency, when a rate is missing.',
    input: ConvertInput,
    run: async (ctx, i) => {
      const s = await getSpendingSettings(ctx)
      const to = i.to ?? s.homeCurrency
      if (!to) throw new CoreError('No home currency set; pass `to` or set one in Spending')
      const c = convertAmount(i.amount, i.from, to, s)
      if (c) return c
      if (!s.homeCurrency) throw new CoreError('No home currency set, so there are no rates')
      throw new CoreError(`No exchange rate for ${missingRate(i.from, to, s)} yet`)
    },
  }),

  get_digest: op({
    description:
      "Today's digest as markdown: dates due today and in the next N days (default 7), overdue payments and follow-ups, missing letters, MCP changes waiting.",
    input: DigestInput,
    run: async (ctx, i) => {
      const d = await digest(ctx, i)
      return {
        today: d.today,
        homeTimezone: d.homeTimezone,
        days: d.days,
        isEmpty: d.isEmpty,
        counts: {
          dueToday: d.dueToday.length,
          upcoming: d.upcoming.length,
          overduePayments: d.overduePayments.length,
          overdueFollowUps: d.overdueFollowUps.length,
          missingLetters: d.missingLetters.length,
          pendingChanges: d.pendingChanges,
          unverifiedDates: d.unverifiedDates,
        },
        markdown: digestMarkdown(d),
      }
    },
  }),

  get_change_status: op({
    description:
      'Status of a write you made: pending (waiting for approval in the app), applied (with result ids), rejected or failed. Also says the current write mode.',
    input: z.strictObject({ id: Id }),
    run: async (ctx, { id }) => {
      const p = await getPendingChange(ctx, id)
      return {
        id: p.id,
        tool: p.tool,
        summary: p.summary,
        status: p.status,
        result: p.result,
        error: p.error,
        writeMode: await getWriteMode(ctx),
      }
    },
  }),
}

export type ReadToolName = keyof typeof READ_OPS
