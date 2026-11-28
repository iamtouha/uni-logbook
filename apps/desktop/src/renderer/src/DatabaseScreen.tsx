import { useEffect, useState, type ReactNode } from 'react'
import type { ImportFile } from '@uni/core/shared'
import type { Backup, UpdateStatus } from '../../shared/ipc.ts'
import { ImportSheet, openImportFile } from './import/ImportSheet.tsx'
import { call, errorMessage, mutate, useQuery } from './lib/api.ts'
import { useNav } from './lib/nav.tsx'
import { Button, ConfirmSheet, Group, Toolbar, ToolbarTitle } from './ui/controls.tsx'
import { ProfileGroup } from './settings/ProfileGroup.tsx'

function formatBytes(n: number): string {
  return n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-line-soft px-3.5 py-2.5 last:border-b-0">
      <span className="w-36 shrink-0 text-ink-2">{label}</span>
      <span className="selectable min-w-0 flex-1 break-all">{children}</span>
    </div>
  )
}

function ActionRow({
  title,
  hint,
  children,
}: {
  title: string
  hint: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 border-b border-line-soft px-3.5 py-2.5 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <span>{title}</span>
        <span className="text-xs text-ink-3">{hint}</span>
      </div>
      {children}
    </div>
  )
}

type Notice = { tone: 'ok' | 'error'; text: string }

/** Desktop notifications, launch at login and the live calendar file. */
function RemindersGroup() {
  const settings = useQuery('reminders:getSettings')
  const live = useQuery('calendar:liveFile')
  const [error, setError] = useState<string | null>(null)
  const s = settings.data
  const set = (patch: {
    notificationsEnabled?: boolean
    digestEnabled?: boolean
    openAtLogin?: boolean
  }) => {
    setError(null)
    mutate('reminders:setSettings', patch).catch((err: unknown) => setError(errorMessage(err)))
  }
  return (
    <Group
      title="Reminders"
      actions={error && <span className="text-xs text-danger">{error}</span>}
    >
      <ActionRow
        title="Desktop notifications"
        hint={
          s && !s.notificationsSupported
            ? 'Notifications are not supported on this system.'
            : 'At each date’s “remind me” days, 09:00 my time. Set per date on the Dates tab.'
        }
      >
        <Button onClick={() => void call('reminders:test')} disabled={!s?.notificationsEnabled}>
          Send Test
        </Button>
        <input
          type="checkbox"
          aria-label="Desktop notifications"
          className="accent-accent"
          checked={s?.notificationsEnabled ?? false}
          disabled={!s}
          onChange={(e) => set({ notificationsEnabled: e.target.checked })}
        />
      </ActionRow>
      <ActionRow
        title="Morning digest"
        hint="One notification at 09:00 my time with what is due today and what is overdue (Today screen). Skipped on quiet days."
      >
        <input
          type="checkbox"
          aria-label="Morning digest"
          className="accent-accent"
          checked={s?.digestEnabled ?? false}
          disabled={!s?.notificationsEnabled}
          onChange={(e) => set({ digestEnabled: e.target.checked })}
        />
      </ActionRow>
      <ActionRow
        title="Open at login"
        hint="Starts Uni Tracker when you log in, so reminders arrive even if you forgot to open it."
      >
        <input
          type="checkbox"
          aria-label="Open at login"
          className="accent-accent"
          checked={s?.openAtLogin ?? false}
          disabled={!s}
          onChange={(e) => set({ openAtLogin: e.target.checked })}
        />
      </ActionRow>
      <ActionRow
        title="Live calendar file"
        hint={
          <span className="selectable font-mono break-all">{live.data?.path ?? 'Loading…'}</span>
        }
      >
        <Button onClick={() => void call('calendar:revealLiveFile')} disabled={!live.data}>
          Show in Finder
        </Button>
      </ActionRow>
    </Group>
  )
}

/** The in-app update status: fetched once, then pushed by main as it changes. */
function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    let live = true
    void call('updates:status').then((s) => live && setStatus(s))
    const off = window.api.onUpdateStatus(setStatus)
    return () => {
      live = false
      off()
    }
  }, [])
  return status
}

