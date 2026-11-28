// Pure planning for applying (stacked) templates to a program, and for pushing
// a changed template to linked programs. Used for the preview shown before any
// write, and by the services that perform the write.
import type { DateEventKind, FieldType } from '../enums.ts'
import { isEmptyValue, sameValue } from './fields.ts'

export type PlanTemplate = {
  id: string
  name: string
  items: {
    fields: { key: string; defaultValue?: unknown }[]
    checklist: { title: string; link?: string | null }[]
    dates: {
      kind: DateEventKind
      label?: string | null
      month: number
      day: number
      time?: string | null
      timezone: string
    }[]
  }
}

export type PlanFieldDef = {
  id: string
  key: string
  label: string
  type: FieldType
  options?: { value: string; label: string }[] | null
}

export type ProgramState = {
  /** Field values the program has, by field key (value null = attached, empty). */
  values: Map<string, unknown>
  checklistTitles: string[]
  /** Existing date events as `${kind}|${label ?? ''}`. */
  dateKeys: string[]
}

export type FieldPlanStatus =
  /** Program lacks the field: it is attached (with the template value, if any). */
  | 'add'
  /** Program has the field but it is empty: the template value fills it. */
  | 'fill'
  /** Program already has a different value: keep (default) or replace. */
  | 'existing'
  /** Nothing to do. */
  | 'same'
  /** The template names a field that is not defined in this tracker. */
  | 'missing_definition'

export type FieldPlan = {
  key: string
  fieldId: string | null
  label: string
  type: FieldType | null
  options: { value: string; label: string }[] | null
  value: unknown
  /** Template whose value wins (the last one in the stack that sets a value). */
  from: string
  /** Every template in the stack that lists this field, in order. */
  sources: { template: string; value: unknown; setsValue: boolean }[]
  /** True when two templates set different values; the later one wins. */
  conflict: boolean
  status: FieldPlanStatus
  existingValue: unknown
}

export type ChecklistPlan = {
  title: string
  link: string | null
  from: string
  status: 'add' | 'exists'
}

export type DatePlan = {
  kind: DateEventKind
  label: string | null
  date: string
  time: string | null
  timezone: string
  from: string
  status: 'add' | 'exists'
}

export type ApplyPlan = {
  fields: FieldPlan[]
  checklist: ChecklistPlan[]
  dates: DatePlan[]
  summary: {
    add: number
    fill: number
    existing: number
    conflicts: number
    checklist: number
    dates: number
    missing: number
    /** Number of writes the apply will make if every 'existing' is kept. */
    changes: number
  }
}

export function dateKey(kind: string, label: string | null | undefined): string {
  return `${kind}|${(label ?? '').trim().toLowerCase()}`
}

export function planApply(
  templates: PlanTemplate[],
  defs: Map<string, PlanFieldDef>,
  state: ProgramState,
  resolveDate: (month: number, day: number) => string,
): ApplyPlan {
  const byKey = new Map<string, FieldPlan>()
  for (const t of templates) {
    for (const f of t.items.fields) {
      const setsValue = f.defaultValue !== undefined && !isEmptyValue(f.defaultValue)
      let plan = byKey.get(f.key)
      if (!plan) {
        const def = defs.get(f.key)
        plan = {
          key: f.key,
          fieldId: def?.id ?? null,
          label: def?.label ?? f.key,
          type: def?.type ?? null,
          options: def?.options ?? null,
          value: null,
          from: t.name,
          sources: [],
          conflict: false,
          status: 'same',
          existingValue: state.values.get(f.key) ?? null,
        }
        byKey.set(f.key, plan)
      }
      plan.sources.push({ template: t.name, value: setsValue ? f.defaultValue : null, setsValue })
      if (setsValue) {
        const earlier = plan.sources.filter((s) => s.setsValue).slice(0, -1)
        if (earlier.some((s) => !sameValue(s.value, f.defaultValue))) plan.conflict = true
        plan.value = f.defaultValue
        plan.from = t.name
      } else if (!plan.sources.some((s) => s.setsValue)) {
        plan.from = t.name
      }
    }
  }

  for (const plan of byKey.values()) {
    const has = state.values.has(plan.key)
    const existing = state.values.get(plan.key)
    if (!plan.fieldId) plan.status = 'missing_definition'
    else if (!has) plan.status = 'add'
    else if (isEmptyValue(plan.value)) plan.status = 'same'
    else if (isEmptyValue(existing)) plan.status = 'fill'
    else if (sameValue(existing, plan.value)) plan.status = 'same'
    else plan.status = 'existing'
  }

  const titles = new Set(state.checklistTitles.map((t) => t.trim().toLowerCase()))
  const checklist: ChecklistPlan[] = []
  for (const t of templates) {
    for (const c of t.items.checklist) {
      const k = c.title.trim().toLowerCase()
      if (checklist.some((x) => x.title.trim().toLowerCase() === k)) continue
      checklist.push({
        title: c.title.trim(),
        link: c.link ?? null,
        from: t.name,
        status: titles.has(k) ? 'exists' : 'add',
      })
    }
  }

  const existingDates = new Set(state.dateKeys)
  const dates: DatePlan[] = []
  for (const t of templates) {
    for (const d of t.items.dates) {
      const k = dateKey(d.kind, d.label)
      const plan: DatePlan = {
        kind: d.kind,
        label: d.label ?? null,
        date: resolveDate(d.month, d.day),
        time: d.time ?? null,
        timezone: d.timezone,
        from: t.name,
        status: existingDates.has(k) ? 'exists' : 'add',
      }
      const i = dates.findIndex((x) => dateKey(x.kind, x.label) === k)
      if (i >= 0) dates[i] = plan
      else dates.push(plan)
    }
  }

  const fields = [...byKey.values()]
  const count = (s: FieldPlanStatus) => fields.filter((f) => f.status === s).length
  const summary = {
    add: count('add'),
    fill: count('fill'),
    existing: count('existing'),
    conflicts: fields.filter((f) => f.conflict).length,
    checklist: checklist.filter((c) => c.status === 'add').length,
    dates: dates.filter((d) => d.status === 'add').length,
    missing: count('missing_definition'),
    changes: 0,
  }
  summary.changes = summary.add + summary.fill + summary.checklist + summary.dates
  return { fields, checklist, dates, summary }
}
