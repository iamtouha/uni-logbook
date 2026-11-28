// A program's Files tab: one row per document requirement on its checklist
// (attached files, or "missing"), then the program's other files.
import { useState } from 'react'
import type { ChecklistItem, FileView } from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { useNav } from '../lib/nav.tsx'
import { Badge, Button, cx, ErrorText } from '../ui/controls.tsx'
import { IconWarning, IconX } from '../ui/icons.tsx'
import { AttachSheet, DropArea, ExtBadge, formatBytes } from './FileParts.tsx'

export function ProgramFilesTab({ programId }: { programId: string }) {
  const nav = useNav()
  const q = useQuery('files:forProgram', { programId })
  const [attach, setAttach] = useState<{ item: ChecklistItem | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  if (!q.data) return <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
  const d = q.data
  const needed = d.required.filter((r) => r.item.status !== 'not_needed')
  const done = needed.filter((r) => !r.missing).length
  const act = (p: Promise<unknown>) =>
    void p.then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  const reexport = (cvId: string, itemId: string) => {
    setBusy(itemId)
    void mutate('cv:exportAndAttach', { cvId, programId, checklistItemId: itemId })
      .then(
        () => setError(null),
        (err: unknown) => setError(errorMessage(err)),
      )
      .finally(() => setBusy(null))
  }

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-xs">
        <span className="text-ink-2">
          {needed.length
            ? `${done} of ${needed.length} required ${needed.length === 1 ? 'document' : 'documents'} attached`
            : 'No document requirements on the checklist'}
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="plain" onClick={() => nav.go({ name: 'files' })}>
          Open Files
        </Button>
        <Button size="sm" onClick={() => setAttach({ item: null })}>
          Attach from Files…
        </Button>
        <Button size="sm" variant="primary" onClick={() => act(mutate('files:add', { programId }))}>
          Add Files…
        </Button>
      </div>
      {error && (
        <div className="border-b border-danger-line bg-danger-soft px-4 py-1.5">
          <ErrorText>{error}</ErrorText>
        </div>
      )}

      <div className="flex flex-col gap-3.5 px-4 py-3">
        {d.required.length > 0 && (
          <section className="overflow-hidden rounded-lg border border-line bg-surface">
            <h2 className="m-0 border-b border-line-soft px-3 py-2 text-[11px] font-semibold text-ink-3">
              Required Documents · from the checklist
            </h2>
            {d.required.map((r) => {
              const cvFile = r.files.find((f) => f.source === 'cv_export' && f.cvId)
              const notNeeded = r.item.status === 'not_needed'
              return (
                <DropArea
                  key={r.item.id}
                  target={{ programId, checklistItemId: r.item.id }}
                  onError={setError}
                >
                  <div
                    className={cx(
                      'grid grid-cols-[200px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line-soft px-3 py-2 last:border-b-0',
                      r.missing && 'bg-danger-soft/40',
                    )}
                  >
                    <span className="flex flex-col">
                      <span className="font-medium">{r.item.title}</span>
                      <span className="text-[11px] text-ink-3">
                        {notNeeded ? 'Not needed' : r.item.status === 'done' ? 'Done' : 'To do'}
                      </span>
                    </span>
                    <span className="flex min-w-0 flex-col gap-1">
                      {r.files.map((f) => (
                        <FileLine
                          key={f.id}
                          file={f}
                          onDetach={() =>
                            act(
                              mutate('files:unlink', {
                                fileId: f.id,
                                programId,
                                checklistItemId: r.item.id,
                              }),
                            )
                          }
                        />
                      ))}
                      {r.missing && (
                        <span className="flex items-center gap-1.5 font-semibold text-danger">
                          <IconWarning size={14} /> Missing
                        </span>
                      )}
                      {notNeeded && r.files.length === 0 && (
                        <span className="text-ink-3">Not required for this program</span>
                      )}
                    </span>
                    <span className="flex justify-end gap-1.5">
                      {cvFile?.cvId && (
                        <Button
                          size="sm"
                          disabled={busy === r.item.id}
                          onClick={() => reexport(cvFile.cvId!, r.item.id)}
                        >
                          {busy === r.item.id ? 'Exporting…' : 'Re-export CV'}
                        </Button>
                      )}
                      {!notNeeded && (
                        <Button
                          size="sm"
                          variant={r.missing ? 'primary' : 'push'}
                          onClick={() => setAttach({ item: r.item })}
                        >
                          {r.files.length ? 'Add…' : 'Attach…'}
                        </Button>
                      )}
                    </span>
                  </div>
                </DropArea>
              )
            })}
          </section>
        )}

        <DropArea target={{ programId }} onError={setError}>
          <section className="overflow-hidden rounded-lg border border-line bg-surface">
            <h2 className="m-0 border-b border-line-soft px-3 py-2 text-[11px] font-semibold text-ink-3">
              Other Files
            </h2>
            {d.other.length === 0 && (
              <p className="m-0 px-3 py-3 text-xs text-ink-3">
                Drop files here to attach them to this program.
              </p>
            )}
            {d.other.map((f) => (
              <div key={f.id} className="border-b border-line-soft px-3 py-2 last:border-b-0">
                <FileLine
                  file={f}
                  onDetach={() =>
                    act(
                      mutate('files:unlink', {
                        fileId: f.id,
                        programId,
                        checklistItemId:
                          f.links.find((l) => l.programId === programId)?.checklistItemId ?? null,
                      }),
                    )
                  }
                />
              </div>
            ))}
          </section>
        </DropArea>
      </div>

      {attach && (
        <AttachSheet programId={programId} item={attach.item} onClose={() => setAttach(null)} />
      )}
    </div>
  )
}

function FileLine({ file: f, onDetach }: { file: FileView; onDetach: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ExtBadge ext={f.ext} />
      <button
        type="button"
        className="truncate text-accent hover:underline"
        onClick={() => void call('files:quickLook', { id: f.id })}
      >
        {f.name}
      </button>
      <span className="shrink-0 text-[11px] text-ink-3">
        {[f.kind, formatBytes(f.size), f.createdAt.slice(0, 10)].filter(Boolean).join(' · ')}
      </span>
      {f.outdated && <Badge tone="orange">CV changed since export</Badge>}
      {!f.present && <Badge tone="red">File missing</Badge>}
      <button
        type="button"
        aria-label={`Detach ${f.name}`}
        title="Detach"
        className="ml-auto inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-fill"
        onClick={onDetach}
      >
        <IconX size={11} />
      </button>
    </span>
  )
}
