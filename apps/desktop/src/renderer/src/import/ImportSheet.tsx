// Spreadsheet import: map each column, preview the dry run, then import.
// The file itself stays in the main process; this sheet sends the mapping.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  CONTACT_IMPORT_FIELDS,
  DATE_EVENT_KINDS,
  FIELD_TYPE_LABELS,
  FIELD_TYPES,
  PROGRAM_IMPORT_FIELDS,
  TAGGABLE_TYPES,
  applyPreset,
  suggestMapping,
  type ColumnTarget,
  type ContactImportField,
  type DateEventKind,
  type FieldDefinition,
  type FieldType,
  type ImportFile,
  type ImportMapping,
  type ImportPreview,
  type ProgramImportField,
  type SpreadsheetImportResult,
} from '@uni/core/shared'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { DATE_KIND_LABELS } from '../lib/labels.ts'
import {
  Badge,
  Button,
  Checkbox,
  ErrorText,
  Group,
  Segmented,
  Select,
  Sheet,
  TextInput,
  cx,
} from '../ui/controls.tsx'

const PROGRAM_LABELS: Record<ProgramImportField, string> = {
  university: 'University',
  department: 'Department',
  university_department: 'University — Department (split)',
  programName: 'Program name',
  country: 'Country',
  city: 'City',
  degree: 'Degree',
  degreeLevel: 'Degree level',
  programType: 'Program type',
  intake: 'Intake',
  languageOfInstruction: 'Language of instruction',
  programUrl: 'Program link',
  portalUrl: 'Portal link',
  funding: 'Funding route (model + notes)',
  fundingModel: 'Funding model',
  fundingNotes: 'Funding notes',
  priority: 'Priority',
  stage: 'Stage / status',
  notes: 'Notes',
  tags: 'Tags',
}

const CONTACT_LABELS: Record<ContactImportField, string> = {
  name: 'Contact name (link → profile)',
  lab: 'Lab (link → lab page)',
  research_fit: 'Research fit',
  email: 'Email',
  role: 'Role',
}

/** Opens the file dialog in main. Returns null when cancelled. */
export function openImportFile(): Promise<ImportFile | null> {
  return call('import:open')
}

function encode(t: ColumnTarget, fields: FieldDefinition[]): string {
  switch (t.kind) {
    case 'program':
      return `program:${t.field}`
    case 'contact':
      return `contact:${t.field}`
    case 'field':
      return fields.some((f) => f.key === t.key) ? `field:${t.key}` : 'new_field'
    default:
      return t.kind
  }
}

