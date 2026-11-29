// Swapping in another database file. The open connection is closed once
// pending writes finish, the new file is moved into place and the database
// is reopened (running any newer migrations). A copy of the replaced file is
// kept until the reopen succeeds, so a failure puts the old data back.
import { copyFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { CoreError, logChange, serialize, write, type Ctx } from '../services/context.ts'
import { migrations as bundled } from './migrations.generated.ts'
import { openTracker, type Tracker } from './open.ts'

export type BackupCheck = { migrations: string[]; programs: number }

/** Checks that a file is a tracker database this version of the app can open. */
export function checkBackupFile(path: string): BackupCheck {
  if (!existsSync(path)) throw new CoreError('That backup file no longer exists')
  let src: DatabaseSync
  try {
    src = new DatabaseSync(path, { readOnly: true })
  } catch {
    throw new CoreError('That file is not a SQLite database')
  }
  try {
    const one = <T>(sql: string) => src.prepare(sql).get() as T
    let ok: string
    try {
      ok = one<{ integrity_check: string }>('PRAGMA integrity_check').integrity_check
    } catch {
      throw new CoreError('That file is not a SQLite database')
    }
    if (ok !== 'ok') throw new CoreError('That backup is damaged (integrity check failed)')
    const tables = new Set(
      (
        src.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as {
          name: string
        }[]
      ).map((r) => r.name),
    )
    if (!tables.has('__migrations') || !tables.has('program')) {
      throw new CoreError('That file is not a Uni Logbook database')
    }
    const tags = (
      src.prepare('SELECT tag FROM __migrations ORDER BY tag').all() as { tag: string }[]
    ).map((r) => r.tag)
    const known = new Set(bundled.map((m) => m.tag))
    const unknown = tags.filter((t) => !known.has(t))
    if (unknown.length) {
      throw new CoreError(
        'That backup was made by a newer version of the app; update the app first',
      )
    }
    const programs = one<{ n: number }>(
      'SELECT count(*) AS n FROM program WHERE deleted_at IS NULL',
    ).n
    return { migrations: tags, programs }
  } finally {
    src.close()
  }
}

/** Writes a consistent single-file copy (WAL included) of the database at `from`. */
export function copyDatabase(from: string, to: string): void {
  rmSync(to, { force: true })
  const src = new DatabaseSync(from, { readOnly: true })
  try {
    src.prepare('VACUUM INTO ?').run(to)
  } finally {
    src.close()
  }
}

/** A failed swap after the old connection was closed; `tracker` is the reopened previous data. */
export class RestoreError extends CoreError {
  override name = 'RestoreError'
  readonly tracker: Tracker
  constructor(message: string, tracker: Tracker) {
    super(message)
    this.tracker = tracker
  }
}

/**
 * Replaces the database at `tracker.path` with the checked file `from`
 * (left in place). `tracker` is closed and must not be used afterwards; use
 * the returned one.
 */
export async function swapDatabase(opts: {
  tracker: Tracker
  from: string
  restoredFrom: string
  programs: number
  actor?: Ctx['actor']
}): Promise<Tracker> {
  const { tracker } = opts
  const dbPath = tracker.path
  if (dbPath === ':memory:') throw new CoreError('An in-memory database cannot be replaced')

  const staged = `${dbPath}.restoring`
  const previous = `${dbPath}.previous`
  copyDatabase(opts.from, staged)
  copyDatabase(dbPath, previous)
  const dropWal = () => {
    for (const suffix of ['-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true })
  }

  let closed = false
  let reopened: Tracker
  try {
    reopened = await serialize(tracker.sqlite, () => {
      tracker.close()
      closed = true
      dropWal()
      renameSync(staged, dbPath)
      return openTracker(dbPath)
    })
  } catch (err) {
    rmSync(staged, { force: true })
    if (!closed) {
      rmSync(previous, { force: true })
      throw err
    }
    dropWal()
    copyFileSync(previous, dbPath)
    rmSync(previous, { force: true })
    throw new RestoreError(
      `Import failed and the previous data was put back: ${(err as Error).message}`,
      openTracker(dbPath),
    )
  }
  rmSync(previous, { force: true })

  const ctx: Ctx = { tracker: reopened, actor: opts.actor ?? 'ui' }
  await write(ctx, () =>
    logChange(ctx, 'database', 'restore', 'update', null, {
      restoredFrom: opts.restoredFrom,
      programs: opts.programs,
    }),
  )
  return reopened
}
