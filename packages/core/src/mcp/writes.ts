// The write tools the MCP server offers. Each one is a zod input schema, a
// one-line summary (shown in the app's approval list) and a `run` that calls
// the same core services the desktop app uses. The server runs them directly
// in write mode `on`; in mode `ask` they wait in pending_change until the app
// approves them, then the app runs them with the MCP client's attribution.
import { z } from 'zod'
import { todayIn } from '../dates.ts'
import {
  CHECKLIST_STATUSES,
  DATE_EVENT_KINDS,
  LETTER_STATUSES,
  REPLY_STATUSES,
  STAGES,
} from '../enums.ts'
import {
  ContactInput,
  DateEventCreate,
  EMAIL_DIRECTIONS,
  DateEventPatch,
  ExpenseCreate,
  ExpenseUpdate,
  FieldDefinitionInput,
  FieldKey,
  HttpUrl,
  Id,
  IsoDate,
  ProgramCreate,
  ProgramPatch,
  Timezone,
  WallTime,
} from '../shared/schemas.ts'
import { updateChecklistItem } from '../services/checklist.ts'
import { db, CoreError, notFound, write, type Ctx } from '../services/context.ts'
import { createDateEvent, updateDateEvent } from '../services/events.ts'
import { defineField, fieldByKey, setFieldValue } from '../services/fields.ts'
import { createLetterRequest, createRecommender, updateLetterRequest } from '../services/letters.ts'
import { ingestEmail, proposeEmail } from '../services/email.ts'
import { createContact, logOutreach, updateOutreach } from '../services/outreach.ts'
import { createProgram, requireProgram, updateProgram } from '../services/programs.ts'
import { createExpense, requireExpense, updateExpense } from '../services/spending.ts'
import { formatMoney } from '../shared/spending.ts'
import { homeTimezone } from '../services/settings.ts'
import {
  applyTemplates,
  listTemplates,
  previewApplyTemplates,
  saveTemplateFromProgram,
} from '../services/templates.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { CV_WRITE_OPS } from './cvOps.ts'
import { checklistItem, contact, dateEvent, letterRequest, outreach } from '../db/schema.ts'

export type WriteOp<S extends z.ZodType = z.ZodType> = {
  description: string
  input: S
  /** One line for the approval list and the tool result. */
  summary: (ctx: Ctx, input: z.infer<S>) => Promise<string>
  run: (ctx: Ctx, input: z.infer<S>) => Promise<unknown>
  /** False for calls that only preview (apply_templates without confirm). Default: always a write. */
  isWrite?: (input: z.infer<S>) => boolean
  /** The result of a call that is not a write. */
  preview?: (ctx: Ctx, input: z.infer<S>) => Promise<unknown>
}

function op<S extends z.ZodType>(o: WriteOp<S>): WriteOp<S> {
  return o
}

async function today(ctx: Ctx): Promise<string> {
  return todayIn(await homeTimezone(ctx), ctx.clock)
}

async function programName(ctx: Ctx, id: string): Promise<string> {
  const p = await requireProgram(ctx, id)
  return `${p.university} — ${p.programName}`
}

/** Template ids, or names (case-insensitive), to ids. */
async function templateIds(ctx: Ctx, refs: string[]): Promise<string[]> {
  const all = await listTemplates(ctx)
  return refs.map((ref) => {
    const t =
      all.find((x) => x.id === ref) ??
      all.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase())
    if (!t) throw new CoreError(`No template “${ref}”. Call list_templates for the names.`)
    return t.id
  })
}

async function fieldFor(ctx: Ctx, key: string) {
  const f = await fieldByKey(ctx, key)
  if (!f) throw new CoreError(`No field “${key}”. Call list_fields, or define_field first.`)
  return f
}

const FieldValueInput = z.strictObject({
  key: FieldKey,
  value: z.unknown().describe('JSON value matching the field type (see list_fields)'),
  sourceUrl: HttpUrl.nullish(),
  unverified: z.boolean().optional().describe('Mark the value as not verified (default off)'),
  isEstimated: z.boolean().optional(),
  note: z.string().max(1000).nullish(),
})

async function setValue(ctx: Ctx, programId: string, v: z.infer<typeof FieldValueInput>) {
  const f = await fieldFor(ctx, v.key)
  return setFieldValue(ctx, {
    programId,
    fieldId: f.id,
    value: v.value ?? null,
    sourceUrl: v.sourceUrl ?? null,
    unverified: v.unverified,
    isEstimated: v.isEstimated,
    note: v.note ?? null,
  })
}

