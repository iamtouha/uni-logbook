import { useState } from 'react'
import { FIELD_TYPE_LABELS, type FieldDefinition } from '@uni/core/shared'
import { FieldSheet } from '../fields/FieldSheet.tsx'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { useNav, type LibraryTab } from '../lib/nav.tsx'
import {
  Badge,
  Button,
  ConfirmSheet,
  Empty,
  ErrorText,
  FormRow,
  Segmented,
  Sheet,
  Tag,
  TextInput,
  Toolbar,
  ToolbarTitle,
  cx,
} from '../ui/controls.tsx'
import { IconImport, IconPlus } from '../ui/icons.tsx'
import { TemplateEditor } from './TemplateEditor.tsx'

export function LibraryScreen({
  tab = 'templates',
  templateId,
}: {
  tab?: LibraryTab
  templateId?: string
}) {
  const nav = useNav()
  const [creating, setCreating] = useState<null | 'template' | 'field'>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function importFile() {
    setError(null)
    setMessage(null)
    try {
      const r = await mutate('templates:import')
      if (!r) return
      setMessage(
        `Imported “${r.template.name}”: ${r.createdFields.length} new field(s), ${r.reusedFields.length} existing field(s) reused.`,
      )
      nav.go({ name: 'library', tab: 'templates', templateId: r.template.id })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-white">
      <Toolbar>
        <ToolbarTitle
          title="Fields & Templates"
          subtitle="Requirements you define, and setups you reuse"
        />
        <Segmented
          label="Library"
          value={tab}
          onChange={(t) => nav.go({ name: 'library', tab: t })}
          options={[
            { value: 'templates', label: 'Templates' },
            { value: 'fields', label: 'Fields' },
          ]}
        />
        <span className="flex-1" />
        <Button onClick={() => void importFile()}>
          <IconImport size={13} /> Import…
        </Button>
        <Button
          variant="primary"
          onClick={() => setCreating(tab === 'fields' ? 'field' : 'template')}
        >
          <IconPlus size={12} /> {tab === 'fields' ? 'New Field' : 'New Template'}
        </Button>
      </Toolbar>
      {(message || error) && (
        <div className="flex items-center gap-2 border-b border-[#e5e5ea] bg-[#fafafb] px-4 py-1.5 text-xs">
          <span className="flex-1 text-ink-2">{message}</span>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {tab === 'templates' ? <Templates selectedId={templateId} /> : <Fields />}
      {creating === 'template' && (
        <NewTemplateSheet
          onClose={() => setCreating(null)}
          onCreated={(id) => {
            setCreating(null)
            nav.go({ name: 'library', tab: 'templates', templateId: id })
          }}
        />
      )}
      {creating === 'field' && <FieldSheet open onClose={() => setCreating(null)} />}
    </div>
  )
}

function Templates({ selectedId }: { selectedId?: string }) {
  const nav = useNav()
  const list = useQuery('templates:list')
  const fields = useQuery('fields:list', { includeOneOff: true })
  const id = selectedId ?? list.data?.[0]?.id
  const detail = useQuery(
    'templates:get',
    { id: id ?? '00000000-0000-4000-8000-000000000000' },
    !!id,
  )

  return (
    <div className="flex min-h-0 flex-1">
      <div
        role="listbox"
        aria-label="Templates"
        className="w-[250px] shrink-0 overflow-auto border-r border-[#e5e5ea] p-2"
      >
        {list.data?.length === 0 && <p className="p-2 text-ink-3">No templates yet.</p>}
        {list.data?.map((t) => (
          <button
            key={t.id}
            type="button"
            role="option"
            aria-selected={t.id === id}
            onClick={() => nav.go({ name: 'library', tab: 'templates', templateId: t.id })}
            className={cx(
              'flex w-full flex-col gap-px rounded-md px-2 py-1.5 text-left',
              t.id === id ? 'bg-accent text-white' : 'hover:bg-black/[.04]',
            )}
          >
            <span className="flex justify-between gap-2">
              <span className="truncate font-medium">{t.name}</span>
              <span className={cx('text-[11px]', t.id === id ? 'text-white/85' : 'text-ink-3')}>
                v{t.version}
              </span>
            </span>
            <span className={cx('text-xs', t.id === id ? 'text-[#dce4fa]' : 'text-ink-3')}>
              {t.fieldCount} field{t.fieldCount === 1 ? '' : 's'} · used by {t.usedBy}
              {t.behind > 0 && ` · ${t.behind} behind`}
            </span>
          </button>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-auto bg-[#f2f2f5]">
        {!id && list.data && (
          <Empty title="No templates">
            Make one with “New Template”, or open a program and choose “Save as Template”.
          </Empty>
        )}
        {detail.data && fields.data && detail.data.id === id && (
          <TemplateEditor
            key={`${detail.data.id}:${detail.data.updatedAt}`}
            template={detail.data}
            fields={fields.data}
          />
        )}
      </div>
    </div>
  )
}

function NewTemplateSheet({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  async function create() {
    try {
      const t = await mutate('templates:create', { name, items: { fields: [] } })
      onCreated(t.id)
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      width={420}
      title="New Template"
      subtitle="Start empty, then add fields, checklist items and dates."
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => void create()}>
            Create Template
          </Button>
        </>
      }
    >
      <div className="rounded-lg border border-[#e0e0e4]">
        <FormRow label="Name" htmlFor="nt-name">
          <TextInput
            id="nt-name"
            autoFocus
            placeholder="e.g. PhD"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </FormRow>
      </div>
    </Sheet>
  )
}

function Fields() {
  const fields = useQuery('fields:list', { includeOneOff: true })
  const usage = useQuery('fields:usage')
  const programs = useQuery('programs:list', {})
  const [editing, setEditing] = useState<FieldDefinition | null>(null)
  const [deleting, setDeleting] = useState<FieldDefinition | null>(null)
  const programName = (scope: string) => {
    const p = programs.data?.find((x) => `program:${x.id}` === scope)
    return p ? `${p.university} only` : 'One program'
  }
  const cols = 'grid grid-cols-[minmax(160px,1.2fr)_150px_120px_110px_minmax(120px,1fr)_120px_70px]'

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {fields.data?.length === 0 ? (
        <Empty title="No fields yet">
          Fields are the requirements you track, such as GRE policy, letters or an English test.
        </Empty>
      ) : (
        <div className="text-xs">
          <div
            className={`${cols} sticky top-0 h-6 items-center border-b border-[#dcdce0] bg-[#f7f7f8] px-4 text-[11px] font-semibold text-ink-2`}
          >
            <span>Label</span>
            <span>Key</span>
            <span>Type</span>
            <span>Group</span>
            <span>Scope</span>
            <span>Shown</span>
            <span className="text-right">Used by</span>
          </div>
          {fields.data?.map((f, i) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setEditing(f)}
              className={cx(
                `${cols} min-h-7 w-full items-center px-4 text-left hover:bg-[#e8eefc]`,
                i % 2 === 1 && 'bg-[#f7f7f9]',
              )}
            >
              <span className="truncate text-[13px] font-medium">{f.label}</span>
              <span className="truncate font-mono text-ink-2">{f.key}</span>
              <span>{FIELD_TYPE_LABELS[f.type]}</span>
              <span className="truncate text-ink-2">{f.group}</span>
              <span className="truncate">
                {f.scope === 'global' ? (
                  'All programs'
                ) : (
                  <Badge tone="gray">{programName(f.scope)}</Badge>
                )}
              </span>
              <span className="flex gap-1">
                {f.showInTable && <Badge tone="gray">Column</Badge>}
                {f.showAsTag && <Tag>{f.key}:…</Tag>}
              </span>
              <span className="text-right">{usage.data?.[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
      )}
      {editing && (
        <FieldSheet
          key={editing.id}
          open
          field={editing}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setDeleting(editing)
            setEditing(null)
          }}
        />
      )}
      {deleting && (
        <ConfirmSheet
          open
          title={`Delete the field “${deleting.label}”?`}
          message={`Its values disappear from ${usage.data?.[deleting.id] ?? 0} program(s). Templates that list it will show it as missing. It stays in the change history.`}
          confirmLabel="Delete Field"
          onClose={() => setDeleting(null)}
          onConfirm={() =>
            void mutate('fields:delete', { id: deleting.id }).then(() => setDeleting(null))
          }
        />
      )}
    </div>
  )
}
