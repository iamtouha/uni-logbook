// A program's CV tab: tailor a master CV for this program. Choices (hidden
// items, order, text written for this program) sit on top of the master, so
// later master edits flow through except where this program's text differs.
import { useState, type ReactNode } from 'react'
import type { Cv, ResolvedEntry, ResolvedSection, TextState } from '@uni/core/shared'
import type { Input } from '../../../shared/ipc.ts'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { useNav } from '../lib/nav.tsx'
import {
  Badge,
  Button,
  ConfirmSheet,
  cx,
  Empty,
  ErrorText,
  IconButton,
  Select,
} from '../ui/controls.tsx'
import { DraftTextArea, useDragList } from '../ui/edit.tsx'
import { IconGrip, IconTrash } from '../ui/icons.tsx'
import { Markdown, MarkdownHint } from '../ui/Markdown.tsx'
import { CvPreview } from './CvPreview.tsx'
import { entryMeta } from './CvScreen.tsx'

export function TailorTab({ programId }: { programId: string }) {
  const list = useQuery('cv:list')
  const variant = list.data?.find((c) => c.baseId && c.programId === programId)
  if (!list.data) return <p className="p-6 text-ink-3">{list.error ?? 'Loading…'}</p>
  if (!variant)
    return <NoVariant programId={programId} masters={list.data.filter((c) => !c.baseId)} />
  return <Tailor key={variant.id} variant={variant} programId={programId} />
}