function updateHint(s: UpdateStatus): string {
  if (s.mode === 'off') return 'Updates are checked only in the installed app.'
  switch (s.state) {
    case 'checking':
      return 'Checking for updates…'
    case 'none':
      return 'Uni Tracker is up to date.'
    case 'available':
      return `Version ${s.version} is available. This copy can’t update itself (it isn’t signed with an Apple Developer ID): download it and replace the app.`
    case 'downloading':
      return `Downloading version ${s.version}… ${s.percent ?? 0}%`
    case 'ready':
      return `Version ${s.version} is ready. It installs when you restart or quit.`
    case 'error':
      return `Couldn’t check for updates: ${s.error ?? 'unknown error'}`
    default:
      return s.autoCheck
        ? 'Checks GitHub for a new version at launch and every few hours.'
        : 'Automatic checks are off.'
  }
}

/** Version, update check and install (Windows, signed macOS) or download link. */
function UpdatesGroup() {
  const s = useUpdateStatus()
  const [error, setError] = useState<string | null>(null)
  const run = (p: Promise<unknown>) => {
    setError(null)
    p.catch((err: unknown) => setError(errorMessage(err)))
  }
  const off = !s || s.mode === 'off'
  return (
    <Group title="Updates" actions={error && <span className="text-xs text-danger">{error}</span>}>
      <ActionRow
        title={s ? `Version ${s.currentVersion}` : 'Version'}
        hint={s ? updateHint(s) : 'Loading…'}
      >
        {s?.state === 'ready' ? (
          <Button variant="primary" onClick={() => run(call('updates:install'))}>
            Restart to Update
          </Button>
        ) : s?.state === 'available' ? (
          <Button variant="primary" onClick={() => run(call('updates:install'))}>
            Download…
          </Button>
        ) : (
          <Button
            disabled={off || s.state === 'checking' || s.state === 'downloading'}
            onClick={() => run(call('updates:check'))}
          >
            Check Now
          </Button>
        )}
      </ActionRow>
      <ActionRow
        title="Check automatically"
        hint="Only asks GitHub for the latest release. Your data stays on this computer."
      >
        <input
          type="checkbox"
          aria-label="Check for updates automatically"
          className="accent-accent"
          checked={s?.autoCheck ?? false}
          disabled={!s}
          onChange={(e) => run(call('updates:setSettings', { autoCheck: e.target.checked }))}
        />
      </ActionRow>
    </Group>
  )
}

