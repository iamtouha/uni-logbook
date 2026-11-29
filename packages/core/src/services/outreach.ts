// Contacts, program_contact links and the outreach log. Each email still
// waiting for a reply keeps one follow_up date_event (linked by outreach_id),
// created and moved here whenever the outreach is saved; a reply removes it.
import { and, asc, desc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm'
import { addDaysToDate, daysBetweenDates, todayIn } from '../dates.ts'
import { contact, dateEvent, outreach, program, programContact } from '../db/schema.ts'
import type {
  Contact,
  ContactView,
  Outreach,
  OutreachList,
  OutreachView,
  ProgramPeople,
  ProgramRef,
} from '../shared/model.ts'
import { DEFAULT_FOLLOW_UP_DAYS, outreachNeedsFollowUp } from '../shared/people.ts'
import {
  ContactInput,
  ContactLink,
  ContactUpdate,
  OutreachFilter,
  OutreachLog,
  OutreachUpdate,
} from '../shared/schemas.ts'
import { REPLY_STATUSES } from '../enums.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { requireProgram } from './programs.ts'
import { getSetting, homeTimezone } from './settings.ts'

/** Reminders for generated follow-ups: on the day. */
const FOLLOW_UP_REMIND = [0]

export async function followUpDays(ctx: Ctx): Promise<number> {
  const v = await getSetting<number>(ctx, 'follow_up_days')
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_FOLLOW_UP_DAYS
}

async function requireContact(ctx: Ctx, id: string): Promise<Contact> {
  const [row] = await db(ctx)
    .select()
    .from(contact)
    .where(and(eq(contact.id, id), isNull(contact.deletedAt)))
  if (!row) throw notFound('Contact')
  return row
}

/** Inner (no transaction): links a contact to a program unless already linked. */
async function linkInner(ctx: Ctx, programId: string, contactId: string): Promise<void> {
  const [existing] = await db(ctx)
    .select({ id: programContact.id })
    .from(programContact)
    .where(
      and(
        eq(programContact.programId, programId),
        eq(programContact.contactId, contactId),
        isNull(programContact.deletedAt),
      ),
    )
  if (existing) return
  const [row] = await db(ctx).insert(programContact).values({ programId, contactId }).returning()
  await logChange(ctx, 'program_contact', row!.id, 'create', null, row)
}

export async function createContact(ctx: Ctx, raw: unknown): Promise<Contact> {
  const { programIds = [], ...input } = ContactInput.parse(raw)
  return write(ctx, async () => {
    for (const id of programIds) await requireProgram(ctx, id)
    const [row] = await db(ctx).insert(contact).values(input).returning()
    await logChange(ctx, 'contact', row!.id, 'create', null, row)
    for (const id of programIds) await linkInner(ctx, id, row!.id)
    return row!
  })
}

export async function updateContact(ctx: Ctx, raw: unknown): Promise<Contact> {
  const { id, patch } = ContactUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireContact(ctx, id)
    const [after] = await db(ctx).update(contact).set(patch).where(eq(contact.id, id)).returning()
    await logChange(ctx, 'contact', id, 'update', before, after)
    // Follow-up labels carry the contact's name.
    if (patch.name !== undefined && patch.name !== before.name) {
      const emails = await db(ctx)
        .select()
        .from(outreach)
        .where(and(eq(outreach.contactId, id), isNull(outreach.deletedAt)))
      for (const o of emails) await syncFollowUp(ctx, o, after!.name)
    }
    return after!
  })
}

/** Soft delete; the contact's emails and follow-ups go with it. */
export async function deleteContact(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireContact(ctx, id)
    const emails = await db(ctx)
      .select()
      .from(outreach)
      .where(and(eq(outreach.contactId, id), isNull(outreach.deletedAt)))
    for (const o of emails) await deleteOutreachInner(ctx, o)
    const links = await db(ctx)
      .select()
      .from(programContact)
      .where(and(eq(programContact.contactId, id), isNull(programContact.deletedAt)))
    for (const l of links) await unlinkRow(ctx, l)
    const [after] = await db(ctx)
      .update(contact)
      .set({ deletedAt: now(ctx) })
      .where(eq(contact.id, id))
      .returning()
    await logChange(ctx, 'contact', id, 'delete', before, after)
  })
}

