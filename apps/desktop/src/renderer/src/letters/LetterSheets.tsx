// Sheets for letter requests and recommenders, shared by the Recommenders
// screen and a program's Letters tab.
import { useState } from 'react'
import {
  LETTER_LABELS,
  LETTER_STATUSES,
  type LetterStatus,
  type LetterView,
  type Recommender,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import {
  Button,
  ConfirmSheet,
  ErrorText,
  FormRow,
  Select,
  Sheet,
  TextInput,
} from '../ui/controls.tsx'

const NEW = '__new__'

export function LetterSheet({
  letter,
  programId,
  recommenderId,
  today,
  onClose,
}: {
  letter?: LetterView | null
  programId?: string
  recommenderId?: string
  today: string
  onClose: () => void
}) {
  const recommenders = useQuery('recommenders:list')
  const programs = useQuery('programs:list', {})
  const [who, setWho] = useState(letter?.recommenderId ?? recommenderId ?? '')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [relation, setRelation] = useState('')
  const [program, setProgram] = useState(letter?.programId ?? programId ?? '')
  const [status, setStatus] = useState<LetterStatus>(letter?.status ?? 'pending')
  const [requestedAt, setRequestedAt] = useState(letter?.requestedAt ?? (letter ? '' : today))
  const [reminderDue, setReminderDue] = useState(letter?.reminderDue ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const people = recommenders.data ?? []
  const effectiveWho = who || (people.length === 0 && !letter ? NEW : '')

  async function save() {
    setError(null)
    setBusy(true)
    try {
      if (letter) {
        await mutate('letters:update', {
          id: letter.id,
          patch: { status, requestedAt: requestedAt || null, reminderDue: reminderDue || null },
        })
      } else {
        let id = effectiveWho
        if (id === NEW) {
          const r = await mutate('recommenders:create', {
            name: name.trim(),
            email: email.trim() || null,
            relation: relation.trim() || null,
          })
          id = r.id
          setWho(r.id)
        }
        if (!id) throw new Error('Choose a recommender')
        if (!program) throw new Error('Choose a program')
        await mutate('letters:create', {
          recommenderId: id,
          programId: program,
          status,
          requestedAt: requestedAt || null,
          reminderDue: reminderDue || null,
        })
      }
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Sheet
        open={!confirmDelete}
        title={letter ? `Letter from ${letter.recommender.name}` : 'Request Letter'}
        subtitle={
          letter
            ? `${letter.program.university} · ${letter.program.programName}`
            : 'Track a recommendation letter for one program.'
        }
        onClose={onClose}
        width={520}
        footer={
          <>
            {letter && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              disabled={busy || (!letter && (!effectiveWho || !program))}
            >
              {letter ? 'Save' : 'Add Request'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-[#e0e0e4]">
          {!letter && (
            <>
              <FormRow label="Recommender" htmlFor="letter-who">
                <Select
                  id="letter-who"
                  value={effectiveWho}
                  onChange={(e) => setWho(e.target.value)}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  {people.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.relation ? ` · ${r.relation}` : ''}
                    </option>
                  ))}
                  <option value={NEW}>New recommender…</option>
                </Select>
                {effectiveWho === NEW && (
                  <span className="flex flex-col gap-1.5">
                    <TextInput
                      aria-label="Name"
                      placeholder="Name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoFocus
                    />
                    <span className="flex gap-1.5">
                      <TextInput
                        aria-label="Email address"
                        placeholder="Email address"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="flex-1"
                      />
                      <TextInput
                        aria-label="Relation"
                        placeholder="e.g. Thesis supervisor"
                        value={relation}
                        onChange={(e) => setRelation(e.target.value)}
                        className="flex-1"
                      />
                    </span>
                  </span>
                )}
              </FormRow>
              <FormRow label="Program" htmlFor="letter-program">
                <Select
                  id="letter-program"
                  value={program}
                  disabled={!!programId}
                  onChange={(e) => setProgram(e.target.value)}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  {(programs.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.university} · {p.programName}
                    </option>
                  ))}
                </Select>
              </FormRow>
            </>
          )}
          <FormRow label="Status" htmlFor="letter-status">
            <Select
              id="letter-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as LetterStatus)}
            >
              {LETTER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {LETTER_LABELS[s]}
                </option>
              ))}
            </Select>
          </FormRow>
          <FormRow label="Requested on" htmlFor="letter-requested">
            <TextInput
              id="letter-requested"
              type="date"
              value={requestedAt}
              onChange={(e) => setRequestedAt(e.target.value)}
              className="w-40"
            />
          </FormRow>
          <FormRow
            label="Remind on"
            htmlFor="letter-remind"
            hint="Adds a reminder to the calendar until the letter is submitted."
          >
            <span className="flex items-center gap-2">
              <TextInput
                id="letter-remind"
                type="date"
                value={reminderDue}
                onChange={(e) => setReminderDue(e.target.value)}
                className="w-40"
              />
              {reminderDue && (
                <Button size="sm" variant="plain" onClick={() => setReminderDue('')}>
                  Clear
                </Button>
              )}
            </span>
          </FormRow>
        </div>
      </Sheet>
      {letter && confirmDelete && (
        <ConfirmSheet
          open
          title="Delete this letter request?"
          message="It and its reminder disappear from the app. They stay in the database (soft delete) and in the change history."
          confirmLabel="Delete Request"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('letters:delete', { id: letter.id }).then(onClose)}
        />
      )}
    </>
  )
}

export function RecommenderSheet({
  recommender,
  onClose,
}: {
  recommender: Recommender | null
  onClose: () => void
}) {
  const [name, setName] = useState(recommender?.name ?? '')
  const [email, setEmail] = useState(recommender?.email ?? '')
  const [relation, setRelation] = useState(recommender?.relation ?? '')
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  async function save() {
    setError(null)
    const fields = {
      name: name.trim(),
      email: email.trim() || null,
      relation: relation.trim() || null,
    }
    try {
      if (recommender) await mutate('recommenders:update', { id: recommender.id, patch: fields })
      else await mutate('recommenders:create', fields)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <>
      <Sheet
        open={!confirmDelete}
        title={recommender ? `Edit ${recommender.name}` : 'Add Recommender'}
        onClose={onClose}
        width={460}
        footer={
          <>
            {recommender && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()} disabled={!name.trim()}>
              {recommender ? 'Save' : 'Add'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-[#e0e0e4]">
          <FormRow label="Name" htmlFor="rec-name">
            <TextInput
              id="rec-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </FormRow>
          <FormRow label="Email" htmlFor="rec-email">
            <TextInput id="rec-email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormRow>
          <FormRow label="Relation" htmlFor="rec-rel" hint="e.g. Thesis supervisor, Manager">
            <TextInput
              id="rec-rel"
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
            />
          </FormRow>
        </div>
      </Sheet>
      {recommender && confirmDelete && (
        <ConfirmSheet
          open
          title={`Delete ${recommender.name}?`}
          message="Their letter requests and reminders go too. Everything stays in the database (soft delete) and in the change history."
          confirmLabel="Delete Recommender"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('recommenders:delete', { id: recommender.id }).then(onClose)}
        />
      )}
    </>
  )
}
