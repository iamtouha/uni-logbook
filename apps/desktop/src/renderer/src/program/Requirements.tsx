import { useState } from 'react'
import {
  FIELD_TYPE_LABELS,
  fieldTags,
  formatFieldValue,
  type Eligibility,
  type ProgramDetail,
  type ProgramField,
} from '@uni/core/shared'
import { ValueEditor } from '../fields/ValueEditor.tsx'
import { FieldSheet } from '../fields/FieldSheet.tsx'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { EligibilityBadge } from '../lib/people.tsx'
import { PushSheet } from '../templates/TemplateSheets.tsx'
import {
  Badge,
  Button,
  Checkbox,
  Empty,
  ErrorText,
  Tag,
  TextArea,
  TextInput,
  cx,
} from '../ui/controls.tsx'

function Status({ f }: { f: ProgramField }) {
  if (f.value.value == null) return <span className="text-ink-3">Empty</span>
  if (f.value.isEstimated) return <Badge tone="amber">Estimated</Badge>
  if (!f.value.verified) return <Badge tone="amber">Unverified</Badge>
  return <Badge tone="green">Verified</Badge>
}

function hostOf(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

function RequirementRow({
  f,
  programId,
  eligibility,
}: {
  f: ProgramField
  programId: string
  eligibility?: Eligibility
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState<unknown>(f.value.value)
  const [sourceUrl, setSourceUrl] = useState(f.value.sourceUrl ?? '')
  const [verified, setVerified] = useState(f.value.verified)
  const [estimated, setEstimated] = useState(f.value.isEstimated)
  const [note, setNote] = useState(f.value.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const d = f.definition
  const shown = formatFieldValue(d, f.value.value)
  const oneOff = d.scope !== 'global'

  function startEdit() {
    setValue(f.value.value)
    setSourceUrl(f.value.sourceUrl ?? '')
    setVerified(f.value.verified)
    setEstimated(f.value.isEstimated)
    setNote(f.value.note ?? '')
    setError(null)
    setEditing(true)
  }

  async function save() {
    setError(null)
    try {
      await mutate('values:set', {
        programId,
        fieldId: d.id,
        value,
        sourceUrl: sourceUrl.trim() || null,
        verified,
        isEstimated: estimated,
        note: note.trim() || null,
      })
      setEditing(false)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className={cx('border-b border-[#efeff2] last:border-b-0', editing && 'bg-[#f7f9fe]')}>
      <div className="grid grid-cols-[minmax(170px,1fr)_minmax(200px,1.5fr)_minmax(140px,1fr)_96px_96px_auto] items-start gap-x-2 px-3.5 py-2 text-xs">
        <span className="flex flex-col">
          <span className="text-[13px] font-medium">{d.label}</span>
          <span className="text-ink-3">
            {FIELD_TYPE_LABELS[d.type]}
            {oneOff && ' · only this program'}
          </span>
        </span>
        <span className="flex flex-col gap-0.5 text-[13px]">
          <span className="selectable">{shown || <span className="text-ink-3">—</span>}</span>
          {fieldTags(d, f.value.value).map((t) => (
            <span key={t}>
              <Tag>{t}</Tag>
            </span>
          ))}
          {f.value.note && <span className="text-xs text-ink-3">{f.value.note}</span>}
          {eligibility && (
            <span className="flex flex-wrap items-center gap-1.5 text-xs">
              <EligibilityBadge e={eligibility} />
              {eligibility.reasons.length > 0 && (
                <span className="text-ink-3">{eligibility.reasons.join('; ')}</span>
              )}
            </span>
          )}
        </span>
        <span className="truncate pt-px">
          {f.value.sourceUrl ? (
            <a href={f.value.sourceUrl} target="_blank" rel="noreferrer" className="no-underline">
              {hostOf(f.value.sourceUrl)}
            </a>
          ) : (
            <span className="text-ink-3">No source</span>
          )}
        </span>
        <span>
          <Status f={f} />
        </span>
        <span className="pt-px text-ink-2">{f.value.checkedAt ?? '—'}</span>
        <span className="flex gap-1">
          {!editing && (
            <Button size="sm" onClick={startEdit}>
              Edit
            </Button>
          )}
        </span>
      </div>
      {editing && (
        <div className="flex flex-col gap-2 px-3.5 pb-3">
          {d.helpText && <p className="m-0 text-xs text-ink-3">{d.helpText}</p>}
          <ValueEditor def={d} value={value} onChange={setValue} />
          <div className="flex flex-wrap items-center gap-3">
            <TextInput
              aria-label="Source link"
              placeholder="Source link, https://"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              className="w-80"
            />
            <Checkbox
              label="Verified"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
            />
            <Checkbox
              label="Estimated"
              checked={estimated}
              onChange={(e) => setEstimated(e.target.checked)}
            />
          </div>
          <TextArea
            aria-label="Note"
            rows={1}
            placeholder="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button
              size="sm"
              variant="danger"
              onClick={() => void mutate('values:detach', { programId, fieldId: d.id })}
            >
              Remove from Program
            </Button>
            <Button size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => void save()}>
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function AddFieldBar({ detail }: { detail: ProgramDetail }) {
  const programId = detail.program.id
  const defs = useQuery('fields:list', { programId })
  const [creating, setCreating] = useState(false)
  const attached = new Set(detail.fields.map((f) => f.definition.id))
  const p = detail.program
  const candidates = (defs.data ?? []).filter((d) => !attached.has(d.id))
  // Suggest fields whose "applies to" matches this program first.
  const fits = (d: (typeof candidates)[number]) =>
    (!d.appliesTo.degreeLevel?.length || d.appliesTo.degreeLevel.includes(p.degreeLevel)) &&
    (!d.appliesTo.country?.length || (!!p.country && d.appliesTo.country.includes(p.country)))
  const suggested = candidates.filter(fits)
  const others = candidates.filter((d) => !fits(d))

  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Add a field"
        value=""
        onChange={(e) =>
          e.target.value && void mutate('values:attach', { programId, fieldId: e.target.value })
        }
        className="h-[22px] rounded-[5px] border border-[#c9c9ce] bg-white px-1 text-xs"
        disabled={candidates.length === 0}
      >
        <option value="">{candidates.length ? 'Add a field…' : 'All fields added'}</option>
        {suggested.length > 0 && (
          <optgroup label="Suggested">
            {suggested.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label} · {d.group}
              </option>
            ))}
          </optgroup>
        )}
        {others.length > 0 && (
          <optgroup label="Other fields">
            {others.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label} · {d.group}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <Button size="sm" onClick={() => setCreating(true)}>
        New Field…
      </Button>
      {creating && (
        <FieldSheet
          open
          programId={programId}
          onClose={() => setCreating(false)}
          onSaved={(f) => void mutate('values:attach', { programId, fieldId: f.id })}
        />
      )}
    </div>
  )
}

export function Requirements({ detail, onApply }: { detail: ProgramDetail; onApply: () => void }) {
  const [push, setPush] = useState<ProgramDetail['templates'][number]['template'] | null>(null)
  const groups = new Map<string, ProgramField[]>()
  for (const f of detail.fields) {
    const list = groups.get(f.definition.group) ?? []
    list.push(f)
    groups.set(f.definition.group, list)
  }
  const pending = detail.fields.filter(
    (f) => f.value.value != null && (!f.value.verified || f.value.isEstimated),
  ).length

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-[2] flex flex-wrap items-center gap-2 border-b border-[#e5e5ea] bg-[#fafafb] px-4 py-2 text-xs">
        <span className="text-ink-3">From templates</span>
        {detail.templates.length === 0 && <span className="text-ink-3">none</span>}
        {detail.templates.map((t) => (
          <span
            key={t.template.id}
            className="inline-flex h-[22px] items-center gap-1.5 rounded-[5px] border border-[#dcdce0] bg-white px-2"
          >
            {t.template.name} <span className="text-ink-3">v{t.appliedVersion}</span>
            {t.appliedVersion < t.template.version && (
              <button
                type="button"
                className="font-medium text-accent hover:underline"
                onClick={() => setPush(t.template)}
              >
                v{t.template.version} available · Review…
              </button>
            )}
          </span>
        ))}
        <span className="flex-1" />
        {pending > 0 && <span className="text-[#8a4b00]">{pending} not verified</span>}
        <Button size="sm" onClick={onApply}>
          Apply Template…
        </Button>
        <AddFieldBar detail={detail} />
      </div>

      {detail.fields.length === 0 ? (
        <Empty title="No requirements yet">
          Apply a template, or add fields one by one. Each value can carry a source link and a
          verified mark.
          <div className="mt-3">
            <Button variant="primary" onClick={onApply}>
              Apply Template…
            </Button>
          </div>
        </Empty>
      ) : (
        <div>
          <div className="grid grid-cols-[minmax(170px,1fr)_minmax(200px,1.5fr)_minmax(140px,1fr)_96px_96px_auto] gap-x-2 border-b border-[#dcdce0] bg-[#f7f7f8] px-3.5 py-1 text-[11px] font-semibold text-ink-2">
            <span>Field</span>
            <span>Value</span>
            <span>Source</span>
            <span>Status</span>
            <span>Checked</span>
            <span className="w-[42px]" />
          </div>
          {[...groups].map(([group, list]) => (
            <section key={group} aria-label={group}>
              <h3 className="m-0 border-b border-[#efeff2] px-4 pt-3 pb-1 text-[11px] font-semibold text-ink-3">
                {group}
              </h3>
              {list.map((f) => (
                <RequirementRow
                  key={`${f.value.id}:${f.value.updatedAt}`}
                  f={f}
                  programId={detail.program.id}
                  eligibility={detail.eligibility[f.definition.key]}
                />
              ))}
            </section>
          ))}
        </div>
      )}
      {push && (
        <PushSheet
          template={push}
          onlyProgramId={detail.program.id}
          onClose={() => setPush(null)}
        />
      )}
    </div>
  )
}
