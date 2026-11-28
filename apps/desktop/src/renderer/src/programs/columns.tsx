// Column catalogue for the Programs table: built-in program columns plus one
// column per global custom field ('field:<key>').
import {
  STAGES,
  defaultProgramColumns,
  formatFieldValue,
  type FieldDefinition,
  type ProgramListItem,
  type Stage,
} from '@uni/core/shared'
import type { ReactNode } from 'react'
import { mutate } from '../lib/api.ts'
import { EligibilityBadge } from '../lib/people.tsx'
import { FUNDING_LABELS, LEVEL_LABELS, STAGE_LABELS, TYPE_LABELS } from '../lib/labels.ts'
import { Badge, Tag } from '../ui/controls.tsx'

export type ColumnSpec = {
  id: string
  label: string
  width: number
  custom: boolean
  sortValue: (p: ProgramListItem) => string | number | null
  render: (p: ProgramListItem) => ReactNode
}

function rankingText(p: ProgramListItem): string {
  const r = p.rankings[0]
  return r ? `${r.system}${r.year ? ` ${r.year}` : ''} · ${r.rankText}` : ''
}

function StageCell({ p }: { p: ProgramListItem }) {
  return (
    <select
      aria-label={`Stage of ${p.university}`}
      value={p.stage}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) =>
        void mutate('programs:update', { id: p.id, patch: { stage: e.target.value as Stage } })
      }
      className="h-5 max-w-full rounded border border-transparent bg-transparent text-xs hover:border-[#c9c9ce] focus:border-accent"
    >
      {STAGES.map((s) => (
        <option key={s} value={s}>
          {STAGE_LABELS[s]}
        </option>
      ))}
    </select>
  )
}

export const BUILT_IN: ColumnSpec[] = [
  {
    id: 'university',
    label: 'University',
    width: 180,
    custom: false,
    sortValue: (p) => p.university.toLowerCase(),
    render: (p) => <span className="font-medium">{p.university}</span>,
  },
  {
    id: 'programName',
    label: 'Program',
    width: 190,
    custom: false,
    sortValue: (p) => p.programName.toLowerCase(),
    render: (p) => p.programName,
  },
  {
    id: 'country',
    label: 'Country',
    width: 110,
    custom: false,
    sortValue: (p) => p.country?.toLowerCase() ?? null,
    render: (p) => <span className="text-ink-2">{p.country}</span>,
  },
  {
    id: 'degreeLevel',
    label: 'Level',
    width: 100,
    custom: false,
    sortValue: (p) => p.degreeLevel,
    render: (p) => <span className="text-ink-2">{LEVEL_LABELS[p.degreeLevel]}</span>,
  },
  {
    id: 'programType',
    label: 'Type',
    width: 100,
    custom: false,
    sortValue: (p) => p.programType,
    render: (p) => <span className="text-ink-2">{TYPE_LABELS[p.programType]}</span>,
  },
  {
    id: 'stage',
    label: 'Stage',
    width: 112,
    custom: false,
    sortValue: (p) => STAGES.indexOf(p.stage),
    render: (p) => <StageCell p={p} />,
  },
  {
    id: 'intake',
    label: 'Intake',
    width: 110,
    custom: false,
    sortValue: (p) => p.intake?.toLowerCase() ?? null,
    render: (p) => p.intake,
  },
  {
    id: 'funding',
    label: 'Funding',
    width: 120,
    custom: false,
    sortValue: (p) => p.fundingModel,
    render: (p) => <span className="text-ink-2">{FUNDING_LABELS[p.fundingModel]}</span>,
  },
  {
    id: 'priority',
    label: 'Priority',
    width: 70,
    custom: false,
    sortValue: (p) => p.priority,
    render: (p) => p.priority,
  },
  {
    id: 'ranking',
    label: 'Ranking',
    width: 120,
    custom: false,
    sortValue: (p) => p.rankings[0]?.rankMin ?? null,
    render: (p) => rankingText(p),
  },
  {
    id: 'tags',
    label: 'Tags',
    width: 170,
    custom: false,
    sortValue: (p) => [...p.fieldTags, ...p.tags].join(' ') || null,
    render: (p) => (
      <span className="flex gap-1 overflow-hidden">
        {p.fieldTags.map((t) => (
          <Tag key={t}>{t}</Tag>
        ))}
        {p.tags.map((t) => (
          <Badge key={t} tone="gray">
            {t}
          </Badge>
        ))}
      </span>
    ),
  },
  {
    id: 'checks',
    label: 'Checks',
    width: 110,
    custom: false,
    sortValue: (p) => p.unverified.length,
    render: (p) =>
      p.unverified.length ? (
        <span title={p.unverified.join(', ')} className="font-semibold text-[#8a4b00]">
          {p.unverified.length} unverified
        </span>
      ) : Object.keys(p.values).length ? (
        <span className="font-semibold text-[#1a6b3c]">Verified</span>
      ) : null,
  },
]

export function fieldColumn(def: FieldDefinition): ColumnSpec {
  const numeric = def.type === 'number' || def.type === 'count'
  return {
    id: `field:${def.key}`,
    label: def.label,
    width: def.type === 'test_requirement' ? 220 : 140,
    custom: true,
    sortValue: (p) => {
      const v = p.values[def.key]
      if (v == null) return null
      if (numeric) return v as number
      if (def.type === 'money') return (v as { amount: number }).amount
      return formatFieldValue(def, v).toLowerCase()
    },
    render: (p) => {
      const v = p.values[def.key]
      if (!(def.key in p.values)) return null
      const text = formatFieldValue(def, v)
      const eligibility = p.eligibility[def.key]
      return (
        <span className="inline-flex min-w-0 items-center gap-1">
          {eligibility && <EligibilityBadge e={eligibility} short />}
          <span className="truncate">{text || <span className="text-ink-3">—</span>}</span>
          {text && p.unverified.includes(def.key) && (
            <span title="Not verified" className="size-1.5 shrink-0 rounded-full bg-[#c98a2b]" />
          )}
        </span>
      )
    },
  }
}

/** Default visible columns (shared with exports in core). */
export function defaultColumns(fields: FieldDefinition[]): string[] {
  return defaultProgramColumns(fields)
}
