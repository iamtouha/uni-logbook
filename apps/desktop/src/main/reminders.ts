// Reminder scheduler for the main process. Which reminders are due is decided
// in core (dueReminders); this file only keeps time, remembers what already
// fired and hands due reminders to `notify`. No Electron imports, so it runs
// under Vitest with a fake clock.
import {
  digestMoment,
  dueReminders,
  pruneFiredReminders,
  systemClock,
  type Clock,
  type Digest,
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
  /** The morning digest: one notification a day after 09:00 home time, when not empty. */
  digest?: {
    enabled: () => Promise<boolean>
    load: () => Promise<Digest>
    notify: (d: Digest) => void
  }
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
    await checkDigest(src.homeTimezone, now)
    const due = dueReminders(src.events, src.homeTimezone, now, fired)
    if (due.length === 0) return []
    for (const d of due) fired.add(d.key)
    deps.store.save(pruneFiredReminders(fired, now))
    deps.notify(due)
    return due
  }

  // Once a day: marked fired even when empty, so a quiet morning stays quiet.
  async function checkDigest(homeTz: string, now: Date): Promise<void> {
    if (!deps.digest) return
    const m = digestMoment(homeTz, now)
    if (now < m.at || fired.has(m.key) || !(await deps.digest.enabled())) return
    const d = await deps.digest.load()
    fired.add(m.key)
    deps.store.save(pruneFiredReminders(fired, now))
    if (!d.isEmpty) deps.digest.notify(d)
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
