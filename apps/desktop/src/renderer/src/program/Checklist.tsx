// Checklist tab: items from document requirements plus my own.
import { useState } from 'react'
import {
  CHECKLIST_STATUSES,
  type ChecklistItem,
  type ChecklistStatus,
  type ProgramDetail,
} from '@uni/core/shared'
import { errorMessage, mutate } from '../lib/api.ts'
import { CHECKLIST_COLORS, CHECKLIST_LABELS, formatDay } from '../lib/people.tsx'
import { Badge, Button, Empty, ErrorText, Group, TextInput, cx } from '../ui/controls.tsx'
import { IconCheck, IconExternal, IconPaperclip, IconTrash } from '../ui/icons.tsx'
import { useNav } from '../lib/nav.tsx'

export function Checklist({ detail }: { detail: ProgramDetail }) {
  const programId = detail.program.id
  const items = detail.checklist
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const counted = items.filter((i) => i.status !== 'not_needed')
  const done = counted.filter((i) => i.status === 'done').length

  async function add() {
    setError(null)
    try {
      await mutate('checklist:create', { programId, title: title.trim(), dueDate: due || null })
      setTitle('')
      setDue('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="mx-auto flex max-w-[880px] flex-col gap-5 px-6 py-5">
      <div className="flex items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[11px] font-semibold text-ink-3">Progress</span>
          <span className="text-[17px] font-semibold tabular-nums">
            {done} <span className="text-ink-3">of {counted.length} done</span>
          </span>
          <span className="h-1.5 overflow-hidden rounded-full bg-track">
            <span
              className="block h-full rounded-full bg-[#2f9e44]"
              style={{ width: `${counted.length ? (done / counted.length) * 100 : 0}%` }}
            />
          </span>
        </div>
        <span className="w-64 text-right text-xs text-ink-3">
          Document requirements add their own items and keep them in step.
        </span>
      </div>
      <Group title="Checklist">
        {items.length === 0 && (
          <Empty title="Nothing to do yet">
            Document requirements (CV, statement, transcripts…) appear here automatically. Add your
            own items below.
          </Empty>
        )}
        {items.map((i) => (
          <Row key={i.id} item={i} />
        ))}
        <form
          className="flex items-center gap-2 px-3.5 py-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim()) void add()
          }}
        >
          <TextInput
            aria-label="New item"
            placeholder="Add an item, e.g. Order official transcripts"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="flex-1"
          />
          <TextInput
            aria-label="Due date"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={!title.trim()}>
            Add
          </Button>
        </form>
        {error && (
          <div className="px-3.5 pb-2">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </Group>
    </div>
  )
}

function Row({ item }: { item: ChecklistItem }) {
  const nav = useNav()
  const fromRequirement = !!item.fieldValueId
  const set = (patch: { status?: ChecklistStatus; dueDate?: string | null }) =>
    void mutate('checklist:update', { id: item.id, patch })
  const muted = item.status === 'not_needed'
  return (
    <div className="flex items-center gap-3 border-b border-line-soft px-3.5 py-1.5 text-xs">
      <button
        type="button"
        role="checkbox"
        aria-checked={item.status === 'done'}
        aria-label={`Done: ${item.title}`}
        onClick={() => set({ status: item.status === 'done' ? 'todo' : 'done' })}
        className={cx(
          'flex size-4 shrink-0 items-center justify-center rounded-full border',
          item.status === 'done'
            ? 'border-success bg-[#2f9e44] text-white'
            : 'border-line-strong bg-surface',
        )}
      >
        {item.status === 'done' && <IconCheck size={10} />}
      </button>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cx(
            'truncate text-[13px]',
            item.status === 'done' && 'text-ink-3 line-through',
            muted && 'text-ink-3',
          )}
        >
          {item.title}
        </span>
        {fromRequirement && <Badge tone="blue">Requirement</Badge>}
        {fromRequirement && (
          <button
            type="button"
            aria-label={`Files for ${item.title}`}
            title="Files"
            onClick={() => nav.go({ name: 'program', id: item.programId, tab: 'files' })}
            className="inline-flex size-5 items-center justify-center rounded text-ink-3 hover:bg-fill hover:text-ink"
          >
            <IconPaperclip size={12} />
          </button>
        )}
        {item.link && (
          <a href={item.link} target="_blank" rel="noreferrer" className="no-underline">
            <IconExternal size={11} />
          </a>
        )}
      </span>
      <span className="w-24 shrink-0 text-right text-ink-3">
        {item.dueDate ? `Due ${formatDay(item.dueDate, true)}` : ''}
      </span>
      <select
        aria-label={`Status of ${item.title}`}
        value={item.status}
        onChange={(e) => set({ status: e.target.value as ChecklistStatus })}
        className="h-[22px] w-[104px] rounded-[5px] border border-line-strong bg-surface px-1 text-xs"
        style={{
          color:
            CHECKLIST_COLORS[item.status] === '#a1a1a6' ? undefined : CHECKLIST_COLORS[item.status],
        }}
      >
        {CHECKLIST_STATUSES.map((s) => (
          <option key={s} value={s}>
            {CHECKLIST_LABELS[s]}
          </option>
        ))}
      </select>
      <span className="w-7 shrink-0">
        {!fromRequirement && (
          <button
            type="button"
            aria-label={`Delete ${item.title}`}
            title="Delete"
            onClick={() => void mutate('checklist:delete', { id: item.id })}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-fill"
          >
            <IconTrash size={13} />
          </button>
        )}
      </span>
    </div>
  )
}
