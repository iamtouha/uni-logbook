// MCP: write access, changes waiting for approval, recent MCP activity with
// undo (per call or per session), and how to connect a client.
import { useState, type ReactNode } from 'react'
import type { McpActivity, McpWriteMode, PendingChange } from '@uni/core/shared'
import { remoteMcpClient } from '../../../shared/mcpRemote.ts'
import { call, errorMessage, mutate, useQuery } from '../lib/api.ts'
import { ChangeRows, stamp } from '../lib/changes.tsx'
import { isWeb } from '../lib/host.ts'
import {
  Badge,
  Button,
  Empty,
  ErrorText,
  Group,
  Segmented,
  Toolbar,
  ToolbarTitle,
} from '../ui/controls.tsx'
import { Pager } from '../ui/table.tsx'

const MODE_HINTS: Record<McpWriteMode, string> = {
  off: 'Read-only: MCP clients can look but not change anything.',
  ask: 'Changes from MCP clients wait here until you approve them.',
  on: 'MCP clients change data directly. Every change is logged and can be undone here.',
}

const STATUS_BADGES = {
  pending: <Badge tone="amber">Waiting</Badge>,
  applied: <Badge tone="green">Applied</Badge>,
  rejected: <Badge tone="gray">Rejected</Badge>,
  failed: <Badge tone="red">Failed</Badge>,
} as const

function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

function Details({ input }: { input: unknown }) {
  return (
    <details className="text-xs">
      <summary className="cursor-default text-ink-3 select-none">Details</summary>
      <pre className="selectable m-0 mt-1 max-h-48 overflow-auto rounded bg-surface-2 p-2 font-mono text-[11px] whitespace-pre-wrap">
        {JSON.stringify(input, null, 2)}
      </pre>
    </details>
  )
}

function Who({ c }: { c: Pick<PendingChange, 'clientName' | 'requestedAt' | 'tool'> }) {
  return (
    <span className="text-xs text-ink-3">
      {c.clientName ?? 'MCP client'} · {stamp(c.requestedAt)} ·{' '}
      <span className="font-mono">{c.tool}</span>
    </span>
  )
}

function PendingGroup() {
  const q = useQuery('mcp:pending')
  const { busy, error, run } = useAction()
  const [failed, setFailed] = useState<Record<string, string>>({})
  const approve = (id: string) =>
    run(async () => {
      const r = await mutate('mcp:approve', { id })
      if (r.status === 'failed') setFailed((f) => ({ ...f, [id]: r.error }))
    })
  const items = q.data ?? []

  return (
    <Group
      title={`Waiting for Approval${items.length ? ` (${items.length})` : ''}`}
      actions={
        items.length > 1 && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const results = await mutate('mcp:approveAll')
                const errs = results.flatMap((r) =>
                  r.status === 'failed' ? [[r.id, r.error]] : [],
                )
                setFailed((f) => ({ ...f, ...Object.fromEntries(errs) }))
              })
            }
          >
            Approve All
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <p className="m-0 px-3.5 py-3 text-xs text-ink-3">
          Nothing waiting. In “Ask” mode, changes from MCP clients wait here.
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {items.map((p) => (
            <li
              key={p.id}
              className="flex items-start gap-3 border-b border-line-soft px-3.5 py-2.5 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>{p.summary}</span>
                <Who c={p} />
                <Details input={p.input} />
                <ErrorText>{failed[p.id]}</ErrorText>
              </div>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void run(() => mutate('mcp:reject', { id: p.id }))}
              >
                Reject
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void approve(p.id)}
              >
                Approve
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="px-3.5">
        <ErrorText>{error}</ErrorText>
      </div>
    </Group>
  )
}

