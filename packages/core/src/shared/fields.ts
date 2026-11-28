// Custom field values: validation per field type, tag rendering and display
// formatting. Web-safe, used by core services, the renderer and MCP.
import { z } from 'zod'
import { POLICY_VALUES, type FieldType, type PolicyValue } from '../enums.ts'
import {
  DocumentValue,
  HttpUrl,
  IsoDate,
  MoneyValue,
  TAGGABLE_TYPES,
  TestRequirementValue,
  type TestRequirementValue as TestReq,
} from './schemas.ts'

export type FieldDefLike = {
  key: string
  label?: string
  type: FieldType
  options?: { value: string; label: string }[] | null
  showAsTag?: boolean
}

/** zod schema for a field's value. `null` (attached, no value yet) is always accepted. */
export function valueSchema(def: FieldDefLike): z.ZodType {
  const optionValues = (def.options ?? []).map((o) => o.value)
  const inOptions = z.string().refine((v) => optionValues.includes(v), {
    message: `Choose one of: ${optionValues.join(', ')}`,
  })
  const schemas: Record<FieldType, z.ZodType> = {
    text: z.string().trim().max(2000),
    long_text: z.string().max(100_000),
    number: z.number().finite(),
    boolean: z.boolean(),
    date: IsoDate,
    url: HttpUrl,
    select: inOptions,
    multi_select: z
      .array(inOptions)
      .refine((a) => new Set(a).size === a.length, 'An option is chosen twice'),
    count: z.int().min(0).max(1000),
    money: MoneyValue,
    test_requirement: TestRequirementValue,
    document: DocumentValue,
    policy: z.enum(POLICY_VALUES),
  }
  return schemas[def.type].nullable()
}

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string }

export function parseFieldValue(def: FieldDefLike, value: unknown): ParseResult {
  const r = valueSchema(def).safeParse(value === undefined ? null : value)
  if (r.success) return { ok: true, value: r.data }
  const issue = r.error.issues[0]
  const where = issue?.path.length ? ` (${issue.path.join('.')})` : ''
  return {
    ok: false,
    error: `${def.label ?? def.key}${where}: ${issue?.message ?? 'invalid value'}`,
  }
}

export function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  )
}

/**
 * Tags shown in lists for a field with show_as_tag: `key:value`, one per value
 * for multi_select, `key:yes|no` for booleans. Empty values give no tag.
 */
export function fieldTags(def: FieldDefLike, value: unknown): string[] {
  if (!def.showAsTag || !TAGGABLE_TYPES.includes(def.type) || isEmptyValue(value)) return []
  if (def.type === 'multi_select' && Array.isArray(value)) {
    return value.map((v) => `${def.key}:${String(v)}`)
  }
  if (def.type === 'boolean') return [`${def.key}:${value ? 'yes' : 'no'}`]
  if (typeof value === 'object') return []
  return [`${def.key}:${String(value).trim().replace(/\s+/g, '_')}`]
}

export const POLICY_LABELS: Record<PolicyValue, string> = {
  required: 'Required',
  optional: 'Optional',
  not_required: 'Not required',
  not_accepted: 'Not accepted',
  unknown: 'Unknown',
}

function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '')
}

export function formatTestRequirement(v: TestReq): string {
  const parts = [v.test]
  if (v.overall != null) parts.push(`overall ${formatNumber(v.overall)}`)
  if (v.min_band != null) parts.push(`no band below ${formatNumber(v.min_band)}`)
  for (const [band, min] of Object.entries(v.bands ?? {})) {
    parts.push(`${band} ≥ ${formatNumber(min)}`)
  }
  return parts.join(' · ')
}

/** Human-readable value for tables and detail views. Empty values give ''. */
export function formatFieldValue(def: FieldDefLike, value: unknown): string {
  if (isEmptyValue(value)) return ''
  const label = (v: unknown) =>
    def.options?.find((o) => o.value === v)?.label ?? String(v as string)
  switch (def.type) {
    case 'boolean':
      return value ? 'Yes' : 'No'
    case 'select':
      return label(value)
    case 'multi_select':
      return (value as unknown[]).map(label).join(', ')
    case 'policy':
      return POLICY_LABELS[value as PolicyValue] ?? String(value)
    case 'money': {
      const m = value as { amount: number; currency: string }
      return `${m.currency} ${m.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    }
    case 'test_requirement':
      return formatTestRequirement(value as TestReq)
    case 'document': {
      const d = value as { requirement: PolicyValue; details?: string | null }
      return [POLICY_LABELS[d.requirement], d.details].filter(Boolean).join(' · ')
    }
    case 'number':
    case 'count':
      return formatNumber(value as number)
    default:
      return String(value)
  }
}

/** Structural equality for JSON field values (key order independent). */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b)
}

function canonical(v: unknown): string {
  if (v === undefined) return 'null'
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== undefined && x !== null)
    .sort(([x], [y]) => (x < y ? -1 : 1))
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`
}

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Text',
  long_text: 'Long text',
  number: 'Number',
  boolean: 'Yes / No',
  date: 'Date',
  url: 'Link',
  select: 'Select',
  multi_select: 'Multi-select',
  count: 'Count',
  money: 'Money',
  test_requirement: 'Test requirement',
  document: 'Document',
  policy: 'Policy',
}
