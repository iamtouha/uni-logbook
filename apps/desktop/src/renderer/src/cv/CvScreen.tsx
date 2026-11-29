// CV: the master editor. Sections in a source list (drag to reorder), the
// selected section's entries in the middle, the printed page on the right.
// Program CVs are tailored from a master in each program's CV tab.
import { useState, type ReactNode } from 'react'
import {
  CV_DESIGNS,
  CV_LAYOUTS,
  CV_SECTION_KINDS,
  type CvDetail,
  type CvEntry,
  type CvLayout,
  type CvModel,
  type CvSection,
  type CvSectionKind,
  type PaperSize,
} from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { useNav } from '../lib/nav.tsx'
import {
  Button,
  Checkbox,
  ConfirmSheet,
  cx,
  Empty,
  ErrorText,
  FormRow,
  IconButton,
  Select,
  Sheet,
  TextInput,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'
import { DraftInput, DraftTextArea, useDragList } from '../ui/edit.tsx'
import { IconBrush, IconGrip, IconPlus, IconTrash } from '../ui/icons.tsx'
import { Markdown, MarkdownHint } from '../ui/Markdown.tsx'
import { CvPreview } from './CvPreview.tsx'
import { StyleInspector } from './StyleInspector.tsx'

export const SECTION_KIND_LABELS: Record<CvSectionKind, string> = {
  entries: 'Entries',
  text: 'Text (Markdown)',
  profile_degrees: 'Profile · degrees',
  profile_tests: 'Profile · test scores',
}

const HEADER = 'header'
const STYLE_OPEN_KEY = 'cv.styleOpen'

function useStyleOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(() => localStorage.getItem(STYLE_OPEN_KEY) !== '0')
  return [
    open,
    () =>
      setOpen((o) => {
        localStorage.setItem(STYLE_OPEN_KEY, o ? '0' : '1')
        return !o
      }),
  ]
}

