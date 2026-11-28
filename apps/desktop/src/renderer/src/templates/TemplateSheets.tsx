import { useState } from 'react'
import type { Decision, TemplateSummary } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { IconDown, IconUp, IconX } from '../ui/icons.tsx'
import {
  Button,
  Checkbox,
  ErrorText,
  FormRow,
  IconButton,
  Select,
  Sheet,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'
import { PlanView, planSummary } from './PlanView.tsx'

/** Pick one or more templates (stacked, later wins), preview, then apply. */
export function ApplyTemplatesSheet({
  programId,
  programName,
  initial = [],
  onClose,
}: {
  programId: string
  programName: string
  initial?: string[]
  onClose: () => void
}) {
  const templates = useQuery('templates:list')
  const [stack, setStack] = useState<string[]>(initial)
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const preview = useQuery(
    'templates:previewApply',
    { programId, templateIds: stack, decisions: {} },
    stack.length > 0,
  )
  const byId = new Map((templates.data ?? []).map((t) => [t.id, t]))
  const available = (templates.data ?? []).filter((t) => !stack.includes(t.id))
  const plan = stack.length > 0 ? preview.data : undefined

  const move = (i: number, d: -1 | 1) => {
    const next = [...stack]
    const [x] = next.splice(i, 1)
    next.splice(i + d, 0, x!)
    setStack(next)
  }

  async function apply() {
    setBusy(true)
    setError(null)
    try {
      await mutate('templates:apply', { programId, templateIds: stack, decisions })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      width={720}
      title="Apply Templates"
      subtitle={`To ${programName}`}
      footer={
        <>
          <span className="text-xs text-ink-2">
            {plan ? planSummary(plan) : 'Choose at least one template.'}
          </span>
          <ErrorText>{error ?? preview.error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => void apply()}
            disabled={busy || !plan || plan.summary.missing > 0}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div className="flex flex-col gap-1.5">
          <span className="mx-1 text-[11px] font-semibold text-ink-3">
            Order · a later template wins when two set the same field. Existing values stay unless
            you choose otherwise.
          </span>
          <div className="overflow-hidden rounded-lg border border-[#e5e5ea]">
            {stack.map((id, i) => {
              const t = byId.get(id)
              return (
                <div
                  key={id}
                  className="flex h-8 items-center gap-2 border-b border-[#efeff2] px-2.5"
                >
                  <span className="w-4 text-ink-3">{i + 1}</span>
                  <span className="flex-1 font-medium">
                    {t?.name ?? '…'} <span className="font-normal text-ink-3">v{t?.version}</span>
                  </span>
                  <span className="text-xs text-ink-3">{t ? `${t.fieldCount} fields` : ''}</span>
                  <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    <IconUp size={12} />
                  </IconButton>
                  <IconButton
                    label="Move down"
                    disabled={i === stack.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <IconDown size={12} />
                  </IconButton>
                  <IconButton
                    label={`Remove ${t?.name ?? 'template'}`}
                    onClick={() => setStack(stack.filter((x) => x !== id))}
                  >
                    <IconX size={10} />
                  </IconButton>
                </div>
              )
            })}
            <div className="flex h-8 items-center gap-2 bg-[#fafafb] px-2.5">
              <label htmlFor="add-template" className="text-xs text-ink-2">
                Add
              </label>
              <Select
                id="add-template"
                value=""
                onChange={(e) => e.target.value && setStack([...stack, e.target.value])}
                className="w-64"
                disabled={available.length === 0}
              >
                <option value="">
                  {available.length ? 'Choose a template…' : 'No other templates'}
                </option>
                {available.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (v{t.version})
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>
        {plan && (
          <PlanView
            plan={plan}
            decisions={decisions}
            onDecide={(k, d) => setDecisions({ ...decisions, [k]: d })}
          />
        )}
      </div>
    </Sheet>
  )
}

export function SaveTemplateSheet({
  programId,
  programName,
  oneOffCount,
  onClose,
  onSaved,
}: {
  programId: string
  programName: string
  oneOffCount: number
  onClose: () => void
  onSaved?: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [includeValues, setIncludeValues] = useState(true)
  const [includeChecklist, setIncludeChecklist] = useState(true)
  const [includeDates, setIncludeDates] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const r = await mutate('templates:saveFromProgram', {
        programId,
        name,
        description: description || null,
        includeValues,
        includeChecklist,
        includeDates,
      })
      onSaved?.(r.template.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      width={520}
      title="Save as Template"
      subtitle={`From ${programName}`}
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy || !name.trim()}>
            Save Template
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div className="rounded-lg border border-[#e0e0e4]">
          <FormRow label="Name" htmlFor="t-name">
            <TextInput
              id="t-name"
              autoFocus
              placeholder="e.g. US programs"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormRow>
          <FormRow label="Description" htmlFor="t-desc">
            <TextArea
              id="t-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormRow>
          <FormRow label="Include">
            <Checkbox
              label="Current values as defaults"
              checked={includeValues}
              onChange={(e) => setIncludeValues(e.target.checked)}
            />
            <Checkbox
              label="Checklist items"
              checked={includeChecklist}
              onChange={(e) => setIncludeChecklist(e.target.checked)}
            />
            <Checkbox
              label="Dates, as estimated month and day"
              checked={includeDates}
              onChange={(e) => setIncludeDates(e.target.checked)}
            />
          </FormRow>
        </div>
        <p className="m-0 text-xs text-ink-3">
          This program stays linked to the template, so later edits to the template are offered to
          it.
          {oneOffCount > 0 &&
            ` Its ${oneOffCount} one-off field${oneOffCount > 1 ? 's' : ''} will become global fields.`}
        </p>
      </div>
    </Sheet>
  )
}

/** Offers a changed template to linked programs on an older version, with a diff each. */
export function PushSheet({
  template,
  onlyProgramId,
  onClose,
}: {
  template: Pick<TemplateSummary, 'id' | 'name' | 'version'>
  onlyProgramId?: string
  onClose: () => void
}) {
  const preview = useQuery('templates:previewPush', { id: template.id })
  const programs = (preview.data?.programs ?? []).filter(
    (p) => !onlyProgramId || p.programId === onlyProgramId,
  )
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [decisions, setDecisions] = useState<Record<string, Record<string, Decision>>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const chosen = programs.filter((p) => !skip.has(p.programId))

  async function push() {
    setBusy(true)
    setError(null)
    try {
      await mutate('templates:push', {
        templateId: template.id,
        programIds: chosen.map((p) => p.programId),
        decisions,
      })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      width={720}
      title={`Update Programs to ${template.name} v${template.version}`}
      subtitle="Review each program. Nothing changes until you update; existing values stay unless you choose otherwise."
      footer={
        <>
          <ErrorText>{error ?? preview.error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => void push()}
            disabled={busy || chosen.length === 0}
          >
            Update {chosen.length} Program{chosen.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-1">
        {preview.loading && <p className="text-ink-3">Comparing…</p>}
        {!preview.loading && programs.length === 0 && (
          <p className="text-ink-3">Every linked program is up to date.</p>
        )}
        {programs.map((p) => (
          <section key={p.programId} className="flex flex-col gap-1.5">
            <div className="mx-1 flex items-center gap-2">
              <Checkbox
                label={
                  <span>
                    <span className="font-semibold">{p.university}</span> · {p.programName}
                  </span>
                }
                checked={!skip.has(p.programId)}
                onChange={(e) => {
                  const next = new Set(skip)
                  if (e.target.checked) next.delete(p.programId)
                  else next.add(p.programId)
                  setSkip(next)
                }}
              />
              <span className="flex-1" />
              <span className="text-xs text-ink-3">
                v{p.appliedVersion} → v{template.version} · {planSummary(p)}
              </span>
            </div>
            <PlanView
              plan={p}
              decisions={decisions[p.programId] ?? {}}
              onDecide={(k, d) =>
                setDecisions({ ...decisions, [p.programId]: { ...decisions[p.programId], [k]: d } })
              }
            />
          </section>
        ))}
      </div>
    </Sheet>
  )
}
