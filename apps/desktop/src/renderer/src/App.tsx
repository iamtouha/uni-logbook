import { useEffect, useState, type ReactNode } from 'react'
import type { AppInfo, Backup } from '../../shared/ipc.ts'

type Load =
  { status: 'loading' } | { status: 'ready'; info: AppInfo } | { status: 'error'; message: string }

function formatBytes(n: number): string {
  return n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function App() {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [backups, setBackups] = useState<Backup[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.invoke('app:getInfo'), window.api.invoke('backup:list')]).then(
      ([info, list]) => {
        if (cancelled) return
        setLoad({ status: 'ready', info })
        setBackups(list)
      },
      (err: unknown) => {
        if (!cancelled) setLoad({ status: 'error', message: (err as Error).message })
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  async function backUpNow() {
    setBusy(true)
    try {
      await window.api.invoke('backup:create')
      setBackups(await window.api.invoke('backup:list'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full min-w-[960px] overflow-hidden">
      <nav
        aria-label="Main"
        className="flex w-[220px] shrink-0 flex-col border-r border-[#d4d4d9] bg-sidebar"
      >
        <div className="drag h-[52px] shrink-0" />
        <div className="flex flex-col gap-px px-2.5">
          <span className="px-2 pb-1 text-[11px] font-semibold text-ink-3">Tracker</span>
          <span className="flex h-7 items-center gap-2 rounded-md bg-accent px-2 font-medium text-white">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="7" height="9" rx="1.5" />
              <rect x="14" y="3" width="7" height="5" rx="1.5" />
              <rect x="14" y="12" width="7" height="9" rx="1.5" />
              <rect x="3" y="16" width="7" height="5" rx="1.5" />
            </svg>
            Setup
          </span>
        </div>
        <p className="mt-auto px-[18px] pb-3 text-[11px] text-ink-3">Phase 0 · scaffold</p>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="drag flex h-[52px] shrink-0 items-center gap-2 border-b border-[#dcdce0] bg-toolbar pr-3 pl-[18px]">
          <div className="mr-auto flex flex-col">
            <h1 className="m-0 text-[15px] font-semibold">Uni Tracker</h1>
            <span className="text-[11px] text-ink-3">Local database status</span>
          </div>
          <button
            type="button"
            onClick={() => void backUpNow()}
            disabled={busy || load.status !== 'ready'}
            className="h-[26px] rounded-md border border-[#2a52c0] bg-accent px-2.5 text-[13px] font-medium text-white disabled:opacity-50"
          >
            {busy ? 'Backing Up…' : 'Back Up Now'}
          </button>
        </header>

        <main className="min-h-0 flex-1 overflow-auto bg-[#f2f2f5] px-7 py-5">
          {load.status === 'loading' && <p className="text-ink-3">Opening database…</p>}
          {load.status === 'error' && (
            <p role="alert" className="text-[#c0261c]">
              Could not read the database: {load.message}
            </p>
          )}
          {load.status === 'ready' && <Status info={load.info} backups={backups} />}
        </main>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-[#efeff2] px-3.5 py-2.5 last:border-b-0">
      <span className="w-36 shrink-0 text-ink-2">{label}</span>
      <span className="selectable min-w-0 flex-1 break-all">{children}</span>
    </div>
  )
}

function Status({ info, backups }: { info: AppInfo; backups: Backup[] }) {
  const ok = info.db.journalMode === 'wal' && info.db.foreignKeys
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <section aria-labelledby="db-h" className="flex flex-col gap-1.5">
        <h2 id="db-h" className="ml-1 text-[13px] font-semibold">
          Database
        </h2>
        <div className="rounded-lg border border-[#e0e0e4] bg-white">
          <Row label="Status">
            <span className="inline-flex items-center gap-2">
              <span className={`size-2 rounded-full ${ok ? 'bg-[#1f8a4c]' : 'bg-[#c0261c]'}`} />
              {ok ? 'Ready' : 'Check settings'} · {info.db.tables.length} tables ·{' '}
              {info.db.migrations.length} migration(s) applied
            </span>
          </Row>
          <Row label="File">
            <span className="font-mono text-xs">{info.db.path}</span>
          </Row>
          <Row label="Journal">
            {info.db.journalMode.toUpperCase()} · foreign keys {info.db.foreignKeys ? 'on' : 'off'}
          </Row>
          <Row label="Engine">
            node:sqlite · SQLite {info.db.sqliteVersion} · Node {info.node} · Electron{' '}
            {info.electron}
          </Row>
          <Row label="Latest migration">
            <span className="font-mono text-xs">{info.db.migrations.at(-1) ?? '—'}</span>
          </Row>
        </div>
      </section>

      <section aria-labelledby="bk-h" className="flex flex-col gap-1.5">
        <h2 id="bk-h" className="ml-1 text-[13px] font-semibold">
          Backups <span className="font-normal text-ink-3">· newest 20 kept</span>
        </h2>
        <div className="rounded-lg border border-[#e0e0e4] bg-white">
          {backups.length === 0 ? (
            <p className="m-0 px-3.5 py-2.5 text-ink-3">
              None yet. A backup is written each time the app starts with an existing database.
            </p>
          ) : (
            backups.map((b) => (
              <div
                key={b.path}
                className="flex items-center gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
              >
                <span className="selectable flex-1 font-mono text-xs">{b.name}</span>
                {info.launchBackup?.name === b.name && (
                  <span className="text-xs text-ink-3">this launch</span>
                )}
                <span className="text-xs text-ink-3">{formatBytes(b.sizeBytes)}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section aria-labelledby="tables-h" className="flex flex-col gap-1.5">
        <h2 id="tables-h" className="ml-1 text-[13px] font-semibold">
          Tables
        </h2>
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#e0e0e4] bg-white p-3">
          {info.db.tables.map((t) => (
            <span
              key={t}
              className="rounded bg-[#f2f5fd] px-1.5 py-0.5 font-mono text-[11px] text-[#1f3f99]"
            >
              {t}
            </span>
          ))}
        </div>
      </section>
    </div>
  )
}
