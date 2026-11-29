// Backups are .zip files holding the database and every stored file:
//   manifest.json                   what it is and what it holds
//   tracker.db                      a consistent copy (VACUUM INTO)
//   files/<sha[0..2]>/<sha>[.ext]   stored bytes of every file row
// They are only made when the user asks (and once before an import, as
// before-import.zip, replaced each time).
import { createWriteStream, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { z } from 'zod'
import { nowIso } from '../dates.ts'
import { CoreError, type Ctx } from '../services/context.ts'
import { blobsForBackup, importBlob, MAX_FILE_BYTES } from '../services/files.ts'
import type { Tracker } from './open.ts'
import { checkBackupFile, copyDatabase, swapDatabase } from './restore.ts'

export const BACKUP_FORMAT = 'uni-logbook-backup'
export const BACKUP_VERSION = 1
const MANIFEST = 'manifest.json'
const DATABASE = 'tracker.db'
const BLOB_ENTRY = /^files\/([0-9a-f]{2})\/(([0-9a-f]{64})(?:\.[a-z0-9]{1,10})?)$/

const Manifest = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().positive(),
  createdAt: z.string(),
  appVersion: z.string().nullable(),
  migrations: z.array(z.string()),
  programs: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
})
export type BackupManifest = z.infer<typeof Manifest>

export type ExportedBackup = {
  path: string
  sizeBytes: number
  programs: number
  files: number
  /** File rows whose bytes were missing from disk, so not in the zip. */
  missingFiles: number
}

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** Writes a backup zip of the open database and its stored files to `outPath`. */
export async function exportArchive(
  tracker: Tracker,
  outPath: string,
  opts: { appVersion?: string | null } = {},
): Promise<ExportedBackup> {
  if (tracker.path === ':memory:') throw new CoreError('An in-memory database cannot be backed up')
  const ctx: Ctx = { tracker, actor: 'ui' }
  const tmp = tempDir('uni-backup-')
  const partial = `${outPath}.partial`
  try {
    const dbCopy = join(tmp, DATABASE)
    copyDatabase(tracker.path, dbCopy)
    const check = checkBackupFile(dbCopy)
    const { blobs, missing } = await blobsForBackup(ctx)
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: nowIso(),
      appVersion: opts.appVersion ?? null,
      migrations: check.migrations,
      programs: check.programs,
      files: blobs.length,
    }

    const zip = new yazl.ZipFile()
    zip.addBuffer(Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), MANIFEST)
    zip.addFile(dbCopy, DATABASE)
    for (const b of blobs) zip.addFile(b.path, b.entry)
    const written = pipeline(zip.outputStream, createWriteStream(partial))
    zip.end()
    await written
    renameSync(partial, outPath)
    return {
      path: outPath,
      sizeBytes: statSync(outPath).size,
      programs: check.programs,
      files: blobs.length,
      missingFiles: missing,
    }
  } catch (err) {
    rmSync(partial, { force: true })
    throw err
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

async function openZip(path: string): Promise<yauzl.ZipFile> {
  try {
    return await yauzl.openPromise(path, { lazyEntries: true, autoClose: false })
  } catch {
    throw new CoreError('That file is not a Uni Logbook backup (.zip)')
  }
}

async function readSmall(stream: Readable, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) throw new CoreError('That backup is damaged (manifest too large)')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** A checked backup whose database waits in a temporary folder. */
export type BackupInspection = {
  from: string
  fileName: string
  /** The extracted database; removed by discardInspection. */
  staged: string
  createdAt: string
  programs: number
  files: number
}

/**
 * Checks a backup zip: its manifest, that every entry is one it may hold, and
 * its database. Nothing in the data folder changes. Call discardInspection
 * when done with the result.
 */
export async function inspectBackup(from: string): Promise<BackupInspection> {
  const zip = await openZip(from)
  const tmp = tempDir('uni-import-')
  try {
    let manifestEntry: yauzl.Entry | null = null
    let dbEntry: yauzl.Entry | null = null
    let files = 0
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName
      if (name === MANIFEST) manifestEntry = entry
      else if (name === DATABASE) dbEntry = entry
      else {
        const m = BLOB_ENTRY.exec(name)
        if (!m || m[1] !== m[3]!.slice(0, 2)) {
          throw new CoreError(`That backup holds an unexpected item (${name})`)
        }
        if (entry.uncompressedSize > MAX_FILE_BYTES) {
          throw new CoreError('That backup holds a stored file that is too large')
        }
        files++
      }
    }
    if (!manifestEntry || !dbEntry) {
      throw new CoreError('That file is not a Uni Logbook backup (.zip)')
    }
    let manifest: BackupManifest
    try {
      const text = await readSmall(await zip.openReadStreamPromise(manifestEntry), 1024 * 1024)
      manifest = Manifest.parse(JSON.parse(text))
    } catch (err) {
      if (err instanceof CoreError) throw err
      throw new CoreError('That file is not a Uni Logbook backup (.zip)')
    }
    if (manifest.version > BACKUP_VERSION) {
      throw new CoreError(
        'That backup was made by a newer version of the app; update the app first',
      )
    }
    const staged = join(tmp, DATABASE)
    await pipeline(await zip.openReadStreamPromise(dbEntry), createWriteStream(staged))
    const check = checkBackupFile(staged)
    return {
      from,
      fileName: basename(from),
      staged,
      createdAt: manifest.createdAt,
      programs: check.programs,
      files,
    }
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true })
    if (err instanceof CoreError) throw err
    throw new CoreError(`That backup is damaged (${(err as Error).message})`)
  } finally {
    zip.close()
  }
}

export function discardInspection(i: BackupInspection): void {
  rmSync(join(i.staged, '..'), { recursive: true, force: true })
}

export type ImportedBackup = {
  tracker: Tracker
  programs: number
  /** Stored files the backup added (the rest were already here). */
  filesAdded: number
  safety: ExportedBackup
}

/**
 * Replaces all data with an inspected backup:
 * 1. writes the current data to `safetyPath` (replacing what is there),
 * 2. adds the backup's stored files (existing bytes are kept, nothing removed),
 * 3. swaps in its database.
 * `tracker` is closed afterwards; use the returned one. A RestoreError
 * carries the reopened previous data.
 */
export async function importBackup(opts: {
  tracker: Tracker
  inspection: BackupInspection
  safetyPath: string
  appVersion?: string | null
  actor?: Ctx['actor']
}): Promise<ImportedBackup> {
  const { tracker, inspection } = opts
  const safety = await exportArchive(tracker, opts.safetyPath, { appVersion: opts.appVersion })

  const ctx: Ctx = { tracker, actor: opts.actor ?? 'ui' }
  const zip = await openZip(inspection.from)
  let filesAdded = 0
  try {
    for await (const entry of zip.eachEntry()) {
      const m = BLOB_ENTRY.exec(entry.fileName)
      if (!m) continue
      if (await importBlob(ctx, m[2]!, () => zip.openReadStreamPromise(entry))) filesAdded++
    }
  } finally {
    zip.close()
  }

  const reopened = await swapDatabase({
    tracker,
    from: inspection.staged,
    restoredFrom: inspection.fileName,
    programs: inspection.programs,
    actor: opts.actor,
  })
  discardInspection(inspection)
  return { tracker: reopened, programs: inspection.programs, filesAdded, safety }
}
