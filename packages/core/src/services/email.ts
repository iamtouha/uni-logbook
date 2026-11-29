// Saved emails (.eml, .msg) and emails an MCP client reads from a mailbox,
// turned into outreach log entries. A sent email becomes a draft for the Log
// Email sheet (or is logged at once over MCP); a reply marks the email it
// answers as replied. Which address is the user's own is learned from the
// emails they log as sent (setting my_email_addresses); there is no setup.
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import MsgReaderModule from '@kenjiuno/msgreader'
import PostalMime from 'postal-mime'
import { todayIn, wallClock } from '../dates.ts'
import { contact, outreach, programContact } from '../db/schema.ts'
import type { EmailDraft, EmailProposal, Outreach } from '../shared/model.ts'
import {
  EmailLog,
  ParsedEmail,
  type EMAIL_DIRECTIONS,
  type EmailAddress,
} from '../shared/schemas.ts'
import type { ReplyStatus } from '../enums.ts'
import { CoreError, db, write, type Ctx } from './context.ts'
import { createContact, logOutreach, updateContact, updateOutreach } from './outreach.ts'
import { getSetting, homeTimezone, putSetting } from './settings.ts'

export type EmailDirection = (typeof EMAIL_DIRECTIONS)[number]

/** Saved emails larger than this are refused before parsing. */
export const MAX_EMAIL_BYTES = 25 * 1024 * 1024

const MY_ADDRESSES = 'my_email_addresses'
const SUMMARY_MAX = 1000
const TEXT_MAX = 500_000

// The package is CommonJS with a `default` export; bundlers and Node's ESM
// loader disagree on which object the default import is.
const MsgReader = ((MsgReaderModule as unknown as { default?: typeof MsgReaderModule }).default ??
  MsgReaderModule) as typeof MsgReaderModule

/** Message-IDs without the angle brackets, so every source compares equal. */
function normId(id: string | null | undefined): string | null {
  const v = id?.trim().replace(/^<|>$/g, '').trim()
  return v ? v : null
}

function idList(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/[\s,]+/)
    .map(normId)
    .filter((x): x is string => !!x)
}

function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function mailbox(name: string | null | undefined, address: string | null | undefined) {
  const a = address?.trim().toLowerCase()
  return a && a.includes('@') ? { name: name?.trim() || null, address: a } : null
}

function present<T>(x: T | null): x is T {
  return x !== null
}

type PostalAddress = { name: string; address?: string; group?: { name: string; address: string }[] }

function flatten(list: PostalAddress[] | undefined): EmailAddress[] {
  return (list ?? [])
    .flatMap((a): { name: string; address?: string }[] => a.group ?? [a])
    .map((a) => mailbox(a.name, a.address))
    .filter(present)
}

/** Header values from a raw header block (used for .msg files, which keep one). */
function headerValues(block: string | undefined, name: string): string[] {
  if (!block) return []
  const unfolded = block.replace(/\r?\n[ \t]+/g, ' ')
  const re = new RegExp(`^${name}:[ \\t]*(.*)$`, 'gim')
  return [...unfolded.matchAll(re)].map((m) => m[1]!.trim())
}

function isMsgFile(bytes: Uint8Array, fileName: string): boolean {
  if (/\.msg$/i.test(fileName)) return true
  // OLE compound file signature.
  return bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
}

async function parseEml(bytes: Uint8Array): Promise<unknown> {
  const m = await PostalMime.parse(bytes)
  const from = m.from && !m.from.group ? mailbox(m.from.name, m.from.address) : null
  return {
    messageId: normId(m.messageId),
    inReplyTo: normId(idList(m.inReplyTo)[0]),
    references: idList(m.references),
    from,
    to: flatten(m.to),
    cc: flatten(m.cc),
    date: isoOrNull(m.date),
    subject: m.subject ?? null,
    text: m.text ?? null,
  }
}

