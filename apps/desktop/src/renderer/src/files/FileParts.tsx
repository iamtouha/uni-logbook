// Pieces shared by the Files screen and a program's Files tab: thumbnails,
// the drop target, and the sheets that attach files to programs.
import { useState, type DragEvent, type ReactNode } from 'react'
import type { FileView } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import {
  Button,
  Checkbox,
  cx,
  ErrorText,
  Segmented,
  Select,
  Sheet,
  TextInput,
} from '../ui/controls.tsx'

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Badge colours by type; neutral tokens, so they work in both appearances. */
function extTone(ext: string): string {
  if (ext === 'pdf') return 'bg-danger text-white'
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'bg-accent text-white'
  return 'bg-ink-3 text-white'
}

export function ExtBadge({ ext, className }: { ext: string; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-4 items-center rounded px-1 text-[9px] font-bold tracking-wide uppercase',
        extTone(ext),
        className,
      )}
    >
      {ext || 'file'}
    </span>
  )
}

/** The system's thumbnail of the file (first page of a PDF, the image…), or a page drawing. */
export function FileThumb({
  file,
  size,
  className,
}: {
  file: Pick<FileView, 'id' | 'ext' | 'present' | 'updatedAt'>
  size: number
  className?: string
}) {
  const thumb = useQuery('files:thumbnail', { id: file.id, size }, file.present)
  return (
    <span
      className={cx(
        'relative flex items-center justify-center overflow-hidden rounded-md bg-surface-3',
        className,
      )}
    >
      {thumb.data ? (
        <img src={thumb.data} alt="" className="max-h-full max-w-full object-contain" />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-[85%] w-[64%] flex-col gap-1 bg-surface p-2 shadow-[0_1px_3px_rgba(0,0,0,.16)]"
        >
          <span className="h-1.5 w-3/5 self-center bg-ink-3" />
          <span className="mt-1 h-0.5 w-full bg-line" />
          <span className="h-0.5 w-11/12 bg-line" />
          <span className="h-0.5 w-full bg-line" />
          <span className="mt-1 h-1 w-2/5 bg-line-strong" />
          <span className="h-0.5 w-full bg-line" />
          <span className="h-0.5 w-5/6 bg-line" />
        </span>
      )}
      <ExtBadge ext={file.ext} className="absolute bottom-1.5 left-1.5" />
    </span>
  )
}

/** Paths of files dropped from Finder/Explorer. */
export function droppedPaths(e: DragEvent): string[] {
  return Array.from(e.dataTransfer.files)
    .map((f) => window.api.pathForFile(f))
    .filter(Boolean)
}

/** Wraps an area so files dropped on it are added (attached to `target`). */
export function DropArea({
  target,
  children,
  className,
  onError,
}: {
  target: { programId?: string; checklistItemId?: string }
  children: ReactNode
  className?: string
  onError: (msg: string | null) => void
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
        const paths = droppedPaths(e)
        if (paths.length === 0) return
        void mutate('files:addPaths', { paths, ...target }).then(
          () => onError(null),
          (err: unknown) => onError(errorMessage(err)),
        )
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-1 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent-soft/80 text-[13px] font-medium text-accent-ink">
          Drop to add
        </div>
      )}
    </div>
  )
}

