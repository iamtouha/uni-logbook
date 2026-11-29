// "Log Email" sheet (also edits an email): who, about which program, when,
// the reply and the follow-up date.
import { useState } from 'react'
import {
  REPLY_LABELS,
  REPLY_STATUSES,
  addDaysToDate,
  type EmailDraft,
  type OutreachView,
  type ReplyStatus,
} from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
import { formatDay } from '../lib/people.tsx'
import {
  Button,
  ConfirmSheet,
  ErrorText,
  FormRow,
  Select,
  Sheet,
  TextArea,
  TextInput,
} from '../ui/controls.tsx'

const NEW = '__new__'

export function EmailSheet({
  email,
  programId,
  contactId,
  draft,
  reply,
  subtitle,
  today,
  followUpDays,
  onClose,
}: {
  email?: OutreachView | null
  programId?: string | null
  contactId?: string | null
  /** A sent email read from a saved email, to log. */
  draft?: EmailDraft | null
  /** A reply read from a saved email, recorded on `email`. */
  reply?: { repliedAt: string; replyMessageId: string | null } | null
  subtitle?: string
  today: string
  followUpDays: number
  onClose: () => void
}) {
  const contacts = useQuery('contacts:list')
  const programs = useQuery('programs:list', {})
  const [who, setWho] = useState(
    email?.contactId ?? draft?.contactId ?? (draft?.newContact ? NEW : (contactId ?? '')),
  )
  const [newName, setNewName] = useState(draft?.newContact?.name ?? '')
  const [newEmail, setNewEmail] = useState(draft?.newContact?.email ?? '')
  const [newRole, setNewRole] = useState('')
  const [program, setProgram] = useState(email?.programId ?? draft?.programId ?? programId ?? '')
  const [sentAt, setSentAt] = useState(email?.sentAt ?? draft?.sentAt ?? today)
  const [subject, setSubject] = useState(email?.subject ?? draft?.subject ?? '')
  const [summary, setSummary] = useState(email?.summary ?? draft?.summary ?? '')
  const [status, setStatus] = useState<ReplyStatus>(email?.replyStatus ?? 'waiting')
  const [repliedAt, setRepliedAt] = useState(reply?.repliedAt ?? email?.repliedAt ?? '')
  const [followUp, setFollowUp] = useState(email?.followUpDue ?? '')
  const [nextStep, setNextStep] = useState(email?.nextStep ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const list = contacts.data ?? []
  const effectiveWho = who || (list.length === 0 ? NEW : '')
  const autoFollowUp = /^\d{4}-\d{2}-\d{2}$/.test(sentAt)
    ? addDaysToDate(sentAt, followUpDays)
    : null

  async function save() {
    setError(null)
    setBusy(true)
    try {
      let id = effectiveWho
      if (id === NEW) {
        const c = await mutate('contacts:create', {
          name: newName.trim(),
          email: newEmail.trim() || null,
          role: newRole.trim() || null,
          programIds: program ? [program] : [],
        })
        id = c.id
        setWho(c.id)
      }
      if (!id) throw new Error('Choose who you wrote to')
      const fields = {
        contactId: id,
        programId: program || null,
        sentAt,
        subject: subject.trim() || null,
        summary: summary.trim() || null,
        replyStatus: status,
        // Blank: core uses today when the reply status changes.
        repliedAt: status === 'waiting' || status === 'no_reply' ? null : repliedAt || undefined,
        nextStep: nextStep.trim() || null,
      }
      if (email) {
        await mutate('outreach:update', {
          id: email.id,
          patch: {
            ...fields,
            followUpDue: followUp || null,
            ...(reply ? { replyMessageId: reply.replyMessageId } : {}),
          },
        })
      } else if (draft) {
        await mutate('email:log', {
          outreach: { ...fields, followUpDue: followUp || undefined, messageId: draft.messageId },
          myAddress: draft.myAddress,
          contactEmail: draft.newContact?.email ?? null,
        })
      } else {
        await mutate('outreach:log', { ...fields, followUpDue: followUp || undefined })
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
        title={email ? 'Edit Email' : 'Log Email'}
        subtitle={
          subtitle ??
          (email
            ? `To ${email.contact.name}, sent ${formatDay(email.sentAt)}`
            : 'Record an email you sent; a follow-up date is added for you.')
        }
        onClose={onClose}
        width={580}
        footer={
          <>
            {email && (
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
              disabled={
                busy ||
                !sentAt ||
                !effectiveWho ||
                (effectiveWho === NEW && !newName.trim()) ||
                (!!reply && status === 'waiting')
              }
            >
              {email ? 'Save' : 'Log Email'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-line">
          <FormRow label="To" htmlFor="email-who">
            <Select id="email-who" value={effectiveWho} onChange={(e) => setWho(e.target.value)}>
              <option value="" disabled>
                Choose a contact…
              </option>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.labName ? ` · ${c.labName}` : ''}
                </option>
              ))}
              <option value={NEW}>New contact…</option>
            </Select>
            {effectiveWho === NEW && (
              <span className="flex flex-col gap-1.5">
                <TextInput
                  aria-label="Name"
                  placeholder="Name, e.g. Dr. Jane Doe"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
                <span className="flex gap-1.5">
                  <TextInput
                    aria-label="Email address"
                    placeholder="Email address"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="flex-1"
                  />
                  <TextInput
                    aria-label="Role"
                    placeholder="Role, e.g. Professor"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    className="flex-1"
                  />
                </span>
              </span>
            )}
          </FormRow>
          <FormRow label="About" htmlFor="email-program" hint="Optional">
            <Select id="email-program" value={program} onChange={(e) => setProgram(e.target.value)}>
              <option value="">No program</option>
              {(programs.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.university} · {p.programName}
                </option>
              ))}
            </Select>
          </FormRow>
          <FormRow label="Sent on" htmlFor="email-sent">
            <TextInput
              id="email-sent"
              type="date"
              value={sentAt}
              onChange={(e) => setSentAt(e.target.value)}
              className="w-40"
            />
          </FormRow>
          <FormRow label="Subject" htmlFor="email-subject">
            <TextInput
              id="email-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </FormRow>
          <FormRow label="Summary" htmlFor="email-summary">
            <TextArea
              id="email-summary"
              rows={draft ? 5 : 2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </FormRow>
        </div>
        <div className="my-3 rounded-lg border border-line">
          <FormRow label="Reply" htmlFor="email-status">
            <span className="flex items-center gap-2">
              <Select
                id="email-status"
                autoFocus={!!reply}
                value={status}
                onChange={(e) => setStatus(e.target.value as ReplyStatus)}
              >
                {REPLY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {REPLY_LABELS[s]}
                  </option>
                ))}
              </Select>
              {status !== 'waiting' && status !== 'no_reply' && (
                <TextInput
                  aria-label="Replied on"
                  type="date"
                  value={repliedAt}
                  onChange={(e) => setRepliedAt(e.target.value)}
                  title="Replied on (blank = today)"
                />
              )}
            </span>
          </FormRow>
          <FormRow
            label="Follow up on"
            htmlFor="email-follow"
            hint={
              status !== 'waiting'
                ? 'Only emails still waiting for a reply have a follow-up.'
                : email
                  ? 'Clear it for no follow-up. It shows in the calendar and on the dashboard.'
                  : `Blank = ${followUpDays} days after sending${autoFollowUp ? ` (${formatDay(autoFollowUp)})` : ''}.`
            }
          >
            <TextInput
              id="email-follow"
              type="date"
              value={followUp}
              disabled={status !== 'waiting'}
              onChange={(e) => setFollowUp(e.target.value)}
              className="w-40"
            />
          </FormRow>
          <FormRow label="Next step" htmlFor="email-next">
            <TextInput
              id="email-next"
              value={nextStep}
              placeholder="e.g. Send writing sample"
              onChange={(e) => setNextStep(e.target.value)}
            />
          </FormRow>
        </div>
      </Sheet>
      {email && confirmDelete && (
        <ConfirmSheet
          open
          title="Delete this email?"
          message="It and its follow-up disappear from the app. They stay in the database (soft delete) and in the change history."
          confirmLabel="Delete Email"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('outreach:delete', { id: email.id }).then(onClose)}
        />
      )}
    </>
  )
}
