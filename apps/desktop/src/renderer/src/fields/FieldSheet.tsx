// Create or edit a custom field definition (global or one-off for a program).
import { useState } from 'react'
import {
  DEGREE_LEVELS,
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  TAGGABLE_TYPES,
  type DegreeLevel,
  type FieldDefinition,
  type FieldType,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { LEVEL_LABELS } from '../lib/labels.ts'
import {
  Button,
  Checkbox,
  ErrorText,
  FormRow,
  Select,
  Sheet,
  Tag,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'f_$1')
      .slice(0, 50) || ''
  )
}

type Option = { value: string; label: string }

export function FieldSheet({
  open,
  onClose,
  field,
  programId,
  onSaved,
  onDelete,
}: {
  open: boolean
  onClose: () => void
  /** Existing field to edit; omit to create. */
  field?: FieldDefinition
  /** When creating from a program, offer "only this program". */
  programId?: string
  onSaved?: (f: FieldDefinition) => void
  /** Shown as a Delete button when editing. */
  onDelete?: () => void
}) {
  const editing = !!field
  const suggestions = useQuery('programs:suggestions')
  const [label, setLabel] = useState(field?.label ?? '')
  const [key, setKey] = useState(field?.key ?? '')
  const [keyTouched, setKeyTouched] = useState(editing)
  const [type, setType] = useState<FieldType>(field?.type ?? 'text')
  const [group, setGroup] = useState(field?.group ?? 'Other')
  const [helpText, setHelpText] = useState(field?.helpText ?? '')
  const [options, setOptions] = useState<Option[]>(field?.options ?? [])
  const [levels, setLevels] = useState<DegreeLevel[]>(field?.appliesTo.degreeLevel ?? [])
  const [countries, setCountries] = useState((field?.appliesTo.country ?? []).join(', '))
  const [showInTable, setShowInTable] = useState(field?.showInTable ?? false)
  const [showAsTag, setShowAsTag] = useState(field?.showAsTag ?? false)
  const [oneOff, setOneOff] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const hasOptions = type === 'select' || type === 'multi_select'
  const taggable = TAGGABLE_TYPES.includes(type)
  const tagPreview = `${key || 'key'}:${hasOptions ? (options[0]?.value ?? 'value') : 'value'}`

  async function save() {
    setBusy(true)
    setError(null)
    const appliesTo = {
      ...(levels.length ? { degreeLevel: levels } : {}),
      ...(countries.trim()
        ? {
            country: countries
              .split(',')
              .map((c) => c.trim())
              .filter(Boolean),
          }
        : {}),
    }
    const common = {
      label: label.trim(),
      group: group.trim() || 'Other',
      helpText: helpText.trim() || null,
      options: hasOptions ? options : null,
      appliesTo,
      showInTable,
      showAsTag: taggable && showAsTag,
    }
    try {
      const saved = editing
        ? await mutate('fields:update', { id: field.id, patch: common })
        : await mutate('fields:define', {
            ...common,
            key,
            type,
            scope: oneOff && programId ? `program:${programId}` : 'global',
          })
      onSaved?.(saved)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      width={620}
      title={editing ? `Edit “${field.label}”` : 'New Field'}
      subtitle={
        editing
          ? `Key ${field.key} · ${FIELD_TYPE_LABELS[field.type]}`
          : 'A requirement you can add to any program'
      }
      footer={
        <>
          {editing && onDelete && (
            <Button variant="danger" onClick={onDelete}>
              Delete Field…
            </Button>
          )}
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => void save()}
            disabled={busy || !label.trim() || !key}
          >
            {editing ? 'Save Field' : 'Create Field'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-1">
        <div className="rounded-lg border border-[#e0e0e4]">
          <FormRow label="Label" htmlFor="f-label">
            <TextInput
              id="f-label"
              autoFocus
              value={label}
              onChange={(e) => {
                setLabel(e.target.value)
                if (!keyTouched) setKey(slugify(e.target.value))
              }}
            />
          </FormRow>
          {!editing && (
            <FormRow
              label="Key"
              htmlFor="f-key"
              hint="Used by templates, filters, tags and MCP. Cannot change later."
            >
              <TextInput
                id="f-key"
                className="font-mono"
                value={key}
                onChange={(e) => {
                  setKeyTouched(true)
                  setKey(e.target.value.toLowerCase())
                }}
              />
            </FormRow>
          )}
          {!editing && (
            <FormRow label="Type" htmlFor="f-type">
              <Select
                id="f-type"
                value={type}
                onChange={(e) => setType(e.target.value as FieldType)}
                className="w-56"
              >
                {FIELD_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {FIELD_TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            </FormRow>
          )}
          <FormRow
            label="Group"
            htmlFor="f-group"
            hint="Requirements are grouped by this, e.g. Tests, Documents, Funding."
          >
            <TextInput
              id="f-group"
              list="f-groups"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              className="w-56"
            />
            <datalist id="f-groups">
              {(
                suggestions.data?.group ?? ['Tests', 'Documents', 'Eligibility', 'Funding', 'Other']
              ).map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </FormRow>
          <FormRow label="Help text" htmlFor="f-help">
            <TextArea
              id="f-help"
              rows={2}
              value={helpText}
              onChange={(e) => setHelpText(e.target.value)}
            />
          </FormRow>
        </div>

        {hasOptions && (
          <div className="flex flex-col gap-1.5">
            <span className="mx-1 text-[13px] font-semibold">Options</span>
            <div className="rounded-lg border border-[#e0e0e4]">
              {options.map((o, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 border-b border-[#efeff2] px-3.5 py-1.5 last:border-b-0"
                >
                  <TextInput
                    aria-label="Option label"
                    placeholder="Label"
                    className="flex-1"
                    value={o.label}
                    onChange={(e) =>
                      setOptions(
                        options.map((x, j) =>
                          j === i
                            ? { label: e.target.value, value: x.value || slugify(e.target.value) }
                            : x,
                        ),
                      )
                    }
                  />
                  <TextInput
                    aria-label="Option value"
                    placeholder="value"
                    className="w-40 font-mono"
                    value={o.value}
                    onChange={(e) =>
                      setOptions(
                        options.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                      )
                    }
                  />
                  <Button size="sm" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </div>
              ))}
              <div className="px-3.5 py-1.5">
                <Button
                  size="sm"
                  onClick={() => setOptions([...options, { label: '', value: '' }])}
                >
                  Add Option
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-lg border border-[#e0e0e4]">
          <FormRow label="Shown">
            <Checkbox
              label="As a column in the Programs table"
              checked={showInTable}
              onChange={(e) => setShowInTable(e.target.checked)}
            />
            <Checkbox
              label={
                <span className="inline-flex items-center gap-1.5">
                  As a tag in lists <Tag>{tagPreview}</Tag>
                </span>
              }
              hint={taggable ? undefined : 'Not available for this field type'}
              disabled={!taggable}
              checked={taggable && showAsTag}
              onChange={(e) => setShowAsTag(e.target.checked)}
            />
          </FormRow>
          <FormRow
            label="Suggest for"
            hint="Leave empty to offer it for every program. This only filters suggestions."
          >
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {DEGREE_LEVELS.map((l) => (
                <Checkbox
                  key={l}
                  label={LEVEL_LABELS[l]}
                  checked={levels.includes(l)}
                  onChange={(e) =>
                    setLevels(e.target.checked ? [...levels, l] : levels.filter((x) => x !== l))
                  }
                />
              ))}
            </div>
            <TextInput
              aria-label="Countries"
              placeholder="Countries, comma separated"
              value={countries}
              onChange={(e) => setCountries(e.target.value)}
            />
          </FormRow>
          {!editing && programId && (
            <FormRow label="Scope">
              <Checkbox
                label="Only this program (a one-off field)"
                hint="It won’t be offered for other programs. Saving the program as a template makes it global."
                checked={oneOff}
                onChange={(e) => setOneOff(e.target.checked)}
              />
            </FormRow>
          )}
        </div>
      </div>
    </Sheet>
  )
}
