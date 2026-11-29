// Logging from saved emails (.eml, .msg): drop them on Outreach or a
// program's People tab, or pick them with Import Email…. Each sent email opens
// the Log Email sheet filled in; each reply opens the email it answers with
// the reply date set. Duplicates and emails that match nothing are listed in
// a notice instead.
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { EmailProposal } from '@uni/core/shared'
import type { EmailFileResult } from '../../../shared/ipc.ts'
import { call, errorMessage, useQuery } from '../lib/api.ts'
import { droppedPaths } from '../files/FileParts.tsx'
import { Button, cx } from '../ui/controls.tsx'
import { EmailSheet } from './EmailSheet.tsx'

type Queued = { key: number; fileName: string; proposal: EmailProposal }

export type EmailImport = {
  pick: () => void
  read: (paths: string[]) => void
  queue: Queued[]
  next: () => void
  notice: string | null
  dismiss: () => void
}

const isEmailFile = (name: string) => /\.(eml|msg)$/i.test(name)

export function useEmailImport(
  programId?: string | null,
  onDuplicate?: (outreachId: string) => void,
): EmailImport {
  const [queue, setQueue] = useState<Queued[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const counter = useRef(0)

  function take(results: EmailFileResult[]) {
    const lines: string[] = []
    const add: Queued[] = []
    for (const r of results) {
      if ('error' in r) {
        lines.push(`${r.fileName}: ${r.error}`)
        continue
      }
      const p = r.proposal
      if (p.kind === 'duplicate') {
        lines.push(`${r.fileName}: already logged (to ${p.contactName}).`)
        onDuplicate?.(p.outreachId)
      } else if (p.kind === 'unmatched') {
        lines.push(
          p.contactName
            ? `${r.fileName}: from ${p.contactName}, but no email to them is waiting for a reply.`
            : `${r.fileName}: ${p.from ?? 'the sender'} is not a contact and no logged email matches it.`,
        )
      } else {
        add.push({ ...r, key: ++counter.current })
      }
    }
    setNotice(lines.length ? lines.join('\n') : null)
    if (add.length) setQueue((q) => [...q, ...add])
  }

  const fail = (err: unknown) => setNotice(errorMessage(err))
  return {
    pick: () => void call('email:pick', { programId: programId ?? null }).then(take, fail),
    read: (paths) => {
      const emails = paths.filter((p) => isEmailFile(p))
      if (emails.length === 0) {
        setNotice('Drop saved emails (.eml or .msg).')
        return
      }
      void call('email:read', { paths: emails.slice(0, 50), programId: programId ?? null }).then(
        take,
        fail,
      )
    },
    queue,
    next: () => setQueue((q) => q.slice(1)),
    notice,
    dismiss: () => setNotice(null),
  }
}

/** Wraps an area so saved emails dropped on it are read. */
export function EmailDropArea({
  imp,
  className,
  children,
}: {
  imp: EmailImport
  className?: string
  children: ReactNode
}) {
  const [over, setOver] = useState(false)
  const isFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <div
      className={cx('relative', className)}
      onDragOver={(e) => {
        if (!isFiles(e)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setOver(false)
      }}
      onDrop={(e) => {
        if (!isFiles(e)) return
        e.preventDefault()
        setOver(false)
        imp.read(droppedPaths(e))
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-1 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent-soft/80 text-[13px] font-medium text-accent-ink">
          Drop saved emails to log them
        </div>
      )}
    </div>
  )
}

/** Notes about emails that were not opened in a sheet. */
export function EmailImportNotice({ imp }: { imp: EmailImport }) {
  if (!imp.notice) return null
  return (
    <div
      role="status"
      className="flex shrink-0 items-start gap-3 border-b border-line bg-surface-2 px-4 py-2 text-xs"
    >
      <p className="selectable m-0 flex-1 whitespace-pre-line text-ink-2">{imp.notice}</p>
      <Button size="sm" onClick={imp.dismiss}>
        OK
      </Button>
    </div>
  )
}

/** The sheet for the first email waiting in the queue. */
export function EmailImportSheets({
  imp,
  today,
  followUpDays,
}: {
  imp: EmailImport
  today: string
  followUpDays: number
}) {
  const list = useQuery('outreach:list', {})
  const head = imp.queue[0]
  if (!head) return null
  const p = head.proposal
  const left = imp.queue.length - 1
  const more = left > 0 ? ` · ${left} more after this` : ''
  if (p.kind === 'sent') {
    return (
      <EmailSheet
        key={head.key}
        draft={p.draft}
        subtitle={
          p.draft.guessed
            ? `From ${head.fileName}. Check it is an email you sent: received emails mark a logged email as replied${more}.`
            : `From ${head.fileName}${more}.`
        }
        today={today}
        followUpDays={followUpDays}
        onClose={imp.next}
      />
    )
  }
  if (p.kind !== 'reply') return null
  const email = list.data?.items.find((o) => o.id === p.outreachId)
  if (!email) return null
  return (
    <EmailSheet
      key={head.key}
      email={email}
      reply={{ repliedAt: p.repliedAt, replyMessageId: p.replyMessageId }}
      subtitle={`Reply from ${p.contactName} (${head.fileName}). Choose the reply status${more}.`}
      today={today}
      followUpDays={followUpDays}
      onClose={imp.next}
    />
  )
}