function parseMsg(bytes: Uint8Array): unknown {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const f = new MsgReader(buf as ArrayBuffer).getFileData()
  if (f.error) throw new CoreError(`Could not read this Outlook message: ${f.error}`)
  const h = f.headers
  // Sent items from Exchange keep an X.500 path in senderEmail, not an address.
  const senderAddress = [f.senderEmail, f.creatorSMTPAddress, f.lastModifierSMTPAddress].find((a) =>
    a?.includes('@'),
  )
  const recipients = (f.recipients ?? []).map((r) => ({
    type: r.recipType ?? 'to',
    box: mailbox(
      r.name,
      [r.smtpAddress, r.email].find((a) => a?.includes('@')),
    ),
  }))
  const pick = (type: string) =>
    recipients
      .filter((r) => r.type === type)
      .map((r) => r.box)
      .filter(present)
  return {
    messageId: normId(f.messageId ?? headerValues(h, 'Message-ID')[0]),
    inReplyTo: normId(idList(headerValues(h, 'In-Reply-To')[0])[0]),
    references: idList(headerValues(h, 'References').join(' ')),
    from: mailbox(f.senderName, senderAddress),
    to: pick('to'),
    cc: pick('cc'),
    date: isoOrNull(f.clientSubmitTime ?? f.messageDeliveryTime ?? headerValues(h, 'Date')[0]),
    subject: f.subject ?? null,
    text: f.body ?? null,
  }
}

/** Reads a saved email: .eml (RFC 822, from any mail app) or .msg (Outlook). */
export async function parseEmail(bytes: Uint8Array, fileName: string): Promise<ParsedEmail> {
  if (bytes.byteLength > MAX_EMAIL_BYTES) throw new CoreError('This email file is too large')
  let raw: Record<string, unknown>
  try {
    raw = (isMsgFile(bytes, fileName) ? parseMsg(bytes) : await parseEml(bytes)) as Record<
      string,
      unknown
    >
  } catch (err) {
    if (err instanceof CoreError) throw err
    throw new CoreError(`Could not read ${fileName} as an email`)
  }
  const text = typeof raw.text === 'string' ? raw.text.slice(0, TEXT_MAX) : null
  const subject = typeof raw.subject === 'string' ? raw.subject.slice(0, 1000) : null
  return ParsedEmail.parse({ ...raw, text, subject })
}

/**
 * The new part of an email body: quoted lines and the quoted message under
 * "… wrote:" or "Original Message" are dropped, then it is cut to a summary.
 */
export function emailSummary(text: string | null | undefined): string | null {
  if (!text) return null
  const kept: string[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim()
    if (t.startsWith('>')) continue
    if (/wrote:$/.test(t) || /^-{2,}\s*original message\s*-{2,}$/i.test(t)) break
    if (/^_{10,}$/.test(t)) break
    kept.push(line.trimEnd())
  }
  const out = kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!out) return null
  return out.length > SUMMARY_MAX ? `${out.slice(0, SUMMARY_MAX - 1).trimEnd()}…` : out
}

