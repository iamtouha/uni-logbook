import { useMemo, useRef, useState, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  createSortedRowModel,
  functionalUpdate,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import {
  DEGREE_LEVELS,
  POLICY_LABELS,
  POLICY_VALUES,
  PROGRAM_TYPES,
  STAGES,
  formatFieldValue,
  type FieldDefinition,
  type FieldFilter,
  type ImportFile,
  type ProgramFilter,
  type ProgramListItem,
  type SavedView,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { LEVEL_LABELS, STAGE_LABELS, TYPE_LABELS } from '../lib/labels.ts'
import { useNav } from '../lib/nav.tsx'
import { ImportSheet, openImportFile } from '../import/ImportSheet.tsx'
import { ApplyTemplatesSheet } from '../templates/TemplateSheets.tsx'
import {
  Button,
  ConfirmSheet,
  Empty,
  ErrorText,
  FormRow,
  IconButton,
  Select,
  Sheet,
  TextInput,
  Toolbar,
  ToolbarTitle,
  cx,
} from '../ui/controls.tsx'
import { IconColumns, IconExport, IconImport, IconPlus, IconSearch, IconX } from '../ui/icons.tsx'
import { Pager, usePaged } from '../ui/table.tsx'
import { BUILT_IN, defaultColumns, fieldColumn, type ColumnSpec } from './columns.tsx'
import { ExportSheet } from './ExportSheet.tsx'
import { NewProgramSheet } from './NewProgramSheet.tsx'

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() })
type Row = ProgramListItem

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

/** Loads views and fields, then mounts the table keyed by view so state resets per view. */
export function ProgramsScreen({ viewId }: { viewId?: string }) {
  const views = useQuery('views:list')
  const fields = useQuery('fields:list')
  if (!views.data || !fields.data) {
    return (
      <div className="flex-1 bg-surface p-6 text-ink-3">
        {views.error ?? fields.error ?? 'Loading…'}
      </div>
    )
  }
  const view = viewId ? views.data.find((v) => v.id === viewId) : undefined
  return <ProgramsTable key={viewId ?? 'all'} view={view} fields={fields.data} />
}

