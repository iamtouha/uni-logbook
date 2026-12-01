// Notices writes made by other processes (the MCP server) to the shared
// database. SQLite's `PRAGMA data_version` changes on this connection only
// when another connection commits, so polling it is cheap and ignores our own
// writes (those are noticed by the IPC layer).
import type { Tracker } from '@uni/core'

export const POLL_MS = 2000

export type ExternalChanges = { start: () => void; stop: () => void }

export function watchExternalChanges(
  tracker: () => Tracker,
  onChange: () => void,
  intervalMs = POLL_MS,
): ExternalChanges {
  const version = (t: Tracker) =>
    (t.sqlite.prepare('PRAGMA data_version').get() as { data_version: number }).data_version
  let seen: { tracker: Tracker; version: number } | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const check = () => {
    const t = tracker()
    let v: number
    try {
      v = version(t)
    } catch {
      return // connection closed (restore in progress)
    }
    // A new connection (backup restore) is a fresh baseline: the IPC layer already reported it.
    if (seen && seen.tracker === t && seen.version !== v) onChange()
    seen = { tracker: t, version: v }
  }

  return {
    start: () => {
      check()
      timer ??= setInterval(check, intervalMs)
    },
    stop: () => {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
