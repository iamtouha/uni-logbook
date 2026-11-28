// Shared bits for change-log views: timestamps in my time zone and a list of
// changes (used by a program's History tab and the MCP screen).
import { formatZoned, type ChangeView } from '@uni/core/shared'
import { Badge } from '../ui/controls.tsx'

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** An ISO instant as "28 Nov 2026, 14:05" in this Mac's time zone. */
export function stamp(iso: string): string {
  return formatZoned(new Date(iso), localZone, 'd MMM yyyy, HH:mm')
}

export const ACTOR_LABELS = { ui: 'You', mcp: 'MCP', import: 'Import' } as const

export function ActorBadge({ c }: { c: Pick<ChangeView, 'actor' | 'clientName'> }) {
  if (c.actor === 'mcp') return <Badge tone="blue">{c.clientName ?? 'MCP'}</Badge>
  if (c.actor === 'import') return <Badge tone="gray">Import</Badge>
  return <Badge tone="gray">You</Badge>
}

/** Changes, one row each: what changed, by whom, when. */
export function ChangeRows({ changes }: { changes: ChangeView[] }) {
  return (
    <ul className="m-0 list-none p-0">
      {changes.map((c) => (
        <li
          key={c.id}
          className="flex items-center gap-2 border-b border-[#efeff2] px-3.5 py-1.5 text-xs last:border-b-0"
        >
          <span className={c.undoneAt ? 'flex-1 text-ink-3 line-through' : 'flex-1'}>
            {c.description}
          </span>
          {c.undoneAt && <Badge tone="gray">Undone</Badge>}
          <span className="text-ink-3">{stamp(c.at)}</span>
        </li>
      ))}
    </ul>
  )
}
