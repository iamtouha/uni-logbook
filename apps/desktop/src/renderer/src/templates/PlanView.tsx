// Shows what applying or pushing templates will do: fields (with conflicts and
// keep/replace choices), checklist items and estimated dates.
import { formatFieldValue, type ApplyPlan, type Decision, type FieldPlan } from '@uni/core/shared'
import { DATE_KIND_LABELS } from '../lib/labels.ts'
import { Badge, Select } from '../ui/controls.tsx'

function show(f: FieldPlan, v: unknown): string {
  if (!f.type) return String(v ?? '')
  return formatFieldValue({ key: f.key, type: f.type, options: f.options }, v) || '—'
}

function StatusCell({
  f,
  decision,
  onDecide,
}: {
  f: FieldPlan
  decision: Decision
  onDecide?: (d: Decision) => void
}) {
  if (f.status === 'missing_definition') return <Badge tone="red">Field missing</Badge>
  if (f.status === 'existing') {
    return (
      <Select
        aria-label={`${f.label}: keep or replace`}
        value={decision}
        onChange={(e) => onDecide?.(e.target.value as Decision)}
        className="w-[140px]"
        disabled={!onDecide}
      >
        <option value="keep">Keep existing</option>
        <option value="replace">Use template</option>
      </Select>
    )
  }
  if (f.status === 'same') return <span className="text-ink-3">No change</span>
  return (
    <span className="font-semibold text-[#1a6b3c]">{f.status === 'fill' ? 'Fill in' : 'Add'}</span>
  )
}

export function PlanView({
  plan,
  decisions,
  onDecide,
  showUnchanged = false,
}: {
  plan: ApplyPlan
  decisions: Record<string, Decision>
  onDecide?: (key: string, d: Decision) => void
  showUnchanged?: boolean
}) {
  const fields = showUnchanged
    ? plan.fields
    : plan.fields.filter((f) => f.status !== 'same' || f.conflict)
  const checklist = plan.checklist.filter((c) => c.status === 'add')
  const dates = plan.dates.filter((d) => d.status === 'add')
  const cols = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_100px_150px]'

  return (
    <div className="flex flex-col gap-3 text-xs">
      <div className="overflow-hidden rounded-lg border border-[#e5e5ea]">
        <div
          className={`${cols} h-6 items-center bg-[#f7f7f8] text-[11px] font-semibold text-ink-2`}
        >
          <span className="px-2.5">Field</span>
          <span className="px-2.5">Value</span>
          <span className="px-2.5">From</span>
          <span className="px-2.5">Result</span>
        </div>
        {fields.length === 0 && (
          <p className="m-0 border-t border-[#efeff2] px-2.5 py-2 text-ink-3">No field changes.</p>
        )}
        {fields.map((f) => (
          <div
            key={f.key}
            className={`${cols} items-center border-t border-[#efeff2] py-1.5 ${f.conflict || f.status === 'existing' ? 'bg-[#fffaf2]' : ''}`}
          >
            <span className="flex flex-col px-2.5">
              <span className="font-medium">{f.label}</span>
              {f.conflict && (
                <span className="mt-0.5">
                  <Badge tone="orange">Conflict · {f.from} wins</Badge>
                </span>
              )}
            </span>
            <span className="flex flex-col px-2.5">
              {f.sources
                .filter((s) => s.setsValue && f.conflict)
                .slice(0, -1)
                .map((s) => (
                  <span key={s.template} className="text-ink-3 line-through">
                    {show(f, s.value)} · {s.template}
                  </span>
                ))}
              <span>
                {f.value == null ? (
                  <span className="text-ink-3">Empty, to fill in</span>
                ) : (
                  show(f, f.value)
                )}
              </span>
              {f.status === 'existing' && (
                <span className="text-ink-3">Now: {show(f, f.existingValue)}</span>
              )}
            </span>
            <span className="truncate px-2.5">{f.from}</span>
            <span className="px-2.5">
              <StatusCell
                f={f}
                decision={decisions[f.key] ?? 'keep'}
                onDecide={onDecide ? (d) => onDecide(f.key, d) : undefined}
              />
            </span>
          </div>
        ))}
      </div>

      {(checklist.length > 0 || dates.length > 0) && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-[#e5e5ea] px-2.5 py-2">
            <span className="text-[11px] font-semibold text-ink-2">Checklist items to add</span>
            {checklist.length === 0 && <p className="m-0 text-ink-3">None</p>}
            <ul className="m-0 list-none p-0">
              {checklist.map((c) => (
                <li key={c.title} className="py-0.5">
                  {c.title} <span className="text-ink-3">· {c.from}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-[#e5e5ea] px-2.5 py-2">
            <span className="text-[11px] font-semibold text-ink-2">Dates to add (estimated)</span>
            {dates.length === 0 && <p className="m-0 text-ink-3">None</p>}
            <ul className="m-0 list-none p-0">
              {dates.map((d) => (
                <li key={`${d.kind}${d.label}`} className="py-0.5">
                  {d.label || DATE_KIND_LABELS[d.kind]} · ~{d.date} · {d.timezone}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

export function planSummary(p: ApplyPlan): string {
  const parts = [
    p.summary.add && `${p.summary.add} field${p.summary.add > 1 ? 's' : ''} to add`,
    p.summary.fill && `${p.summary.fill} to fill in`,
    p.summary.checklist &&
      `${p.summary.checklist} checklist item${p.summary.checklist > 1 ? 's' : ''}`,
    p.summary.dates && `${p.summary.dates} estimated date${p.summary.dates > 1 ? 's' : ''}`,
    p.summary.conflicts && `${p.summary.conflicts} conflict${p.summary.conflicts > 1 ? 's' : ''}`,
    p.summary.existing && `${p.summary.existing} already set`,
  ].filter(Boolean)
  return parts.length ? `${parts.join(', ')}.` : 'Nothing to change.'
}
