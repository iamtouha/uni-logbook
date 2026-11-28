import { useState } from 'react'
import type { ExportFormat, ProgramFilter } from '@uni/core/shared'
import { call, errorMessage } from '../lib/api.ts'
import { Button, ErrorText, FormRow, Segmented, Sheet } from '../ui/controls.tsx'

export type ExportSource =
  | { viewId: string }
  | { filter: ProgramFilter; columns: string[]; sort: { id: string; desc: boolean }[] }

/** Exports a saved view, or the Programs table as shown, to .xlsx or CSV. */
export function ExportSheet({
  source,
  name,
  count,
  onClose,
}: {
  source: ExportSource
  name: string
  count: number
  onClose: () => void
}) {
  const [format, setFormat] = useState<ExportFormat>('xlsx')
  const [columns, setColumns] = useState<'visible' | 'all'>('visible')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedTo, setSavedTo] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    try {
      const r = await call('export:programs', {
        format,
        ...source,
        allColumns: columns === 'all',
      })
      if (r.saved) setSavedTo(r.path ?? '')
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
      width={460}
      title={`Export “${name}”`}
      subtitle={`${count} program${count === 1 ? '' : 's'} with the current filters and sort order.`}
      footer={
        savedTo !== null ? (
          <>
            <span className="min-w-0 flex-1 truncate text-xs text-ink-2" title={savedTo}>
              Saved to {savedTo}
            </span>
            <Button variant="primary" onClick={onClose} autoFocus>
              Done
            </Button>
          </>
        ) : (
          <>
            <ErrorText>{error}</ErrorText>
            <span className="flex-1" />
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => void run()}>
              {busy ? 'Exporting…' : 'Export…'}
            </Button>
          </>
        )
      }
    >
      <div className="rounded-lg border border-[#e0e0e4]">
        <FormRow
          label="Format"
          hint={
            format === 'xlsx' ? 'Links stay clickable.' : 'Plain text; links become URLs or names.'
          }
        >
          <Segmented
            label="Format"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'xlsx', label: 'Excel (.xlsx)' },
              { value: 'csv', label: 'CSV' },
            ]}
          />
        </FormRow>
        <FormRow
          label="Columns"
          hint={
            columns === 'all'
              ? 'Every built-in column and every custom field.'
              : 'The columns shown in the table; custom fields become columns.'
          }
        >
          <Segmented
            label="Columns"
            value={columns}
            onChange={setColumns}
            options={[
              { value: 'visible', label: 'Visible columns' },
              { value: 'all', label: 'All columns' },
            ]}
          />
        </FormRow>
      </div>
    </Sheet>
  )
}
