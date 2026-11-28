import { useState, type ReactNode } from 'react'
import { mutate, useQuery } from './lib/api.ts'
import { Button, Group, Toolbar, ToolbarTitle } from './ui/controls.tsx'

function formatBytes(n: number): string {
  return n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-[#efeff2] px-3.5 py-2.5 last:border-b-0">
      <span className="w-36 shrink-0 text-ink-2">{label}</span>
      <span className="selectable min-w-0 flex-1 break-all">{children}</span>
    </div>
  )
}

/** Local database status and backups. */
export function DatabaseScreen() {
  const info = useQuery('app:getInfo')
  const backups = useQuery('backup:list')
  const [busy, setBusy] = useState(false)
  const i = info.data

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-white">
      <Toolbar>
        <ToolbarTitle title="Database" subtitle="Local file, backups and engine" />
        <Button
          variant="primary"
          disabled={busy || !i}
          onClick={() => {
            setBusy(true)
            void mutate('backup:create').finally(() => setBusy(false))
          }}
        >
          {busy ? 'Backing Up…' : 'Back Up Now'}
        </Button>
      </Toolbar>
      <main className="min-h-0 flex-1 overflow-auto bg-[#f2f2f5] px-7 py-5">
        {info.error && <p className="text-[#c0261c]">{info.error}</p>}
        {i && (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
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
                    className="flex items-center gap-3 border-b border-[#efeff2] px-3.5 py-2 last:border-b-0"
                  >
                    <span className="selectable flex-1 font-mono text-xs">{b.name}</span>
                    {i.launchBackup?.name === b.name && (
                      <span className="text-xs text-ink-3">this launch</span>
                    )}
                    <span className="text-xs text-ink-3">{formatBytes(b.sizeBytes)}</span>
                  </div>
                ))
              )}
            </Group>
          </div>
        )}
      </main>
    </div>
  )
}
