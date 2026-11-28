// Fields that save when they lose focus, and drag-to-reorder for lists.
import {
  useState,
  type DragEvent,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { errorMessage } from '../lib/api.ts'
import { ErrorText, TextArea, TextInput } from './controls.tsx'

/** Local text that follows the saved value until edited, saved on blur when changed. */
function useDraft(value: string, onSave: (v: string) => Promise<unknown>) {
  const [draft, setDraft] = useState(value)
  const [saved, setSaved] = useState(value)
  const [error, setError] = useState<string | null>(null)
  if (value !== saved) {
    setSaved(value)
    setDraft(value)
  }
  const commit = () => {
    if (draft === value) return
    onSave(draft).then(
      () => setError(null),
      (err: unknown) => setError(errorMessage(err)),
    )
  }
  return { draft, setDraft, commit, error }
}

type DraftProps = { value: string | null | undefined; onSave: (v: string) => Promise<unknown> }

export function DraftInput({
  value,
  onSave,
  ...rest
}: DraftProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const d = useDraft(value ?? '', onSave)
  return (
    <>
      <TextInput
        {...rest}
        value={d.draft}
        onChange={(e) => d.setDraft(e.target.value)}
        onBlur={d.commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <ErrorText>{d.error}</ErrorText>
    </>
  )
}

export function DraftTextArea({
  value,
  onSave,
  ...rest
}: DraftProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const d = useDraft(value ?? '', onSave)
  return (
    <>
      <TextArea
        {...rest}
        value={d.draft}
        onChange={(e) => d.setDraft(e.target.value)}
        onBlur={d.commit}
      />
      <ErrorText>{d.error}</ErrorText>
    </>
  )
}

/**
 * Drag-to-reorder: spread `item(id)` on each row; `onReorder` gets the new id
 * order when a row is dropped on another.
 */
export function useDragList(ids: string[], onReorder: (ids: string[]) => void) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  return {
    over,
    dragging,
    item: (id: string) => ({
      draggable: true,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/x-uni-row', id)
        setDragging(id)
      },
      onDragOver: (e: DragEvent) => {
        if (!dragging) return
        e.preventDefault()
        setOver(id)
      },
      onDragEnd: () => {
        setDragging(null)
        setOver(null)
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault()
        const from = dragging
        setDragging(null)
        setOver(null)
        if (!from || from === id) return
        const next = ids.filter((x) => x !== from)
        // Takes the target's place: moving down lands after it, moving up before it.
        next.splice(ids.indexOf(id), 0, from)
        onReorder(next)
      },
    }),
  }
}