/** Attach a stored file to a program (and optionally one of its checklist items). */
export function LinkSheet({ file, onClose }: { file: FileView; onClose: () => void }) {
  const programs = useQuery('programs:list', {})
  const [programId, setProgramId] = useState('')
  const [itemId, setItemId] = useState('')
  const detail = useQuery('programs:get', { id: programId }, !!programId)
  const [error, setError] = useState<string | null>(null)
  return (
    <Sheet
      open
      title={`Attach “${file.name}”`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!programId}
            onClick={() =>
              void mutate('files:link', {
                fileId: file.id,
                programId,
                checklistItemId: itemId || null,
              }).then(onClose, (err: unknown) => setError(errorMessage(err)))
            }
          >
            Attach
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 pb-1">
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Program
          <Select
            value={programId}
            onChange={(e) => {
              setProgramId(e.target.value)
              setItemId('')
            }}
          >
            <option value="">Choose a program…</option>
            {programs.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.university} · {p.programName}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Checklist item (optional)
          <Select
            value={itemId}
            disabled={!detail.data}
            onChange={(e) => setItemId(e.target.value)}
          >
            <option value="">The program only</option>
            {detail.data?.checklist.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
        </label>
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  )
}

/** Attach files to a program's checklist item (or the program): from Files, or from disk. */
export function AttachSheet({
  programId,
  item,
  onClose,
}: {
  programId: string
  item: { id: string; title: string; status: string } | null
  onClose: () => void
}) {
  const [source, setSource] = useState<'files' | 'disk'>('files')
  const [q, setQ] = useState('')
  const all = useQuery('files:list', q.trim() ? { q } : {})
  const [picked, setPicked] = useState<string[]>([])
  const [markDone, setMarkDone] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const already = (f: FileView) =>
    f.links.some((l) => l.programId === programId && l.checklistItemId === (item?.id ?? null))
  const candidates = (all.data ?? []).filter((f) => !already(f))
  const target = { programId, checklistItemId: item?.id ?? null }
  const finish = async () => {
    if (item && markDone && item.status !== 'done' && item.status !== 'not_needed') {
      await mutate('checklist:update', { id: item.id, patch: { status: 'done' } })
    }
    onClose()
  }
  const attach = async () => {
    for (const fileId of picked) await mutate('files:link', { fileId, ...target })
    await finish()
  }
  return (
    <Sheet
      open
      title={item ? `Attach to “${item.title}”` : 'Attach Files'}
      onClose={onClose}
      width={540}
      footer={
        <>
          {item && (
            <Checkbox
              label={`Mark “${item.title}” as done`}
              checked={markDone}
              onChange={(e) => setMarkDone(e.target.checked)}
            />
          )}
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          {source === 'files' ? (
            <Button
              variant="primary"
              disabled={picked.length === 0}
              onClick={() => void attach().catch((err: unknown) => setError(errorMessage(err)))}
            >
              {picked.length
                ? `Attach ${picked.length} ${picked.length === 1 ? 'File' : 'Files'}`
                : 'Attach'}
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() =>
                void mutate('files:add', target)
                  .then((added) => (added.length ? finish() : undefined))
                  .catch((err: unknown) => setError(errorMessage(err)))
              }
            >
              Choose Files…
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2.5 pb-1">
        <span className="flex items-center gap-2">
          <Segmented
            label="Source"
            value={source}
            onChange={setSource}
            options={[
              { value: 'files', label: 'From Files' },
              { value: 'disk', label: 'From Disk' },
            ]}
          />
          {source === 'files' && (
            <TextInput
              type="search"
              aria-label="Search files"
              placeholder="Search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="flex-1"
            />
          )}
        </span>
        {source === 'files' ? (
          <div className="max-h-[320px] overflow-auto rounded-lg border border-line">
            {candidates.length === 0 && (
              <p className="m-0 px-3 py-4 text-center text-xs text-ink-3">
                {all.data ? 'No other files. Add one from disk.' : 'Loading…'}
              </p>
            )}
            {candidates.map((f) => {
              const on = picked.includes(f.id)
              return (
                <label
                  key={f.id}
                  className={cx(
                    'flex cursor-pointer items-center gap-2.5 border-b border-line-soft px-2.5 py-1.5 last:border-b-0',
                    on && 'bg-accent-soft',
                  )}
                >
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={on}
                    onChange={() =>
                      setPicked(on ? picked.filter((x) => x !== f.id) : [...picked, f.id])
                    }
                  />
                  <FileThumb file={f} size={64} className="h-10 w-8 shrink-0" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{f.name}</span>
                    <span className="text-xs text-ink-3">
                      {[f.kind, formatBytes(f.size), linkCount(f)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        ) : (
          <p className="m-0 text-ink-2">
            Copies files from your disk into Uni Logbook and attaches them
            {item ? ` to “${item.title}”` : ' to this program'}. You can also drop files on the
            program’s Files tab.
          </p>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  )
}

export function linkCount(f: FileView): string {
  const n = new Set(f.links.map((l) => l.programId)).size
  return n === 0 ? 'Not linked' : `${n} ${n === 1 ? 'program' : 'programs'}`
}