export async function myEmailAddresses(ctx: Ctx): Promise<string[]> {
  const v = await getSetting<unknown>(ctx, MY_ADDRESSES)
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

/** Inner (no transaction). */
async function rememberMyAddress(ctx: Ctx, address: string): Promise<void> {
  const mine = await myEmailAddresses(ctx)
  if (!mine.includes(address)) await putSetting(ctx, MY_ADDRESSES, [...mine, address])
}

async function contactByEmail(ctx: Ctx, address: string) {
  const [row] = await db(ctx)
    .select({ id: contact.id, name: contact.name })
    .from(contact)
    .where(and(isNull(contact.deletedAt), eq(sql`lower(trim(${contact.email}))`, address)))
    .orderBy(desc(contact.updatedAt))
  return row ?? null
}

/** The live email whose Message-ID this email answers. */
async function threadMatch(ctx: Ctx, ids: string[]) {
  if (ids.length === 0) return null
  const [row] = await db(ctx)
    .select({ o: outreach, name: contact.name })
    .from(outreach)
    .innerJoin(contact, eq(contact.id, outreach.contactId))
    .where(and(isNull(outreach.deletedAt), inArray(outreach.messageId, ids)))
    .orderBy(desc(outreach.sentAt))
  return row ?? null
}

/** The contact's latest email still waiting for a reply, sent on or before `by`. */
async function openEmailTo(ctx: Ctx, contactId: string, by: string): Promise<Outreach | null> {
  const [row] = await db(ctx)
    .select()
    .from(outreach)
    .where(
      and(
        isNull(outreach.deletedAt),
        eq(outreach.contactId, contactId),
        or(eq(outreach.replyStatus, 'waiting'), eq(outreach.replyStatus, 'no_reply')),
        sql`${outreach.sentAt} <= ${by}`,
      ),
    )
    .orderBy(desc(outreach.sentAt), desc(outreach.createdAt))
  return row ?? null
}

async function onlyProgram(ctx: Ctx, contactId: string): Promise<string | null> {
  const links = await db(ctx)
    .select({ id: programContact.programId })
    .from(programContact)
    .where(and(eq(programContact.contactId, contactId), isNull(programContact.deletedAt)))
  return links.length === 1 ? links[0]!.id : null
}

export type EmailOptions = {
  /** Set when the caller knows, e.g. an MCP client reading the Sent folder. */
  direction?: EmailDirection | null
  /** The program to log a sent email against. */
  programId?: string | null
}

/** What this email would do to the outreach log. Reads only. */
export async function proposeEmail(
  ctx: Ctx,
  raw: unknown,
  opts: EmailOptions = {},
): Promise<EmailProposal> {
  const e = ParsedEmail.parse(raw)
  const messageId = normId(e.messageId)
  const tz = await homeTimezone(ctx)
  const day = e.date ? wallClock(new Date(e.date), tz).date : todayIn(tz, ctx.clock)
  const from = e.from?.address ?? null

  if (messageId) {
    const [same] = await db(ctx)
      .select({ id: outreach.id, name: contact.name })
      .from(outreach)
      .innerJoin(contact, eq(contact.id, outreach.contactId))
      .where(
        and(
          isNull(outreach.deletedAt),
          or(eq(outreach.messageId, messageId), eq(outreach.replyMessageId, messageId)),
        ),
      )
    if (same) return { kind: 'duplicate', outreachId: same.id, contactName: same.name }
  }

  const mine = new Set(await myEmailAddresses(ctx))
  const fromMe = opts.direction === 'sent' || (!!from && mine.has(from))

  if (!fromMe) {
    // A reply in the thread of a logged email, by Message-ID.
    const ids = [normId(e.inReplyTo), ...e.references.map(normId)].filter(present)
    const thread = await threadMatch(ctx, ids)
    if (thread) {
      return {
        kind: 'reply',
        outreachId: thread.o.id,
        contactName: thread.name,
        repliedAt: day,
        replyMessageId: messageId,
      }
    }
    // A reply from a contact, matched by address.
    const sender = from ? await contactByEmail(ctx, from) : null
    if (sender || opts.direction === 'received') {
      const open = sender ? await openEmailTo(ctx, sender.id, day) : null
      if (open) {
        return {
          kind: 'reply',
          outreachId: open.id,
          contactName: sender!.name,
          repliedAt: day,
          replyMessageId: messageId,
        }
      }
      return { kind: 'unmatched', contactName: sender?.name ?? null, from }
    }
  }

  // Sent by the user (known or assumed).
  const recipients = [...e.to, ...e.cc].filter((r) => r.address !== from && !mine.has(r.address))
  let target: { id: string; name: string } | null = null
  for (const r of recipients) {
    target = await contactByEmail(ctx, r.address)
    if (target) break
  }
  const first = recipients[0]
  if (!target && !first) return { kind: 'unmatched', contactName: null, from }
  const draft: EmailDraft = {
    contactId: target?.id ?? null,
    newContact: target
      ? null
      : { name: first!.name || first!.address.split('@')[0]!, email: first!.address },
    programId: opts.programId ?? (target ? await onlyProgram(ctx, target.id) : null),
    sentAt: day,
    subject: e.subject || null,
    summary: emailSummary(e.text),
    messageId,
    myAddress: from,
    guessed: !fromMe,
  }
  return { kind: 'sent', draft }
}

/**
 * Logs a sent email the user confirmed: remembers their From address and
 * saves the recipient's address on a contact that had none.
 */
export async function logEmail(ctx: Ctx, raw: unknown): Promise<Outreach> {
  const input = EmailLog.parse(raw)
  return write(ctx, async () => {
    const row = await logOutreach(ctx, input.outreach)
    if (input.myAddress) await rememberMyAddress(ctx, input.myAddress)
    if (input.contactEmail) {
      const [c] = await db(ctx)
        .select({ email: contact.email })
        .from(contact)
        .where(eq(contact.id, row.contactId))
      if (c && !c.email?.trim()) {
        await updateContact(ctx, { id: row.contactId, patch: { email: input.contactEmail } })
      }
    }
    return row
  })
}

export type IngestResult =
  | { result: 'logged'; outreachId: string; contactId: string; followUpDue: string | null }
  | { result: 'replied'; outreachId: string; replyStatus: ReplyStatus }
  | { result: 'duplicate'; outreachId: string }
  | { result: 'unmatched'; reason: string }

/**
 * Applies an email without the sheet (MCP): logs a sent email, creating the
 * contact if needed, or records a reply with the given status.
 */
export async function ingestEmail(
  ctx: Ctx,
  raw: unknown,
  opts: EmailOptions & { replyStatus?: ReplyStatus | null; nextStep?: string | null } = {},
): Promise<IngestResult> {
  return write(ctx, async () => {
    const p = await proposeEmail(ctx, raw, opts)
    if (p.kind === 'duplicate') return { result: 'duplicate', outreachId: p.outreachId }
    if (p.kind === 'unmatched') {
      return {
        result: 'unmatched',
        reason: p.contactName
          ? `No email to ${p.contactName} is waiting for a reply`
          : `${p.from ?? 'The sender'} is not a contact and no logged email matches this one`,
      }
    }
    if (p.kind === 'reply') {
      if (!opts.replyStatus || opts.replyStatus === 'waiting') {
        throw new CoreError(
          `This is a reply from ${p.contactName}: give replyStatus (positive, no_funding, negative or no_reply)`,
        )
      }
      const row = await updateOutreach(ctx, {
        id: p.outreachId,
        patch: {
          replyStatus: opts.replyStatus,
          repliedAt: p.repliedAt,
          replyMessageId: p.replyMessageId,
          ...(opts.nextStep !== undefined ? { nextStep: opts.nextStep } : {}),
        },
      })
      return { result: 'replied', outreachId: row.id, replyStatus: row.replyStatus }
    }
    const d = p.draft
    const contactId =
      d.contactId ??
      (
        await createContact(ctx, {
          name: d.newContact!.name,
          email: d.newContact!.email,
          programIds: d.programId ? [d.programId] : [],
        })
      ).id
    const row = await logEmail(ctx, {
      outreach: {
        contactId,
        programId: d.programId,
        sentAt: d.sentAt,
        subject: d.subject,
        summary: d.summary,
        messageId: d.messageId,
        ...(opts.nextStep !== undefined ? { nextStep: opts.nextStep } : {}),
      },
      myAddress: d.myAddress,
    })
    return { result: 'logged', outreachId: row.id, contactId, followUpDue: row.followUpDue }
  })
}
