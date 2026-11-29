// Recently Deleted: what was deleted (in the app or by MCP), restorable until
// the startup cleanup removes it after the chosen number of days.
import { useState } from 'react'
import type { TrashItem } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import {
  Button,
  ConfirmSheet,
  Empty,
  ErrorText,
  Segmented,
  Select,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'
import { IconCheck } from '../ui/icons.tsx'
import { ListTable, Pager, usePaged } from '../ui/table.tsx'

type Filter = 'all' | 'programs' | 'cv' | 'files' | 'other'

function category(entity: string): Exclude<Filter, 'all'> {
  if (entity === 'program') return 'programs'
  if (entity.startsWith('cv')) return 'cv'
  if (entity === 'file') return 'files'
  return 'other'
}

function by(item: TrashItem): string {
  const b = item.deletedBy
  if (!b) return '—'
  if (b.actor === 'mcp') return `MCP${b.clientName ? ` · ${b.clientName}` : ''}`
  return b.actor === 'import' ? 'Import' : 'You'
}

function days(n: number): string {
  return n === 0 ? 'next launch' : n === 1 ? '1 day' : `${n} days`
}

export function TrashScreen() {
  const q = useQuery('trash:list')
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<null | 'purge' | 'empty'>(null)
  const [error, setError] = useState<string | null>(null)
  const items = (q.data?.items ?? []).filter(
    (i) => filter === 'all' || category(i.entity) === filter,
  )
  const rows = items.map((i) => ({ ...i, id: `${i.entity}:${i.id}`, ref: i }))
  const sel = rows.find((r) => r.id === selected)?.ref ?? null
  const page = usePaged(rows, { resetKey: filter })
  const act = (p: Promise<unknown>) =>
    p.then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Recently Deleted"
          subtitle={
            q.data
              ? `Items are removed for good ${q.data.days} days after they were deleted`
              : undefined
          }
        />
        <Segmented<Filter>
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'programs', label: 'Programs' },
            { value: 'cv', label: 'CV' },
            { value: 'files', label: 'Files' },
            { value: 'other', label: 'Other' },
          ]}
        />
        <Button
          variant="danger"
          disabled={!q.data?.items.length}
          onClick={() => setConfirm('empty')}
        >
          Empty Now…
        </Button>
      </Toolbar>
      <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-xs text-ink-2">
        <span>Cleanup runs when the app starts. The launch backup keeps a copy until then.</span>
        <span className="flex-1" />
        {q.data && (
          <label className="flex items-center gap-1.5">
            Keep for
            <Select
              value={String(q.data.days)}
              onChange={(e) => void act(mutate('trash:setDays', { days: Number(e.target.value) }))}
              className="h-[22px] text-xs"
            >
              {[...new Set([7, 30, 90, q.data.days])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
            </Select>
          </label>
        )}
      </div>
      {error && (
        <div className="border-b border-danger-line bg-danger-soft px-4 py-1.5">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-auto">
            {!q.data ? (
              <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
            ) : rows.length === 0 ? (
              <Empty title="Nothing here">
                Deleted programs, CV items, files and more appear here.
              </Empty>
            ) : (
              <ListTable
                label="Deleted items"
                rows={page.rows}
                selectedId={selected}
                onSelect={(r) => setSelected(r.id)}
                columns={[
                  { id: 'type', label: 'Type', width: 110, render: (r) => r.type },
                  {
                    id: 'name',
                    label: 'Name',
                    render: (r) => <span className="font-medium">{r.name}</span>,
                  },
                  { id: 'detail', label: 'Detail', width: 200, render: (r) => r.detail ?? '' },
                  {
                    id: 'when',
                    label: 'Deleted',
                    width: 100,
                    render: (r) => r.deletedAt.slice(0, 10),
                  },
                  { id: 'by', label: 'By', width: 150, render: (r) => by(r) },
                  {
                    id: 'left',
                    label: 'Removed in',
                    width: 96,
                    render: (r) => (
                      <span className={r.daysLeft <= 3 ? 'font-semibold text-warning' : undefined}>
                        {days(r.daysLeft)}
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </div>
          <Pager {...page.pager} className="border-t border-line bg-surface-2" />
        </main>
        <aside
          aria-label="Deleted item"
          className="flex w-[300px] shrink-0 flex-col overflow-auto border-l border-line bg-surface-2"
        >
          {sel ? (
            <>
              <div className="flex flex-col gap-1 border-b border-line px-4 py-3.5">
                <span className="text-[11px] font-semibold text-ink-3">{sel.type}</span>
                <span className="text-[15px] font-semibold">{sel.name}</span>
                {sel.detail && <span className="text-xs text-ink-2">{sel.detail}</span>}
                <span className="text-xs text-ink-2">
                  Deleted {sel.deletedAt.slice(0, 10)} by {by(sel)}
                </span>
                <span
                  className={
                    sel.daysLeft <= 3 ? 'text-xs font-semibold text-warning' : 'text-xs text-ink-2'
                  }
                >
                  Removed for good in {days(sel.daysLeft)}
                </span>
              </div>
              <div className="flex flex-col gap-2 px-4 py-3">
                <Button
                  variant="primary"
                  onClick={() =>
                    void act(mutate('trash:restore', { entity: sel.entity, id: sel.id })).then(() =>
                      setSelected(null),
                    )
                  }
                >
                  <IconCheck size={13} /> Restore
                </Button>
                <Button variant="danger" onClick={() => setConfirm('purge')}>
                  Delete Now…
                </Button>
                <p className="m-0 text-[11px] text-ink-3">
                  Restore also brings back what was deleted with it (a section’s entries, a file’s
                  attachments…). Delete Now can’t be undone; its history entries stay, without their
                  content.
                </p>
              </div>
            </>
          ) : (
            <p className="m-0 px-4 py-6 text-center text-xs text-ink-3">
              Select an item to restore it or delete it now.
            </p>
          )}
        </aside>
      </div>

      <ConfirmSheet
        open={confirm === 'purge' && !!sel}
        title={`Delete “${sel?.name ?? ''}” for good?`}
        message="It is removed from the database now, with anything that depends on it. This can’t be undone."
        confirmLabel="Delete Now"
        onClose={() => setConfirm(null)}
        onConfirm={() =>
          sel &&
          void act(mutate('trash:purge', { entity: sel.entity, id: sel.id })).then(() => {
            setConfirm(null)
            setSelected(null)
          })
        }
      />
      <ConfirmSheet
        open={confirm === 'empty'}
        title="Empty Recently Deleted?"
        message={`All ${q.data?.items.length ?? 0} items are removed from the database now. This can’t be undone. Stored file contents stay on disk until you clean up unused files.`}
        confirmLabel="Empty Now"
        onClose={() => setConfirm(null)}
        onConfirm={() =>
          void act(mutate('trash:empty')).then(() => {
            setConfirm(null)
            setSelected(null)
          })
        }
      />
    </div>
  )
}
