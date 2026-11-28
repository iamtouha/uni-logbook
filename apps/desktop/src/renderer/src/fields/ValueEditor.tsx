// Editor for one custom field value, by field type. Emits raw JSON values;
// core validates them with the field's zod schema on save.
import { useState } from 'react'
import {
  POLICY_LABELS,
  POLICY_VALUES,
  type FieldDefinition,
  type PolicyValue,
} from '@uni/core/shared'
import { Checkbox, Segmented, Select, TextArea, TextInput } from '../ui/controls.tsx'

type Def = Pick<FieldDefinition, 'type' | 'options' | 'label' | 'key'>
type Props = { def: Def; value: unknown; onChange: (v: unknown) => void; id?: string }

/** Number input that keeps what the user typed until it parses. */
function NumberInput({
  value,
  onChange,
  integer,
  id,
  placeholder,
  ariaLabel,
}: {
  value: number | null | undefined
  onChange: (n: number | null) => void
  integer?: boolean
  id?: string
  placeholder?: string
  ariaLabel?: string
}) {
  const [text, setText] = useState(value == null ? '' : String(value))
  return (
    <TextInput
      id={id}
      inputMode={integer ? 'numeric' : 'decimal'}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        const t = e.target.value.trim()
        if (t === '') return onChange(null)
        const n = Number(t)
        if (Number.isFinite(n)) onChange(n)
      }}
      className="w-24"
    />
  )
}

function PolicySelect({
  value,
  onChange,
  id,
}: {
  value: PolicyValue | null
  onChange: (v: PolicyValue | null) => void
  id?: string
}) {
  return (
    <Select
      id={id}
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || null) as PolicyValue | null)}
      className="w-44"
    >
      <option value="">—</option>
      {POLICY_VALUES.map((p) => (
        <option key={p} value={p}>
          {POLICY_LABELS[p]}
        </option>
      ))}
    </Select>
  )
}

type TestReq = {
  test?: string
  overall?: number | null
  min_band?: number | null
  bands?: Record<string, number> | null
}

function TestRequirementEditor({
  value,
  onChange,
}: {
  value: TestReq | null
  onChange: (v: unknown) => void
}) {
  const v = value ?? {}
  const set = (patch: Partial<TestReq>) => {
    const next = { ...v, ...patch }
    onChange(next.test || next.overall != null || next.min_band != null ? next : null)
  }
  const bands = Object.entries(v.bands ?? {})
  const setBands = (entries: [string, number][]) =>
    set({ bands: entries.length ? Object.fromEntries(entries) : null })
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <TextInput
          aria-label="Test"
          placeholder="Test, e.g. IELTS"
          value={v.test ?? ''}
          onChange={(e) => set({ test: e.target.value })}
          className="w-36"
        />
        <span className="text-ink-3">overall</span>
        <NumberInput ariaLabel="Overall" value={v.overall} onChange={(n) => set({ overall: n })} />
        <span className="text-ink-3">no band below</span>
        <NumberInput
          ariaLabel="Minimum band"
          value={v.min_band}
          onChange={(n) => set({ min_band: n })}
        />
      </div>
      {bands.map(([band, min], i) => (
        <div key={i} className="flex items-center gap-2">
          <TextInput
            aria-label="Band"
            value={band}
            onChange={(e) => setBands(bands.map((b, j) => (j === i ? [e.target.value, b[1]] : b)))}
            className="w-24"
          />
          <span className="text-ink-3">at least</span>
          <NumberInput
            ariaLabel={`${band} minimum`}
            value={min}
            onChange={(n) => setBands(bands.map((b, j) => (j === i ? [b[0], n ?? 0] : b)))}
          />
          <button
            type="button"
            className="text-xs text-ink-3 hover:text-[#c0261c]"
            onClick={() => setBands(bands.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="self-start text-xs text-accent hover:underline"
        onClick={() => setBands([...bands, [`Band ${bands.length + 1}`, 0]])}
      >
        Add a per-band minimum
      </button>
    </div>
  )
}

export function ValueEditor({ def, value, onChange, id }: Props) {
  switch (def.type) {
    case 'text':
    case 'url':
      return (
        <TextInput
          id={id}
          type={def.type === 'url' ? 'url' : 'text'}
          placeholder={def.type === 'url' ? 'https://' : ''}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      )
    case 'long_text':
      return (
        <TextArea
          id={id}
          rows={3}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      )
    case 'number':
    case 'count':
      return (
        <NumberInput
          id={id}
          integer={def.type === 'count'}
          value={value as number | null}
          onChange={onChange}
        />
      )
    case 'date':
      return (
        <TextInput
          id={id}
          type="date"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          className="w-40"
        />
      )
    case 'boolean':
      return (
        <Segmented
          label={def.label}
          value={value === true ? 'yes' : value === false ? 'no' : 'unset'}
          options={[
            { value: 'unset', label: '—' },
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
          onChange={(v) => onChange(v === 'unset' ? null : v === 'yes')}
        />
      )
    case 'select':
      return (
        <Select
          id={id}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          className="w-56"
        >
          <option value="">—</option>
          {(def.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )
    case 'multi_select': {
      const chosen = Array.isArray(value) ? (value as string[]) : []
      return (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(def.options ?? []).map((o) => (
            <Checkbox
              key={o.value}
              label={o.label}
              checked={chosen.includes(o.value)}
              onChange={(e) => {
                const next = e.target.checked
                  ? [...chosen, o.value]
                  : chosen.filter((c) => c !== o.value)
                onChange(next.length ? next : null)
              }}
            />
          ))}
        </div>
      )
    }
    case 'money': {
      const m = (value as { amount?: number; currency?: string } | null) ?? {}
      const set = (patch: { amount?: number | null; currency?: string }) => {
        const next = { ...m, ...patch }
        onChange(next.amount == null && !next.currency ? null : next)
      }
      return (
        <div className="flex items-center gap-2">
          <TextInput
            aria-label="Currency"
            placeholder="USD"
            maxLength={3}
            value={m.currency ?? ''}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
            className="w-16 uppercase"
          />
          <NumberInput
            id={id}
            ariaLabel="Amount"
            value={m.amount}
            onChange={(n) => set({ amount: n ?? undefined })}
          />
        </div>
      )
    }
    case 'test_requirement':
      return <TestRequirementEditor value={value as TestReq | null} onChange={onChange} />
    case 'document': {
      const d = (value as { requirement?: PolicyValue; details?: string | null } | null) ?? {}
      return (
        <div className="flex flex-wrap items-center gap-2">
          <PolicySelect
            id={id}
            value={d.requirement ?? null}
            onChange={(r) => onChange(r ? { ...d, requirement: r } : null)}
          />
          <TextInput
            aria-label="Details"
            placeholder="Details, e.g. 2 pages max"
            value={d.details ?? ''}
            disabled={!d.requirement}
            onChange={(e) => onChange({ ...d, details: e.target.value || null })}
            className="flex-1"
          />
        </div>
      )
    }
    case 'policy':
      return <PolicySelect id={id} value={(value as PolicyValue) ?? null} onChange={onChange} />
  }
}
