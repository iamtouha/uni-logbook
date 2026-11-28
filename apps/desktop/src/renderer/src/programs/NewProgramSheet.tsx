import { useState } from 'react'
import { DEGREE_LEVELS, PROGRAM_TYPES, type DegreeLevel, type ProgramType } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { LEVEL_LABELS, TYPE_LABELS } from '../lib/labels.ts'
import { Button, Checkbox, ErrorText, FormRow, Select, Sheet, TextInput } from '../ui/controls.tsx'

/** Creates a program; optional templates are applied next, with a preview. */
export function NewProgramSheet({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (programId: string, name: string, templateIds: string[]) => void
}) {
  const suggestions = useQuery('programs:suggestions')
  const templates = useQuery('templates:list')
  const [university, setUniversity] = useState('')
  const [department, setDepartment] = useState('')
  const [programName, setProgramName] = useState('')
  const [degree, setDegree] = useState('')
  const [degreeLevel, setDegreeLevel] = useState<DegreeLevel>('masters')
  const [programType, setProgramType] = useState<ProgramType>('degree')
  const [country, setCountry] = useState('')
  const [intake, setIntake] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function create() {
    setBusy(true)
    setError(null)
    try {
      const p = await mutate('programs:create', {
        university,
        programName,
        department: department || null,
        degree: degree || null,
        degreeLevel,
        programType,
        country: country || null,
        intake: intake || null,
      })
      onCreated(p.id, `${p.university} · ${p.programName}`, chosen)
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
      width={560}
      title="New Program"
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => void create()}
            disabled={busy || !university.trim() || !programName.trim()}
          >
            {chosen.length ? 'Create and Preview Templates' : 'Create Program'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div className="rounded-lg border border-[#e0e0e4]">
          <FormRow label="University" htmlFor="np-uni">
            <TextInput
              id="np-uni"
              autoFocus
              value={university}
              onChange={(e) => setUniversity(e.target.value)}
            />
          </FormRow>
          <FormRow label="Department" htmlFor="np-dep">
            <TextInput
              id="np-dep"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            />
          </FormRow>
          <FormRow label="Program" htmlFor="np-prog">
            <TextInput
              id="np-prog"
              placeholder="e.g. PhD Computer Science"
              value={programName}
              onChange={(e) => setProgramName(e.target.value)}
            />
          </FormRow>
          <FormRow label="Degree" htmlFor="np-degree">
            <TextInput
              id="np-degree"
              list="np-degrees"
              placeholder="e.g. MSc"
              value={degree}
              onChange={(e) => setDegree(e.target.value)}
              className="w-40"
            />
            <datalist id="np-degrees">
              {(suggestions.data?.degree ?? []).map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </FormRow>
          <FormRow label="Level and type">
            <div className="flex gap-2">
              <Select
                aria-label="Degree level"
                value={degreeLevel}
                onChange={(e) => setDegreeLevel(e.target.value as DegreeLevel)}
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
                value={programType}
                onChange={(e) => setProgramType(e.target.value as ProgramType)}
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
          <FormRow label="Country" htmlFor="np-country">
            <TextInput
              id="np-country"
              list="np-countries"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-56"
            />
            <datalist id="np-countries">
              {(suggestions.data?.country ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </FormRow>
          <FormRow label="Intake" htmlFor="np-intake">
            <TextInput
              id="np-intake"
              placeholder="e.g. Fall 2027, WS 2027/28"
              value={intake}
              onChange={(e) => setIntake(e.target.value)}
              className="w-56"
            />
          </FormRow>
        </div>
        {(templates.data?.length ?? 0) > 0 && (
          <div className="rounded-lg border border-[#e0e0e4]">
            <FormRow
              label="Start from templates"
              hint="Applied in this order; you’ll see a preview first."
            >
              {templates.data!.map((t) => (
                <Checkbox
                  key={t.id}
                  label={`${t.name} (${t.fieldCount} fields)`}
                  checked={chosen.includes(t.id)}
                  onChange={(e) =>
                    setChosen(
                      e.target.checked ? [...chosen, t.id] : chosen.filter((x) => x !== t.id),
                    )
                  }
                />
              ))}
            </FormRow>
          </div>
        )}
      </div>
    </Sheet>
  )
}