export function CvScreen({ id }: { id?: string }) {
  const nav = useNav()
  const list = useQuery('cv:list')
  const masters = (list.data ?? []).filter((c) => !c.baseId)
  const currentId = id && masters.some((m) => m.id === id) ? id : masters[0]?.id
  const detail = useQuery('cv:get', { id: currentId ?? '' }, !!currentId)
  const model = useQuery('cv:resolve', { id: currentId ?? '' }, !!currentId)
  const [sheet, setSheet] = useState<null | 'new' | 'duplicate' | 'delete' | 'section'>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string>(HEADER)
  const [styleOpen, toggleStyle] = useStyleOpen()

  if (list.data && masters.length === 0) {
    return (
      <div className="flex min-w-0 flex-1 flex-col bg-surface">
        <Toolbar>
          <ToolbarTitle title="CV" />
        </Toolbar>
        <Empty title="No CV yet">
          <p className="m-0">
            Keep one master CV here, then tailor it for each program from the program’s CV tab.
          </p>
          <Button variant="primary" className="mt-3" onClick={() => setSheet('new')}>
            New CV…
          </Button>
        </Empty>
        {sheet === 'new' && (
          <NameSheet
            title="New CV"
            starter
            onClose={() => setSheet(null)}
            onSave={async (name, starter) => {
              const c = await mutate('cv:create', { name, starter })
              nav.go({ name: 'cv', id: c.id })
            }}
          />
        )}
      </div>
    )
  }

  const d = detail.data
  const cv = d?.cv
  const run = (p: Promise<unknown>) =>
    void p.then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  const section = d?.sections.find((s) => s.id === selected)

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="CV"
          subtitle={
            d
              ? `Master · ${d.variants.length ? `used by ${d.variants.length} program ${d.variants.length === 1 ? 'CV' : 'CVs'}` : 'no program CVs yet'}`
              : undefined
          }
        />
        <label className="no-drag flex items-center gap-1.5 text-xs text-ink-2">
          CV
          <Select
            value={currentId ?? ''}
            onChange={(e) =>
              e.target.value === '+new'
                ? setSheet('new')
                : nav.go({ name: 'cv', id: e.target.value })
            }
            className="h-6 text-xs"
          >
            {masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value="+new">New CV…</option>
          </Select>
        </label>
        {cv && (
          <>
            <label className="no-drag flex items-center gap-1.5 text-xs text-ink-2">
              Design
              <Select
                value={cv.layout}
                onChange={(e) =>
                  run(
                    mutate('cv:update', {
                      id: cv.id,
                      patch: { layout: e.target.value as CvLayout },
                    }),
                  )
                }
                className="h-6 text-xs"
              >
                {CV_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {CV_DESIGNS[l].label}
                  </option>
                ))}
              </Select>
            </label>
            <Select
              aria-label="Paper size"
              value={cv.paper}
              onChange={(e) =>
                run(
                  mutate('cv:update', { id: cv.id, patch: { paper: e.target.value as PaperSize } }),
                )
              }
              className="h-6 text-xs"
            >
              <option value="a4">A4</option>
              <option value="letter">US Letter</option>
            </Select>
            <IconButton
              label={styleOpen ? 'Hide style' : 'Show style'}
              aria-pressed={styleOpen}
              onClick={toggleStyle}
              className={cx(styleOpen && 'bg-fill text-ink')}
            >
              <IconBrush size={15} />
            </IconButton>
            <Button onClick={() => setSheet('duplicate')}>Duplicate…</Button>
            <IconButton label="Delete CV" onClick={() => setSheet('delete')}>
              <IconTrash size={15} />
            </IconButton>
            <Button variant="primary" onClick={() => run(call('cv:exportPdf', { id: cv.id }))}>
              Export PDF…
            </Button>
          </>
        )}
      </Toolbar>
      {error && (
        <div className="border-b border-danger-line bg-danger-soft px-4 py-1.5">
          <ErrorText>{error}</ErrorText>
        </div>
      )}

      {d && cv ? (
        <div className="flex min-h-0 flex-1">
          <SectionList
            detail={d}
            selected={selected}
            onSelect={setSelected}
            onAdd={() => setSheet('section')}
          />
          <main className="min-w-0 flex-1 overflow-auto">
            {section ? (
              <SectionEditor
                key={section.id}
                section={section}
                entries={d.entries.filter((e) => e.sectionId === section.id)}
                variants={d.variants.length}
                model={model.data}
                onDeleted={() => setSelected(HEADER)}
              />
            ) : (
              <HeaderEditor detail={d} />
            )}
          </main>
          {styleOpen && <StyleInspector cv={cv} />}
          <CvPreview model={model.data} />
        </div>
      ) : (
        <p className="p-6 text-ink-3">{detail.error ?? list.error ?? 'Loading…'}</p>
      )}

      {sheet === 'new' && (
        <NameSheet
          title="New CV"
          starter
          onClose={() => setSheet(null)}
          onSave={async (name, starter) => {
            const c = await mutate('cv:create', { name, starter })
            nav.go({ name: 'cv', id: c.id })
          }}
        />
      )}
      {sheet === 'duplicate' && cv && (
        <NameSheet
          title={`Duplicate “${cv.name}”`}
          initial={`${cv.name} copy`}
          onClose={() => setSheet(null)}
          onSave={async (name) => {
            const c = await mutate('cv:duplicate', { id: cv.id, name })
            nav.go({ name: 'cv', id: c.id })
          }}
        />
      )}
      {sheet === 'section' && cv && (
        <NewSectionSheet
          cvId={cv.id}
          onClose={() => setSheet(null)}
          onCreated={(s) => setSelected(s.id)}
        />
      )}
      {sheet === 'delete' && cv && (
        <ConfirmSheet
          open
          title={`Delete “${cv.name}”?`}
          message={
            d?.variants.length
              ? `Its ${d.variants.length} program ${d.variants.length === 1 ? 'CV goes' : 'CVs go'} with it. You can restore them from Recently Deleted.`
              : 'You can restore it from Recently Deleted.'
          }
          confirmLabel="Delete CV"
          onClose={() => setSheet(null)}
          onConfirm={() =>
            void mutate('cv:delete', { id: cv.id }).then(() => {
              setSheet(null)
              nav.go({ name: 'cv' })
            })
          }
        />
      )}
    </div>
  )
}