function slug(header: string): string {
  const s = header
    .toLowerCase()
    .replace(/\((hyper)?links?\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 50)
  return s || 'field'
}

function decode(value: string, header: string, prev: ColumnTarget): ColumnTarget {
  if (value === 'ignore') return { kind: 'ignore' }
  if (value === 'ranking') {
    const year = /\b(19|20|21)\d{2}\b/.exec(header)?.[0]
    return prev.kind === 'ranking'
      ? prev
      : {
          kind: 'ranking',
          system: header.split(/\s/)[0] || 'Ranking',
          year: year ? Number(year) : null,
        }
  }
  if (value === 'date') {
    return prev.kind === 'date'
      ? prev
      : { kind: 'date', eventKind: 'final_deadline', timezone: null }
  }
  if (value === 'date_note') {
    return prev.kind === 'date_note' ? prev : { kind: 'date_note', eventKind: 'final_deadline' }
  }
  if (value === 'new_field') {
    return {
      kind: 'field',
      key: slug(header),
      create: {
        label: header.slice(0, 100),
        type: 'text',
        group: 'Other',
        showAsTag: false,
        showInTable: true,
      },
    }
  }
  const [kind, rest] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
  if (kind === 'program') return { kind: 'program', field: rest as ProgramImportField }
  if (kind === 'contact') return { kind: 'contact', field: rest as ContactImportField }
  return { kind: 'field', key: rest }
}

const TIMEZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

function TargetEditor({
  header,
  target,
  fields,
  onChange,
}: {
  header: string
  target: ColumnTarget
  fields: FieldDefinition[]
  onChange: (t: ColumnTarget) => void
}) {
  const kindSelect = (kind: DateEventKind, set: (k: DateEventKind) => void) => (
    <Select
      aria-label={`Event kind for ${header}`}
      value={kind}
      onChange={(e) => set(e.target.value as DateEventKind)}
      className="w-40"
    >
      {DATE_EVENT_KINDS.map((k) => (
        <option key={k} value={k}>
          {DATE_KIND_LABELS[k]}
        </option>
      ))}
    </Select>
  )
  switch (target.kind) {
    case 'ranking':
      return (
        <div className="flex gap-1.5">
          <TextInput
            aria-label={`Ranking system for ${header}`}
            value={target.system}
            onChange={(e) => onChange({ ...target, system: e.target.value })}
            className="w-24"
            placeholder="System"
          />
          <TextInput
            aria-label={`Ranking year for ${header}`}
            value={target.year ?? ''}
            onChange={(e) =>
              onChange({ ...target, year: e.target.value ? Number(e.target.value) || null : null })
            }
            className="w-16"
            placeholder="Year"
            inputMode="numeric"
          />
        </div>
      )
    case 'date':
      return (
        <div className="flex flex-wrap gap-1.5">
          {kindSelect(target.eventKind, (eventKind) => onChange({ ...target, eventKind }))}
          <TextInput
            aria-label={`Time zone for ${header}`}
            list="import-timezones"
            value={target.timezone ?? ''}
            onChange={(e) => onChange({ ...target, timezone: e.target.value.trim() || null })}
            className="w-44"
            placeholder="Guess from location"
          />
        </div>
      )
    case 'date_note':
      return kindSelect(target.eventKind, (eventKind) => onChange({ ...target, eventKind }))
    case 'field': {
      const existing = fields.find((f) => f.key === target.key)
      const own = (
        <Checkbox
          label="My own values"
          title="Count these values as verified (e.g. a tier you assign yourself)"
          checked={target.ownValue === true}
          onChange={(e) => onChange({ ...target, ownValue: e.target.checked || undefined })}
        />
      )
      if (existing) return own
      const create = target.create ?? {
        label: header,
        type: 'text' as FieldType,
        group: 'Other',
        showAsTag: false,
        showInTable: true,
      }
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <TextInput
            aria-label={`New field key for ${header}`}
            value={target.key}
            onChange={(e) => onChange({ ...target, key: e.target.value })}
            className="w-28 font-mono text-xs"
          />
          <Select
            aria-label={`New field type for ${header}`}
            value={create.type}
            onChange={(e) => {
              const type = e.target.value as FieldType
              onChange({
                ...target,
                create: {
                  ...create,
                  type,
                  showAsTag: create.showAsTag && TAGGABLE_TYPES.includes(type),
                },
              })
            }}
            className="w-32"
          >
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {FIELD_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
          <Checkbox
            label="Tag"
            disabled={!TAGGABLE_TYPES.includes(create.type)}
            checked={create.showAsTag ?? false}
            onChange={(e) =>
              onChange({ ...target, create: { ...create, showAsTag: e.target.checked } })
            }
          />
          {own}
        </div>
      )
    }
    default:
      return null
  }
}

function MappingStep({
  file,
  sheetName,
  setSheetName,
  mapping,
  setMapping,
  fields,
}: {
  file: ImportFile
  sheetName: string
  setSheetName: (s: string) => void
  mapping: ImportMapping
  setMapping: (m: ImportMapping) => void
  fields: FieldDefinition[]
}) {
  const presets = useQuery('import:listPresets')
  const [presetName, setPresetName] = useState('')
  const [chosen, setChosen] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const sheet = file.sheets.find((s) => s.name === sheetName) ?? file.sheets[0]!
  const globalFields = fields.filter((f) => f.scope === 'global')

  function choosePreset(name: string) {
    setChosen(name)
    const p = presets.data?.find((x) => x.name === name)
    setMapping(p ? applyPreset(sheet.headers, p.mapping) : suggestMapping(sheet.headers))
  }

  async function savePreset() {
    try {
      await mutate('import:savePreset', { name: presetName.trim(), mapping })
      setChosen(presetName.trim())
      setMessage(`Saved “${presetName.trim()}”`)
      setPresetName('')
    } catch (err) {
      setMessage(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-col gap-4 pb-1">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {file.sheets.length > 1 && (
          <>
            <span className="text-ink-2">Sheet</span>
            <Select
              aria-label="Sheet"
              value={sheet.name}
              onChange={(e) => {
                setSheetName(e.target.value)
                const next = file.sheets.find((s) => s.name === e.target.value)!
                setMapping(suggestMapping(next.headers))
                setChosen('')
              }}
              className="w-36"
            >
              {file.sheets.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({s.rowCount})
                </option>
              ))}
            </Select>
            <span className="mx-1 h-4 w-px bg-[#d4d4d9]" />
          </>
        )}
        <span className="text-ink-2">Mapping</span>
        <Select
          aria-label="Mapping preset"
          value={chosen}
          onChange={(e) => choosePreset(e.target.value)}
          className="w-48"
        >
          <option value="">Suggested</option>
          {presets.data?.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </Select>
        {chosen && (
          <Button
            size="sm"
            variant="danger"
            onClick={() =>
              void mutate('import:deletePreset', { name: chosen }).then(() => choosePreset(''))
            }
          >
            Delete Preset
          </Button>
        )}
        <span className="flex-1" />
        <TextInput
          aria-label="Preset name"
          placeholder="Preset name"
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
          className="w-40"
        />
        <Button size="sm" disabled={!presetName.trim()} onClick={() => void savePreset()}>
          Save Mapping as Preset
        </Button>
      </div>
      {message && <p className="m-0 -mt-2 text-xs text-ink-3">{message}</p>}

      <div className="overflow-hidden rounded-lg border border-[#e0e0e4]">
        <table className="w-full border-collapse text-xs" style={{ tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 190 }} />
            <col style={{ width: 170 }} />
            <col style={{ width: 220 }} />
            <col />
          </colgroup>
          <thead>
            <tr className="bg-[#f7f7f8] text-left text-[11px] text-ink-2">
              <th className="h-6 px-3 font-semibold">Column</th>
              <th className="px-2 font-semibold">Sample</th>
              <th className="px-2 font-semibold">Import as</th>
              <th className="px-2 font-semibold">Options</th>
            </tr>
          </thead>
          <tbody>
            {sheet.headers.map((h, i) => {
              const target = mapping.columns[h] ?? { kind: 'ignore' as const }
              const sample = sheet.sample.map((r) => r[h]).find(Boolean) ?? ''
              const set = (t: ColumnTarget) =>
                setMapping({ ...mapping, columns: { ...mapping.columns, [h]: t } })
              return (
                <tr
                  key={h}
                  className={cx(
                    'border-t border-[#efeff2] align-top',
                    i % 2 === 1 && 'bg-[#fafafb]',
                    target.kind === 'ignore' && 'text-ink-3',
                  )}
                >
                  <td className="px-3 py-1.5">
                    <span className="font-medium break-words">{h}</span>
                    {sheet.linkedHeaders.includes(h) && (
                      <span className="ml-1.5">
                        <Badge tone="blue">links</Badge>
                      </span>
                    )}
                  </td>
                  <td className="truncate px-2 py-1.5 text-ink-2" title={sample}>
                    {sample}
                  </td>
                  <td className="px-2 py-1">
                    <Select
                      aria-label={`Import ${h} as`}
                      value={encode(target, fields)}
                      onChange={(e) => set(decode(e.target.value, h, target))}
                      className="w-full"
                    >
                      <option value="ignore">Ignore</option>
                      <optgroup label="Program">
                        {PROGRAM_IMPORT_FIELDS.map((f) => (
                          <option key={f} value={`program:${f}`}>
                            {PROGRAM_LABELS[f]}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Ranking, contact, dates">
                        <option value="ranking">Ranking</option>
                        {CONTACT_IMPORT_FIELDS.map((f) => (
                          <option key={f} value={`contact:${f}`}>
                            {CONTACT_LABELS[f]}
                          </option>
                        ))}
                        <option value="date">Date event</option>
                        <option value="date_note">Note on a date event</option>
                      </optgroup>
                      <optgroup label="Custom fields">
                        <option value="new_field">New field…</option>
                        {globalFields.map((f) => (
                          <option key={f.id} value={`field:${f.key}`}>
                            {f.label} ({FIELD_TYPE_LABELS[f.type]})
                          </option>
                        ))}
                      </optgroup>
                    </Select>
                  </td>
                  <td className="px-2 py-1">
                    <TargetEditor header={h} target={target} fields={fields} onChange={set} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 text-[13px]">
        <span className="text-ink-2">Dates with no location to guess from use</span>
        <TextInput
          aria-label="Fallback time zone"
          list="import-timezones"
          value={mapping.fallbackTimezone ?? ''}
          onChange={(e) =>
            setMapping({ ...mapping, fallbackTimezone: e.target.value.trim() || null })
          }
          placeholder="My home time zone"
          className="w-48"
        />
      </div>
      <datalist id="import-timezones">
        {TIMEZONES.map((tz) => (
          <option key={tz} value={tz} />
        ))}
      </datalist>
    </div>
  )
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: 'amber' | 'gray' }) {
  return (
    <div className="flex flex-col px-4 py-2.5">
      <span
        className={cx(
          'text-[20px] font-semibold tabular-nums',
          tone === 'amber' && n > 0 && 'text-[#8a4b00]',
          tone === 'gray' && 'text-ink-2',
        )}
      >
        {n}
      </span>
      <span className="text-xs text-ink-3">{label}</span>
    </div>
  )
}

function PreviewStep({
  preview,
  skipDuplicates,
  setSkipDuplicates,
}: {
  preview: ImportPreview
  skipDuplicates: boolean
  setSkipDuplicates: (v: boolean) => void
}) {
  const [show, setShow] = useState<'all' | 'warnings' | 'skipped'>('all')
  const rows = preview.rows.filter((r) =>
    show === 'warnings' ? r.warnings.length > 0 : show === 'skipped' ? r.action === 'skip' : true,
  )
  return (
    <div className="flex flex-col gap-4 pb-1">
      <div className="flex divide-x divide-[#efeff2] rounded-lg border border-[#e0e0e4]">
        <Stat n={preview.counts.create} label="programs to create" />
        <Stat n={preview.counts.skip} label="rows skipped" tone="gray" />
        <Stat n={preview.counts.warnings} label="warnings" tone="amber" />
        <Stat n={preview.counts.unverified} label="unverified values" tone="amber" />
      </div>

      {(preview.newFields.length > 0 || preview.optionAdds.length > 0) && (
        <Group title="Fields">
          {preview.newFields.map((f) => (
            <div
              key={f.key}
              className="flex items-baseline gap-2 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
            >
              <Badge tone="green">New</Badge>
              <span className="font-medium">{f.label}</span>
              <span className="font-mono text-xs text-ink-3">{f.key}</span>
              <span className="text-xs text-ink-2">{FIELD_TYPE_LABELS[f.type]}</span>
              {f.showAsTag && <Badge tone="blue">shown as tag</Badge>}
              {f.options.length > 0 && (
                <span className="truncate text-xs text-ink-2">Options: {f.options.join(', ')}</span>
              )}
            </div>
          ))}
          {preview.optionAdds.map((f) => (
            <div
              key={f.key}
              className="flex items-baseline gap-2 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
            >
              <Badge tone="gray">Options</Badge>
              <span className="font-medium">{f.label}</span>
              <span className="text-xs text-ink-2">adds {f.options.join(', ')}</span>
            </div>
          ))}
        </Group>
      )}

      <div className="flex items-center gap-3">
        <Segmented
          label="Rows to show"
          value={show}
          onChange={setShow}
          options={[
            { value: 'all', label: `All rows (${preview.rows.length})` },
            { value: 'warnings', label: 'With warnings' },
            { value: 'skipped', label: 'Skipped' },
          ]}
        />
        <span className="flex-1" />
        <Checkbox
          label="Skip rows already in the tracker"
          checked={skipDuplicates}
          onChange={(e) => setSkipDuplicates(e.target.checked)}
        />
      </div>

      <div className="overflow-hidden rounded-lg border border-[#e0e0e4]">
        <table className="w-full border-collapse text-xs" style={{ tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: 230 }} />
            <col />
            <col style={{ width: 200 }} />
          </colgroup>
          <thead>
            <tr className="bg-[#f7f7f8] text-left text-[11px] text-ink-2">
              <th className="h-6 px-3 font-semibold">Row</th>
              <th className="px-2 font-semibold">Program</th>
              <th className="px-2 font-semibold">Creates</th>
              <th className="px-2 font-semibold">Check</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.rowNumber}
                className={cx(
                  'border-t border-[#efeff2] align-top',
                  r.action === 'skip' && 'bg-[#f7f7f9] text-ink-3',
                )}
              >
                <td className="px-3 py-1.5 tabular-nums text-ink-3">{r.rowNumber}</td>
                <td className="px-2 py-1.5">
                  <div className="font-medium break-words">{r.university || '—'}</div>
                  {r.department && <div className="text-ink-2 break-words">{r.department}</div>}
                  <div className="break-words text-ink-3">
                    {r.programName}
                    {r.country ? ` · ${r.country}` : ''}
                  </div>
                  {r.action === 'skip' && (
                    <div className="mt-1">
                      <Badge tone="gray">Skipped: {r.reason}</Badge>
                    </div>
                  )}
                </td>
                <td className="px-2 py-1.5">
                  <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                    {r.details.map((d, i) => (
                      <li key={i} className="break-words">
                        {d}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-col gap-1">
                    {r.warnings.map((w, i) => (
                      <span key={i} className="break-words text-[#8a4b00]">
                        ⚠︎ {w}
                      </span>
                    ))}
                    {r.unverified.length > 0 && (
                      <span className="flex flex-wrap gap-1">
                        {r.unverified.map((u) => (
                          <Badge key={u} tone="amber">
                            {u}
                          </Badge>
                        ))}
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="m-0 px-3.5 py-3 text-ink-3">No rows.</p>}
      </div>
      {preview.ignoredColumns.length > 0 && (
        <p className="m-0 text-xs text-ink-3">
          Ignored columns: {preview.ignoredColumns.join(', ')}
        </p>
      )}
    </div>
  )
}

/** The import sheet for a file already opened with openImportFile(). */
export function ImportSheet({
  file,
  onClose,
  onImported,
}: {
  file: ImportFile
  onClose: () => void
  onImported: (r: SpreadsheetImportResult) => void
}) {
  const fields = useQuery('fields:list')
  const [sheetName, setSheetName] = useState(file.sheet)
  const sheet = file.sheets.find((s) => s.name === sheetName) ?? file.sheets[0]!
  const [mapping, setMapping] = useState<ImportMapping>(() => suggestMapping(sheet.headers))
  const [step, setStep] = useState<'map' | 'preview'>('map')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useMemo(
    () => ({ token: file.token, sheet: sheet.name, mapping, options: { skipDuplicates } }),
    [file.token, sheet.name, mapping, skipDuplicates],
  )

  // Re-run the dry run when the duplicate option changes on the preview step.
  useEffect(() => {
    if (step !== 'preview') return
    let cancelled = false
    call('import:preview', request).then(
      (p) => !cancelled && setPreview(p),
      (err: unknown) => !cancelled && setError(errorMessage(err)),
    )
    return () => {
      cancelled = true
    }
  }, [step, request])

  function close() {
    void call('import:close', { token: file.token })
    onClose()
  }

  async function runPreview() {
    setBusy(true)
    setError(null)
    try {
      setPreview(await call('import:preview', request))
      setStep('preview')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function runImport() {
    setBusy(true)
    setError(null)
    try {
      onImported(await mutate('import:run', request))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  let footer: ReactNode
  if (step === 'map') {
    footer = (
      <>
        <ErrorText>{error}</ErrorText>
        <span className="flex-1" />
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || !fields.data} onClick={() => void runPreview()}>
          {busy ? 'Checking…' : 'Preview Import'}
        </Button>
      </>
    )
  } else {
    const n = preview?.counts.create ?? 0
    footer = (
      <>
        <ErrorText>{error}</ErrorText>
        <span className="flex-1" />
        <Button onClick={() => setStep('map')}>Back</Button>
        <Button variant="primary" disabled={busy || n === 0} onClick={() => void runImport()}>
          {busy ? 'Importing…' : `Import ${n} Program${n === 1 ? '' : 's'}`}
        </Button>
      </>
    )
  }

  return (
    <Sheet
      open
      onClose={close}
      width={980}
      title={step === 'map' ? 'Import Spreadsheet: Map Columns' : 'Import Spreadsheet: Preview'}
      subtitle={
        <>
          {file.fileName} · sheet “{sheet.name}” · {sheet.rowCount} rows
          {step === 'preview' && ' · dry run, nothing is written until you import'}
        </>
      }
      footer={footer}
    >
      {step === 'map' && fields.data && (
        <MappingStep
          file={file}
          sheetName={sheet.name}
          setSheetName={setSheetName}
          mapping={mapping}
          setMapping={setMapping}
          fields={fields.data}
        />
      )}
      {step === 'preview' && preview && (
        <PreviewStep
          preview={preview}
          skipDuplicates={skipDuplicates}
          setSkipDuplicates={setSkipDuplicates}
        />
      )}
    </Sheet>
  )
}
