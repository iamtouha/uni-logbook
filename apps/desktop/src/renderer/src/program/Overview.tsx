import { useState } from 'react'
import {
  DEGREE_LEVELS,
  FUNDING_MODELS,
  PROGRAM_TYPES,
  TUITION_PERIODS,
  type ProgramDetail,
  type ProgramPatch,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import {
  DATE_KIND_LABELS,
  FUNDING_LABELS,
  LEVEL_LABELS,
  PERIOD_LABELS,
  TYPE_LABELS,
} from '../lib/labels.ts'
import {
  Badge,
  Button,
  ErrorText,
  FormRow,
  Group,
  IconButton,
  Select,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'
import { IconTrash } from '../ui/icons.tsx'

type Draft = Record<string, string>

const TEXT_KEYS = [
  'university',
  'department',
  'programName',
  'degree',
  'country',
  'city',
  'intake',
  'intakeStart',
  'languageOfInstruction',
  'programUrl',
  'portalUrl',
  'portalUsername',
  'tuitionCurrency',
  'fundingNotes',
  'notes',
] as const

function toDraft(p: ProgramDetail['program']): Draft {
  const d: Draft = {}
  for (const k of TEXT_KEYS) d[k] = (p[k] as string | null) ?? ''
  d.degreeLevel = p.degreeLevel
  d.programType = p.programType
  d.fundingModel = p.fundingModel
  d.tuitionPeriod = p.tuitionPeriod ?? ''
  d.durationMonths = p.durationMonths?.toString() ?? ''
  d.tuitionAmount = p.tuitionAmount?.toString() ?? ''
  d.priority = String(p.priority)
  d.tags = p.tags.join(', ')
  return d
}

function toPatch(d: Draft, original: Draft): ProgramPatch {
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) {
    if (v === original[k]) continue
    if (k === 'tags')
      patch.tags = v
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    else if (k === 'durationMonths' || k === 'tuitionAmount' || k === 'priority')
      patch[k] = v.trim() === '' ? null : Number(v)
    else
      patch[k] =
        v.trim() === '' ? (k === 'university' || k === 'programName' ? '' : null) : v.trim()
  }
  return patch as ProgramPatch
}

/** Built-in program fields, rankings, and what templates added (checklist, dates). */
export function Overview({ detail }: { detail: ProgramDetail }) {
  const p = detail.program
  const original = toDraft(p)
  const [draft, setDraft] = useState<Draft>(original)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(original)
  const set = (k: string) => (e: { target: { value: string } }) =>
    setDraft({ ...draft, [k]: e.target.value })
  const input = (
    k: string,
    extra: { className?: string; placeholder?: string; type?: string } = {},
  ) => <TextInput id={`ov-${k}`} value={draft[k] ?? ''} onChange={set(k)} {...extra} />

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await mutate('programs:update', { id: p.id, patch: toPatch(draft, original) })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-7 py-5">
      {dirty && (
        <div className="sticky top-0 z-[2] -mx-1 flex items-center gap-2 rounded-lg border border-[#d3ddf8] bg-[#f2f5fd] px-3 py-2">
          <span className="flex-1">You have unsaved changes.</span>
          <ErrorText>{error}</ErrorText>
          <Button onClick={() => setDraft(original)}>Revert</Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            Save Changes
          </Button>
        </div>
      )}

      <Group title="Program">
        <FormRow label="University" htmlFor="ov-university">
          {input('university')}
        </FormRow>
        <FormRow label="Department" htmlFor="ov-department">
          {input('department')}
        </FormRow>
        <FormRow label="Program" htmlFor="ov-programName">
          {input('programName')}
        </FormRow>
        <FormRow label="Degree" htmlFor="ov-degree">
          {input('degree', { className: 'w-40', placeholder: 'e.g. MSc' })}
        </FormRow>
        <FormRow label="Level and type">
          <div className="flex gap-2">
            <Select
              aria-label="Degree level"
              value={draft.degreeLevel}
              onChange={set('degreeLevel')}
              className="w-48"
            >
              {DEGREE_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABELS[l]}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Program type"
              value={draft.programType}
              onChange={set('programType')}
              className="w-40"
            >
              {PROGRAM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </div>
        </FormRow>
        <FormRow label="Place">
          <div className="flex gap-2">
            <TextInput
              aria-label="City"
              placeholder="City"
              value={draft.city}
              onChange={set('city')}
              className="flex-1"
            />
            <TextInput
              aria-label="Country"
              placeholder="Country"
              value={draft.country}
              onChange={set('country')}
              className="flex-1"
            />
          </div>
        </FormRow>
        <FormRow label="Intake">
          <div className="flex items-center gap-2">
            <TextInput
              aria-label="Intake"
              placeholder="e.g. Fall 2027"
              value={draft.intake}
              onChange={set('intake')}
              className="w-44"
            />
            <span className="text-ink-3">starts</span>
            <TextInput
              aria-label="Intake start date"
              type="date"
              value={draft.intakeStart}
              onChange={set('intakeStart')}
              className="w-40"
            />
          </div>
        </FormRow>
        <FormRow label="Language" htmlFor="ov-languageOfInstruction">
          {input('languageOfInstruction', { className: 'w-44' })}
        </FormRow>
        <FormRow label="Duration (months)" htmlFor="ov-durationMonths">
          {input('durationMonths', { className: 'w-24', type: 'number' })}
        </FormRow>
        <FormRow label="Priority">
          <Select
            aria-label="Priority"
            value={draft.priority}
            onChange={set('priority')}
            className="w-24"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </Select>
        </FormRow>
        <FormRow label="Tags" htmlFor="ov-tags" hint="Your own labels, comma separated.">
          {input('tags')}
        </FormRow>
      </Group>

      <Group title="Links and portal">
        <FormRow label="Program page" htmlFor="ov-programUrl">
          {input('programUrl', { placeholder: 'https://' })}
        </FormRow>
        <FormRow label="Application portal" htmlFor="ov-portalUrl">
          {input('portalUrl', { placeholder: 'https://' })}
        </FormRow>
        <FormRow
          label="Portal username"
          htmlFor="ov-portalUsername"
          hint="Passwords are never stored here."
        >
          {input('portalUsername', { className: 'w-64' })}
        </FormRow>
      </Group>

      <Group title="Cost and funding">
        <FormRow label="Tuition">
          <div className="flex items-center gap-2">
            <TextInput
              aria-label="Currency"
              placeholder="USD"
              maxLength={3}
              value={draft.tuitionCurrency}
              onChange={set('tuitionCurrency')}
              className="w-16 uppercase"
            />
            <TextInput
              aria-label="Tuition amount"
              inputMode="decimal"
              value={draft.tuitionAmount}
              onChange={set('tuitionAmount')}
              className="w-28"
            />
            <Select
              aria-label="Tuition period"
              value={draft.tuitionPeriod}
              onChange={set('tuitionPeriod')}
              className="w-36"
            >
              <option value="">—</option>
              {TUITION_PERIODS.map((t) => (
                <option key={t} value={t}>
                  {PERIOD_LABELS[t]}
                </option>
              ))}
            </Select>
          </div>
        </FormRow>
        <FormRow label="Funding">
          <Select
            aria-label="Funding model"
            value={draft.fundingModel}
            onChange={set('fundingModel')}
            className="w-48"
          >
            {FUNDING_MODELS.map((f) => (
              <option key={f} value={f}>
                {FUNDING_LABELS[f]}
              </option>
            ))}
          </Select>
          <TextArea
            aria-label="Funding notes"
            rows={2}
            placeholder="Notes"
            value={draft.fundingNotes}
            onChange={set('fundingNotes')}
          />
        </FormRow>
      </Group>

      <Rankings detail={detail} />

      <Group title="Notes">
        <div className="p-2">
          <TextArea
            aria-label="Notes"
            rows={5}
            value={draft.notes}
            onChange={set('notes')}
            className="border-0 focus:ring-0"
          />
        </div>
      </Group>

      {(detail.checklist.length > 0 || detail.dates.length > 0) && (
        <Group
          title="Added by templates"
          actions={
            <span className="text-xs text-ink-3">
              Editing arrives with the Dates and Checklist tabs
            </span>
          }
        >
          {detail.dates.map((d) => (
            <div
              key={d.id}
              className="flex items-center gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
            >
              <span className="w-40 text-ink-2">{d.label || DATE_KIND_LABELS[d.kind]}</span>
              <span className="flex-1">
                {d.date}
                {d.time ? `, ${d.time}` : ''} · {d.timezone}
              </span>
              {d.isEstimated && <Badge tone="amber">Estimated</Badge>}
            </div>
          ))}
          {detail.checklist.map((c) => (
            <div
              key={c.id}
              className="flex items-center gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
            >
              <span className="w-40 text-ink-2">Checklist</span>
              <span className="flex-1">{c.title}</span>
            </div>
          ))}
        </Group>
      )}
    </div>
  )
}

function Rankings({ detail }: { detail: ProgramDetail }) {
  const suggestions = useQuery('programs:suggestions')
  const [system, setSystem] = useState('')
  const [year, setYear] = useState('')
  const [rank, setRank] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function add() {
    setError(null)
    try {
      await mutate('rankings:add', {
        programId: detail.program.id,
        system,
        year: year ? Number(year) : null,
        rankText: rank,
      })
      setSystem('')
      setYear('')
      setRank('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <Group
      title="Rankings"
      actions={
        <span className="text-xs text-ink-3">For reference; nothing is computed from them</span>
      }
    >
      {detail.rankings.map((r) => (
        <div key={r.id} className="flex items-center gap-3 border-b border-[#efeff2] px-3.5 py-1.5">
          <span className="w-40 font-medium">
            {r.system} {r.year}
          </span>
          <span className="flex-1">
            {r.rankText}
            {r.rankMin != null && String(r.rankMin) !== r.rankText && (
              <span className="text-ink-3"> · sorts as {r.rankMin}</span>
            )}
          </span>
          <IconButton
            label={`Remove ${r.system} ranking`}
            onClick={() => void mutate('rankings:delete', { id: r.id })}
          >
            <IconTrash size={14} />
          </IconButton>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-2">
        <TextInput
          aria-label="Ranking system"
          list="rank-systems"
          placeholder="System, e.g. QS"
          value={system}
          onChange={(e) => setSystem(e.target.value)}
          className="w-40"
        />
        <datalist id="rank-systems">
          {(suggestions.data?.rankingSystem ?? []).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <TextInput
          aria-label="Year"
          placeholder="Year"
          inputMode="numeric"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="w-20"
        />
        <TextInput
          aria-label="Rank as published"
          placeholder="Rank, e.g. =228 or 701–710"
          value={rank}
          onChange={(e) => setRank(e.target.value)}
          className="w-52"
        />
        <Button size="sm" onClick={() => void add()} disabled={!system.trim() || !rank.trim()}>
          Add Ranking
        </Button>
        <ErrorText>{error}</ErrorText>
      </div>
    </Group>
  )
}