export async function linkContact(ctx: Ctx, raw: unknown): Promise<void> {
  const { programId, contactId } = ContactLink.parse(raw)
  await write(ctx, async () => {
    await requireProgram(ctx, programId)
    await requireContact(ctx, contactId)
    await linkInner(ctx, programId, contactId)
  })
}

async function unlinkRow(ctx: Ctx, before: typeof programContact.$inferSelect): Promise<void> {
  const [after] = await db(ctx)
    .update(programContact)
    .set({ deletedAt: now(ctx) })
    .where(eq(programContact.id, before.id))
    .returning()
  await logChange(ctx, 'program_contact', before.id, 'delete', before, after)
}

/** Removes the link only; emails about the program stay. */
export async function unlinkContact(ctx: Ctx, raw: unknown): Promise<void> {
  const { programId, contactId } = ContactLink.parse(raw)
  await write(ctx, async () => {
    const [link] = await db(ctx)
      .select()
      .from(programContact)
      .where(
        and(
          eq(programContact.programId, programId),
          eq(programContact.contactId, contactId),
          isNull(programContact.deletedAt),
        ),
      )
    if (link) await unlinkRow(ctx, link)
  })
}

function followUpLabel(name: string): string {
  return `Follow up with ${name}`.slice(0, 100)
}

/**
 * Inner (no transaction): makes the outreach's follow_up event match it.
 * Exists only while the email waits for a reply and has a follow-up date.
 */
async function syncFollowUp(ctx: Ctx, o: Outreach, contactName?: string): Promise<void> {
  const [existing] = await db(ctx)
    .select()
    .from(dateEvent)
    .where(
      and(
        eq(dateEvent.outreachId, o.id),
        eq(dateEvent.kind, 'follow_up'),
        isNull(dateEvent.deletedAt),
      ),
    )
  const wanted = !o.deletedAt && outreachNeedsFollowUp(o.replyStatus) && !!o.followUpDue
  if (!wanted) {
    if (existing) {
      const [after] = await db(ctx)
        .update(dateEvent)
        .set({ deletedAt: now(ctx) })
        .where(eq(dateEvent.id, existing.id))
        .returning()
      await logChange(ctx, 'date_event', existing.id, 'delete', existing, after)
    }
    return
  }
  const name = contactName ?? (await requireContact(ctx, o.contactId)).name
  const fields = {
    programId: o.programId,
    contactId: o.contactId,
    label: followUpLabel(name),
    date: o.followUpDue!,
    note: o.subject ? `Re: ${o.subject}` : null,
  }
  if (existing) {
    const same = (Object.keys(fields) as (keyof typeof fields)[]).every(
      (k) => existing[k] === fields[k],
    )
    if (same) return
    const [after] = await db(ctx)
      .update(dateEvent)
      .set(fields)
      .where(eq(dateEvent.id, existing.id))
      .returning()
    await logChange(ctx, 'date_event', existing.id, 'update', existing, after)
    return
  }
  const [row] = await db(ctx)
    .insert(dateEvent)
    .values({
      ...fields,
      outreachId: o.id,
      kind: 'follow_up',
      // My own date: all-day in my zone, nothing to verify.
      time: null,
      timezone: await homeTimezone(ctx),
      remindDaysBefore: FOLLOW_UP_REMIND,
    })
    .returning()
  await logChange(ctx, 'date_event', row!.id, 'create', null, row)
}

async function requireOutreach(ctx: Ctx, id: string): Promise<Outreach> {
  const [row] = await db(ctx)
    .select()
    .from(outreach)
    .where(and(eq(outreach.id, id), isNull(outreach.deletedAt)))
  if (!row) throw notFound('Email')
  return row
}

/** The live email logged with this Message-ID, as the sent email or its reply. */
export async function findByMessageId(
  ctx: Ctx,
  messageId: string,
): Promise<{ id: string; contactName: string; sentAt: string } | null> {
  const [row] = await db(ctx)
    .select({ id: outreach.id, contactName: contact.name, sentAt: outreach.sentAt })
    .from(outreach)
    .innerJoin(contact, eq(contact.id, outreach.contactId))
    .where(
      and(
        isNull(outreach.deletedAt),
        or(eq(outreach.messageId, messageId), eq(outreach.replyMessageId, messageId)),
      ),
    )
  return row ?? null
}

