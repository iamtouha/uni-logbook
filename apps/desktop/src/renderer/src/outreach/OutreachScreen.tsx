// Outreach: every email I've sent, filterable by reply status, with an
// inspector for the selected one and a quick "Log Email" sheet.
import { useState, type ReactNode } from 'react'
import {
  REPLY_LABELS,
  REPLY_STATUSES,
  type OutreachList,
  type OutreachView,
  type ReplyStatus,
} from '@uni/core/shared'
import { mutate, useQuery } from '../lib/api.ts'
import { useNav } from '../lib/nav.tsx'
import { ReplyBadge, formatDay, programLabel, relativeDays } from '../lib/people.tsx'
import { Button, Empty, Segmented, Select, Toolbar, ToolbarTitle, cx } from '../ui/controls.tsx'
import { ListTable, Pager, usePaged, type Column } from '../ui/table.tsx'
import {
  EmailDropArea,
  EmailImportNotice,
  EmailImportSheets,
  useEmailImport,
} from './EmailImport.tsx'
import { EmailSheet } from './EmailSheet.tsx'

type Filter = 'all' | 'overdue' | ReplyStatus

export function FollowUpCell({ o }: { o: OutreachView }) {
  if (o.replyStatus !== 'waiting' || !o.followUpDue) return <span className="text-ink-3">—</span>
  return (
    <span className={cx(o.overdue && 'is-alert font-semibold text-danger')}>
      {formatDay(o.followUpDue, true)}
      <span className={cx('ml-1', !o.overdue && 'text-ink-3')}>
        {o.overdue
          ? `· ${-(o.followUpDaysLeft ?? 0)}d late`
          : `· ${relativeDays(o.followUpDaysLeft ?? 0)}`}
      </span>
    </span>
  )
}