/** Local database status, import/export, backups and restore. */
export function DatabaseScreen() {
  const nav = useNav()
  const info = useQuery('app:getInfo')
  const backups = useQuery('backup:list')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [importing, setImporting] = useState<ImportFile | null>(null)
  const [restoring, setRestoring] = useState<Backup | null>(null)
  const i = info.data

  async function run(label: string, fn: () => Promise<string | null>) {
    setBusy(label)
    setNotice(null)
    try {
      const text = await fn()
      if (text) setNotice({ tone: 'ok', text })
    } catch (err) {
      setNotice({ tone: 'error', text: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  const restored = (r: { restoredFrom: string; safetyBackup: Backup | null; programs: number }) =>
    `Restored ${r.restoredFrom.split('/').pop()} (${r.programs} programs).` +
    (r.safetyBackup ? ` The data it replaced is saved as ${r.safetyBackup.name}.` : '')

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle
          title="Database"
          subtitle="Profile, reminders, updates, local file, import and export, backups"
        />
        <Button
          disabled={!!busy || !i}
          onClick={() =>
            void run('restoreFile', async () => {
              const r = await mutate('backup:restoreFile')
              return r ? restored(r) : null
            })
          }
        >
          Restore from File…
        </Button>
        <Button
          variant="primary"
          disabled={!!busy || !i}
          onClick={() =>
            void run('backup', async () => {
              const b = await mutate('backup:create')
              return `Backed up to ${b.name}`
            })
          }
        >
          {busy === 'backup' ? 'Backing Up…' : 'Back Up Now'}
        </Button>
      </Toolbar>
      <main className="min-h-0 flex-1 overflow-auto bg-surface-3 px-7 py-5">
        {info.error && <p className="text-danger">{info.error}</p>}
        {i && (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {notice && (
              <p
                role={notice.tone === 'error' ? 'alert' : 'status'}
                className={
                  notice.tone === 'error'
                    ? 'm-0 rounded-lg border border-danger-line bg-danger-soft px-3.5 py-2 text-danger-ink'
                    : 'm-0 rounded-lg border border-success-line bg-success-soft px-3.5 py-2 text-success'
                }
              >
                {notice.text}
              </p>
            )}
            <ProfileGroup />
            <RemindersGroup />
            <UpdatesGroup />
            <Group title="Database">
              <Row label="Status">
                <span className="inline-flex items-center gap-2">
                  <span
                    className={`size-2 rounded-full ${i.db.journalMode === 'wal' && i.db.foreignKeys ? 'bg-[#1f8a4c]' : 'bg-[#c0261c]'}`}
                  />
                  {i.db.tables.length} tables · {i.db.migrations.length} migrations applied
                </span>
              </Row>
              <Row label="File">
                <span className="font-mono text-xs">{i.db.path}</span>
              </Row>
              <Row label="Journal">
                {i.db.journalMode.toUpperCase()} · foreign keys {i.db.foreignKeys ? 'on' : 'off'}
              </Row>
              <Row label="Engine">
                node:sqlite · SQLite {i.db.sqliteVersion} · Node {i.node} · Electron {i.electron}
              </Row>
              <Row label="Latest migration">
                <span className="font-mono text-xs">{i.db.migrations.at(-1) ?? '—'}</span>
              </Row>
            </Group>

            <Group title="Import and Export">
              <ActionRow
                title="Import a spreadsheet"
                hint="Excel (.xlsx) or CSV. Map the columns, check a dry run, then import."
              >
                <Button
                  disabled={!!busy}
                  onClick={() =>
                    void run('import', async () => {
                      const file = await openImportFile()
                      if (file) setImporting(file)
                      return null
                    })
                  }
                >
                  Import Spreadsheet…
                </Button>
              </ActionRow>
              <ActionRow
                title="Export programs"
                hint="Export any saved view, or the Programs table, from its toolbar."
              >
                <Button onClick={() => nav.go({ name: 'programs' })}>Open Programs</Button>
              </ActionRow>
              <ActionRow
                title="Export all data as JSON"
                hint="Every table, including deleted rows and the change log."
              >
                <Button
                  disabled={!!busy}
                  onClick={() =>
                    void run('json', async () => {
                      const r = await call('export:json')
                      return r.saved ? `Saved to ${r.path}` : null
                    })
                  }
                >
                  Export JSON…
                </Button>
              </ActionRow>
            </Group>

            <Group
              title={
                <>
                  Backups <span className="font-normal text-ink-3">· newest 20 kept</span>
                </>
              }
            >
              {(backups.data ?? []).length === 0 ? (
                <p className="m-0 px-3.5 py-2.5 text-ink-3">
                  None yet. A backup is written each time the app starts.
                </p>
              ) : (
                backups.data!.map((b) => (
                  <div
                    key={b.path}
                    className="flex items-center gap-3 border-b border-line-soft px-3.5 py-1.5 last:border-b-0"
                  >
                    <span className="selectable flex-1 font-mono text-xs">{b.name}</span>
                    {i.launchBackup?.name === b.name && (
                      <span className="text-xs text-ink-3">this launch</span>
                    )}
                    <span className="w-14 text-right text-xs text-ink-3">
                      {formatBytes(b.sizeBytes)}
                    </span>
                    <Button size="sm" disabled={!!busy} onClick={() => setRestoring(b)}>
                      Restore…
                    </Button>
                  </div>
                ))
              )}
            </Group>
          </div>
        )}
      </main>

      {importing && (
        <ImportSheet
          file={importing}
          onClose={() => setImporting(null)}
          onImported={(r) => {
            setImporting(null)
            setNotice({
              tone: 'ok',
              text: `Imported ${r.created} program${r.created === 1 ? '' : 's'} from ${importing.fileName}.`,
            })
          }}
        />
      )}
      {restoring && (
        <ConfirmSheet
          open
          title={`Restore ${restoring.name}?`}
          message={
            <>
              The current data is backed up first, then replaced by this backup. Changes made since
              the backup was taken will only be in that new backup.
            </>
          }
          confirmLabel="Restore"
          busy={!!busy}
          onClose={() => setRestoring(null)}
          onConfirm={() => {
            const b = restoring
            setRestoring(null)
            void run('restore', async () =>
              restored(await mutate('backup:restore', { name: b.name })),
            )
          }}
        />
      )}
    </div>
  )
}
