// The live .ics file next to the database, rewritten shortly after every
// change so Calendar.app (File → New Calendar Subscription, file:// URL) can
// follow it.
import { renameSync, statSync, writeFileSync } from 'node:fs'
import { eventsToIcs, type EventView } from '@uni/core'
import type { LiveCalendarInfo } from '../shared/ipc.ts'

export type LiveCalendar = {
  info: () => LiveCalendarInfo
  /** Rewrites the file soon (changes in quick succession are written once). */
  schedule: () => void
  /** Rewrites the file now. */
  write: () => Promise<void>
  stop: () => void
}

export function createLiveCalendar(
  path: string,
  load: () => Promise<EventView[]>,
  delayMs = 500,
): LiveCalendar {
  let timer: ReturnType<typeof setTimeout> | null = null
  let count = 0

  async function write() {
    const events = await load()
    const tmp = `${path}.tmp`
    writeFileSync(tmp, eventsToIcs(events, { name: 'Uni Tracker', now: new Date() }), 'utf8')
    renameSync(tmp, path)
    count = events.length
  }

  return {
    info: () => {
      let updatedAt: string | null = null
      try {
        updatedAt = statSync(path).mtime.toISOString()
      } catch {
        // not written yet
      }
      return { path, updatedAt, events: count }
    },
    schedule() {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        write().catch((err: unknown) => console.error('[live calendar]', err))
      }, delayMs)
    },
    write,
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