function NoVariant({ programId, masters }: { programId: string; masters: Cv[] }) {
  const nav = useNav()
  const [baseId, setBaseId] = useState(masters[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  if (masters.length === 0) {
    return (
      <Empty title="No CV yet">
        <p className="m-0">Write a master CV first, then tailor it for this program here.</p>
        <Button className="mt-3" onClick={() => nav.go({ name: 'cv' })}>
          Open CV
        </Button>
      </Empty>
    )
  }
  return (
    <Empty title="No CV for this program yet">
      <p className="m-0">
        Make one from a master CV. It shows the master’s content until you hide items, reorder them
        or rewrite text for this program.
      </p>
      <span className="mt-3 flex items-center justify-center gap-2">
        <Select aria-label="Master CV" value={baseId} onChange={(e) => setBaseId(e.target.value)}>
          {masters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <Button
          variant="primary"
          disabled={!baseId}
          onClick={() =>
            void mutate('cv:createVariant', { baseId, programId }).catch((err: unknown) =>
              setError(errorMessage(err)),
            )
          }
        >
          Make CV for This Program
        </Button>
      </span>
      <ErrorText>{error}</ErrorText>
    </Empty>
  )
}

/** A tailor_cv change for this program CV (its id is added). */
type TailorInput = Omit<Input<'cv:tailor'>, 'id'>
type TailorFn = (i: TailorInput) => Promise<void>

function Tailor({ variant, programId }: { variant: Cv; programId: string }) {
  const nav = useNav()
  const model = useQuery('cv:resolve', { id: variant.id })
  const files = useQuery('files:list', { programId })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<null | 'reset' | 'delete'>(null)
  const tailor: TailorFn = (input) =>
    mutate('cv:tailor', { id: variant.id, ...input }).then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  const m = model.data
  const lastExport = files.data?.find((f) => f.cvId === variant.id)
  const sectionIds = m?.sections.map((s) => s.id) ?? []
  const drag = useDragList(sectionIds, (ids) => void tailor({ sectionOrder: ids }))

  const hidden = m
    ? m.sections.filter((s) => s.hidden).length +
      m.sections.flatMap((s) => (s.hidden ? [] : s.entries.filter((e) => e.hidden))).length
    : 0
  const states = m
    ? [
        m.summaryState,
        ...m.sections.flatMap((s) => [
          s.state.title,
          s.state.body,
          ...s.entries.flatMap((e) => [e.state.title, e.state.description]),
        ]),
      ]
    : []
  const edited = states.filter((x) => x !== 'master').length

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-xs">
        <span className="text-ink-3">Tailored from</span>
        <Button size="sm" onClick={() => m && nav.go({ name: 'cv', id: m.masterId })}>
          {m ? 'Master CV' : '…'}
        </Button>
        <span className="text-ink-2">
          {hidden} hidden · {edited} edited here
        </span>
        {m && m.stale.length > 0 && (
          <Badge tone="orange">
            {m.stale.length} master {m.stale.length === 1 ? 'change' : 'changes'} to review
          </Badge>
        )}
        <span className="flex-1" />
        <Button size="sm" onClick={() => setConfirm('reset')}>
          Reset to Master…
        </Button>
        <Button size="sm" onClick={() => void call('cv:exportPdf', { id: variant.id })}>
          Export PDF…
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void mutate('cv:exportAndAttach', { cvId: variant.id })
              .then(
                () => setError(null),
                (err: unknown) => setError(errorMessage(err)),
              )
              .finally(() => setBusy(false))
          }}
        >
          {busy ? 'Exporting…' : 'Export PDF & Attach'}
        </Button>
        <IconButton label="Delete this program CV" onClick={() => setConfirm('delete')}>
          <IconTrash size={14} />
        </IconButton>
      </div>
      {error && (
        <div className="border-b border-danger-line bg-danger-soft px-4 py-1.5">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto bg-surface-3 px-4 py-3">
          {m && (
            <>
              <Card title="Summary">
                <div className="px-3 py-2">
                  <OverrideText
                    path="summary"
                    state={m.summaryState}
                    value={m.summary}
                    master={m.masterSummary}
                    tailor={tailor}
                  />
                </div>
              </Card>
              {m.sections.map((s) => (
                <div key={s.id} {...drag.item(s.id)}>
                  <SectionCard section={s} tailor={tailor} over={drag.over === s.id} />
                </div>
              ))}
            </>
          )}
        </main>
        <CvPreview
          model={m}
          note={
            lastExport
              ? `Attached ${lastExport.createdAt.slice(0, 10)}${lastExport.outdated ? ' · out of date' : ''}`
              : 'Design follows the master CV'
          }
        />
      </div>

      <ConfirmSheet
        open={confirm === 'reset'}
        title="Reset to the master CV?"
        message="Every item shows again, in the master’s order, with the master’s text. This program’s edits are dropped (undo from History)."
        confirmLabel="Reset"
        onClose={() => setConfirm(null)}
        onConfirm={() => void tailor({ reset: true }).then(() => setConfirm(null))}
      />
      <ConfirmSheet
        open={confirm === 'delete'}
        title="Delete this program’s CV?"
        message="The master CV is not touched. You can restore this one from Recently Deleted."
        confirmLabel="Delete"
        onClose={() => setConfirm(null)}
        onConfirm={() => void mutate('cv:delete', { id: variant.id }).then(() => setConfirm(null))}
      />
    </div>
  )
}

function Card({
  title,
  head,
  children,
  dim,
  over,
}: {
  title?: string
  head?: ReactNode
  children?: ReactNode
  dim?: boolean
  over?: boolean
}) {
  return (
    <section
      className={cx(
        'overflow-hidden rounded-lg border bg-surface',
        over ? 'border-accent' : 'border-line',
        dim && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-2 border-b border-line-soft bg-surface-2 px-2.5 py-1.5">
        {head ?? <span className="font-semibold">{title}</span>}
      </div>
      {children}
    </section>
  )
}

function SectionCard({
  section: s,
  tailor,
  over,
}: {
  section: ResolvedSection
  tailor: TailorFn
  over: boolean
}) {
  const shown = s.entries.filter((e) => !e.hidden).length
  return (
    <Card
      dim={s.hidden}
      over={over}
      head={
        <>
          <IconGrip size={12} className="cursor-grab text-ink-3" />
          <label className="flex items-center gap-1.5 font-semibold">
            <input
              type="checkbox"
              className="accent-accent"
              checked={!s.hidden}
              onChange={() =>
                void tailor(
                  s.hidden ? { show: { sections: [s.id] } } : { hide: { sections: [s.id] } },
                )
              }
            />
            {s.title}
          </label>
          <span className="text-xs text-ink-3">
            {s.hidden
              ? 'Hidden for this program'
              : s.kind === 'text'
                ? 'Text'
                : `${shown} of ${s.entries.length} ${s.entries.length === 1 ? 'entry' : 'entries'}`}
          </span>
        </>
      }
    >
      {!s.hidden && s.kind === 'text' && (
        <div className="px-3 py-2">
          <OverrideText
            path={`section:${s.id}.body`}
            state={s.state.body}
            value={s.body}
            master={s.master.body}
            tailor={tailor}
          />
        </div>
      )}
      {!s.hidden && s.entries.map((e) => <EntryRow key={e.id} entry={e} tailor={tailor} />)}
    </Card>
  )
}

function EntryRow({ entry: e, tailor }: { entry: ResolvedEntry; tailor: TailorFn }) {
  return (
    <div
      className={cx(
        'flex flex-col gap-1 border-b border-line-soft py-1.5 pr-3 pl-7 last:border-b-0',
        e.hidden && 'opacity-50',
      )}
    >
      <label className="flex min-w-0 items-center gap-2">
        <input
          type="checkbox"
          className="accent-accent"
          disabled={!e.editable}
          checked={!e.hidden}
          onChange={() =>
            void tailor(e.hidden ? { show: { entries: [e.id] } } : { hide: { entries: [e.id] } })
          }
        />
        <span className="font-medium">{e.title}</span>
        <span className="truncate text-xs text-ink-3">{entryMeta(e)}</span>
        <span className="flex-1" />
        {e.tags.map((t) => (
          <span key={t} className="rounded bg-fill px-1.5 text-[11px] text-ink-2">
            {t}
          </span>
        ))}
      </label>
      {!e.hidden && e.editable && (e.master.description || e.state.description !== 'master') && (
        <div className="pl-6">
          <OverrideText
            path={`entry:${e.id}.description`}
            state={e.state.description}
            value={e.description}
            master={e.master.description}
            tailor={tailor}
          />
        </div>
      )}
    </div>
  )
}

/** Text that follows the master until it is rewritten for this program. */
function OverrideText({
  path,
  state,
  value,
  master,
  tailor,
}: {
  path: string
  state: TextState
  value: string | null
  master: string | null
  tailor: TailorFn
}) {
  const [editing, setEditing] = useState(false)
  const own = state !== 'master'
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
        <span>Markdown</span>
        <MarkdownHint />
        {state === 'edited' && <Badge tone="blue">Edited here</Badge>}
        {state === 'stale' && <Badge tone="orange">Master changed</Badge>}
        <span className="flex-1" />
        {!own && !editing && (
          <Button variant="plain" size="sm" onClick={() => setEditing(true)}>
            Edit for This Program
          </Button>
        )}
        {own && (
          <Button variant="plain" size="sm" onClick={() => void tailor({ clearText: [path] })}>
            Use Master Text
          </Button>
        )}
      </div>
      {own || editing ? (
        <DraftTextArea
          aria-label="Text for this program"
          autoFocus={editing && !own}
          rows={Math.max(2, (value ?? '').split('\n').length + 1)}
          className="border-accent-line bg-accent-soft font-mono text-xs"
          value={value}
          onSave={(v) => tailor({ setText: [{ path, value: v }] }).then(() => setEditing(false))}
        />
      ) : (
        <Markdown text={value} className="text-xs text-ink-2" />
      )}
      {state === 'stale' && (
        <div className="flex flex-col gap-1 rounded-md border border-dashed border-line-strong bg-warning-soft px-2.5 py-1.5 text-xs">
          <span className="font-semibold text-warning">Master now says:</span>
          <Markdown text={master} className="text-ink-2" />
          <span className="flex gap-1.5">
            <Button size="sm" onClick={() => void tailor({ clearText: [path] })}>
              Use Master
            </Button>
            <Button
              size="sm"
              onClick={() => void tailor({ setText: [{ path, value: value ?? '' }] })}
            >
              Keep Mine
            </Button>
          </span>
        </div>
      )}
    </div>
  )
}
