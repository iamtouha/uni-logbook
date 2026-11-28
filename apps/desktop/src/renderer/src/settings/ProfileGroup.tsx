// Profile editor: my test scores (checked against test requirements), GPAs,
// degrees held and the home time zone.
import { useState, type ReactNode } from 'react'
import type { Profile } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { Button, ErrorText, Group, TextInput } from '../ui/controls.tsx'
import { IconTrash } from '../ui/icons.tsx'

type TestScore = Profile['testScores'][number]
type Gpa = Profile['gpas'][number]
type DegreeHeld = Profile['degreesHeld'][number]

type ScoreRow = {
  test: string
  overall: string
  bands: string
  takenOn: string
  expiresOn: string
}
type GpaRow = { value: string; scale: string; institution: string }
type DegreeRow = { degree: string; field: string; institution: string; year: string }

const num = (s: string) => (s.trim() === '' ? null : Number(s))

function bandsText(b: Record<string, number> | null | undefined): string {
  return Object.entries(b ?? {})
    .map(([k, v]) => `${k} ${v}`)
    .join(', ')
}

/** "Listening 7.5, Writing 6" → { Listening: 7.5, Writing: 6 }. */
export function parseBands(text: string): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const part of text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const m = /^(.+?)\s*[:=]?\s*(\d+(?:\.\d+)?)$/.exec(part)
    if (!m) throw new Error(`Bands: write “Name score”, e.g. “Writing 6.5” (not “${part}”)`)
    out[m[1]!.trim()] = Number(m[2])
  }
  return Object.keys(out).length ? out : null
}

function toRows(p: Profile) {
  return {
    tz: p.homeTimezone,
    scores: p.testScores.map((s): ScoreRow => ({
      test: s.test,
      overall: s.overall == null ? '' : String(s.overall),
      bands: bandsText(s.bands),
      takenOn: s.takenOn ?? '',
      expiresOn: s.expiresOn ?? '',
    })),
    gpas: p.gpas.map((g): GpaRow => ({
      value: String(g.value),
      scale: String(g.scale),
      institution: g.institution ?? '',
    })),
    degrees: p.degreesHeld.map((d): DegreeRow => ({
      degree: d.degree,
      field: d.field ?? '',
      institution: d.institution ?? '',
      year: d.year == null ? '' : String(d.year),
    })),
  }
}

export function ProfileGroup() {
  const q = useQuery('profile:get')
  if (!q.data) return null
  return <ProfileForm key={q.data.updatedAt} profile={q.data} />
}