const NewDate = z.strictObject({
  kind: z.enum(DATE_EVENT_KINDS),
  label: z.string().max(100).nullish(),
  date: IsoDate,
  time: WallTime.nullish().describe('HH:mm in `timezone`; deadlines default to 23:59'),
  timezone: Timezone.describe('IANA zone where the date applies, e.g. America/New_York'),
  endDate: IsoDate.nullish(),
  isEstimated: z.boolean().optional(),
  sourceUrl: HttpUrl.nullish(),
  unverified: z.boolean().optional().describe('Mark the date as not verified (default off)'),
  note: z.string().max(5000).nullish(),
})

const EmailBox = z.strictObject({
  name: z.string().max(200).nullish(),
  address: z.string().trim().max(320),
})

function parsedFrom(i: {
  from: z.infer<typeof EmailBox>
  to: z.infer<typeof EmailBox>[]
  cc?: z.infer<typeof EmailBox>[] | undefined
  date?: string | null | undefined
  subject?: string | null | undefined
  body?: string | null | undefined
  messageId?: string | null | undefined
  inReplyTo?: string | null | undefined
  references?: string[] | undefined
}) {
  return {
    from: i.from,
    to: i.to,
    cc: i.cc ?? [],
    date: i.date ?? null,
    subject: i.subject ?? null,
    text: i.body ?? null,
    messageId: i.messageId ?? null,
    inReplyTo: i.inReplyTo ?? null,
    references: i.references ?? [],
  }
}

const NewContact = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.string().max(200).nullish(),
  role: z.string().max(200).nullish(),
  profileUrl: HttpUrl.nullish(),
  labName: z.string().max(200).nullish(),
  labUrl: HttpUrl.nullish(),
  researchFit: z.string().max(5000).nullish(),
})

const NewRecommender = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.string().max(200).nullish(),
  relation: z.string().max(200).nullish(),
})

const ApplyTemplatesInput = z.strictObject({
  programId: Id,
  templates: z.array(z.string().min(1)).min(1).max(10).describe('Template ids or names'),
  decisions: z
    .record(FieldKey, z.enum(['keep', 'replace']))
    .optional()
    .describe('For fields the program already has another value for: keep (default) or replace'),
  confirm: z.boolean().optional().describe('false/omitted: preview only; true: apply'),
})