function SectionList({
  detail,
  selected,
  onSelect,
  onAdd,
}: {
  detail: CvDetail
  selected: string
  onSelect: (id: string) => void
  onAdd: () => void
}) {
  const nav = useNav()
  const ids = detail.sections.map((s) => s.id)
  const drag = useDragList(
    ids,
    (next) => void mutate('cv:sectionReorder', { cvId: detail.cv.id, ids: next }),
  )
  const row = (active: boolean) =>
    cx(
      'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[13px]',
      active ? 'bg-accent font-medium text-white' : 'text-ink hover:bg-fill',
    )
  return (
    <nav
      aria-label="CV sections"
      className="flex w-[232px] shrink-0 flex-col gap-px overflow-auto border-r border-line bg-surface-2 px-2 py-2.5"
    >
      <span className="px-2 pb-1 text-[11px] font-semibold text-ink-3">Header</span>
      <button type="button" className={row(selected === HEADER)} onClick={() => onSelect(HEADER)}>
        Name, Contact &amp; Summary
      </button>
      <span className="px-2 pt-3 pb-1 text-[11px] font-semibold text-ink-3">
        Sections · drag to reorder
      </span>
      {detail.sections.map((s) => {
        const active = selected === s.id
        const count = detail.entries.filter((e) => e.sectionId === s.id).length
        return (
          <button
            key={s.id}
            type="button"
            {...drag.item(s.id)}
            onClick={() => onSelect(s.id)}
            className={cx(
              row(active),
              'pl-1',
              drag.over === s.id && !active && 'ring-2 ring-accent-line',
            )}
          >
            <IconGrip size={12} className={active ? 'text-white/70' : 'text-ink-3'} />
            <span className="flex-1 truncate">{s.title}</span>
            {s.kind.startsWith('profile_') && (
              <span
                className={cx(
                  'rounded px-1 text-[10px] font-semibold',
                  active ? 'bg-white/20 text-white' : 'bg-success-soft text-success',
                )}
              >
                Profile
              </span>
            )}
            {s.kind === 'entries' && (
              <span className={cx('text-xs', active ? 'text-white' : 'text-ink-3')}>{count}</span>
            )}
          </button>
        )
      })}
      <button
        type="button"
        onClick={onAdd}
        className="mt-1.5 flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-accent hover:bg-fill"
      >
        <IconPlus size={14} /> Add Section…
      </button>
      {detail.variants.length > 0 && (
        <>
          <span className="px-2 pt-4 pb-1 text-[11px] font-semibold text-ink-3">Program CVs</span>
          {detail.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              className={row(false)}
              onClick={() => v.programId && nav.go({ name: 'program', id: v.programId, tab: 'cv' })}
            >
              <span className="truncate">
                {v.program ? `${v.program.university} · ${v.program.programName}` : v.name}
              </span>
            </button>
          ))}
        </>
      )}
      <span className="flex-1" />
      <p className="m-0 px-2 pt-3 text-[11px] text-ink-3">
        Profile sections fill in from your profile (degrees, test scores) on the Database screen.
      </p>
    </nav>
  )
}

