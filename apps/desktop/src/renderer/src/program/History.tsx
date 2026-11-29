// History tab: every change to the program and its rows, newest first, with
// undo. An MCP change is undone together with the rest of its tool call.
import { useState } from 'react'
import type { ChangeView } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { ActorBadge, stamp } from '../lib/changes.tsx'
import { Badge, Button, Empty, ErrorText, Group } from '../ui/controls.tsx'
import { Pager } from '../ui/table.tsx'

const PAGE = 50

export function History({ programId }: { programId: string }) {
  const [offset, setOffset] = useState(0)
  const q = useQuery('history:forProgram', { programId, limit: PAGE, offset })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function undo(c: ChangeView) {
    setError(null)
    setBusy(c.id)
    try {
      await mutate('history:undo', c.batchId ? { batchId: c.batchId } : { changeId: c.id })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  if (!q.data) return <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
  const { items, total } = q.data
  if (total === 0) return <Empty title="No changes yet" />
  if (offset > 0 && offset >= total) setOffset(Math.max(0, Math.ceil(total / PAGE) - 1) * PAGE)

  return (
    <div className="mx-auto flex max-w-[820px] flex-col gap-3 p-5">
      <ErrorText>{error}</ErrorText>
      <Group title="History">
        <ul className="m-0 list-none p-0">
          {items.map((c) => (
            <li
              key={c.id}
              className="flex items-center gap-2 border-b border-line-soft px-3.5 py-2 last:border-b-0"
            >
              <ActorBadge c={c} />
              <span className={c.undoneAt ? 'flex-1 text-ink-3 line-through' : 'flex-1'}>
                {c.description}
              </span>
              {c.undoneAt && <Badge tone="gray">Undone</Badge>}
              <span className="text-xs text-ink-3">{stamp(c.at)}</span>
              {c.undoable && (
                <Button
                  size="sm"
                  disabled={busy !== null}
                  title={c.batchId ? 'Undo this change and the rest of the same action' : 'Undo'}
                  onClick={() => void undo(c)}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Group>
      <Pager offset={offset} limit={PAGE} total={total} onChange={setOffset} />
    </div>
  )
}