async function today(ctx: Ctx): Promise<string> {
  return todayIn(await homeTimezone(ctx), ctx.clock)
}

/** Logs a sent email. Its follow-up is due after the follow-up-days setting unless given. */
export async function logOutreach(ctx: Ctx, raw: unknown): Promise<Outreach> {
  const input = OutreachLog.parse(raw)
  return write(ctx, async () => {
    const c = await requireContact(ctx, input.contactId)
    if (input.programId) await requireProgram(ctx, input.programId)
    if (input.messageId) {
      const same = await findByMessageId(ctx, input.messageId)
      if (same) {
        throw new CoreError(
          `This email is already logged: to ${same.contactName}, sent ${same.sentAt}`,
        )
      }
    }
    const replyStatus = input.replyStatus ?? 'waiting'
    const followUpDue =
      input.followUpDue !== undefined
        ? input.followUpDue
        : addDaysToDate(input.sentAt, await followUpDays(ctx))
    const repliedAt =
      input.repliedAt !== undefined
        ? input.repliedAt
        : replyStatus === 'waiting' || replyStatus === 'no_reply'
          ? null
          : await today(ctx)
    const [row] = await db(ctx)
      .insert(outreach)
      .values({ ...input, replyStatus, followUpDue, repliedAt })
      .returning()
    await logChange(ctx, 'outreach', row!.id, 'create', null, row)
    if (row!.programId) await linkInner(ctx, row!.programId, c.id)
    await syncFollowUp(ctx, row!, c.name)
    return row!
  })
}

/**
 * Edits an email. Moving the sent date moves an unedited follow-up date with
 * it; a reply sets the reply date and clears the follow-up.
 */
export async function updateOutreach(ctx: Ctx, raw: unknown): Promise<Outreach> {
  const { id, patch } = OutreachUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireOutreach(ctx, id)
    if (patch.contactId) await requireContact(ctx, patch.contactId)
    if (patch.programId) await requireProgram(ctx, patch.programId)
    const set = { ...patch }
    if (patch.sentAt && patch.sentAt !== before.sentAt && patch.followUpDue === undefined) {
      set.followUpDue = before.followUpDue
        ? addDaysToDate(before.followUpDue, daysBetweenDates(before.sentAt, patch.sentAt))
        : null
    }
    const status = patch.replyStatus ?? before.replyStatus
    if (patch.repliedAt === undefined && status !== before.replyStatus) {
      set.repliedAt =
        status === 'waiting' || status === 'no_reply'
          ? null
          : (before.repliedAt ?? (await today(ctx)))
    }
    const [after] = await db(ctx).update(outreach).set(set).where(eq(outreach.id, id)).returning()
    await logChange(ctx, 'outreach', id, 'update', before, after)
    if (after!.programId) await linkInner(ctx, after!.programId, after!.contactId)
    await syncFollowUp(ctx, after!)
    return after!
  })
}

async function deleteOutreachInner(ctx: Ctx, before: Outreach): Promise<void> {
  const [after] = await db(ctx)
    .update(outreach)
    .set({ deletedAt: now(ctx) })
    .where(eq(outreach.id, before.id))
    .returning()
  await logChange(ctx, 'outreach', before.id, 'delete', before, after)
  await syncFollowUp(ctx, after!)
}

/** Soft delete, with its follow-up. */
export async function deleteOutreach(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => deleteOutreachInner(ctx, await requireOutreach(ctx, id)))
}

const programRef = {
  id: program.id,
  university: program.university,
  programName: program.programName,
  department: program.department,
}

