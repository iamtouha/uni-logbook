// Add a contact to a program (an existing one or a new one), or edit one.
import { useState } from 'react'
import type { Contact } from '@uni/core/shared'
import { errorMessage, mutate, useQuery } from '../lib/api.ts'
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

export function ContactSheet({
  contact,
  programId,
  linkedIds = [],
  onClose,
}: {
  /** Edit this contact; without one, add a contact to `programId`. */
  contact?: Contact | null
  programId?: string
  linkedIds?: string[]
  onClose: () => void
}) {
  const all = useQuery('contacts:list', undefined, !contact)
  const candidates = (all.data ?? []).filter((c) => !linkedIds.includes(c.id))
  const [pick, setPick] = useState(contact ? contact.id : '')
  const [name, setName] = useState(contact?.name ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const [role, setRole] = useState(contact?.role ?? '')
  const [profileUrl, setProfileUrl] = useState(contact?.profileUrl ?? '')
  const [labName, setLabName] = useState(contact?.labName ?? '')
  const [labUrl, setLabUrl] = useState(contact?.labUrl ?? '')
  const [researchFit, setResearchFit] = useState(contact?.researchFit ?? '')
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const creating = !contact && (pick === NEW || (all.data && candidates.length === 0))
  const fields = {
    name: name.trim(),
    email: email.trim() || null,
    role: role.trim() || null,
    profileUrl: profileUrl.trim() || null,
    labName: labName.trim() || null,
    labUrl: labUrl.trim() || null,
    researchFit: researchFit.trim() || null,
  }

  async function save() {
    setError(null)
    try {
      if (contact) await mutate('contacts:update', { id: contact.id, patch: fields })
      else if (creating)
        await mutate('contacts:create', { ...fields, programIds: programId ? [programId] : [] })
      else if (pick && programId) await mutate('contacts:link', { programId, contactId: pick })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <>
      <Sheet
        open={!confirmDelete}
        title={contact ? `Edit ${contact.name}` : 'Add Contact'}
        subtitle={contact ? undefined : 'A professor, supervisor or admissions contact.'}
        onClose={onClose}
        width={560}
        footer={
          <>
            {contact && (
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
              disabled={creating || contact ? !name.trim() : !pick}
            >
              {contact ? 'Save' : 'Add Contact'}
            </Button>
          </>
        }
      >
        <div className="mb-1 rounded-lg border border-[#e0e0e4]">
          {!contact && candidates.length > 0 && (
            <FormRow label="Contact" htmlFor="contact-pick">
              <Select id="contact-pick" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="" disabled>
                  Choose an existing contact…
                </option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.labName ? ` · ${c.labName}` : ''}
                  </option>
                ))}
                <option value={NEW}>New contact…</option>
              </Select>
            </FormRow>
          )}
          {(contact || creating) && (
            <>
              <FormRow label="Name" htmlFor="contact-name">
                <TextInput
                  id="contact-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </FormRow>
              <FormRow label="Email" htmlFor="contact-email">
                <TextInput
                  id="contact-email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </FormRow>
              <FormRow label="Role" htmlFor="contact-role" hint="e.g. Associate Professor">
                <TextInput
                  id="contact-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                />
              </FormRow>
              <FormRow label="Profile page" htmlFor="contact-profile">
                <TextInput
                  id="contact-profile"
                  type="url"
                  placeholder="https://"
                  value={profileUrl}
                  onChange={(e) => setProfileUrl(e.target.value)}
                />
              </FormRow>
              <FormRow label="Lab" htmlFor="contact-lab">
                <span className="flex gap-1.5">
                  <TextInput
                    id="contact-lab"
                    placeholder="Lab name"
                    value={labName}
                    onChange={(e) => setLabName(e.target.value)}
                    className="flex-1"
                  />
                  <TextInput
                    aria-label="Lab page"
                    type="url"
                    placeholder="https://"
                    value={labUrl}
                    onChange={(e) => setLabUrl(e.target.value)}
                    className="flex-1"
                  />
                </span>
              </FormRow>
              <FormRow label="Research fit" htmlFor="contact-fit">
                <TextArea
                  id="contact-fit"
                  rows={2}
                  value={researchFit}
                  onChange={(e) => setResearchFit(e.target.value)}
                />
              </FormRow>
            </>
          )}
        </div>
      </Sheet>
      {contact && confirmDelete && (
        <ConfirmSheet
          open
          title={`Delete ${contact.name}?`}
          message="Their emails and follow-ups go too, from every program. Everything stays in the database (soft delete) and in the change history."
          confirmLabel="Delete Contact"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void mutate('contacts:delete', { id: contact.id }).then(onClose)}
        />
      )}
    </>
  )
}
