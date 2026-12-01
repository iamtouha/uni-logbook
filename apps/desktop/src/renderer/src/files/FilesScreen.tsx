// Files: every stored document in one gallery (or list), grouped by kind or
// program, with an inspector to rename, attach, open and delete.
import { useEffect, useMemo, useState, type MouseEvent } from 'react'
import type { FileView } from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { isWeb } from '../lib/host.ts'
import { useNav } from '../lib/nav.tsx'
import {
  Badge,
  Button,
  ConfirmSheet,
  cx,
  Empty,
  ErrorText,
  Segmented,
  Select,
  TextInput,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'
import { DraftInput, DraftTextArea } from '../ui/edit.tsx'
import { IconGrid, IconList, IconX } from '../ui/icons.tsx'
import { ListTable, Pager, usePaged } from '../ui/table.tsx'
import { DropArea, ExtBadge, FileThumb, formatBytes, linkCount, LinkSheet } from './FileParts.tsx'

type View = 'grid' | 'list'
type GroupBy = 'kind' | 'program' | 'none'

const isMac = window.api.platform === 'darwin'

export function FilesScreen() {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  const [programId, setProgramId] = useState('')
  const [view, setView] = useState<View>('grid')
  const [groupBy, setGroupBy] = useState<GroupBy>('kind')
  const filter = {
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(programId === '+none' ? { unlinked: true } : programId ? { programId } : {}),
  }
  const all = useQuery('files:list', filter)
  const kinds = useQuery('files:kinds')
  const programs = useQuery('programs:list', {})
  /** Selected file ids, in the order they were picked; `anchor` is where Shift-click ranges start. */
  const [selection, setSelection] = useState<string[]>([])
  const [anchor, setAnchor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'link' | 'delete' | 'cleanup'>(null)
  const [cleaned, setCleaned] = useState<string | null>(null)

  const files = useMemo(
    () => (all.data ?? []).filter((f) => !kind || (f.kind ?? '') === kind),
    [all.data, kind],
  )
  const groups = useMemo(() => groupFiles(files, groupBy), [files, groupBy])
  // Visible order (the grid's group order), for Shift-click ranges and ⌘A.
  const order = useMemo(
    () => (view === 'grid' ? groups.flatMap((g) => g.files) : files).map((f) => f.id),
    [view, groups, files],
  )
  // A page of the grid (group by group, a file in two programs counts twice) or of the list.
  const slots = useMemo<
    { id: string; g: { label: string; files: FileView[] } | null; f: FileView }[]
  >(
    () =>
      view === 'grid'
        ? groups.flatMap((g) => g.files.map((f) => ({ id: `${g.label}\u0000${f.id}`, g, f })))
        : files.map((f) => ({ id: f.id, g: null, f })),
    [view, groups, files],
  )
  const page = usePaged(slots, {
    pageSize: 60,
    resetKey: `${view}|${groupBy}|${kind}|${programId}|${q}`,
  })
  const pageGroups: { label: string; total: number; files: FileView[] }[] = []
  for (const { g, f } of page.rows) {
    if (!g) continue
    const last = pageGroups[pageGroups.length - 1]
    if (last?.label === g.label) last.files.push(f)
    else pageGroups.push({ label: g.label, total: g.files.length, files: [f] })
  }
  const picked = selection.filter((id) => order.includes(id))
  const pickedSet = new Set(picked)
  const selected = picked.length === 1 ? picked[0]! : null
  const file = files.find((f) => f.id === selected) ?? null
  const pickedFiles = files.filter((f) => pickedSet.has(f.id))
  const select = (ids: string[]) => {
    setSelection(ids)
    setAnchor(ids[ids.length - 1] ?? null)
  }
  const pick = (id: string, e: MouseEvent) => {
    const mod = isMac ? e.metaKey : e.ctrlKey
    if (e.shiftKey && anchor && order.includes(anchor)) {
      const [a, b] = [order.indexOf(anchor), order.indexOf(id)].sort((x, y) => x - y)
      const range = order.slice(a!, b! + 1)
      setSelection(mod ? [...new Set([...picked, ...range])] : range)
      return
    }
    if (mod) {
      setSelection(pickedSet.has(id) ? picked.filter((x) => x !== id) : [...picked, id])
      setAnchor(id)
      return
    }
    select([id])
  }
  const total = (all.data ?? []).reduce((n, f) => n + f.size, 0)

  // Finder keys: Space = Quick Look, ⌘A = select all, Delete = move to Recently
  // Deleted, Escape = clear the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      if (document.querySelector('dialog[open]')) return
      const mod = isMac ? e.metaKey : e.ctrlKey
      if (e.key === ' ' && selected) {
        e.preventDefault()
        void call('files:quickLook', { id: selected })
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelection(order)
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && picked.length) {
        e.preventDefault()
        setSheet('delete')
      } else if (e.key === 'Escape' && picked.length) {
        setSelection([])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, order, picked])

  const kindChips = [
    { value: null as string | null, label: 'All', n: all.data?.length ?? 0 },
    ...(kinds.data ?? []).map((k) => ({
      value: k,
      label: k,
      n: (all.data ?? []).filter((f) => f.kind === k).length,
    })),
  ]

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Files"
          subtitle={
            all.data
              ? `${all.data.length} ${all.data.length === 1 ? 'file' : 'files'} · ${formatBytes(total)}`
              : undefined
          }
        />
        <Segmented<View>
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: 'grid', label: <IconGrid size={13} aria-label="Grid" /> },
            { value: 'list', label: <IconList size={13} aria-label="List" /> },
          ]}
        />
        <label className="no-drag flex items-center gap-1.5 text-xs text-ink-2">
          Group
          <Select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as GroupBy)}
            className="h-6 text-xs"
          >
            <option value="kind">By Kind</option>
            <option value="program">By Program</option>
            <option value="none">None</option>
          </Select>
        </label>
        <Select
          aria-label="Program"
          value={programId}
          onChange={(e) => setProgramId(e.target.value)}
          className="h-6 max-w-[180px] text-xs"
        >
          <option value="">All Programs</option>
          <option value="+none">Not linked</option>
          {programs.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.university} · {p.programName}
            </option>
          ))}
        </Select>
        <TextInput
          type="search"
          aria-label="Search files"
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="no-drag w-40"
        />
        <Button onClick={() => setSheet('cleanup')}>Clean Up…</Button>
        <Button
          variant="primary"
          onClick={() =>
            void mutate('files:add', {}).then(
              (added) => added[0] && select([added[0].id]),
              (err: unknown) => setError(errorMessage(err)),
            )
          }
        >
          Add Files…
        </Button>
      </Toolbar>

      <div className="flex h-[34px] shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-4 text-xs">
        <span className="mr-0.5 text-ink-3">Kind</span>
        {kindChips.map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => setKind(k.value)}
            className={cx(
              'h-[22px] shrink-0 rounded-full border px-2.5',
              kind === k.value
                ? 'border-accent bg-accent text-white'
                : 'border-line bg-surface text-ink hover:bg-fill',
            )}
          >
            {k.label} <span className="opacity-70">{k.n}</span>
          </button>
        ))}
      </div>
      {(error || cleaned) && (
        <div className="border-b border-line bg-surface-2 px-4 py-1.5 text-xs">
          {error ? <ErrorText>{error}</ErrorText> : <span className="text-ink-2">{cleaned}</span>}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <DropArea target={{}} onError={setError} className="min-h-0 flex-1 overflow-auto">
            {!all.data ? (
              <p className="p-6 text-ink-3">{all.error ?? 'Loading…'}</p>
            ) : files.length === 0 ? (
              <Empty title={all.data.length ? 'No files match' : 'No files yet'}>
                Add transcripts, statements, certificates and other documents with Add Files, or
                drop them here. Exported CVs appear here too.
              </Empty>
            ) : view === 'grid' ? (
              <div className="flex flex-col gap-1.5 px-4 pt-1.5 pb-16">
                {pageGroups.map((g) => (
                  <section key={g.label} className="flex flex-col gap-2">
                    {groupBy !== 'none' && (
                      <h2 className="m-0 mt-2.5 text-[11px] font-semibold text-ink-3">
                        {g.label} <span className="font-normal">{g.total}</span>
                      </h2>
                    )}
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-3 gap-y-3.5">
                      {g.files.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={pickedSet.has(f.id)}
                          onClick={(e) => pick(f.id, e)}
                          onDoubleClick={() => void call('files:open', { id: f.id })}
                          className={cx(
                            'flex flex-col gap-1.5 rounded-[9px] p-1.5 text-left',
                            pickedSet.has(f.id)
                              ? 'bg-accent-tint ring-2 ring-accent'
                              : 'hover:bg-fill',
                          )}
                        >
                          <span className="relative">
                            <FileThumb file={f} size={256} className="h-32 w-full" />
                            {f.source === 'cv_export' && (
                              <span className="absolute top-1.5 right-1.5 rounded bg-surface">
                                <Badge tone={f.outdated ? 'orange' : 'blue'}>
                                  {f.outdated ? 'CV changed' : 'CV export'}
                                </Badge>
                              </span>
                            )}
                            {!f.present && (
                              <span className="absolute top-1.5 right-1.5 rounded bg-surface">
                                <Badge tone="red">File missing</Badge>
                              </span>
                            )}
                          </span>
                          <span className="flex flex-col px-0.5">
                            <span className="truncate text-xs font-medium">{f.name}</span>
                            <span className="text-[11px] text-ink-3">
                              {formatBytes(f.size)} · {linkCount(f)}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <ListTable
                label="Files"
                rows={page.rows.map((r) => r.f)}
                selectedIds={pickedSet}
                onSelect={(f, e) => pick(f.id, e)}
                onOpen={(f) => void call('files:open', { id: f.id })}
                columns={[
                  {
                    id: 'name',
                    label: 'Name',
                    render: (f) => (
                      <span className="flex items-center gap-1.5 truncate">
                        <ExtBadge ext={f.ext} />
                        {f.name}
                      </span>
                    ),
                  },
                  { id: 'kind', label: 'Kind', width: 130, render: (f) => f.kind ?? '' },
                  { id: 'size', label: 'Size', width: 80, render: (f) => formatBytes(f.size) },
                  {
                    id: 'links',
                    label: 'Attached to',
                    width: 220,
                    render: (f) =>
                      [...new Set(f.links.map((l) => l.program.university))].join(', ') || '—',
                  },
                  {
                    id: 'added',
                    label: 'Added',
                    width: 100,
                    render: (f) => f.createdAt.slice(0, 10),
                  },
                ]}
              />
            )}
          </DropArea>
          <Pager {...page.pager} className="border-t border-line bg-surface-2" />
        </div>

        <aside
          aria-label="File details"
          className="flex w-[300px] shrink-0 flex-col overflow-auto border-l border-line bg-surface-2"
        >
          {pickedFiles.length > 1 ? (
            <BulkInspector
              files={pickedFiles}
              onDelete={() => setSheet('delete')}
              onClear={() => setSelection([])}
            />
          ) : file ? (
            <Inspector
              key={file.id}
              file={file}
              kinds={kinds.data ?? []}
              onLink={() => setSheet('link')}
              onDelete={() => setSheet('delete')}
            />
          ) : (
            <p className="m-0 px-4 py-6 text-center text-xs text-ink-3">
              Select a file to see where it is attached.
              <br />
              {isMac ? '⌘' : 'Ctrl'}-click or Shift-click to select several.
              <br />
              Press Space for Quick Look.
            </p>
          )}
        </aside>
      </div>

      {sheet === 'link' && file && <LinkSheet file={file} onClose={() => setSheet(null)} />}
      <ConfirmSheet
        open={sheet === 'delete' && pickedFiles.length > 0}
        title={
          pickedFiles.length === 1
            ? `Delete “${pickedFiles[0]!.name}”?`
            : `Delete ${pickedFiles.length} files?`
        }
        message={
          pickedFiles.length === 1
            ? 'It moves to Recently Deleted with its attachments, and can be restored from there.'
            : 'They move to Recently Deleted with their attachments. Each can be restored on its own.'
        }
        confirmLabel={
          pickedFiles.length === 1 ? 'Delete File' : `Delete ${pickedFiles.length} Files`
        }
        onClose={() => setSheet(null)}
        onConfirm={() =>
          void mutate('files:deleteMany', { ids: pickedFiles.map((f) => f.id) }).then(
            () => {
              setSheet(null)
              setSelection([])
            },
            (err: unknown) => {
              setSheet(null)
              setError(errorMessage(err))
            },
          )
        }
      />
      <ConfirmSheet
        open={sheet === 'cleanup'}
        title="Clean up unused files?"
        message="Removes stored copies that no file refers to any more, including files removed from Recently Deleted. Files you can still see or restore are kept."
        confirmLabel="Clean Up"
        onClose={() => setSheet(null)}
        onConfirm={() =>
          void call('files:cleanUp').then((r) => {
            setSheet(null)
            setCleaned(
              r.removed
                ? `Removed ${r.removed} unused ${r.removed === 1 ? 'copy' : 'copies'} (${formatBytes(r.bytes)}).`
                : 'Nothing to clean up.',
            )
          })
        }
      />
    </div>
  )
}

function groupFiles(files: FileView[], by: GroupBy): { label: string; files: FileView[] }[] {
  if (by === 'none') return [{ label: 'All', files }]
  const map = new Map<string, FileView[]>()
  const add = (label: string, f: FileView) => map.set(label, [...(map.get(label) ?? []), f])
  for (const f of files) {
    if (by === 'kind') add(f.kind || 'No kind', f)
    else {
      const names = [
        ...new Set(f.links.map((l) => `${l.program.university} · ${l.program.programName}`)),
      ]
      if (names.length === 0) add('Not linked', f)
      for (const n of names) add(n, f)
    }
  }
  return [...map.entries()]
    .sort(([a], [b]) =>
      a === 'No kind' || a === 'Not linked'
        ? 1
        : b === 'No kind' || b === 'Not linked'
          ? -1
          : a.localeCompare(b),
    )
    .map(([label, files]) => ({ label, files }))
}

function BulkInspector({
  files,
  onDelete,
  onClear,
}: {
  files: FileView[]
  onDelete: () => void
  onClear: () => void
}) {
  const size = files.reduce((n, f) => n + f.size, 0)
  return (
    <>
      <div className="flex flex-col gap-1 border-b border-line px-4 py-3.5">
        <span className="text-[15px] font-semibold">{files.length} files selected</span>
        <span className="text-xs text-ink-2">{formatBytes(size)}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 border-b border-line px-4 py-3 text-xs">
        {files.slice(0, 12).map((f) => (
          <li key={f.id} className="flex min-w-0 items-center gap-1.5">
            <ExtBadge ext={f.ext} />
            <span className="truncate">{f.name}</span>
          </li>
        ))}
        {files.length > 12 && <li className="text-ink-3">and {files.length - 12} more</li>}
      </ul>
      <div className="flex flex-col gap-1.5 px-4 py-3">
        <Button variant="danger" onClick={onDelete}>
          Move {files.length} Files to Recently Deleted
        </Button>
        <Button onClick={onClear}>Clear Selection</Button>
      </div>
    </>
  )
}

function Inspector({
  file,
  kinds,
  onLink,
  onDelete,
}: {
  file: FileView
  kinds: string[]
  onLink: () => void
  onDelete: () => void
}) {
  const nav = useNav()
  const [error, setError] = useState<string | null>(null)
  const act = (p: Promise<unknown>) =>
    void p.then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  const update = (patch: { name?: string; kind?: string | null; note?: string | null }) =>
    mutate('files:update', { id: file.id, patch })
  return (
    <>
      <div className="flex justify-center border-b border-line p-4">
        <FileThumb file={file} size={512} className="h-[200px] w-[150px]" />
      </div>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 border-b border-line px-4 py-3 text-xs">
        <label htmlFor="f-name" className="text-ink-3">
          Name
        </label>
        <div>
          <DraftInput
            id="f-name"
            value={file.name}
            onSave={(name) => update({ name })}
            className="w-full"
          />
        </div>
        <label htmlFor="f-kind" className="text-ink-3">
          Kind
        </label>
        <div>
          <DraftInput
            id="f-kind"
            list="file-kinds"
            placeholder="e.g. Transcript"
            value={file.kind}
            onSave={(kind) => update({ kind: kind || null })}
            className="w-full"
          />
          <datalist id="file-kinds">
            {kinds.map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
        </div>
        <label htmlFor="f-note" className="self-start pt-1 text-ink-3">
          Note
        </label>
        <div>
          <DraftTextArea
            id="f-note"
            rows={2}
            placeholder="Add a note"
            value={file.note}
            onSave={(note) => update({ note: note || null })}
            className="min-h-0 w-full"
          />
        </div>
        <span className="text-ink-3">Size</span>
        <span>
          {formatBytes(file.size)} · {file.ext.toUpperCase() || 'file'}
        </span>
        <span className="text-ink-3">Added</span>
        <span>{file.createdAt.slice(0, 10)}</span>
        <span className="text-ink-3">Source</span>
        <span>
          {file.source === 'cv_export' ? (
            <>Exported CV {file.outdated && <Badge tone="orange">CV changed since</Badge>}</>
          ) : (
            'Added from disk'
          )}
        </span>
      </div>
      <div className="flex flex-col gap-1.5 border-b border-line px-4 py-3 text-xs">
        <span className="text-[13px] font-semibold">Attached To</span>
        {file.links.length === 0 && (
          <span className="text-ink-3">Not attached to any program.</span>
        )}
        {file.links.map((l) => (
          <span
            key={l.id}
            className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1.5"
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 flex-col text-left"
              onClick={() => nav.go({ name: 'program', id: l.programId, tab: 'files' })}
            >
              <span className="truncate font-medium">
                {l.program.university} · {l.program.programName}
              </span>
              <span className="text-ink-3">
                {l.checklistItem ? `Checklist: ${l.checklistItem.title}` : 'Program file'}
              </span>
            </button>
            <button
              type="button"
              aria-label="Detach"
              title="Detach"
              className="inline-flex size-5 items-center justify-center rounded text-ink-3 hover:bg-fill"
              onClick={() =>
                act(
                  mutate('files:unlink', {
                    fileId: file.id,
                    programId: l.programId,
                    checklistItemId: l.checklistItemId,
                  }),
                )
              }
            >
              <IconX size={11} />
            </button>
          </span>
        ))}
        <span>
          <Button variant="plain" size="sm" className="px-0" onClick={onLink}>
            Attach to Program…
          </Button>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 px-4 py-3">
        <Button
          size="sm"
          disabled={!file.present}
          onClick={() => act(call('files:quickLook', { id: file.id }))}
        >
          Quick Look
        </Button>
        <Button
          size="sm"
          disabled={!file.present}
          onClick={() => act(call('files:open', { id: file.id }))}
        >
          Open
        </Button>
        {!isWeb && (
          <Button
            size="sm"
            disabled={!file.present}
            onClick={() => act(call('files:reveal', { id: file.id }))}
          >
            {isMac ? 'Show in Finder' : 'Show in Explorer'}
          </Button>
        )}
        <Button
          size="sm"
          disabled={!file.present}
          onClick={() => act(call('files:saveCopy', { id: file.id }))}
        >
          Save a Copy…
        </Button>
        <Button size="sm" variant="danger" className="col-span-2" onClick={onDelete}>
          Move to Recently Deleted
        </Button>
        <span className="col-span-2">
          <ErrorText>{error}</ErrorText>
        </span>
      </div>
    </>
  )
}