function ActivityRow({ a, onUndo, busy }: { a: McpActivity; onUndo: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const changes = useQuery('mcp:changes', { id: a.id }, open)
  const undone = a.status === 'applied' && a.changes > 0 && a.live === 0
  return (
    <li className="flex flex-col gap-1 border-b border-line-soft px-3.5 py-2 last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={undone ? 'text-ink-3 line-through' : undefined}>{a.summary}</span>
          <Who c={a} />
          {a.error && <ErrorText>{a.error}</ErrorText>}
        </div>
        {undone ? <Badge tone="gray">Undone</Badge> : STATUS_BADGES[a.status]}
        {a.changes > 0 && (
          <Button size="sm" variant="plain" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide' : `${a.changes} change${a.changes === 1 ? '' : 's'}`}
          </Button>
        )}
        {a.undoable && (
          <Button size="sm" disabled={busy} onClick={onUndo}>
            Undo
          </Button>
        )}
      </div>
      {open && changes.data && (
        <div className="rounded-md border border-line-soft">
          <ChangeRows changes={changes.data} />
        </div>
      )}
    </li>
  )
}

const ACTIVITY_PAGE = 20

/** Recent MCP calls, grouped by session (one MCP server process). */
function ActivityGroup() {
  const [offset, setOffset] = useState(0)
  const q = useQuery('mcp:activity', { limit: ACTIVITY_PAGE, offset })
  const { busy, error, run } = useAction()
  const items = q.data?.items ?? []
  const total = q.data?.total ?? 0
  // A smaller total (e.g. after restoring a backup) can leave the page past the end.
  if (offset > 0 && q.data && offset >= total) {
    setOffset(Math.max(0, Math.ceil(total / ACTIVITY_PAGE) - 1) * ACTIVITY_PAGE)
  }
  const sessions: { id: string; items: McpActivity[] }[] = []
  for (const a of items) {
    const id = a.sessionId ?? 'unknown'
    const s = sessions.find((x) => x.id === id) ?? sessions[sessions.push({ id, items: [] }) - 1]!
    s.items.push(a)
  }

  return (
    <section className="flex flex-col gap-1.5">
      <div className="mx-1 flex min-h-[22px] items-center gap-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold">Recent Activity</h2>
        <ErrorText>{error}</ErrorText>
      </div>
      {total > 0 && (
        <p className="m-0 mx-1 text-xs text-ink-3">
          Only changes made since Uni Logbook was opened can be undone here.
        </p>
      )}
      {sessions.length === 0 && (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-3 text-xs text-ink-3">
          No MCP changes yet.
        </div>
      )}
      {sessions.map((s) => {
        const last = s.items[s.items.length - 1]!
        const live = s.items.some((a) => a.undoable)
        return (
          <div key={s.id} className="rounded-lg border border-line bg-surface">
            <div className="flex items-center gap-2 border-b border-line-soft bg-surface-2 px-3.5 py-1.5 text-xs">
              <span className="flex-1 text-ink-2">
                <span className="font-semibold">{last.clientName ?? 'MCP client'}</span> · session
                from {stamp(last.requestedAt)}
              </span>
              {live && (
                <Button
                  size="sm"
                  disabled={busy}
                  title="Undo every change this session made since the app opened, newest first"
                  onClick={() => void run(() => mutate('mcp:undo', { sessionId: s.id }))}
                >
                  Undo Session
                </Button>
              )}
            </div>
            <ul className="m-0 list-none p-0">
              {s.items.map((a) => (
                <ActivityRow
                  key={a.id}
                  a={a}
                  busy={busy}
                  onUndo={() => void run(() => mutate('mcp:undo', { id: a.id }))}
                />
              ))}
            </ul>
          </div>
        )
      })}
      <Pager offset={offset} limit={ACTIVITY_PAGE} total={total} onChange={setOffset} />
    </section>
  )
}

function CopyBlock({ label, text }: { label: ReactNode; text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-1 border-b border-line-soft px-3.5 py-2.5 last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="flex-1">{label}</span>
        <Button
          size="sm"
          onClick={() =>
            void call('clipboard:writeText', { text }).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="selectable m-0 overflow-auto rounded bg-surface-2 p-2 font-mono text-[11px] whitespace-pre-wrap">
        {text}
      </pre>
    </div>
  )
}

/** Self-hosted server: clients connect to its /mcp endpoint over HTTP. */
function RemoteConnectGroup({ url }: { url: string | null }) {
  const endpoint = url ?? new URL('/mcp', window.location.href).href
  const client = remoteMcpClient(endpoint)
  return (
    <Group title="Connect a Client">
      <p className="m-0 border-b border-line-soft px-3.5 py-2.5 text-xs text-ink-2">
        This server speaks MCP over Streamable HTTP at{' '}
        <span className="selectable font-mono">{endpoint}</span>. If your reverse proxy asks for a
        login, give the client the same credentials as a header (Claude Code:{' '}
        <code className="font-mono">--header &quot;Authorization: Basic …&quot;</code>).
      </p>
      <CopyBlock
        label={
          <span>
            Claude Code <span className="text-xs text-ink-3">(a project’s .mcp.json)</span>
          </span>
        }
        text={client.snippet}
      />
      <CopyBlock label="Claude Code" text={client.claudeCodeCommand} />
    </Group>
  )
}

function ConnectGroup() {
  const q = useQuery('mcp:config')
  const c = q.data
  const [picked, setPicked] = useState<'app' | 'node' | null>(null)
  const runtime = picked ?? (c?.packaged ? 'app' : 'node')
  const client = c?.[runtime]
  return (
    <Group
      title="Connect a Client"
      actions={
        <Segmented
          label="Run the MCP server with"
          value={runtime}
          onChange={setPicked}
          options={[
            { value: 'app', label: 'This App' },
            { value: 'node', label: 'Node 24' },
          ]}
        />
      }
    >
      {!c || !client ? (
        <p className="m-0 px-3.5 py-3 text-xs text-ink-3">{q.error ?? 'Loading…'}</p>
      ) : (
        <>
          <p className="m-0 border-b border-line-soft px-3.5 py-2.5 text-xs text-ink-2">
            {runtime === 'app'
              ? 'Runs the server with this app’s own runtime (ELECTRON_RUN_AS_NODE), so the machine needs no Node. Keep the app where it is installed: moving it breaks the path.'
              : 'Runs the server with Node 24 or later, which must be on the PATH of the MCP client.'}
          </p>
          {!c.serverBuilt && (
            <p className="m-0 border-b border-line-soft px-3.5 py-2.5 text-xs text-warning">
              The server is not built yet. Run <code className="font-mono">npm run mcp:build</code>{' '}
              in the project folder.
            </p>
          )}
          <CopyBlock
            label={
              <span>
                Claude Desktop{' '}
                <span className="text-xs text-ink-3">
                  (claude_desktop_config.json) or a project’s .mcp.json
                </span>
              </span>
            }
            text={client.snippet}
          />
          <CopyBlock label="Claude Code" text={client.claudeCodeCommand} />
          <p className="m-0 border-t border-line-soft px-3.5 py-2.5 text-xs text-ink-2">
            To log emails from your mailbox, also connect a mail connector (such as Gmail) to the
            same client, then run the <code className="font-mono">log_emails_from_mailbox</code>{' '}
            prompt or ask Claude to log your emails to professors. Uni Logbook never reads your mail
            itself.
          </p>
        </>
      )}
    </Group>
  )
}

export function McpScreen() {
  const status = useQuery('mcp:status')
  const remote = useQuery('mcp:config', undefined, isWeb).data?.remote?.url
  const { error, run } = useAction()
  const mode = status.data?.mode ?? 'ask'
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-surface">
      <Toolbar>
        <ToolbarTitle title="MCP" subtitle="Claude and other MCP clients" />
        <span className="text-xs text-ink-2">Write access</span>
        <Segmented
          label="MCP write access"
          value={mode}
          onChange={(m) => void run(() => mutate('mcp:setMode', { mode: m }))}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'ask', label: 'Ask' },
            { value: 'on', label: 'On' },
          ]}
        />
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto bg-surface-3">
        {!status.data && status.error ? (
          <Empty title="Couldn’t load MCP status">{status.error}</Empty>
        ) : (
          <div className="mx-auto flex max-w-[820px] flex-col gap-5 p-5">
            <p className="m-0 text-xs text-ink-2">
              {MODE_HINTS[mode]} An MCP client can mark values and dates as not verified; they are
              not marked by default.
            </p>
            <ErrorText>{error}</ErrorText>
            <PendingGroup />
            <ActivityGroup />
            {isWeb ? <RemoteConnectGroup url={remote ?? null} /> : <ConnectGroup />}
          </div>
        )}
      </div>
    </div>
  )
}