function ProfileForm({ profile }: { profile: Profile }) {
  const initial = toRows(profile)
  const [tz, setTz] = useState(initial.tz)
  const [scores, setScores] = useState(initial.scores)
  const [gpas, setGpas] = useState(initial.gpas)
  const [degrees, setDegrees] = useState(initial.degrees)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const dirty = JSON.stringify({ tz, scores, gpas, degrees }) !== JSON.stringify(initial)

  async function save() {
    setError(null)
    setSaved(false)
    try {
      const testScores: TestScore[] = scores
        .filter((s) => s.test.trim())
        .map((s) => ({
          test: s.test.trim(),
          overall: num(s.overall),
          bands: parseBands(s.bands),
          takenOn: s.takenOn || null,
          expiresOn: s.expiresOn || null,
        }))
      const gpaList: Gpa[] = gpas
        .filter((g) => g.value.trim())
        .map((g) => ({
          value: Number(g.value),
          scale: Number(g.scale || '4'),
          institution: g.institution.trim() || null,
        }))
      const degreeList: DegreeHeld[] = degrees
        .filter((d) => d.degree.trim())
        .map((d) => ({
          degree: d.degree.trim(),
          field: d.field.trim() || null,
          institution: d.institution.trim() || null,
          year: d.year ? Number(d.year) : null,
        }))
      await mutate('profile:update', {
        homeTimezone: tz.trim(),
        testScores,
        gpas: gpaList,
        degreesHeld: degreeList,
      })
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const head = 'px-1 pb-1 text-[11px] font-semibold text-ink-3'
  const remove = (label: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      title="Remove"
      onClick={onClick}
      className="inline-flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-black/5"
    >
      <IconTrash size={13} />
    </button>
  )

  return (
    <Group
      title="Profile"
      actions={
        <>
          {saved && !dirty && <span className="text-xs text-[#1a6b3c]">Saved</span>}
          <Button size="sm" variant="primary" disabled={!dirty} onClick={() => void save()}>
            Save Profile
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-3.5 py-3">
        <label className="flex items-center gap-3">
          <span className="w-36 text-ink-2">Home time zone</span>
          <TextInput value={tz} onChange={(e) => setTz(e.target.value)} className="w-56" />
          <span className="text-xs text-ink-3">Dates are shown in this zone</span>
        </label>

        <section aria-label="Test scores" className="flex flex-col">
          <div className="flex items-center">
            <h3 className="m-0 flex-1 text-[13px] font-semibold">Test scores</h3>
            <Button
              size="sm"
              onClick={() =>
                setScores([
                  ...scores,
                  { test: '', overall: '', bands: '', takenOn: '', expiresOn: '' },
                ])
              }
            >
              Add Score
            </Button>
          </div>
          <p className="m-0 mb-2 text-xs text-ink-3">
            Checked against each program’s test requirements: overall, band minimums and expiry
            before the deadline.
          </p>
          {scores.length > 0 && (
            <div className="grid grid-cols-[96px_64px_minmax(0,1fr)_128px_128px_24px] items-center gap-x-1.5 gap-y-1.5">
              <span className={head}>Test</span>
              <span className={head}>Overall</span>
              <span className={head}>Bands</span>
              <span className={head}>Taken</span>
              <span className={head}>Expires</span>
              <span />
              {scores.map((s, i) => {
                const set = (patch: Partial<ScoreRow>) =>
                  setScores(scores.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                return (
                  <ScoreFields
                    key={i}
                    s={s}
                    set={set}
                    remove={remove(`Remove ${s.test || 'score'}`, () =>
                      setScores(scores.filter((_, j) => j !== i)),
                    )}
                  />
                )
              })}
            </div>
          )}
        </section>

        <section aria-label="GPA" className="flex flex-col gap-1.5">
          <div className="flex items-center">
            <h3 className="m-0 flex-1 text-[13px] font-semibold">GPA</h3>
            <Button
              size="sm"
              onClick={() => setGpas([...gpas, { value: '', scale: '4', institution: '' }])}
            >
              Add GPA
            </Button>
          </div>
          {gpas.map((g, i) => {
            const set = (patch: Partial<GpaRow>) =>
              setGpas(gpas.map((x, j) => (j === i ? { ...x, ...patch } : x)))
            return (
              <div key={i} className="flex items-center gap-1.5">
                <TextInput
                  aria-label="GPA"
                  type="number"
                  step="0.01"
                  value={g.value}
                  onChange={(e) => set({ value: e.target.value })}
                  className="w-20"
                />
                <span className="text-ink-3">of</span>
                <TextInput
                  aria-label="Scale"
                  type="number"
                  step="0.1"
                  value={g.scale}
                  onChange={(e) => set({ scale: e.target.value })}
                  className="w-16"
                />
                <TextInput
                  aria-label="Institution"
                  placeholder="Institution"
                  value={g.institution}
                  onChange={(e) => set({ institution: e.target.value })}
                  className="flex-1"
                />
                {remove('Remove GPA', () => setGpas(gpas.filter((_, j) => j !== i)))}
              </div>
            )
          })}
        </section>

        <section aria-label="Degrees held" className="flex flex-col gap-1.5">
          <div className="flex items-center">
            <h3 className="m-0 flex-1 text-[13px] font-semibold">Degrees held</h3>
            <Button
              size="sm"
              onClick={() =>
                setDegrees([...degrees, { degree: '', field: '', institution: '', year: '' }])
              }
            >
              Add Degree
            </Button>
          </div>
          {degrees.map((d, i) => {
            const set = (patch: Partial<DegreeRow>) =>
              setDegrees(degrees.map((x, j) => (j === i ? { ...x, ...patch } : x)))
            return (
              <div key={i} className="flex items-center gap-1.5">
                <TextInput
                  aria-label="Degree"
                  placeholder="Degree, e.g. BSc"
                  value={d.degree}
                  onChange={(e) => set({ degree: e.target.value })}
                  className="w-24"
                />
                <TextInput
                  aria-label="Field"
                  placeholder="Field"
                  value={d.field}
                  onChange={(e) => set({ field: e.target.value })}
                  className="flex-1"
                />
                <TextInput
                  aria-label="Institution"
                  placeholder="Institution"
                  value={d.institution}
                  onChange={(e) => set({ institution: e.target.value })}
                  className="flex-1"
                />
                <TextInput
                  aria-label="Year"
                  type="number"
                  placeholder="Year"
                  value={d.year}
                  onChange={(e) => set({ year: e.target.value })}
                  className="w-20"
                />
                {remove('Remove degree', () => setDegrees(degrees.filter((_, j) => j !== i)))}
              </div>
            )
          })}
        </section>
        <ErrorText>{error}</ErrorText>
      </div>
    </Group>
  )
}

function ScoreFields({
  s,
  set,
  remove,
}: {
  s: ScoreRow
  set: (patch: Partial<ScoreRow>) => void
  remove: ReactNode
}) {
  return (
    <>
      <TextInput
        aria-label="Test"
        placeholder="e.g. IELTS"
        value={s.test}
        onChange={(e) => set({ test: e.target.value })}
      />
      <TextInput
        aria-label="Overall"
        type="number"
        step="0.5"
        value={s.overall}
        onChange={(e) => set({ overall: e.target.value })}
      />
      <TextInput
        aria-label="Bands"
        placeholder="Listening 7.5, Reading 8, Writing 6, Speaking 7"
        value={s.bands}
        onChange={(e) => set({ bands: e.target.value })}
      />
      <TextInput
        aria-label="Taken on"
        type="date"
        value={s.takenOn}
        onChange={(e) => set({ takenOn: e.target.value })}
      />
      <TextInput
        aria-label="Expires on"
        type="date"
        value={s.expiresOn}
        onChange={(e) => set({ expiresOn: e.target.value })}
      />
      {remove}
    </>
  )
}