export const WRITE_OPS = {
  ...CV_WRITE_OPS,
  create_program: op({
    description:
      'Create a program. Optionally stack templates (ids or names), set custom field values by key, and add dates — all in one change. Pass unverified: true on a value or date to mark it as not verified.',
    input: ProgramCreate.extend({
      templates: z.array(z.string().min(1)).max(10).optional(),
      fieldValues: z.array(FieldValueInput).max(100).optional(),
      dates: z.array(NewDate).max(50).optional(),
    }),
    summary: async (_ctx, i) => `Create program ${i.university} — ${i.programName}`,
    run: async (ctx, { templates, fieldValues, dates, ...builtIns }) =>
      write(ctx, async () => {
        const p = await createProgram(ctx, builtIns)
        if (templates?.length) {
          await applyTemplates(ctx, {
            programId: p.id,
            templateIds: await templateIds(ctx, templates),
          })
        }
        for (const v of fieldValues ?? []) await setValue(ctx, p.id, v)
        const created = []
        for (const d of dates ?? []) {
          created.push(await createDateEvent(ctx, { ...d, programId: p.id }))
        }
        return { programId: p.id, dateIds: created.map((d) => d.id) }
      }),
  }),

  update_program: op({
    description: 'Change built-in fields of a program (name, country, stage, notes, …).',
    input: z.strictObject({ id: Id, patch: ProgramPatch }),
    summary: async (ctx, i) =>
      `Update ${await programName(ctx, i.id)}: ${Object.keys(i.patch).join(', ')}`,
    run: async (ctx, i) => {
      const p = await updateProgram(ctx, i)
      return { programId: p.id }
    },
  }),

  set_field_value: op({
    description:
      'Set one custom requirement field on a program, by field key (see list_fields for keys and value shapes).',
    input: FieldValueInput.extend({ programId: Id }),
    summary: async (ctx, i) =>
      `Set ${i.key} = ${JSON.stringify(i.value)} on ${await programName(ctx, i.programId)}`,
    run: async (ctx, { programId, ...v }) => {
      const row = await setValue(ctx, programId, v)
      return { fieldValueId: row.id, unverified: row.unverified }
    },
  }),

  define_field: op({
    description:
      'Define a new custom field (requirement) that programs can have. Use scope "program:<id>" for a one-off field.',
    input: FieldDefinitionInput,
    summary: async (_ctx, i) => `Define field ${i.key} (${i.type}) “${i.label}”`,
    run: async (ctx, i) => {
      const f = await defineField(ctx, i)
      return { fieldId: f.id, key: f.key }
    },
  }),

  apply_templates: op({
    description:
      'Apply one or more requirement templates to a program. Call first without confirm to see the preview (fields added, conflicts); call again with confirm: true to apply.',
    input: ApplyTemplatesInput,
    isWrite: (i) => i.confirm === true,
    preview: async (ctx, i) =>
      previewApplyTemplates(ctx, {
        programId: i.programId,
        templateIds: await templateIds(ctx, i.templates),
      }),
    summary: async (ctx, i) =>
      `Apply ${i.templates.join(' + ')} to ${await programName(ctx, i.programId)}`,
    run: async (ctx, i) => {
      const r = await applyTemplates(ctx, {
        programId: i.programId,
        templateIds: await templateIds(ctx, i.templates),
        decisions: i.decisions ?? {},
      })
      return { writes: r.writes }
    },
  }),

  save_template_from_program: op({
    description: "Save a program's requirement setup as a reusable template.",
    input: z.strictObject({
      programId: Id,
      name: z.string().trim().min(1).max(100),
      description: z.string().max(1000).nullish(),
      includeValues: z.boolean().optional(),
      includeChecklist: z.boolean().optional(),
      includeDates: z.boolean().optional(),
    }),
    summary: async (ctx, i) =>
      `Save template “${i.name}” from ${await programName(ctx, i.programId)}`,
    run: async (ctx, i) => {
      const r = await saveTemplateFromProgram(ctx, i)
      return { templateId: r.template.id, promotedFields: r.promotedFields }
    },
  }),

  add_date_event: op({
    description:
      'Add a dated event to a program (deadline, opening, interview…), in the timezone where it applies.',
    input: DateEventCreate,
    summary: async (ctx, i) =>
      `Add ${i.label ?? i.kind.replaceAll('_', ' ')} ${i.date} (${i.timezone}) to ${await programName(ctx, i.programId)}`,
    run: async (ctx, i) => {
      const e = await createDateEvent(ctx, i)
      return { dateEventId: e.id }
    },
  }),

  update_date_event: op({
    description: 'Change a date event (date, time, timezone, label, unverified, …).',
    input: z.strictObject({ id: Id, patch: DateEventPatch }),
    summary: async (ctx, i) => {
      const [e] = await db(ctx).select().from(dateEvent).where(eq(dateEvent.id, i.id))
      if (!e) throw notFound('Date')
      return `Update ${e.label ?? e.kind.replaceAll('_', ' ')} (${e.date}): ${Object.keys(i.patch).join(', ')}`
    },
    run: async (ctx, { id, patch }) => {
      const e = await updateDateEvent(ctx, { id, patch })
      return { dateEventId: e.id }
    },
  }),

  add_contact: op({
    description: 'Add a contact (e.g. a professor), optionally linked to a program.',
    input: NewContact.extend({ programId: Id.optional() }),
    summary: async (ctx, i) =>
      i.programId
        ? `Add contact ${i.name} to ${await programName(ctx, i.programId)}`
        : `Add contact ${i.name}`,
    run: async (ctx, { programId, ...c }) => {
      const row = await createContact(
        ctx,
        ContactInput.parse({ ...c, programIds: programId ? [programId] : [] }),
      )
      return { contactId: row.id }
    },
  }),

  log_outreach: op({
    description:
      'Log an email sent to a contact. Give contactId, or `contact` to create the contact in the same change. sentAt defaults to today. A follow-up date is created automatically.',
    input: z
      .strictObject({
        contactId: Id.optional(),
        contact: NewContact.optional(),
        programId: Id.nullish(),
        sentAt: IsoDate.optional(),
        subject: z.string().max(300).nullish(),
        summary: z.string().max(5000).nullish(),
        followUpDue: IsoDate.nullish(),
        nextStep: z.string().max(500).nullish(),
      })
      .refine((i) => !!i.contactId !== !!i.contact, 'Give either contactId or contact'),
    summary: async (ctx, i) => {
      let who = i.contact?.name
      if (i.contactId) {
        const [c] = await db(ctx).select().from(contact).where(eq(contact.id, i.contactId))
        if (!c) throw notFound('Contact')
        who = c.name
      }
      return `Log email to ${who}${i.subject ? ` “${i.subject}”` : ''}${i.sentAt ? ` sent ${i.sentAt}` : ''}`
    },
    run: async (ctx, { contact: newContact, contactId, ...o }) =>
      write(ctx, async () => {
        const id =
          contactId ??
          (
            await createContact(ctx, {
              ...newContact!,
              programIds: o.programId ? [o.programId] : [],
            })
          ).id
        const row = await logOutreach(ctx, {
          ...o,
          contactId: id,
          sentAt: o.sentAt ?? (await today(ctx)),
        })
        return { outreachId: row.id, contactId: id, followUpDue: row.followUpDue }
      }),
  }),

  log_email: op({
    description:
      'Log an email from my mailbox, read through a mail connector. Pass its headers as they are: ' +
      'from, to, cc, date, subject, body, and messageId / inReplyTo / references whenever the connector gives them, ' +
      'so the same email is never logged twice and replies are matched to the email they answer. ' +
      'An email I sent is logged as outreach (creating the contact if needed, with a follow-up date). ' +
      'A reply marks the email it answers as replied: give replyStatus (positive | no_funding | negative | no_reply), judged from the reply. ' +
      'Set direction when you know whether I sent or received it (e.g. the Sent folder). Returns result logged | replied | duplicate | unmatched.',
    input: z.strictObject({
      from: EmailBox,
      to: z.array(EmailBox).max(100).default([]),
      cc: z.array(EmailBox).max(100).optional(),
      date: z.iso
        .datetime({ offset: true })
        .nullish()
        .describe('When it was sent, ISO 8601 with offset; defaults to now'),
      subject: z.string().max(1000).nullish(),
      body: z.string().max(100_000).nullish().describe('Plain-text body; a summary is kept'),
      messageId: z.string().max(1000).nullish(),
      inReplyTo: z.string().max(1000).nullish(),
      references: z.array(z.string().max(1000)).max(200).optional(),
      direction: z.enum(EMAIL_DIRECTIONS).nullish(),
      programId: Id.nullish().describe('Program a sent email is about, if known'),
      replyStatus: z.enum(REPLY_STATUSES).nullish().describe('Required when the email is a reply'),
      nextStep: z.string().max(500).nullish(),
    }),
    summary: async (ctx, i) => {
      const p = await proposeEmail(ctx, parsedFrom(i), i)
      if (p.kind === 'duplicate') return `Skip email already logged (${p.contactName})`
      if (p.kind === 'unmatched') return `Skip unmatched email from ${p.from ?? 'unknown sender'}`
      if (p.kind === 'reply') {
        return `Mark reply from ${p.contactName}: ${i.replyStatus ?? 'status missing'}`
      }
      const d = p.draft
      let who = d.newContact ? `${d.newContact.name} (new contact)` : ''
      if (d.contactId) {
        const [c] = await db(ctx).select().from(contact).where(eq(contact.id, d.contactId))
        who = c?.name ?? ''
      }
      return `Log email to ${who}${d.subject ? ` “${d.subject}”` : ''} sent ${d.sentAt}`
    },
    run: (ctx, i) => ingestEmail(ctx, parsedFrom(i), i),
  }),

  update_outreach: op({
    description:
      'Record a reply or next step on a logged email (reply_status: waiting | positive | no_funding | negative | no_reply).',
    input: z.strictObject({
      id: Id,
      replyStatus: z.enum(REPLY_STATUSES).optional(),
      repliedAt: IsoDate.nullish(),
      nextStep: z.string().max(500).nullish(),
      followUpDue: IsoDate.nullish(),
    }),
    summary: async (ctx, { id, ...patch }) => {
      const [row] = await db(ctx)
        .select({ subject: outreach.subject, name: contact.name })
        .from(outreach)
        .innerJoin(contact, eq(contact.id, outreach.contactId))
        .where(eq(outreach.id, id))
      if (!row) throw notFound('Email')
      const what = patch.replyStatus ? `reply ${patch.replyStatus}` : Object.keys(patch).join(', ')
      return `Update email to ${row.name}: ${what}`
    },
    run: async (ctx, { id, ...patch }) => {
      const row = await updateOutreach(ctx, { id, patch })
      return { outreachId: row.id, replyStatus: row.replyStatus }
    },
  }),

  add_letter_request: op({
    description:
      'Record a recommendation letter request for a program. Give recommenderId, or `recommender` to create one in the same change.',
    input: z
      .strictObject({
        programId: Id,
        recommenderId: Id.optional(),
        recommender: NewRecommender.optional(),
        requestedAt: IsoDate.nullish(),
        status: z.enum(LETTER_STATUSES).optional(),
        reminderDue: IsoDate.nullish(),
      })
      .refine(
        (i) => !!i.recommenderId !== !!i.recommender,
        'Give either recommenderId or recommender',
      ),
    summary: async (ctx, i) =>
      `Request a letter${i.recommender ? ` from ${i.recommender.name}` : ''} for ${await programName(ctx, i.programId)}`,
    run: async (ctx, { recommender, recommenderId, ...l }) =>
      write(ctx, async () => {
        const id = recommenderId ?? (await createRecommender(ctx, recommender!)).id
        const row = await createLetterRequest(ctx, { ...l, recommenderId: id })
        return { letterRequestId: row.id, recommenderId: id }
      }),
  }),

  update_letter_request: op({
    description:
      'Change a letter request: status (pending | invited | submitted | confirmed) or dates.',
    input: z.strictObject({
      id: Id,
      status: z.enum(LETTER_STATUSES).optional(),
      requestedAt: IsoDate.nullish(),
      reminderDue: IsoDate.nullish(),
    }),
    summary: async (ctx, { id, ...patch }) => {
      const [row] = await db(ctx)
        .select({ programId: letterRequest.programId })
        .from(letterRequest)
        .where(and(eq(letterRequest.id, id), isNull(letterRequest.deletedAt)))
      if (!row) throw notFound('Letter request')
      return `Update letter for ${await programName(ctx, row.programId)}: ${patch.status ?? Object.keys(patch).join(', ')}`
    },
    run: async (ctx, { id, ...patch }) => {
      const row = await updateLetterRequest(ctx, { id, patch })
      return { letterRequestId: row.id, status: row.status }
    },
  }),

  set_checklist_status: op({
    description: 'Mark a checklist item todo | in_progress | done | not_needed.',
    input: z.strictObject({ itemId: Id, status: z.enum(CHECKLIST_STATUSES) }),
    summary: async (ctx, i) => {
      const [row] = await db(ctx).select().from(checklistItem).where(eq(checklistItem.id, i.itemId))
      if (!row) throw notFound('Checklist item')
      return `Mark “${row.title}” ${i.status.replaceAll('_', ' ')}`
    },
    run: async (ctx, i) => {
      const row = await updateChecklistItem(ctx, { id: i.itemId, patch: { status: i.status } })
      return { itemId: row.id, status: row.status }
    },
  }),

  add_expense: op({
    description:
      'Record a fee or cost (application fee, test, courier, visa…) in its own currency, planned (default) or paid. Use a category from spending_summary.categories. A planned expense with dueDate shows as a "Payment due" date with reminders.',
    input: ExpenseCreate,
    summary: async (ctx, i) =>
      `Add ${i.status === 'paid' ? 'paid' : 'planned'} ${i.category.toLowerCase()} “${i.label}” ${formatMoney(i.amount, i.currency)}${i.programId ? ` for ${await programName(ctx, i.programId)}` : ''}`,
    run: async (ctx, i) => {
      const x = await createExpense(ctx, i)
      return { expenseId: x.id, status: x.status, dueDate: x.dueDate, paidOn: x.paidOn }
    },
  }),

  update_expense: op({
    description:
      'Change an expense: e.g. { id, patch: { status: "paid", paidOn: "YYYY-MM-DD" } } when I have paid it (paidOn defaults to today), or a new amount or dueDate.',
    input: ExpenseUpdate,
    summary: async (ctx, { id, patch }) => {
      const x = await requireExpense(ctx, id)
      const what = patch.status === 'paid' ? 'mark paid' : Object.keys(patch).join(', ')
      return `Update expense “${x.label}”: ${what}`
    },
    run: async (ctx, i) => {
      const x = await updateExpense(ctx, i)
      return { expenseId: x.id, status: x.status, dueDate: x.dueDate, paidOn: x.paidOn }
    },
  }),

  set_stage: op({
    description: `Move a program to another stage (${STAGES.join(' | ')}).`,
    input: z.strictObject({ programId: Id, stage: z.enum(STAGES) }),
    summary: async (ctx, i) => `Move ${await programName(ctx, i.programId)} to ${i.stage}`,
    run: async (ctx, i) => {
      const p = await updateProgram(ctx, { id: i.programId, patch: { stage: i.stage } })
      return { programId: p.id, stage: p.stage }
    },
  }),
}

export type WriteToolName = keyof typeof WRITE_OPS

export function isWriteTool(name: string): name is WriteToolName {
  return Object.hasOwn(WRITE_OPS, name)
}

export function writeOp(name: string): WriteOp {
  if (!isWriteTool(name)) throw new CoreError(`Unknown tool ${name}`)
  return WRITE_OPS[name] as unknown as WriteOp
}
