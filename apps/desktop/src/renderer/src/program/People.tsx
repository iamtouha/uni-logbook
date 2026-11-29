// People tab: the program's contacts and each one's outreach timeline.
import { useState } from 'react'
import type { Contact, ContactView, OutreachView } from '@uni/core/shared'
import { mutate, useQuery } from '../lib/api.ts'
import { ReplyBadge, formatDay, programLabel } from '../lib/people.tsx'
import { ContactSheet } from '../outreach/ContactSheet.tsx'
import {
  EmailDropArea,
  EmailImportNotice,
  EmailImportSheets,
  useEmailImport,
} from '../outreach/EmailImport.tsx'
import { EmailSheet } from '../outreach/EmailSheet.tsx'
import { FollowUpCell } from '../outreach/OutreachScreen.tsx'
import { Button, Empty, Group, cx } from '../ui/controls.tsx'
import { IconExternal } from '../ui/icons.tsx'

type SheetState =
  | { kind: 'email'; email?: OutreachView; contactId?: string }
  | { kind: 'contact'; contact?: Contact }
  | null

export function People({ programId }: { programId: string }) {
  const q = useQuery('people:forProgram', { programId })
  const [sheet, setSheet] = useState<SheetState>(null)
  const imp = useEmailImport(programId)
  if (!q.data) return <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
  const d = q.data

  return (
    <EmailDropArea imp={imp} className="mx-auto flex max-w-[880px] flex-col gap-5 px-6 py-5">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-xs text-ink-3">
          Follow-ups are added {d.followUpDays} days after each email and cleared by a reply.
        </span>
        <Button size="sm" onClick={() => setSheet({ kind: 'contact' })}>
          Add Contact…
        </Button>
        <Button size="sm" onClick={imp.pick} title="Log emails from saved .eml or .msg files">
          Import Email…
        </Button>
        <Button size="sm" variant="primary" onClick={() => setSheet({ kind: 'email' })}>
          Log Email…
        </Button>
      </div>
      <EmailImportNotice imp={imp} />
      {d.contacts.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface">
          <Empty title="No contacts yet">
            Add the professors or admissions staff for this program, then log each email you send.
          </Empty>
        </div>
      ) : (
        d.contacts.map((c) => (
          <Person
            key={c.id}
            c={c}
            programId={programId}
            onEmail={(email) => setSheet({ kind: 'email', email, contactId: c.id })}
            onEdit={() => setSheet({ kind: 'contact', contact: c })}
          />
        ))
      )}
      {sheet?.kind === 'email' && (
        <EmailSheet
          email={sheet.email}
          programId={programId}
          contactId={sheet.contactId}
          today={d.today}
          followUpDays={d.followUpDays}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'contact' && (
        <ContactSheet
          contact={sheet.contact}
          programId={programId}
          linkedIds={d.contacts.map((c) => c.id)}
          onClose={() => setSheet(null)}
        />
      )}
      <EmailImportSheets imp={imp} today={d.today} followUpDays={d.followUpDays} />
    </EmailDropArea>
  )
}

function Person({
  c,
  programId,
  onEmail,
  onEdit,
}: {
  c: ContactView
  programId: string
  onEmail: (email?: OutreachView) => void
  onEdit: () => void
}) {
  const linked = c.programs.some((p) => p.id === programId)
  return (
    <Group
      title={
        <span className="flex flex-col">
          <span>{c.name}</span>
          <span className="text-xs font-normal text-ink-3">
            {[c.role, c.email].filter(Boolean).join(' · ') || 'Contact'}
          </span>
        </span>
      }
      actions={
        <>
          {c.profileUrl && (
            <a
              href={c.profileUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs no-underline"
            >
              Profile <IconExternal size={10} />
            </a>
          )}
          {c.labUrl && (
            <a
              href={c.labUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs no-underline"
            >
              {c.labName ?? 'Lab'} <IconExternal size={10} />
            </a>
          )}
          <Button size="sm" onClick={() => onEmail()}>
            Log Email…
          </Button>
          <Button size="sm" onClick={onEdit}>
            Edit
          </Button>
          {linked && (
            <Button
              size="sm"
              variant="plain"
              onClick={() => void mutate('contacts:unlink', { programId, contactId: c.id })}
            >
              Remove
            </Button>
          )}
        </>
      }
    >
      {c.researchFit && (
        <p className="m-0 border-b border-line-soft px-3.5 py-2 text-xs text-ink-2">
          <span className="font-semibold text-ink-3">Research fit · </span>
          {c.researchFit}
        </p>
      )}
      {c.outreach.length === 0 ? (
        <p className="m-0 px-3.5 py-2.5 text-xs text-ink-3">No emails logged yet.</p>
      ) : (
        <ol className="m-0 list-none p-0">
          {c.outreach.map((o, i) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => onEmail(o)}
                className="flex w-full items-start gap-3 border-b border-line-soft px-3.5 py-2 text-left text-xs last:border-b-0 hover:bg-accent-soft"
              >
                <span className="flex w-20 shrink-0 flex-col items-start pt-px">
                  <span className="font-medium">{formatDay(o.sentAt, true)}</span>
                  <span className="text-[11px] text-ink-3">{o.sentAt.slice(0, 4)}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={cx(
                    'mt-1 size-2 shrink-0 rounded-full',
                    i === 0 ? 'bg-accent' : 'bg-line-strong',
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px]">{o.subject ?? 'No subject'}</span>
                  {o.summary && <span className="line-clamp-2 text-ink-3">{o.summary}</span>}
                  {o.programId !== programId && (
                    <span className="text-ink-3">
                      About {programLabel(o.program) || 'no program'}
                    </span>
                  )}
                  {o.nextStep && (
                    <span className="text-ink-2">
                      <span className="text-ink-3">Next: </span>
                      {o.nextStep}
                    </span>
                  )}
                </span>
                <span className="flex w-44 shrink-0 flex-col items-end gap-1">
                  <ReplyBadge status={o.replyStatus} />
                  <FollowUpCell o={o} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </Group>
  )
}
