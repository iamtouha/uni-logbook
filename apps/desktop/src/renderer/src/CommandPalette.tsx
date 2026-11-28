// ⌘K (Ctrl+K on Windows) command palette: jump to a screen, open a program, or
// add a date to a program without leaving the keyboard.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import type { ProgramListItem } from '@uni/core/shared'
import { useQuery } from './lib/api.ts'
import { useNav, type Route } from './lib/nav.tsx'
import { AddDateSheet } from './program/Dates.tsx'
import { cx } from './ui/controls.tsx'
import {
  IconCalendar,
  IconCv,
  IconFolder,
  IconDatabase,
  IconGauge,
  IconLayers,
  IconMail,
  IconPeople,
  IconSun,
  IconTrash,
  IconWallet,
  IconPlug,
  IconPlus,
  IconPrograms,
  IconSearch,
} from './ui/icons.tsx'

const isMac = window.api.platform === 'darwin'

/** The platform's command key is held: ⌘ on macOS, Ctrl elsewhere. */
export function hasModKey(e: KeyboardEvent): boolean {
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/** "⌘K" on macOS, "Ctrl+K" elsewhere. */
export function shortcutLabel(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`
}

type Item = { id: string; label: string; detail?: string; icon: ReactNode; run: () => void }

const SCREENS: { label: string; route: Route; icon: ReactNode }[] = [
  { label: 'Dashboard', route: { name: 'dashboard' }, icon: <IconGauge /> },
  { label: 'Today', route: { name: 'digest' }, icon: <IconSun /> },
  { label: 'Calendar', route: { name: 'calendar' }, icon: <IconCalendar /> },
  { label: 'Programs', route: { name: 'programs' }, icon: <IconPrograms /> },
  { label: 'Outreach', route: { name: 'outreach' }, icon: <IconMail /> },
  { label: 'Recommenders', route: { name: 'recommenders' }, icon: <IconPeople /> },
  { label: 'Spending', route: { name: 'spending' }, icon: <IconWallet /> },
  { label: 'Fields & Templates', route: { name: 'library' }, icon: <IconLayers /> },
  { label: 'CV', route: { name: 'cv' }, icon: <IconCv /> },
  { label: 'Files', route: { name: 'files' }, icon: <IconFolder /> },
  { label: 'Recently Deleted', route: { name: 'trash' }, icon: <IconTrash /> },
  { label: 'MCP', route: { name: 'mcp' }, icon: <IconPlug /> },
  { label: 'Database', route: { name: 'database' }, icon: <IconDatabase /> },
]

/** Every word of the query appears somewhere in the text (case-insensitive). */
function matches(query: string, ...text: (string | null | undefined)[]): boolean {
  const hay = text.filter(Boolean).join(' ').toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w))
}

function programText(p: ProgramListItem): string[] {
  return [p.university, p.department ?? '', p.programName, p.degree ?? '', p.country ?? '']
}

function programDetail(p: ProgramListItem): string {
  return [p.department, p.country].filter(Boolean).join(' · ')
}

/** Opens on ⌘K / Ctrl+K anywhere in the app, unless a sheet is already open. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [addDateFor, setAddDateFor] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hasModKey(e) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return
      if (!open && document.querySelector('dialog[open]')) return
      e.preventDefault()
      onOpenChange(!open)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  return (
    <>
      {open && (
        <Palette
          onClose={() => onOpenChange(false)}
          onAddDate={(programId) => {
            onOpenChange(false)
            setAddDateFor(programId)
          }}
        />
      )}
      {addDateFor && <AddDateSheet programId={addDateFor} onClose={() => setAddDateFor(null)} />}
    </>
  )
}

function Palette({
  onClose,
  onAddDate,
}: {
  onClose: () => void
  onAddDate: (programId: string) => void
}) {
  const { go } = useNav()
  const ref = useRef<HTMLDialogElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const programs = useQuery('programs:list', {})
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'root' | 'addDate'>('root')
  const [active, setActive] = useState(0)

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])

  const items = useMemo<Item[]>(() => {
    const list = programs.data ?? []
    const q = query.trim()
    const programItems = (run: (p: ProgramListItem) => void, limit: number) =>
      list
        .filter((p) => !q || matches(q, ...programText(p)))
        .slice(0, limit)
        .map<Item>((p) => ({
          id: p.id,
          label: `${p.university} · ${p.programName}`,
          detail: programDetail(p),
          icon: <IconPrograms />,
          run: () => run(p),
        }))

    if (mode === 'addDate') return programItems((p) => onAddDate(p.id), 50)

    const commands: Item[] = [
      {
        id: 'add-date',
        label: 'Add Date…',
        detail: 'Deadline, interview or any date for a program',
        icon: <IconPlus />,
        run: () => {
          setMode('addDate')
          setQuery('')
          setActive(0)
        },
      },
      {
        id: 'add-expense',
        label: 'Add Expense…',
        detail: 'A fee or cost, planned or paid',
        icon: <IconWallet />,
        run: () => {
          onClose()
          go({ name: 'spending', add: true })
        },
      },
      ...SCREENS.map<Item>((s) => ({
        id: `go-${s.label}`,
        label: s.label,
        detail: 'Go to screen',
        icon: s.icon,
        run: () => {
          onClose()
          go(s.route)
        },
      })),
    ].filter((c) => !q || matches(q, c.label))
    const openProgram = (p: ProgramListItem) => {
      onClose()
      go({ name: 'program', id: p.id, tab: 'overview' })
    }
    return [...commands, ...programItems(openProgram, q ? 30 : 8)]
  }, [programs.data, query, mode, go, onClose, onAddDate])

  const selected = Math.min(active, Math.max(items.length - 1, 0))

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((selected + 1) % Math.max(items.length, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((selected - 1 + items.length) % Math.max(items.length, 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      items[selected]?.run()
    } else if (e.key === 'Backspace' && !query && mode === 'addDate') {
      e.preventDefault()
      setMode('root')
    }
  }

  const programCount = programs.data?.length ?? 0
  const placeholder =
    mode === 'addDate' ? 'Add a date to which program?' : 'Search programs and commands'

  return (
    <dialog
      ref={ref}
      aria-label="Command palette"
      onCancel={(e) => {
        e.preventDefault()
        if (mode === 'addDate') setMode('root')
        else onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      className="sheet m-0 mx-auto mt-[80px] flex max-h-[min(460px,calc(100vh-120px))] w-[560px] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface p-0 text-ink shadow-[0_18px_48px_rgba(0,0,0,.22),0_2px_8px_rgba(0,0,0,.08)]"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3.5">
        <span className="text-ink-3">
          <IconSearch />
        </span>
        {mode === 'addDate' && (
          <span className="rounded bg-accent-tint px-1.5 text-[11px] font-semibold text-accent-ink">
            Add Date
          </span>
        )}
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items[selected] ? `palette-${items[selected].id}` : undefined}
          className="selectable h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-ink-3"
        />
        <kbd className="font-sans text-[11px] text-ink-3">esc</kbd>
      </div>
      <div
        ref={listRef}
        id="palette-list"
        role="listbox"
        className="min-h-0 flex-1 overflow-auto p-1.5"
      >
        {items.length === 0 ? (
          <p className="m-0 px-3 py-6 text-center text-ink-3">
            {mode === 'addDate' && programCount === 0
              ? 'Add a program first: dates belong to a program.'
              : 'Nothing matches.'}
          </p>
        ) : (
          items.map((item, i) => (
            <button
              key={item.id}
              id={`palette-${item.id}`}
              type="button"
              role="option"
              aria-selected={i === selected}
              data-index={i}
              onMouseMove={() => i !== selected && setActive(i)}
              onClick={() => item.run()}
              className={cx(
                'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left',
                i === selected ? 'bg-accent text-white' : 'text-ink',
              )}
            >
              <span className={i === selected ? 'text-white' : 'text-accent'}>{item.icon}</span>
              <span className="truncate">{item.label}</span>
              {item.detail && (
                <span
                  className={cx(
                    'ml-auto truncate pl-3 text-xs',
                    i === selected ? 'text-white/80' : 'text-ink-3',
                  )}
                >
                  {item.detail}
                </span>
              )}
            </button>
          ))
        )}
      </div>
    </dialog>
  )
}