export function OutreachScreen({ outreachId }: { outreachId?: string }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<string | null>(outreachId ?? null)
  const [sheet, setSheet] = useState<'log' | OutreachView | null>(null)
  const q = useQuery('outreach:list', {})
  const d = q.data
  const imp = useEmailImport(null, setSelected)

  const rows = !d
    ? []
    : filter === 'all'
      ? d.items
      : filter === 'overdue'
        ? d.items.filter((o) => o.overdue)
        : d.items.filter((o) => o.replyStatus === filter)
  const current = d?.items.find((o) => o.id === selected) ?? null
  const page = usePaged(rows, { resetKey: filter })

  const columns: Column<OutreachView>[] = [
    { id: 'sent', label: 'Sent', width: 78, render: (o) => formatDay(o.sentAt, true) },
    {
      id: 'to',
      label: 'To',
      width: 150,
      render: (o) => (
        <span className="font-medium" title={o.contact.labName ?? undefined}>
          {o.contact.name}
        </span>
      ),
    },
    {
      id: 'program',
      label: 'Program',
      width: 160,
      render: (o) => (
        <span className="text-ink-2" title={programLabel(o.program)}>
          {o.program?.university ?? '—'}
        </span>
      ),
    },
    { id: 'subject', label: 'Subject', render: (o) => o.subject ?? '' },
    {
      id: 'reply',
      label: 'Reply',
      width: 92,
      render: (o) => <ReplyBadge status={o.replyStatus} />,
    },
    { id: 'follow', label: 'Follow-up', width: 140, render: (o) => <FollowUpCell o={o} /> },
  ]

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Outreach"
          subtitle={
            d
              ? `${d.items.length} ${d.items.length === 1 ? 'email' : 'emails'} · ${d.counts.waiting} waiting · ${d.overdue} overdue follow-ups`
              : undefined
          }
        />
        <Button onClick={imp.pick} title="Log emails from saved .eml or .msg files">
          Import Email…
        </Button>
        <Button variant="primary" onClick={() => setSheet('log')}>
          Log Email…
        </Button>
      </Toolbar>
      <EmailImportNotice imp={imp} />
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line px-4">
        <Segmented
          label="Reply status"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All ${d?.items.length ?? ''}` },
            { value: 'overdue', label: `Overdue ${d?.overdue ?? ''}` },
            ...REPLY_STATUSES.map((s) => ({
              value: s,
              label: `${REPLY_LABELS[s]} ${d?.counts[s] ?? ''}`,
            })),
          ]}
        />
        <span className="flex-1" />
        {d && (
          <span className="text-xs text-ink-3">
            Follow-ups are due {d.followUpDays} days after sending
          </span>
        )}
      </div>
      {!d ? (
        <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <EmailDropArea imp={imp} className="min-h-0 flex-1 overflow-auto">
              {d.items.length === 0 ? (
                <Empty title="No emails yet">
                  Log each email you send to a professor or admissions office. A follow-up date is
                  added automatically and cleared when they reply. To log a saved email, drop its
                  .eml or .msg file here.
                  <div className="mt-3">
                    <Button variant="primary" onClick={() => setSheet('log')}>
                      Log Email…
                    </Button>
                  </div>
                </Empty>
              ) : rows.length === 0 ? (
                <Empty title="No emails match this filter" />
              ) : (
                <ListTable
                  label="Emails"
                  columns={columns}
                  rows={page.rows}
                  selectedId={selected}
                  onSelect={(o) => setSelected(o.id)}
                  onOpen={(o) => setSheet(o)}
                />
              )}
            </EmailDropArea>
            <Pager {...page.pager} className="border-t border-line bg-surface-2" />
          </div>
          <Inspector o={current} d={d} onEdit={(o) => setSheet(o)} />
        </div>
      )}
      {sheet && d && (
        <EmailSheet
          email={sheet === 'log' ? null : sheet}
          today={d.today}
          followUpDays={d.followUpDays}
          onClose={() => setSheet(null)}
        />
      )}
      {d && <EmailImportSheets imp={imp} today={d.today} followUpDays={d.followUpDays} />}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold text-ink-3">{label}</span>
      <span className="selectable">{children}</span>
    </div>
  )
}

function Inspector({
  o,
  d,
  onEdit,
}: {
  o: OutreachView | null
  d: OutreachList
  onEdit: (o: OutreachView) => void
}) {
  const nav = useNav()
  if (!o) {
    return (
      <aside className="flex w-[280px] shrink-0 items-center justify-center border-l border-line bg-surface-2 p-6 text-center text-xs text-ink-3">
        Select an email to see its details.
      </aside>
    )
  }
  const thread = d.items.filter((x) => x.contactId === o.contactId && x.id !== o.id)
  return (
    <aside
      aria-label="Email details"
      className="flex w-[280px] shrink-0 flex-col gap-3.5 overflow-auto border-l border-line bg-surface-2 p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-[15px] font-semibold">{o.contact.name}</span>
        <span className="text-xs text-ink-3">
          {[o.contact.role, o.contact.labName].filter(Boolean).join(' · ') || 'Contact'}
        </span>
        {o.contact.email && <span className="selectable text-xs">{o.contact.email}</span>}
      </div>
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-3">
        Reply
        <Select
          value={o.replyStatus}
          onChange={(e) =>
            void mutate('outreach:update', {
              id: o.id,
              patch: { replyStatus: e.target.value as ReplyStatus },
            })
          }
        >
          {REPLY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REPLY_LABELS[s]}
            </option>
          ))}
        </Select>
      </label>
      <Field label="Follow-up">
        <FollowUpCell o={o} />
      </Field>
      {o.repliedAt && <Field label="Replied">{formatDay(o.repliedAt)}</Field>}
      <Field label="Sent">{formatDay(o.sentAt)}</Field>
      {o.program && (
        <Field label="Program">
          <button
            type="button"
            className="text-left text-accent hover:underline"
            onClick={() => nav.go({ name: 'program', id: o.program!.id, tab: 'people' })}
          >
            {programLabel(o.program)}
          </button>
        </Field>
      )}
      {o.subject && <Field label="Subject">{o.subject}</Field>}
      {o.summary && <Field label="Summary">{o.summary}</Field>}
      {o.nextStep && <Field label="Next step">{o.nextStep}</Field>}
      <Button onClick={() => onEdit(o)}>Edit Email…</Button>
      {thread.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold text-ink-3">
            Other emails to {o.contact.name}
          </span>
          {thread.map((x) => (
            <div key={x.id} className="flex items-center gap-2 text-xs">
              <span className="w-16 shrink-0 text-ink-3">{formatDay(x.sentAt, true)}</span>
              <span className="min-w-0 flex-1 truncate">{x.subject ?? 'No subject'}</span>
              <ReplyBadge status={x.replyStatus} />
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}
