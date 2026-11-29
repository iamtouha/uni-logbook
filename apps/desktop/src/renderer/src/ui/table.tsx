// A plain native-style list table (zebra rows, sticky header, selection) for
// screens that do not need the Programs table's sorting and column picker.
import { useState, type MouseEvent, type ReactNode } from 'react'
import { cx, IconButton } from './controls.tsx'
import { IconChevronRight } from './icons.tsx'

export type Column<T> = {
  id: string
  label: string
  /** Fixed width in px; leave one column without to take the rest. */
  width?: number
  render: (row: T) => ReactNode
}

export function ListTable<T extends { id: string }>({
  columns,
  rows,
  selectedId,
  selectedIds,
  onSelect,
  onOpen,
  label,
}: {
  columns: Column<T>[]
  rows: T[]
  selectedId?: string | null
  /** Several selected rows (takes precedence over selectedId). */
  selectedIds?: ReadonlySet<string>
  onSelect?: (row: T, e: MouseEvent) => void
  onOpen?: (row: T) => void
  label: string
}) {
  return (
    <table
      aria-label={label}
      className="w-full border-separate border-spacing-0 text-xs"
      style={{ tableLayout: 'fixed' }}
    >
      <colgroup>
        {columns.map((c) => (
          <col key={c.id} style={c.width ? { width: c.width } : undefined} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((c, i) => (
            <th
              key={c.id}
              scope="col"
              className={cx(
                'sticky top-0 z-[1] h-6 truncate border-b border-line bg-surface-2 text-left text-[11px] font-semibold text-ink-2',
                i === 0 ? 'pr-2.5 pl-4' : 'border-l border-l-line px-2.5',
              )}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, n) => {
          const selected = selectedIds ? selectedIds.has(r.id) : r.id === selectedId
          return (
            <tr
              key={r.id}
              aria-selected={selected}
              onClick={(e) => onSelect?.(r, e)}
              onDoubleClick={() => onOpen?.(r)}
              className={cx(
                'h-7 cursor-default',
                selected
                  ? 'bg-accent text-white [&_.is-alert]:text-white [&_.text-ink-2]:text-white/85 [&_.text-ink-3]:text-white/75'
                  : cx('hover:bg-accent-tint', n % 2 === 1 && 'bg-surface-2'),
              )}
            >
              {columns.map((c, i) => (
                <td key={c.id} className={cx('truncate', i === 0 ? 'pr-2.5 pl-4' : 'px-2.5')}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export type PagerProps = {
  offset: number
  limit: number
  total: number
  onChange: (offset: number) => void
}

export function Pager({
  offset,
  limit,
  total,
  onChange,
  className,
}: PagerProps & { className?: string }) {
  if (total <= limit) return null
  const end = Math.min(offset + limit, total)
  return (
    <div
      className={cx(
        'flex shrink-0 items-center justify-end gap-1 px-3 py-1 text-xs text-ink-3',
        className,
      )}
    >
      <span className="mr-1 tabular-nums">
        {offset + 1}–{end} of {total}
      </span>
      <IconButton
        label="Previous page"
        className="size-6"
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - limit))}
      >
        <IconChevronRight size={13} className="rotate-180" />
      </IconButton>
      <IconButton
        label="Next page"
        className="size-6"
        disabled={end >= total}
        onClick={() => onChange(offset + limit)}
      >
        <IconChevronRight size={13} />
      </IconButton>
    </div>
  )
}

export function usePaged<T>(
  rows: readonly T[],
  { pageSize = 50, resetKey }: { pageSize?: number; resetKey?: unknown } = {},
): { rows: T[]; pager: PagerProps } {
  const [state, setState] = useState({ offset: 0, key: resetKey })
  if (state.key !== resetKey) setState({ offset: 0, key: resetKey })
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1) * pageSize
  const offset = state.key === resetKey ? Math.min(state.offset, lastPage) : 0
  return {
    rows: rows.slice(offset, offset + pageSize),
    pager: {
      offset,
      limit: pageSize,
      total: rows.length,
      onChange: (o) => setState({ offset: o, key: resetKey }),
    },
  }
}