function ProgramsTable({ view, fields }: { view?: SavedView; fields: FieldDefinition[] }) {
  const nav = useNav()
  const initialColumns = view?.columns.length ? view.columns : defaultColumns(fields)
  const [filter, setFilter] = useState<ProgramFilter>(view?.filter ?? {})
  const [columns, setColumns] = useState<string[]>(initialColumns)
  const [sorting, setSorting] = useState<SortingState>(view?.sort ?? [])
  const [search, setSearch] = useState('')
  const [sheet, setSheet] = useState<
    | null
    | { kind: 'new' }
    | { kind: 'apply'; programId: string; name: string; templateIds: string[] }
    | { kind: 'saveView' }
    | { kind: 'deleteView' }
    | { kind: 'import'; file: ImportFile }
    | { kind: 'export' }
  >(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function startImport() {
    setNotice(null)
    try {
      const file = await openImportFile()
      if (file) setSheet({ kind: 'import', file })
    } catch (err) {
      setNotice(errorMessage(err))
    }
  }
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)

  const query = useMemo(
    () => ({ ...filter, ...(search.trim() ? { text: search.trim() } : {}) }),
    [filter, search],
  )
  const programs = useQuery('programs:list', query)
  const total = useQuery('programs:list', {})

  const catalogue = useMemo(() => {
    const m = new Map<string, ColumnSpec>()
    for (const c of BUILT_IN) m.set(c.id, c)
    for (const f of fields) if (f.scope === 'global') m.set(`field:${f.key}`, fieldColumn(f))
    return m
  }, [fields])

  const tableColumns = useMemo<ColumnDef<typeof features, Row>[]>(
    () =>
      columns
        .map((id) => catalogue.get(id))
        .filter((c): c is ColumnSpec => !!c)
        .map((c) => ({
          id: c.id,
          header: c.label,
          accessorFn: (p: Row) => c.sortValue(p) ?? undefined,
          cell: (ctx) => c.render(ctx.row.original),
          sortUndefined: 'last',
          sortFn: (a, b, id) => compare(a.getValue(id), b.getValue(id)),
        })),
    [columns, catalogue],
  )

  const data = useMemo(() => programs.data ?? [], [programs.data])
  const table = useTable({
    features,
    columns: tableColumns,
    data,
    state: { sorting },
    onSortingChange: (u) => setSorting((s) => functionalUpdate(u, s)),
    getRowId: (r) => r.id,
  })

  const viewChanged =
    !!view &&
    (JSON.stringify(view.filter) !== JSON.stringify(filter) ||
      JSON.stringify(view.columns.length ? view.columns : initialColumns) !==
        JSON.stringify(columns) ||
      JSON.stringify(view.sort) !== JSON.stringify(sorting))

  const [saveError, setSaveError] = useState<string | null>(null)
  async function updateView() {
    if (!view) return
    try {
      await mutate('views:update', { id: view.id, patch: { filter, columns, sort: sorting } })
    } catch (err) {
      setSaveError(errorMessage(err))
    }
  }

  const rows = table.getRowModel().rows
  const page = usePaged(rows, { resetKey: JSON.stringify([query, sorting]) })
  const widthOf = (id: string) => catalogue.get(id)?.width ?? 120
  const width = columns.filter((id) => catalogue.has(id)).reduce((n, id) => n + widthOf(id), 0)

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title={view?.name ?? 'Programs'}
          subtitle={`${data.length} of ${total.data?.length ?? '…'} programs${view ? '' : ' · all'}`}
        />
        <div className="relative">
          <IconButton label="Choose columns" onClick={() => setColumnsOpen(!columnsOpen)}>
            <IconColumns size={17} />
          </IconButton>
          {columnsOpen && (
            <ColumnPicker
              catalogue={catalogue}
              columns={columns}
              onChange={setColumns}
              onReset={() => setColumns(defaultColumns(fields))}
              onClose={() => setColumnsOpen(false)}
            />
          )}
        </div>
        <span className="mx-1 h-[18px] w-px bg-line-strong" />
        <label className="flex h-[26px] w-52 items-center gap-1.5 rounded-[7px] bg-track px-2 text-ink-3">
          <IconSearch size={14} />
          <input
            type="search"
            placeholder="Search"
            aria-label="Search programs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="selectable min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none"
          />
        </label>
        <IconButton label="Import spreadsheet…" onClick={() => void startImport()}>
          <IconImport size={17} />
        </IconButton>
        <IconButton label="Export table…" onClick={() => setSheet({ kind: 'export' })}>
          <IconExport size={17} />
        </IconButton>
        <Button variant="primary" className="ml-1.5" onClick={() => setSheet({ kind: 'new' })}>
          <IconPlus size={12} /> New Program
        </Button>
      </Toolbar>

      <div className="flex h-[34px] shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-4 text-xs">
        <FilterChips filter={filter} fields={fields} onChange={setFilter} />
        <div className="relative">
          <button
            type="button"
            onClick={() => setFilterOpen(!filterOpen)}
            className="h-[22px] rounded-full border border-dashed border-line-strong px-2 whitespace-nowrap text-ink-2 hover:bg-fill"
          >
            + Filter
          </button>
          {filterOpen && (
            <AddFilter
              fields={fields}
              onAdd={(f) => {
                setFilter(f(filter))
                setFilterOpen(false)
              }}
              onClose={() => setFilterOpen(false)}
            />
          )}
        </div>
        <span className="flex-1" />
        {notice && <span className="truncate text-ink-2">{notice}</span>}
        <ErrorText>{saveError}</ErrorText>
        {view && viewChanged && (
          <Button size="sm" onClick={() => void updateView()}>
            Update “{view.name}”
          </Button>
        )}
        <Button size="sm" onClick={() => setSheet({ kind: 'saveView' })}>
          Save as View…
        </Button>
        {view && (
          <Button size="sm" variant="danger" onClick={() => setSheet({ kind: 'deleteView' })}>
            Delete View
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {programs.error && <p className="m-4 text-danger">{programs.error}</p>}
        {total.data?.length === 0 ? (
          <Empty title="No programs yet">
            Add the first program you’re considering, or import a spreadsheet you already keep. You
            can start a program from a template such as “Basic application”.
            <div className="mt-3 flex justify-center gap-2">
              <Button onClick={() => void startImport()}>Import Spreadsheet…</Button>
              <Button variant="primary" onClick={() => setSheet({ kind: 'new' })}>
                New Program
              </Button>
            </div>
          </Empty>
        ) : (
          <table
            className="border-separate border-spacing-0 text-xs"
            style={{ width, minWidth: '100%', tableLayout: 'fixed' }}
          >
            <colgroup>
              {table.getHeaderGroups()[0]?.headers.map((h) => (
                <col key={h.id} style={{ width: widthOf(h.column.id) }} />
              ))}
            </colgroup>
            <thead>
              {table.getHeaderGroups().map((g) => (
                <tr key={g.id}>
                  {g.headers.map((h, i) => {
                    const sorted = h.column.getIsSorted()
                    const custom = catalogue.get(h.column.id)?.custom
                    return (
                      <th
                        key={h.id}
                        scope="col"
                        aria-sort={
                          sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined
                        }
                        className={cx(
                          'sticky top-0 z-[1] h-6 border-b border-line p-0 text-left text-[11px] font-semibold',
                          i > 0 && 'border-l border-l-line',
                          custom ? 'bg-accent-soft text-accent-ink' : 'bg-surface-2 text-ink-2',
                          sorted && 'bg-track text-ink',
                        )}
                      >
                        <button
                          type="button"
                          onClick={h.column.getToggleSortingHandler()}
                          className={cx(
                            'flex h-6 w-full items-center gap-1 truncate text-left',
                            i === 0 ? 'pr-2.5 pl-4' : 'px-2.5',
                          )}
                        >
                          <table.FlexRender header={h} />
                          {sorted && <span aria-hidden="true">{sorted === 'asc' ? '▲' : '▼'}</span>}
                        </button>
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {page.rows.map((r, n) => (
                <tr
                  key={r.id}
                  onClick={() => nav.go({ name: 'program', id: r.original.id })}
                  className={cx(
                    'h-7 cursor-default hover:bg-accent-tint',
                    n % 2 === 1 && 'bg-surface-2',
                  )}
                >
                  {r.getAllCells().map((c, i) => (
                    <td key={c.id} className={cx('truncate', i === 0 ? 'pr-2.5 pl-4' : 'px-2.5')}>
                      <table.FlexRender cell={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {total.data && total.data.length > 0 && rows.length === 0 && !programs.loading && (
          <Empty title="No programs match">Change the search or remove a filter.</Empty>
        )}
      </div>
      <Pager {...page.pager} className="border-t border-line bg-surface-2" />

      <div className="flex h-6 shrink-0 items-center gap-3 border-t border-line bg-toolbar px-4 text-[11px] text-ink-3">
        <span>
          {data.length} of {total.data?.length ?? '…'} programs
        </span>
        <span className="flex-1" />
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-accent-soft shadow-[inset_0_0_0_1px_#c7d4f6]" />{' '}
          Custom field columns
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-[#c98a2b]" /> Not verified
        </span>
      </div>

      {sheet?.kind === 'new' && (
        <NewProgramSheet
          onClose={() => setSheet(null)}
          onCreated={(programId, name, templateIds) => {
            if (templateIds.length) setSheet({ kind: 'apply', programId, name, templateIds })
            else {
              setSheet(null)
              nav.go({ name: 'program', id: programId, tab: 'overview' })
            }
          }}
        />
      )}
      {sheet?.kind === 'apply' && (
        <ApplyTemplatesSheet
          programId={sheet.programId}
          programName={sheet.name}
          initial={sheet.templateIds}
          onClose={() => {
            setSheet(null)
            nav.go({ name: 'program', id: sheet.programId, tab: 'requirements' })
          }}
        />
      )}
      {sheet?.kind === 'import' && (
        <ImportSheet
          file={sheet.file}
          onClose={() => setSheet(null)}
          onImported={(r) => {
            setSheet(null)
            setNotice(
              `Imported ${r.created} program${r.created === 1 ? '' : 's'} from ${sheet.file.fileName}`,
            )
          }}
        />
      )}
      {sheet?.kind === 'export' && (
        <ExportSheet
          name={view?.name ?? 'Programs'}
          count={data.length}
          source={{ filter: query, columns, sort: sorting }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'saveView' && (
        <SaveViewSheet
          onClose={() => setSheet(null)}
          onSave={async (name) => {
            const v = await mutate('views:create', { name, filter, columns, sort: sorting })
            setSheet(null)
            nav.go({ name: 'programs', viewId: v.id })
          }}
        />
      )}
      {sheet?.kind === 'deleteView' && view && (
        <ConfirmSheet
          open
          title={`Delete the view “${view.name}”?`}
          message="Only the saved view is removed. No programs change."
          confirmLabel="Delete View"
          onClose={() => setSheet(null)}
          onConfirm={() => {
            void mutate('views:delete', { id: view.id }).then(() => nav.go({ name: 'programs' }))
          }}
        />
      )}
    </div>
  )
}

function SaveViewSheet({
  onClose,
  onSave,
}: {
  onClose: () => void
  onSave: (name: string) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <Sheet
      open
      onClose={onClose}
      width={420}
      title="Save as View"
      subtitle="Keeps the current filters, columns and sort order."
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            onClick={() => void onSave(name).catch((e: unknown) => setError(errorMessage(e)))}
          >
            Save View
          </Button>
        </>
      }
    >
      <div className="rounded-lg border border-line">
        <FormRow label="Name" htmlFor="view-name">
          <TextInput
            id="view-name"
            autoFocus
            placeholder="e.g. No GRE"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </FormRow>
      </div>
    </Sheet>
  )
}

/**
 * Closes a popover on outside click or Escape. Rendered into `body` with fixed
 * positioning under its anchor (the parent element) so scrolling or
 * overflow-clipped bars such as the filter bar can't clip it.
 */
function Popover({
  onClose,
  children,
  align = 'left',
}: {
  onClose: () => void
  children: ReactNode
  align?: 'left' | 'right'
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.parentElement?.getBoundingClientRect()
      if (!r) return
      setPos(
        align === 'right'
          ? { top: r.bottom + 6, right: document.documentElement.clientWidth - r.right }
          : { top: r.bottom + 6, left: r.left },
      )
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [align])
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anchor.current?.parentElement?.contains(t)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [onClose])
  return (
    <span ref={anchor} hidden>
      {pos &&
        createPortal(
          <div
            ref={ref}
            style={pos}
            className="no-drag fixed z-50 rounded-lg border border-line-strong bg-surface p-2 text-[13px] shadow-[0_10px_30px_rgba(0,0,0,.18)]"
          >
            {children}
          </div>,
          document.body,
        )}
    </span>
  )
}

function ColumnPicker({
  catalogue,
  columns,
  onChange,
  onReset,
  onClose,
}: {
  catalogue: Map<string, ColumnSpec>
  columns: string[]
  onChange: (c: string[]) => void
  onReset: () => void
  onClose: () => void
}) {
  const all = [...catalogue.values()]
  const toggle = (id: string, on: boolean) =>
    onChange(
      on
        ? [
            ...columns.filter((c) => c !== 'checks'),
            id,
            ...(columns.includes('checks') && id !== 'checks' ? ['checks'] : []),
          ]
        : columns.filter((c) => c !== id),
    )
  return (
    <Popover onClose={onClose} align="right">
      <div className="flex max-h-[420px] w-60 flex-col gap-0.5 overflow-auto">
        <span className="px-1 pb-1 text-[11px] font-semibold text-ink-3">Program</span>
        {all
          .filter((c) => !c.custom)
          .map((c) => (
            <label key={c.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-fill">
              <input
                type="checkbox"
                className="accent-accent"
                checked={columns.includes(c.id)}
                onChange={(e) => toggle(c.id, e.target.checked)}
              />
              {c.label}
            </label>
          ))}
        <span className="px-1 pt-2 pb-1 text-[11px] font-semibold text-ink-3">Custom fields</span>
        {all.filter((c) => c.custom).length === 0 && (
          <span className="px-1 text-xs text-ink-3">No fields defined yet</span>
        )}
        {all
          .filter((c) => c.custom)
          .map((c) => (
            <label key={c.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-fill">
              <input
                type="checkbox"
                className="accent-accent"
                checked={columns.includes(c.id)}
                onChange={(e) => toggle(c.id, e.target.checked)}
              />
              {c.label}
            </label>
          ))}
        <div className="mt-1 border-t border-line-soft pt-1.5">
          <Button size="sm" onClick={onReset}>
            Reset to Defaults
          </Button>
        </div>
      </div>
    </Popover>
  )
}

const OP_LABELS: Record<FieldFilter['op'], string> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  empty: 'is empty',
  not_empty: 'is set',
  gt: 'more than',
  lt: 'less than',
}

function opsFor(def: FieldDefinition): FieldFilter['op'][] {
  switch (def.type) {
    case 'number':
    case 'count':
      return ['eq', 'neq', 'gt', 'lt', 'empty', 'not_empty']
    case 'select':
    case 'multi_select':
    case 'policy':
    case 'boolean':
      return ['eq', 'neq', 'empty', 'not_empty']
    case 'text':
    case 'long_text':
    case 'url':
      return ['contains', 'eq', 'neq', 'empty', 'not_empty']
    default:
      return ['contains', 'empty', 'not_empty']
  }
}

type BuiltInFilter = 'stage' | 'degreeLevel' | 'programType' | 'country'
const BUILT_IN_FILTERS: { id: BuiltInFilter; label: string }[] = [
  { id: 'stage', label: 'Stage' },
  { id: 'degreeLevel', label: 'Degree level' },
  { id: 'programType', label: 'Program type' },
  { id: 'country', label: 'Country' },
]

function AddFilter({
  fields,
  onAdd,
  onClose,
}: {
  fields: FieldDefinition[]
  onAdd: (update: (f: ProgramFilter) => ProgramFilter) => void
  onClose: () => void
}) {
  const suggestions = useQuery('programs:suggestions')
  const [target, setTarget] = useState<string>('stage')
  const [op, setOp] = useState<FieldFilter['op']>('eq')
  const [value, setValue] = useState('')
  const def = target.startsWith('field:')
    ? fields.find((f) => `field:${f.key}` === target)
    : undefined
  const builtIn = BUILT_IN_FILTERS.find((b) => b.id === target)
  const ops = def ? opsFor(def) : (['eq'] as FieldFilter['op'][])
  const needsValue = !['empty', 'not_empty'].includes(op)

  const choices: { value: string; label: string }[] | null = builtIn
    ? builtIn.id === 'stage'
      ? STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] }))
      : builtIn.id === 'degreeLevel'
        ? DEGREE_LEVELS.map((s) => ({ value: s, label: LEVEL_LABELS[s] }))
        : builtIn.id === 'programType'
          ? PROGRAM_TYPES.map((s) => ({ value: s, label: TYPE_LABELS[s] }))
          : (suggestions.data?.country ?? []).map((c) => ({ value: c, label: c }))
    : def?.type === 'select' || def?.type === 'multi_select'
      ? (def.options ?? [])
      : def?.type === 'policy'
        ? POLICY_VALUES.map((p) => ({ value: p, label: POLICY_LABELS[p] }))
        : def?.type === 'boolean'
          ? [
              { value: 'true', label: 'Yes' },
              { value: 'false', label: 'No' },
            ]
          : null

  function add() {
    if (builtIn) {
      const id = builtIn.id
      onAdd((f) => {
        const current = (f[id] as string[] | undefined) ?? []
        return { ...f, [id]: current.includes(value) ? current : [...current, value] }
      })
      return
    }
    if (!def) return
    const typed: string | number | boolean | undefined = !needsValue
      ? undefined
      : def.type === 'boolean'
        ? value === 'true'
        : def.type === 'number' || def.type === 'count'
          ? Number(value)
          : value
    onAdd((f) => ({
      ...f,
      fields: [
        ...(f.fields ?? []),
        { key: def.key, op, ...(typed !== undefined ? { value: typed } : {}) },
      ],
    }))
  }

  return (
    <Popover onClose={onClose}>
      <div className="flex w-72 flex-col gap-2">
        <Select
          aria-label="Filter on"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value)
            const d = fields.find((f) => `field:${f.key}` === e.target.value)
            setOp(d ? opsFor(d)[0]! : 'eq')
            setValue('')
          }}
        >
          <optgroup label="Program">
            {BUILT_IN_FILTERS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </optgroup>
          {fields.length > 0 && (
            <optgroup label="Custom fields">
              {fields
                .filter((f) => f.scope === 'global')
                .map((f) => (
                  <option key={f.id} value={`field:${f.key}`}>
                    {f.label}
                  </option>
                ))}
            </optgroup>
          )}
        </Select>
        <div className="flex gap-2">
          <Select
            aria-label="Condition"
            value={op}
            onChange={(e) => setOp(e.target.value as FieldFilter['op'])}
            className="w-28"
            disabled={!def}
          >
            {ops.map((o) => (
              <option key={o} value={o}>
                {OP_LABELS[o]}
              </option>
            ))}
          </Select>
          {needsValue &&
            (choices ? (
              <Select aria-label="Value" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">Choose…</option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            ) : (
              <TextInput
                aria-label="Value"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" disabled={needsValue && value === ''} onClick={add}>
            Add Filter
          </Button>
        </div>
      </div>
    </Popover>
  )
}

function Chip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-accent-tint pr-1 pl-2 whitespace-nowrap text-accent-ink">
      {children}
      <button
        type="button"
        aria-label="Remove filter"
        onClick={onRemove}
        className="inline-flex size-4 items-center justify-center rounded-full bg-accent-line"
      >
        <IconX size={8} />
      </button>
    </span>
  )
}

function FilterChips({
  filter,
  fields,
  onChange,
}: {
  filter: ProgramFilter
  fields: FieldDefinition[]
  onChange: (f: ProgramFilter) => void
}) {
  const label = (id: BuiltInFilter, v: string) =>
    id === 'stage'
      ? STAGE_LABELS[v as keyof typeof STAGE_LABELS]
      : id === 'degreeLevel'
        ? LEVEL_LABELS[v as keyof typeof LEVEL_LABELS]
        : id === 'programType'
          ? TYPE_LABELS[v as keyof typeof TYPE_LABELS]
          : v
  const chips: ReactNode[] = []
  for (const b of BUILT_IN_FILTERS) {
    const values = (filter[b.id] as string[] | undefined) ?? []
    if (values.length === 0) continue
    chips.push(
      <Chip key={b.id} onRemove={() => onChange({ ...filter, [b.id]: undefined })}>
        {b.label} <span className="text-accent-ink">is</span>{' '}
        {values.map((v) => label(b.id, v)).join(' or ')}
      </Chip>,
    )
  }
  ;(filter.fields ?? []).forEach((f, i) => {
    const def = fields.find((d) => d.key === f.key)
    const shown =
      f.value === undefined
        ? ''
        : def
          ? formatFieldValue(def, def.type === 'multi_select' ? [f.value] : f.value) ||
            String(f.value)
          : String(f.value)
    chips.push(
      <Chip
        key={`f${i}`}
        onRemove={() => onChange({ ...filter, fields: filter.fields!.filter((_, j) => j !== i) })}
      >
        {def?.label ?? f.key} <span className="text-accent-ink">{OP_LABELS[f.op]}</span> {shown}
      </Chip>,
    )
  })
  if (chips.length === 0) return <span className="text-ink-3">No filters</span>
  return <>{chips}</>
}
