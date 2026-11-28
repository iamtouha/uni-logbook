import { useState } from 'react'
import {
  DATE_EVENT_KINDS,
  FIELD_TYPE_LABELS,
  type DateEventKind,
  type FieldDefinition,
  type TemplateDetail,
} from '@uni/core/shared'
import { ValueEditor } from '../fields/ValueEditor.tsx'
import { errorMessage, mutate } from '../lib/api.ts'
import { DATE_KIND_LABELS, MONTHS } from '../lib/labels.ts'
import { useNav } from '../lib/nav.tsx'
import { PushSheet } from '../templates/TemplateSheets.tsx'
import {
  Badge,
  Button,
  ConfirmSheet,
  ErrorText,
  FormRow,
  Group,
  IconButton,
  Select,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'
import { IconTrash } from '../ui/icons.tsx'

type DraftField = { key: string; defaultValue?: unknown }
type DraftDate = {
  kind: DateEventKind
  label?: string | null
  month: number
  day: number
  time?: string | null
  timezone: string
}

export function TemplateEditor({
  template,
  fields,
}: {
  template: TemplateDetail
  fields: FieldDefinition[]
}) {
  const nav = useNav()
  const [name, setName] = useState(template.name)
  const [description, setDescription] = useState(template.description ?? '')
  const [items, setItems] = useState<DraftField[]>(template.items.fields)
  const [checklist, setChecklist] = useState(template.items.checklist.map((c) => c.title))
  const [dates, setDates] = useState<DraftDate[]>(template.items.dates)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'push' | 'delete'>(null)

  const byKey = new Map(fields.map((f) => [f.key, f]))
  const globalFields = fields.filter((f) => f.scope === 'global')
  const addable = globalFields.filter((f) => !items.some((i) => i.key === f.key))
  const original = JSON.stringify([
    template.name,
    template.description ?? '',
    template.items.fields,
    template.items.checklist.map((c) => c.title),
    template.items.dates,
  ])
  const dirty = JSON.stringify([name, description, items, checklist, dates]) !== original
  const behind = template.usage.filter((u) => u.behind)

  async function save() {
    setError(null)
    try {
      const saved = await mutate('templates:update', {
        id: template.id,
        patch: {
          name,
          description: description || null,
          items: {
            fields: items.map((i) => (i.defaultValue == null ? { key: i.key } : i)),
            checklist: checklist.filter((t) => t.trim()).map((title) => ({ title })),
            dates: dates.map((d) => ({ ...d, label: d.label || null, time: d.time || null })),
          },
        },
      })
      setNotice(saved.version > template.version ? `Saved as version ${saved.version}.` : 'Saved.')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function exportFile() {
    setError(null)
    try {
      const r = await mutate('templates:export', { id: template.id })
      if (r.saved) setNotice(`Exported to ${r.path}`)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-col gap-5 px-6 py-5">
      <div className="flex items-start gap-3">
        <div className="flex flex-1 flex-col gap-0.5">
          <h2 className="m-0 text-[17px] font-semibold">{template.name}</h2>
          <span className="text-ink-2">
            Version {template.version} · used by {template.usage.length} program
            {template.usage.length === 1 ? '' : 's'}
          </span>
        </div>
        <Button
          onClick={() =>
            void mutate('templates:duplicate', { id: template.id }).then((t) =>
              nav.go({ name: 'library', tab: 'templates', templateId: t.id }),
            )
          }
        >
          Duplicate
        </Button>
        <Button onClick={() => void exportFile()}>Export…</Button>
        <IconButton label="Delete template" onClick={() => setSheet('delete')}>
          <IconTrash size={15} />
        </IconButton>
      </div>

      {behind.length > 0 && !dirty && (
        <div className="flex items-center gap-3 rounded-lg border border-[#d3ddf8] bg-[#f2f5fd] px-3 py-2.5">
          <span className="flex-1">
            {behind.length} program{behind.length === 1 ? '' : 's'} still use
            {behind.length === 1 ? 's' : ''} an older version. Nothing changes until you review the
            differences.
          </span>
          <Button onClick={() => setSheet('push')}>
            Update {behind.length} Program{behind.length === 1 ? '' : 's'}…
          </Button>
        </div>
      )}

      {(dirty || error || notice) && (
        <div className="sticky top-0 z-[2] flex items-center gap-2 rounded-lg border border-[#e0e0e4] bg-white px-3 py-2 shadow-sm">
          <span className="flex-1 text-ink-2">
            {dirty
              ? 'Unsaved changes. Changing fields, checklist or dates creates a new version.'
              : notice}
          </span>
          <ErrorText>{error}</ErrorText>
          {dirty && (
            <Button variant="primary" onClick={() => void save()}>
              Save Template
            </Button>
          )}
        </div>
      )}

      <Group>
        <FormRow label="Name" htmlFor="te-name">
          <TextInput id="te-name" value={name} onChange={(e) => setName(e.target.value)} />
        </FormRow>
        <FormRow label="Description" htmlFor="te-desc">
          <TextArea
            id="te-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </FormRow>
      </Group>

      <Group
        title="Fields"
        actions={
          <Select
            aria-label="Add a field to the template"
            value=""
            onChange={(e) => e.target.value && setItems([...items, { key: e.target.value }])}
            className="h-[22px] w-56 text-xs"
            disabled={addable.length === 0}
          >
            <option value="">{addable.length ? 'Add a field…' : 'All fields included'}</option>
            {addable.map((f) => (
              <option key={f.id} value={f.key}>
                {f.label} · {f.group}
              </option>
            ))}
          </Select>
        }
      >
        {items.length === 0 && <p className="m-0 px-3.5 py-2.5 text-ink-3">No fields yet.</p>}
        {items.map((item, i) => {
          const def = byKey.get(item.key)
          return (
            <div
              key={item.key}
              className="flex items-start gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
            >
              <span className="flex w-44 shrink-0 flex-col">
                <span className="font-medium">{def?.label ?? item.key}</span>
                <span className="text-xs text-ink-3">
                  {def ? `${FIELD_TYPE_LABELS[def.type]} · ${def.group}` : 'Field no longer exists'}
                </span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[11px] text-ink-3">Default value (optional)</span>
                {def ? (
                  <ValueEditor
                    def={def}
                    value={item.defaultValue ?? null}
                    onChange={(v) =>
                      setItems(
                        items.map((x, j) =>
                          j === i ? { key: x.key, ...(v == null ? {} : { defaultValue: v }) } : x,
                        ),
                      )
                    }
                  />
                ) : (
                  <Badge tone="red">Missing field</Badge>
                )}
              </span>
              <IconButton
                label={`Remove ${def?.label ?? item.key}`}
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                <IconTrash size={14} />
              </IconButton>
            </div>
          )
        })}
      </Group>

      <Group
        title="Checklist items"
        actions={
          <Button size="sm" onClick={() => setChecklist([...checklist, ''])}>
            Add Item
          </Button>
        }
      >
        {checklist.length === 0 && <p className="m-0 px-3.5 py-2.5 text-ink-3">None.</p>}
        {checklist.map((t, i) => (
          <div
            key={i}
            className="flex items-center gap-2 border-b border-[#efeff2] px-3.5 py-1.5 last:border-b-0"
          >
            <TextInput
              aria-label="Checklist item"
              className="flex-1"
              value={t}
              onChange={(e) =>
                setChecklist(checklist.map((x, j) => (j === i ? e.target.value : x)))
              }
            />
            <IconButton
              label="Remove item"
              onClick={() => setChecklist(checklist.filter((_, j) => j !== i))}
            >
              <IconTrash size={14} />
            </IconButton>
          </div>
        ))}
      </Group>

      <Group
        title="Estimated dates"
        actions={
          <Button
            size="sm"
            onClick={() =>
              setDates([...dates, { kind: 'final_deadline', month: 12, day: 15, timezone: 'UTC' }])
            }
          >
            Add Date
          </Button>
        }
      >
        {dates.length === 0 && (
          <p className="m-0 px-3.5 py-2.5 text-ink-3">
            None. Dates added here are created as estimates on the next occurrence of the day.
          </p>
        )}
        {dates.map((d, i) => {
          const set = (patch: Partial<DraftDate>) =>
            setDates(dates.map((x, j) => (j === i ? { ...x, ...patch } : x)))
          return (
            <div
              key={i}
              className="flex flex-wrap items-center gap-2 border-b border-[#efeff2] px-3.5 py-1.5 last:border-b-0"
            >
              <Select
                aria-label="Kind"
                value={d.kind}
                onChange={(e) => set({ kind: e.target.value as DateEventKind })}
                className="w-44"
              >
                {DATE_EVENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {DATE_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
              <span className="text-ink-3">~</span>
              <Select
                aria-label="Month"
                value={d.month}
                onChange={(e) => set({ month: Number(e.target.value) })}
                className="w-20"
              >
                {MONTHS.map((m, n) => (
                  <option key={m} value={n + 1}>
                    {m}
                  </option>
                ))}
              </Select>
              <TextInput
                aria-label="Day"
                inputMode="numeric"
                value={d.day}
                onChange={(e) => set({ day: Number(e.target.value) || 1 })}
                className="w-12"
              />
              <TextInput
                aria-label="Time"
                placeholder="23:59"
                value={d.time ?? ''}
                onChange={(e) => set({ time: e.target.value })}
                className="w-16"
              />
              <TextInput
                aria-label="Time zone"
                placeholder="America/New_York"
                value={d.timezone}
                onChange={(e) => set({ timezone: e.target.value })}
                className="w-44"
              />
              <TextInput
                aria-label="Label"
                placeholder="Label (optional)"
                value={d.label ?? ''}
                onChange={(e) => set({ label: e.target.value })}
                className="w-36"
              />
              <IconButton
                label="Remove date"
                onClick={() => setDates(dates.filter((_, j) => j !== i))}
              >
                <IconTrash size={14} />
              </IconButton>
            </div>
          )
        })}
      </Group>

      <Group title="Programs using this template">
        {template.usage.length === 0 && (
          <p className="m-0 px-3.5 py-2.5 text-ink-3">
            None yet. Apply it from a program’s Requirements tab.
          </p>
        )}
        {template.usage.map((u) => (
          <button
            key={u.programId}
            type="button"
            onClick={() => nav.go({ name: 'program', id: u.programId, tab: 'requirements' })}
            className="flex w-full items-center gap-3 border-b border-[#efeff2] px-3.5 py-2 text-left last:border-b-0 hover:bg-black/[.03]"
          >
            <span className="flex-1">
              <span className="font-medium">{u.university}</span> · {u.programName}
            </span>
            <span className="text-xs text-ink-3">v{u.appliedVersion}</span>
            {u.behind ? (
              <Badge tone="blue">Update available</Badge>
            ) : (
              <Badge tone="green">Current</Badge>
            )}
          </button>
        ))}
      </Group>

      {sheet === 'push' && <PushSheet template={template} onClose={() => setSheet(null)} />}
      {sheet === 'delete' && (
        <ConfirmSheet
          open
          title={`Delete the template “${template.name}”?`}
          message="Programs made from it keep their fields and values. It stays in the change history."
          confirmLabel="Delete Template"
          onClose={() => setSheet(null)}
          onConfirm={() =>
            void mutate('templates:delete', { id: template.id }).then(() =>
              nav.go({ name: 'library', tab: 'templates' }),
            )
          }
        />
      )}
    </div>
  )
}
