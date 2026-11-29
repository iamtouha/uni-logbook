// Logging outreach from saved emails and from emails an MCP client reads.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { isNull } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { contact, outreach } from '../db/schema.ts'
import { requestWrite, setWriteMode } from '../mcp/gate.ts'
import type { Ctx } from './context.ts'
import { logEmail, myEmailAddresses, parseEmail, proposeEmail } from './email.ts'
import { createContact } from './outreach.ts'

let tracker: Tracker
let ctx: Ctx

beforeEach(() => {
  tracker = openTracker(':memory:')
  // Home zone Asia/Dhaka (the default), 28 Nov 2026.
  ctx = { tracker, actor: 'ui', clock: () => new Date('2026-11-28T04:00:00Z') }
})
afterEach(() => tracker.close())

const eml = (headers: string, body: string) =>
  new TextEncoder().encode(`${headers.trim().replace(/\n/g, '\r\n')}\r\n\r\n${body}`)

const sent = eml(
  `
From: Sam Lee <sam@example.org>
To: "Dr. Ada Quill" <A.Quill@northfield.edu>
Subject: PhD inquiry
Date: Thu, 26 Nov 2026 22:30:00 +0000
Message-ID: <first@example.org>
`,
  'Dear Dr. Quill,\r\nI am interested in your lab.\r\n',
)

const reply = eml(
  `
From: Ada Quill <a.quill@northfield.edu>
To: sam@example.org
Subject: Re: PhD inquiry
Date: Mon, 30 Nov 2026 09:00:00 -0500
Message-ID: <reply@northfield.edu>
In-Reply-To: <first@example.org>
References: <first@example.org>
`,
  'Happy to talk.\r\n\r\nOn Thu, Sam Lee wrote:\r\n> Dear Dr. Quill,\r\n',
)

it('reads a sent .eml into a draft, logs it once and learns my address', async () => {
  const parsed = await parseEmail(sent, 'inquiry.eml')
  const p = await proposeEmail(ctx, parsed)
  expect(p).toMatchObject({
    kind: 'sent',
    draft: {
      contactId: null,
      newContact: { name: 'Dr. Ada Quill', email: 'a.quill@northfield.edu' },
      // 22:30 UTC on the 26th is the 27th in Dhaka.
      sentAt: '2026-11-27',
      subject: 'PhD inquiry',
      messageId: 'first@example.org',
      guessed: true,
    },
  })
  if (p.kind !== 'sent') return
  const c = await createContact(ctx, { name: 'Dr. Ada Quill' })
  await logEmail(ctx, {
    outreach: { contactId: c.id, sentAt: p.draft.sentAt, messageId: p.draft.messageId },
    myAddress: p.draft.myAddress,
    contactEmail: p.draft.newContact!.email,
  })
  expect(await myEmailAddresses(ctx)).toEqual(['sam@example.org'])
  const [saved] = await tracker.db.select().from(contact)
  expect(saved?.email).toBe('a.quill@northfield.edu')

  expect(await proposeEmail(ctx, parsed)).toMatchObject({ kind: 'duplicate' })
  // A second email from my address is no longer a guess, and goes to the known contact.
  const again = await proposeEmail(ctx, { ...parsed, messageId: 'second@example.org' })
  expect(again).toMatchObject({ kind: 'sent', draft: { contactId: c.id, guessed: false } })
})

it('matches a reply to the email it answers', async () => {
  const c = await createContact(ctx, { name: 'Dr. Ada Quill', email: 'a.quill@northfield.edu' })
  const o = await logEmail(ctx, {
    outreach: { contactId: c.id, sentAt: '2026-11-27', messageId: 'first@example.org' },
    myAddress: 'sam@example.org',
  })
  const p = await proposeEmail(ctx, await parseEmail(reply, 'reply.eml'))
  expect(p).toEqual({
    kind: 'reply',
    outreachId: o.id,
    contactName: 'Dr. Ada Quill',
    repliedAt: '2026-11-30',
    replyMessageId: 'reply@northfield.edu',
  })
})

it('log_email over MCP logs a sent email, then records the reply', async () => {
  await setWriteMode(ctx, 'on')
  const mcp: Ctx = { ...ctx, actor: 'mcp', clientName: 'test', sessionId: 's1' }
  const first = await requestWrite(mcp, 'log_email', {
    from: { address: 'sam@example.org' },
    to: [{ name: 'Dr. Ada Quill', address: 'a.quill@northfield.edu' }],
    date: '2026-11-26T22:30:00Z',
    subject: 'PhD inquiry',
    messageId: '<first@example.org>',
    direction: 'sent',
  })
  expect(first).toMatchObject({ status: 'applied', result: { result: 'logged' } })

  const answer = {
    from: { address: 'a.quill@northfield.edu' },
    to: [{ address: 'sam@example.org' }],
    date: '2026-11-30T14:00:00Z',
    messageId: 'reply@northfield.edu',
    inReplyTo: 'first@example.org',
  }
  await expect(requestWrite(mcp, 'log_email', answer)).rejects.toThrow(/replyStatus/)
  const r = await requestWrite(mcp, 'log_email', { ...answer, replyStatus: 'positive' })
  expect(r).toMatchObject({ result: { result: 'replied', replyStatus: 'positive' } })
  const again = await requestWrite(mcp, 'log_email', { ...answer, replyStatus: 'positive' })
  expect(again).toMatchObject({ result: { result: 'duplicate' } })

  const rows = await tracker.db.select().from(outreach).where(isNull(outreach.deletedAt))
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ replyStatus: 'positive', repliedAt: '2026-11-30' })
})
