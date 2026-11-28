import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { backupStamp } from '../dates.ts'

export const BACKUP_KEEP = 20
const NAME = /^tracker-\d{8}-\d{4}(-\d+)?\.db$/

export type BackupInfo = { path: string; name: string; sizeBytes: number }

/**
 * Writes a consistent copy of the database (including WAL contents) to
 * `<dir>/tracker-YYYYMMDD-HHmm.db` with VACUUM INTO, then keeps only the
 * newest `keep` backups. Returns null when the database file does not exist.
 */
export function createBackup(
  dbPath: string,
  dir: string,
  at: Date = new Date(),
  keep: number = BACKUP_KEEP,
): BackupInfo | null {
  if (!existsSync(dbPath)) return null
  mkdirSync(dir, { recursive: true })

  const stem = `tracker-${backupStamp(at)}`
  let name = `${stem}.db`
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem}-${n}.db`
  const target = join(dir, name)

  const src = new DatabaseSync(dbPath, { readOnly: true })
  try {
    src.prepare('VACUUM INTO ?').run(target)
  } finally {
    src.close()
  }

  pruneBackups(dir, keep)
  return { path: target, name, sizeBytes: statSync(target).size }
}

/** Backups in `dir`, newest first. */
export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => NAME.test(f))
    .sort(compareBackupNames)
    .reverse()
    .map((name) => {
      const path = join(dir, name)
      return { path, name, sizeBytes: statSync(path).size }
    })
}

function pruneBackups(dir: string, keep: number): void {
  for (const old of listBackups(dir).slice(keep)) rmSync(old.path)
}

// tracker-YYYYMMDD-HHmm[-n].db: order by stamp, then by the collision counter.
function compareBackupNames(a: string, b: string): number {
  const key = (s: string) => {
    const m = /^tracker-(\d{8}-\d{4})(?:-(\d+))?\.db$/.exec(s)
    return [m?.[1] ?? '', Number(m?.[2] ?? 1)] as const
  }
  const [sa, na] = key(a)
  const [sb, nb] = key(b)
  return sa === sb ? na - nb : sa < sb ? -1 : 1
}