async function outreachViews(ctx: Ctx, where: SQL[]): Promise<OutreachView[]> {
  const t = await today(ctx)
  const rows = await db(ctx)
    .select({
      o: outreach,
      c: {
        id: contact.id,
        name: contact.name,
        email: contact.email,
        role: contact.role,
        labName: contact.labName,
      },
      p: programRef,
      pDeleted: program.deletedAt,
    })
    .from(outreach)
    .innerJoin(contact, eq(contact.id, outreach.contactId))
    .leftJoin(program, eq(program.id, outreach.programId))
    .where(and(isNull(outreach.deletedAt), isNull(contact.deletedAt), ...where))
    .orderBy(desc(outreach.sentAt), desc(outreach.createdAt))
  return rows.map((r) => {
    const live = outreachNeedsFollowUp(r.o.replyStatus) && r.o.followUpDue
    const daysLeft = live ? daysBetweenDates(t, r.o.followUpDue!) : null
    return {
      ...r.o,
      contact: r.c,
      program: r.p && r.p.id && !r.pDeleted ? (r.p as ProgramRef) : null,
      followUpDaysLeft: daysLeft,
      overdue: daysLeft !== null && daysLeft < 0,
    }
  })
}

export async function listOutreach(ctx: Ctx, raw: unknown = {}): Promise<OutreachList> {
  const filter = OutreachFilter.parse(raw ?? {})
  const all = await outreachViews(
    ctx,
    [
      filter.programId ? eq(outreach.programId, filter.programId) : undefined,
      filter.contactId ? eq(outreach.contactId, filter.contactId) : undefined,
    ].filter((x): x is SQL => !!x),
  )
  const counts = Object.fromEntries(REPLY_STATUSES.map((s) => [s, 0])) as OutreachList['counts']
  for (const o of all) counts[o.replyStatus] += 1
  const items = filter.replyStatus?.length
    ? all.filter((o) => filter.replyStatus!.includes(o.replyStatus))
    : all
  return {
    today: await today(ctx),
    followUpDays: await followUpDays(ctx),
    items,
    counts,
    overdue: all.filter((o) => o.overdue).length,
  }
}

/** Waiting emails whose follow-up date has passed, most overdue first. */
export async function overdueFollowUps(ctx: Ctx): Promise<OutreachView[]> {
  const all = await outreachViews(ctx, [eq(outreach.replyStatus, 'waiting')])
  return all
    .filter((o) => o.overdue)
    .sort((a, b) => (a.followUpDue ?? '').localeCompare(b.followUpDue ?? ''))
}

/** Every live contact with its programs and emails. */
export async function listContacts(ctx: Ctx): Promise<ContactView[]> {
  const contacts = await db(ctx)
    .select()
    .from(contact)
    .where(isNull(contact.deletedAt))
    .orderBy(asc(contact.name))
  return withDetails(ctx, contacts)
}

async function withDetails(ctx: Ctx, contacts: Contact[]): Promise<ContactView[]> {
  const ids = contacts.map((c) => c.id)
  if (ids.length === 0) return []
  const [links, emails] = await Promise.all([
    db(ctx)
      .select({ contactId: programContact.contactId, p: programRef })
      .from(programContact)
      .innerJoin(program, eq(program.id, programContact.programId))
      .where(
        and(
          inArray(programContact.contactId, ids),
          isNull(programContact.deletedAt),
          isNull(program.deletedAt),
        ),
      )
      .orderBy(asc(program.university)),
    outreachViews(ctx, [inArray(outreach.contactId, ids)]),
  ])
  return contacts.map((c) => ({
    ...c,
    programs: links.filter((l) => l.contactId === c.id).map((l) => l.p),
    outreach: emails.filter((o) => o.contactId === c.id),
  }))
}

/** People tab: contacts linked to the program (or written to about it) and their emails about it. */
export async function programPeople(ctx: Ctx, programId: string): Promise<ProgramPeople> {
  await requireProgram(ctx, programId)
  const linked = await db(ctx)
    .select({ id: programContact.contactId })
    .from(programContact)
    .where(and(eq(programContact.programId, programId), isNull(programContact.deletedAt)))
  const wrote = await db(ctx)
    .select({ id: outreach.contactId })
    .from(outreach)
    .where(and(eq(outreach.programId, programId), isNull(outreach.deletedAt)))
  const ids = [...new Set([...linked, ...wrote].map((r) => r.id))]
  const contacts = ids.length
    ? await db(ctx)
        .select()
        .from(contact)
        .where(and(inArray(contact.id, ids), isNull(contact.deletedAt)))
        .orderBy(asc(contact.name))
    : []
  // Each person's whole timeline, emails about other programs included.
  const views = await withDetails(ctx, contacts)
  return { today: await today(ctx), followUpDays: await followUpDays(ctx), contacts: views }
}