function HeaderEditor({ detail }: { detail: CvDetail }) {
  const cv = detail.cv
  const h = cv.header
  const saveHeader = (patch: Partial<typeof h>) =>
    mutate('cv:update', { id: cv.id, patch: { header: { ...h, ...patch } } })
  const links = h.links ?? []
  const [newLink, setNewLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  const field = (label: string, key: 'fullName' | 'headline' | 'email' | 'phone' | 'location') => (
    <FormRow label={label} htmlFor={`cv-${key}`}>
      <DraftInput
        id={`cv-${key}`}
        value={h[key]}
        onSave={(v) => saveHeader({ [key]: v || null })}
      />
    </FormRow>
  )
  return (
    <div className="flex max-w-[640px] flex-col gap-4 px-5 py-4">
      <FormRow label="CV name" htmlFor="cv-name">
        <DraftInput
          id="cv-name"
          value={cv.name}
          onSave={(name) => mutate('cv:update', { id: cv.id, patch: { name } })}
        />
      </FormRow>
      <div className="rounded-lg border border-line">
        {field('Full name', 'fullName')}
        {field('Headline', 'headline')}
        {field('Email', 'email')}
        {field('Phone', 'phone')}
        {field('Location', 'location')}
        <FormRow label="Links" hint="Shown in the contact line, e.g. a homepage or Google Scholar.">
          <span className="flex flex-wrap gap-1.5">
            {links.map((l, i) => (
              <span
                key={`${l.url}-${i}`}
                className="inline-flex h-[22px] items-center gap-1 rounded-[5px] border border-line px-2 text-xs"
              >
                {l.label || l.url}
                <button
                  type="button"
                  aria-label={`Remove ${l.url}`}
                  className="text-ink-3 hover:text-ink"
                  onClick={() => void saveHeader({ links: links.filter((_, j) => j !== i) })}
                >
                  ×
                </button>
              </span>
            ))}
          </span>
          <span className="flex gap-1.5">
            <TextInput
              aria-label="New link"
              placeholder="https://…"
              value={newLink}
              onChange={(e) => setNewLink(e.target.value)}
              className="flex-1"
            />
            <Button
              size="sm"
              disabled={!newLink.trim()}
              onClick={() =>
                void saveHeader({ links: [...links, { url: newLink.trim() }] }).then(
                  () => {
                    setNewLink('')
                    setLinkError(null)
                  },
                  (err: unknown) => setLinkError(errorMessage(err)),
                )
              }
            >
              Add Link
            </Button>
          </span>
          <ErrorText>{linkError}</ErrorText>
        </FormRow>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-xs text-ink-3">
          <label htmlFor="cv-summary">Summary</label> · Markdown <MarkdownHint />
        </span>
        <DraftTextArea
          id="cv-summary"
          rows={5}
          className="font-mono text-xs"
          value={cv.summary}
          onSave={(summary) =>
            mutate('cv:update', { id: cv.id, patch: { summary: summary || null } })
          }
        />
      </div>
    </div>
  )
}

function SectionEditor({
  section,
  entries,
  variants,
  model,
  onDeleted,
}: {
  section: CvSection
  entries: CvEntry[]
  variants: number
  model: CvModel | undefined
  onDeleted: () => void
}) {
  const [open, setOpen] = useState<string | null>(entries[0]?.id ?? null)
  const [confirm, setConfirm] = useState(false)
  const drag = useDragList(
    entries.map((e) => e.id),
    (ids) => void mutate('cv:entryReorder', { sectionId: section.id, ids }),
  )
  const resolved = model?.sections.find((s) => s.id === section.id)

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
        <DraftInput
          aria-label="Section title"
          value={section.title}
          onSave={(title) => mutate('cv:sectionUpdate', { id: section.id, patch: { title } })}
          className="h-7 flex-1 border-transparent bg-transparent text-[15px] font-semibold hover:border-line-strong"
        />
        <label className="flex items-center gap-1.5 text-xs text-ink-2">
          Shows as
          <Select
            value={section.kind}
            onChange={(e) =>
              void mutate('cv:sectionUpdate', {
                id: section.id,
                patch: { kind: e.target.value as CvSectionKind },
              })
            }
            className="h-6 text-xs"
          >
            {CV_SECTION_KINDS.map((k) => (
              <option key={k} value={k}>
                {SECTION_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </label>
        <IconButton label="Delete section" onClick={() => setConfirm(true)}>
          <IconTrash size={15} />
        </IconButton>
      </div>

      {(section.kind !== 'text' || model?.layout === 'sidebar') && (
        <div className="flex items-center gap-5 border-b border-line-soft px-5 py-1.5">
          {section.kind !== 'text' && (
            <Checkbox
              label="Number entries"
              checked={section.numbered}
              onChange={(e) =>
                void mutate('cv:sectionUpdate', {
                  id: section.id,
                  patch: { numbered: e.target.checked },
                })
              }
            />
          )}
          {model?.layout === 'sidebar' && (
            <Checkbox
              label="Show in side column"
              checked={section.side}
              onChange={(e) =>
                void mutate('cv:sectionUpdate', {
                  id: section.id,
                  patch: { side: e.target.checked },
                })
              }
            />
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 px-5 pt-2.5 pb-5">
        {section.kind === 'text' && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs text-ink-3">
              <label htmlFor="cv-body">Text</label> · Markdown <MarkdownHint />
            </span>
            <DraftTextArea
              id="cv-body"
              rows={8}
              className="font-mono text-xs"
              value={section.body}
              onSave={(body) =>
                mutate('cv:sectionUpdate', { id: section.id, patch: { body: body || null } })
              }
            />
          </div>
        )}

        {section.kind.startsWith('profile_') && (
          <div className="rounded-lg border border-line bg-surface-2 px-3.5 py-3 text-xs text-ink-2">
            <p className="m-0 mb-2">
              Filled in from your profile. Change the{' '}
              {section.kind === 'profile_degrees' ? 'degrees' : 'test scores'} on the Database
              screen.
            </p>
            {resolved?.entries.length ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {resolved.entries.map((e) => (
                  <li key={e.id}>
                    <strong className="font-semibold text-ink">{e.title}</strong>
                    {e.org ? ` · ${e.org}` : ''} {e.end ? ` · ${e.end}` : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-ink-3">Nothing in your profile yet.</p>
            )}
          </div>
        )}

        {section.kind === 'entries' && (
          <>
            {entries.map((e) => (
              <div
                key={e.id}
                {...drag.item(e.id)}
                className={cx(
                  'rounded-lg border bg-surface',
                  open === e.id ? 'border-accent-line ring-3 ring-accent-soft' : 'border-line',
                  drag.over === e.id && 'border-accent',
                )}
              >
                <button
                  type="button"
                  aria-expanded={open === e.id}
                  onClick={() => setOpen(open === e.id ? null : e.id)}
                  className="flex w-full items-start gap-2 px-2.5 py-2 text-left"
                >
                  <IconGrip size={12} className="mt-1 shrink-0 cursor-grab text-ink-3" />
                  <span className="flex min-w-0 flex-1 flex-col gap-px">
                    <span className="text-[13px] font-semibold">{e.title}</span>
                    <span className="text-xs text-ink-3">{entryMeta(e)}</span>
                    {open !== e.id && e.description?.trim() && (
                      <Markdown text={e.description} className="mt-1 text-xs text-ink-2" />
                    )}
                    {e.tags.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {e.tags.map((t) => (
                          <span key={t} className="rounded bg-fill px-1.5 text-[11px] text-ink-2">
                            {t}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
                {open === e.id && <EntryForm entry={e} />}
              </div>
            ))}
            <span>
              <Button
                onClick={() =>
                  void mutate('cv:entryCreate', { sectionId: section.id, title: 'New entry' }).then(
                    (row) => setOpen(row.id),
                  )
                }
              >
                Add Entry
              </Button>
            </span>
            {variants > 0 && (
              <p className="m-0 text-xs text-ink-3">
                Edits here flow to{' '}
                {variants === 1 ? 'the program CV' : `all ${variants} program CVs`}, except text a
                program CV changed for itself.
              </p>
            )}
          </>
        )}
      </div>

      <ConfirmSheet
        open={confirm}
        title={`Delete “${section.title}”?`}
        message="Its entries go with it. You can restore them from Recently Deleted."
        confirmLabel="Delete Section"
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          void mutate('cv:sectionDelete', { id: section.id }).then(() => {
            setConfirm(false)
            onDeleted()
          })
        }
      />
    </div>
  )
}

export function entryMeta(e: Pick<CvEntry, 'org' | 'location' | 'start' | 'end'>): string {
  return [e.org, e.location, [e.start, e.end].filter((x) => x?.trim()).join(' – ')]
    .filter((x) => x?.trim())
    .join(' · ')
}

function EntryForm({ entry }: { entry: CvEntry }) {
  const save = (patch: {
    title?: string
    org?: string | null
    location?: string | null
    start?: string | null
    end?: string | null
    url?: string | null
    description?: string | null
    tags?: string[]
  }) => mutate('cv:entryUpdate', { id: entry.id, patch })
  const [confirm, setConfirm] = useState(false)
  const small = (label: string, el: ReactNode, span = 2) => (
    <label
      className="flex flex-col gap-0.5 text-[11px] text-ink-3"
      style={{ gridColumn: `span ${span}` }}
    >
      {label}
      {el}
    </label>
  )
  return (
    <div className="flex flex-col gap-2.5 border-t border-line-soft px-3 pt-2 pb-3 pl-[30px]">
      <div className="grid grid-cols-4 gap-2">
        {small('Title', <DraftInput value={entry.title} onSave={(title) => save({ title })} />)}
        {small(
          'Organisation',
          <DraftInput value={entry.org} onSave={(org) => save({ org: org || null })} />,
        )}
        {small(
          'Location',
          <DraftInput
            value={entry.location}
            onSave={(location) => save({ location: location || null })}
          />,
        )}
        {small(
          'Start',
          <DraftInput value={entry.start} onSave={(start) => save({ start: start || null })} />,
          1,
        )}
        {small(
          'End',
          <DraftInput value={entry.end} onSave={(end) => save({ end: end || null })} />,
          1,
        )}
        {small(
          'Link',
          <DraftInput
            value={entry.url}
            placeholder="https://…"
            onSave={(url) => save({ url: url || null })}
          />,
          4,
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
          <label htmlFor={`desc-${entry.id}`}>Description</label> · Markdown <MarkdownHint />
        </span>
        <DraftTextArea
          id={`desc-${entry.id}`}
          rows={Math.max(3, (entry.description ?? '').split('\n').length + 1)}
          className="font-mono text-xs"
          value={entry.description}
          onSave={(description) => save({ description: description || null })}
        />
      </div>
      <label className="flex flex-col gap-0.5 text-[11px] text-ink-3">
        Tags for tailoring (comma separated)
        <DraftInput
          value={entry.tags.join(', ')}
          onSave={(v) =>
            save({
              tags: v
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      <span>
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
          Delete Entry
        </Button>
      </span>
      <ConfirmSheet
        open={confirm}
        title={`Delete “${entry.title}”?`}
        message="You can restore it from Recently Deleted."
        confirmLabel="Delete Entry"
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          void mutate('cv:entryDelete', { id: entry.id }).then(() => setConfirm(false))
        }
      />
    </div>
  )
}

function NameSheet({
  title,
  initial = '',
  starter,
  onClose,
  onSave,
}: {
  title: string
  initial?: string
  starter?: boolean
  onClose: () => void
  onSave: (name: string, starter: boolean) => Promise<void>
}) {
  const [name, setName] = useState(initial)
  const [withStarter, setWithStarter] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const submit = () =>
    void onSave(name.trim(), !!starter && withStarter).then(onClose, (err: unknown) =>
      setError(errorMessage(err)),
    )
  return (
    <Sheet
      open
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 pb-1">
        <TextInput
          aria-label="Name"
          autoFocus
          placeholder="e.g. Academic CV"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && submit()}
        />
        {starter && (
          <Checkbox
            label="Start with Education, Experience and Skills sections"
            checked={withStarter}
            onChange={(e) => setWithStarter(e.target.checked)}
          />
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  )
}

function NewSectionSheet({
  cvId,
  onClose,
  onCreated,
}: {
  cvId: string
  onClose: () => void
  onCreated: (s: CvSection) => void
}) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<CvSectionKind>('entries')
  const [error, setError] = useState<string | null>(null)
  const submit = () =>
    void mutate('cv:sectionCreate', { cvId, title: title.trim(), kind }).then(
      (s) => {
        onCreated(s)
        onClose()
      },
      (err: unknown) => setError(errorMessage(err)),
    )
  return (
    <Sheet
      open
      title="Add Section"
      onClose={onClose}
      width={440}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!title.trim()} onClick={submit}>
            Add Section
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 pb-1">
        <TextInput
          aria-label="Section title"
          autoFocus
          placeholder="e.g. Publications"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <label className="flex items-center gap-2 text-xs text-ink-2">
          Shows as
          <Select value={kind} onChange={(e) => setKind(e.target.value as CvSectionKind)}>
            {CV_SECTION_KINDS.map((k) => (
              <option key={k} value={k}>
                {SECTION_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </label>
        <ErrorText>{error}</ErrorText>
      </div>
    </Sheet>
  )
}
