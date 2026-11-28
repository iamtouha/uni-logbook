// Reminder scheduler for the main process. Which reminders are due is decided
// in core (dueReminders); this file only keeps time, remembers what already
// fired and hands due reminders to `notify`. No Electron imports, so it runs
// under Vitest with a fake clock.
import {
  dueReminders,
  pruneFiredReminders,
  systemClock,
  type Clock,
  type DueReminder,
  type EventView,
} from '@uni/core'

export type ReminderSource = { enabled: boolean; homeTimezone: string; events: EventView[] }

/** Keys of reminders that have fired, kept across launches. */
export type FiredStore = { load: () => string[]; save: (keys: string[]) => void }

export type SchedulerDeps = {
  load: () => Promise<ReminderSource>
  notify: (due: DueReminder[]) => void
  store: FiredStore
  clock?: Clock
  /** How often to check; default one minute. */
  intervalMs?: number
}

export type ReminderScheduler = {
  /** Checks now and fires what is due. Returns what fired. */
  tick: () => Promise<DueReminder[]>
  start: () => void
  stop: () => void
}

export function createReminderScheduler(deps: SchedulerDeps): ReminderScheduler {
  const clock = deps.clock ?? systemClock
  const fired = new Set(deps.store.load())
  let timer: ReturnType<typeof setInterval> | null = null
  let running: Promise<DueReminder[]> | null = null

  async function check(): Promise<DueReminder[]> {
    const src = await deps.load()
    if (!src.enabled) return []
    const now = clock()
    const due = dueReminders(src.events, src.homeTimezone, now, fired)
    if (due.length === 0) return []
    for (const d of due) fired.add(d.key)
    deps.store.save(pruneFiredReminders(fired, now))
    deps.notify(due)
    return due
  }

  // One check at a time: a data change can trigger a tick during the interval's.
  const tick = async () => {
    while (running) await running.catch(() => undefined)
    running = check()
    try {
      return await running
    } finally {
      running = null
    }
  }

  return {
    tick,
    start() {
      if (timer) return
      void tick().catch((err: unknown) => console.error('[reminders]', err))
      timer = setInterval(
        () => void tick().catch((err: unknown) => console.error('[reminders]', err)),
        deps.intervalMs ?? 60_000,
      )
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
