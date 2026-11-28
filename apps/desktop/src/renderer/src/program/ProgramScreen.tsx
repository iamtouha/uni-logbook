import { useState } from 'react'
import { STAGES, type Stage } from '@uni/core/shared'
import { mutate, useQuery } from '../lib/api.ts'
import { STAGE_LABELS } from '../lib/labels.ts'
import { useNav, type ProgramTab } from '../lib/nav.tsx'
import { ApplyTemplatesSheet, SaveTemplateSheet } from '../templates/TemplateSheets.tsx'
import {
  Button,
  ConfirmSheet,
  IconButton,
  Segmented,
  Tag,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'
import { IconBack, IconExternal, IconTrash } from '../ui/icons.tsx'
import { Checklist } from './Checklist.tsx'
import { Dates } from './Dates.tsx'
import { History } from './History.tsx'
import { Letters } from './Letters.tsx'
import { Overview } from './Overview.tsx'
import { People } from './People.tsx'
import { Requirements } from './Requirements.tsx'
import { ProgramSpending } from '../spending/ProgramSpending.tsx'
import { TailorTab } from '../cv/TailorTab.tsx'
import { ProgramFilesTab } from '../files/ProgramFilesTab.tsx'

export function ProgramScreen({ id, tab = 'requirements' }: { id: string; tab?: ProgramTab }) {
  const nav = useNav()
  const q = useQuery('programs:get', { id })
  const files = useQuery('files:forProgram', { programId: id })
  const missingFiles = files.data?.required.filter((r) => r.missing).length ?? 0
  const [sheet, setSheet] = useState<null | 'apply' | 'save' | 'delete'>(null)
  const setTab = (t: ProgramTab) => nav.go({ name: 'program', id, tab: t })

  if (!q.data) {
    return (
      <div className="flex flex-1 flex-col bg-surface">
        <Toolbar>
          <IconButton label="Back" onClick={nav.back}>
            <IconBack size={14} />
          </IconButton>
        </Toolbar>
        <p className="p-6 text-ink-3">{q.error ?? 'Loading…'}</p>
      </div>
    )
  }
  const d = q.data
  const p = d.program
  const name = `${p.university} · ${p.programName}`
  const oneOffCount = d.fields.filter((f) => f.definition.scope !== 'global').length

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <IconButton
          label="Back"
          onClick={() => (nav.canGoBack ? nav.back() : nav.go({ name: 'programs' }))}
        >
          <IconBack size={14} />
        </IconButton>
        <ToolbarTitle
          title={p.programName}
          subtitle={[p.university, p.department, [p.city, p.country].filter(Boolean).join(', ')]
            .filter(Boolean)
            .join(' · ')}
        />
        <span className="flex max-w-[260px] gap-1 overflow-hidden">
          {d.fieldTags.map((t) => (
            <Tag key={t}>{t}</Tag>
          ))}
        </span>
        <label className="ml-2 flex items-center gap-1.5 text-xs text-ink-2">
          Stage
          <select
            value={p.stage}
            onChange={(e) =>
              void mutate('programs:update', { id, patch: { stage: e.target.value as Stage } })
            }
            className="h-6 rounded-md border border-line-strong bg-surface px-1 text-xs text-ink"
          >
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        {p.portalUrl && (
          <a
            href={p.portalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-[26px] items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-ink no-underline"
          >
            Portal <IconExternal size={11} />
          </a>
        )}
        <Button onClick={() => setSheet('save')}>Save as Template…</Button>
        <IconButton label="Delete program" onClick={() => setSheet('delete')}>
          <IconTrash size={15} />
        </IconButton>
      </Toolbar>

      <div className="flex h-10 shrink-0 items-center justify-center border-b border-line">
        <Segmented
          label="Program sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            {
              value: 'requirements',
              label: `Requirements ${d.fields.length ? d.fields.length : ''}`,
            },
            {
              value: 'dates',
              label: `Dates ${d.dates.filter((x) => x.kind !== 'follow_up' && x.kind !== 'payment_due').length || ''}`,
            },
            { value: 'people', label: 'People' },
            { value: 'letters', label: 'Letters' },
            {
              value: 'checklist',
              label: `Checklist ${d.checklist.length ? `${d.checklist.filter((c) => c.status === 'done').length}/${d.checklist.filter((c) => c.status !== 'not_needed').length}` : ''}`,
            },
            { value: 'spending', label: 'Spending' },
            { value: 'cv', label: 'CV' },
            {
              value: 'files',
              label: missingFiles ? (
                <>
                  Files <span className="font-semibold text-danger">{missingFiles} missing</span>
                </>
              ) : (
                'Files'
              ),
            },
            { value: 'history', label: 'History' },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-surface-3">
        {tab === 'overview' ? (
          <Overview key={p.updatedAt} detail={d} />
        ) : tab === 'dates' ? (
          <Dates programId={id} />
        ) : tab === 'people' ? (
          <People programId={id} />
        ) : tab === 'letters' ? (
          <Letters programId={id} />
        ) : tab === 'checklist' ? (
          <Checklist detail={d} />
        ) : tab === 'spending' ? (
          <ProgramSpending programId={id} />
        ) : tab === 'cv' ? (
          <TailorTab programId={id} />
        ) : tab === 'files' ? (
          <ProgramFilesTab programId={id} />
        ) : tab === 'history' ? (
          <History programId={id} />
        ) : (
          <div className="min-h-full bg-surface">
            <Requirements detail={d} onApply={() => setSheet('apply')} />
          </div>
        )}
      </div>

      {sheet === 'apply' && (
        <ApplyTemplatesSheet programId={id} programName={name} onClose={() => setSheet(null)} />
      )}
      {sheet === 'save' && (
        <SaveTemplateSheet
          programId={id}
          programName={name}
          oneOffCount={oneOffCount}
          onClose={() => setSheet(null)}
          onSaved={(templateId) => nav.go({ name: 'library', tab: 'templates', templateId })}
        />
      )}
      {sheet === 'delete' && (
        <ConfirmSheet
          open
          title={`Delete ${p.university} · ${p.programName}?`}
          message="It disappears from the table and from templates’ program lists. It stays in the database (soft delete) and in the change history."
          confirmLabel="Delete Program"
          onClose={() => setSheet(null)}
          onConfirm={() =>
            void mutate('programs:delete', { id }).then(() => nav.go({ name: 'programs' }))
          }
        />
      )}
    </div>
  )
}
