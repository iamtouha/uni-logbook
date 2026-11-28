// Restoring the database from a backup file. The current file is backed up
// first, the open connection is closed once pending writes finish, the
// backup is copied into place, and the database is reopened (running any
// newer migrations).
import { copyFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { CoreError, logChange, serialize, write, type Ctx } from '../services/context.ts'
import { createBackup, type BackupInfo } from './backup.ts'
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
      throw new CoreError('That file is not a Uni Tracker database')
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

/** A failed restore after the old connection was closed; `tracker` is the reopened previous data. */
export class RestoreError extends CoreError {
  override name = 'RestoreError'
  readonly tracker: Tracker
  constructor(message: string, tracker: Tracker) {
    super(message)
    this.tracker = tracker
  }
}

export type RestoreResult = {
  tracker: Tracker
  restoredFrom: string
  /** Backup of the data that was replaced. */
  safetyBackup: BackupInfo | null
  programs: number
}

/**
 * Replaces the database at `tracker.path` with the backup at `from`.
 * `tracker` is closed and must not be used afterwards; use the returned one.
 */
export async function restoreDatabase(opts: {
  tracker: Tracker
  from: string
  backupsDir: string
  actor?: Ctx['actor']
}): Promise<RestoreResult> {
  const { tracker, from, backupsDir } = opts
  const dbPath = tracker.path
  if (dbPath === ':memory:') throw new CoreError('An in-memory database cannot be restored')
  const check = checkBackupFile(from)

  // A consistent single-file copy of the backup, taken before the safety
  // backup so pruning old backups cannot remove the one being restored.
  const staged = `${dbPath}.restoring`
  rmSync(staged, { force: true })
  const src = new DatabaseSync(from, { readOnly: true })
  try {
    src.prepare('VACUUM INTO ?').run(staged)
  } finally {
    src.close()
  }

  const safetyBackup = createBackup(dbPath, backupsDir)
  let closed = false
  let reopened: Tracker
  try {
    reopened = await serialize(tracker.sqlite, () => {
      tracker.close()
      closed = true
      for (const suffix of ['-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true })
      renameSync(staged, dbPath)
      return openTracker(dbPath)
    })
  } catch (err) {
    rmSync(staged, { force: true })
    if (!closed) throw err
    // Put the replaced data back and reopen it so the app keeps running.
    if (safetyBackup) {
      for (const suffix of ['-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true })
      copyFileSync(safetyBackup.path, dbPath)
    }
    throw new RestoreError(
      `Restore failed and the previous data was put back: ${(err as Error).message}`,
      openTracker(dbPath),
    )
  }

  const ctx: Ctx = { tracker: reopened, actor: opts.actor ?? 'ui' }
  await write(ctx, () =>
    logChange(
      ctx,
      'database',
      'restore',
      'update',
      { safetyBackup: safetyBackup?.name ?? null },
      { restoredFrom: from, programs: check.programs },
    ),
  )
  return { tracker: reopened, restoredFrom: from, safetyBackup, programs: check.programs }
}
