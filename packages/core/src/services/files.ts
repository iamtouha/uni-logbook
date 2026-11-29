// Stored files. Bytes are copied into <db dir>/files, named by their SHA-256,
// so the same content is kept once and a soft delete (or restoring an older
// database) never loses them. Rows say what each file is and where it is
// attached; "Clean up unused files" is the only thing that removes bytes.
import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { and, asc, desc, eq, inArray, isNull, like, or, sql, type SQL } from 'drizzle-orm'
import { checklistItem, cv, file, fileLink } from '../db/schema.ts'
import type { FileSource } from '../enums.ts'
import { filesDirFor } from '../paths.ts'
import type { FileLinkView, FileView, ProgramFiles, StoredFile } from '../shared/model.ts'
import { AddFilePath, FileFilter, FileLinkInput, FileUpdate } from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { cvChangedAt, cvForProgram, programRefs } from './cv.ts'
import { requireProgram } from './programs.ts'

export const MAX_FILE_BYTES = 50 * 1024 * 1024

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  zip: 'application/zip',
}

export function mimeFor(ext: string): string {
  return MIME[ext] ?? 'application/octet-stream'
}

/** Lower-case extension without the dot; '' when there is none or it looks odd. */
function extOf(name: string): string {
  const e = extname(name).slice(1).toLowerCase()
  return /^[a-z0-9]{1,10}$/.test(e) ? e : ''
}

export function filesDir(ctx: Ctx): string {
  if (ctx.tracker.path === ':memory:') throw new CoreError('Files need a database file')
  return filesDirFor(ctx.tracker.path)
}

function blobPath(dir: string, sha: string, ext: string): string {
  return join(dir, sha.slice(0, 2), ext ? `${sha}.${ext}` : sha)
}

/** Absolute path of a file's stored bytes (always inside the files folder). */
export function storedPath(ctx: Ctx, f: Pick<StoredFile, 'sha256' | 'ext'>): string {
  const dir = resolve(filesDir(ctx))
  if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new CoreError('Damaged file record')
  const p = resolve(blobPath(dir, f.sha256, f.ext))
  const rel = relative(dir, p)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new CoreError('Damaged file record')
  return p
}

function putBlob(ctx: Ctx, bytes: Uint8Array, ext: string): string {
  const sha = createHash('sha256').update(bytes).digest('hex')
  const target = storedPath(ctx, { sha256: sha, ext })
  if (!existsSync(target)) {
    mkdirSync(join(target, '..'), { recursive: true })
    const tmp = `${target}.${process.pid}.tmp`
    writeFileSync(tmp, bytes)
    renameSync(tmp, target)
  }
  return sha
}

async function requireFile(ctx: Ctx, id: string): Promise<StoredFile> {
  const [row] = await db(ctx)
    .select()
    .from(file)
    .where(and(eq(file.id, id), isNull(file.deletedAt)))
  if (!row) throw notFound('File')
  return row
}

async function checkTarget(ctx: Ctx, programId: string, checklistItemId: string | null) {
  await requireProgram(ctx, programId)
  if (!checklistItemId) return
  const [item] = await db(ctx)
    .select({ programId: checklistItem.programId })
    .from(checklistItem)
    .where(and(eq(checklistItem.id, checklistItemId), isNull(checklistItem.deletedAt)))
  if (!item) throw notFound('Checklist item')
  if (item.programId !== programId)
    throw new CoreError('That checklist item belongs to another program')
}

/** Idempotent. */
async function putLink(
  ctx: Ctx,
  fileId: string,
  programId: string,
  checklistItemId: string | null,
): Promise<void> {
  const [existing] = await db(ctx)
    .select({ id: fileLink.id })
    .from(fileLink)
    .where(
      and(
        eq(fileLink.fileId, fileId),
        eq(fileLink.programId, programId),
        checklistItemId
          ? eq(fileLink.checklistItemId, checklistItemId)
          : isNull(fileLink.checklistItemId),
        isNull(fileLink.deletedAt),
      ),
    )
  if (existing) return
  const [row] = await db(ctx)
    .insert(fileLink)
    .values({ fileId, programId, checklistItemId })
    .returning()
  await logChange(ctx, 'file_link', row!.id, 'create', null, row)
}

export type StoreFile = {
  bytes: Uint8Array
  name: string
  kind?: string | null
  note?: string | null
  source?: FileSource
  cvId?: string | null
  programId?: string | null
  checklistItemId?: string | null
}

/** Copies the bytes into the files folder and records them (attached if asked). */
export async function storeFileBytes(ctx: Ctx, input: StoreFile): Promise<StoredFile> {
  if (input.bytes.byteLength > MAX_FILE_BYTES) {
    throw new CoreError(`Files can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`)
  }
  const name = basename(input.name).trim().slice(0, 255) || 'Untitled'
  const ext = extOf(name)
  return write(ctx, async () => {
    if (input.programId) await checkTarget(ctx, input.programId, input.checklistItemId ?? null)
    const sha = putBlob(ctx, input.bytes, ext)
    const [row] = await db(ctx)
      .insert(file)
      .values({
        name,
        originalName: name,
        ext,
        mime: mimeFor(ext),
        size: input.bytes.byteLength,
        sha256: sha,
        kind: input.kind?.trim() || null,
        note: input.note?.trim() || null,
        source: input.source ?? 'upload',
        cvId: input.cvId ?? null,
      })
      .returning()
    await logChange(ctx, 'file', row!.id, 'create', null, row)
    if (input.programId) {
      await putLink(ctx, row!.id, input.programId, input.checklistItemId ?? null)
    }
    return row!
  })
}

/** Adds a file from an absolute path on this computer. */
export async function addFileFromPath(ctx: Ctx, raw: unknown): Promise<StoredFile> {
  const input = AddFilePath.parse(raw)
  if (!isAbsolute(input.path)) throw new CoreError('Give the full path of the file')
  let size: number
  try {
    const st = statSync(input.path)
    if (!st.isFile()) throw new CoreError('That path is not a file')
    size = st.size
  } catch (err) {
    if (err instanceof CoreError) throw err
    throw new CoreError('That file could not be read')
  }
  if (size > MAX_FILE_BYTES) {
    throw new CoreError(`Files can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`)
  }
  const bytes = await readFile(input.path)
  const original = basename(input.path)
  const wanted = input.name?.trim()
  // Keep the real extension when a new name leaves it out.
  const name = wanted ? (extOf(wanted) ? wanted : `${wanted}${extname(original)}`) : original
  return storeFileBytes(ctx, {
    bytes,
    name,
    kind: input.kind,
    note: input.note,
    programId: input.programId,
    checklistItemId: input.checklistItemId,
  })
}

export async function updateFile(ctx: Ctx, raw: unknown): Promise<StoredFile> {
  const { id, patch } = FileUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireFile(ctx, id)
    const set = { ...patch }
    if (set.name !== undefined) {
      set.name = basename(set.name).trim()
      if (!extOf(set.name) && before.ext) set.name = `${set.name}.${before.ext}`
    }
    const [after] = await db(ctx).update(file).set(set).where(eq(file.id, id)).returning()
    await logChange(ctx, 'file', id, 'update', before, after)
    return after!
  })
}

/** Soft delete; its links go with it (and come back with it). The bytes stay on disk. */
export async function deleteFile(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireFile(ctx, id)
    const stamp = now(ctx)
    const links = await db(ctx)
      .select()
      .from(fileLink)
      .where(and(eq(fileLink.fileId, id), isNull(fileLink.deletedAt)))
    for (const l of links) {
      const [after] = await db(ctx)
        .update(fileLink)
        .set({ deletedAt: stamp })
        .where(eq(fileLink.id, l.id))
        .returning()
      await logChange(ctx, 'file_link', l.id, 'delete', l, after)
    }
    const [after] = await db(ctx)
      .update(file)
      .set({ deletedAt: stamp })
      .where(eq(file.id, id))
      .returning()
    await logChange(ctx, 'file', id, 'delete', before, after)
  })
}

/**
 * Soft-deletes several files at once. Each one is its own change batch, so
 * Recently Deleted (and History) restores them one by one.
 */
export async function deleteFiles(ctx: Ctx, ids: string[]): Promise<{ deleted: number }> {
  const list = [...new Set(ids)]
  return write(ctx, async () => {
    for (const id of list) await deleteFile({ ...ctx, batchId: crypto.randomUUID() }, id)
    return { deleted: list.length }
  })
}

export async function linkFile(ctx: Ctx, raw: unknown): Promise<void> {
  const input = FileLinkInput.parse(raw)
  await write(ctx, async () => {
    await requireFile(ctx, input.fileId)
    await checkTarget(ctx, input.programId, input.checklistItemId ?? null)
    await putLink(ctx, input.fileId, input.programId, input.checklistItemId ?? null)
  })
}

export async function unlinkFile(ctx: Ctx, raw: unknown): Promise<void> {
  const input = FileLinkInput.parse(raw)
  await write(ctx, async () => {
    const [before] = await db(ctx)
      .select()
      .from(fileLink)
      .where(
        and(
          eq(fileLink.fileId, input.fileId),
          eq(fileLink.programId, input.programId),
          input.checklistItemId
            ? eq(fileLink.checklistItemId, input.checklistItemId)
            : isNull(fileLink.checklistItemId),
          isNull(fileLink.deletedAt),
        ),
      )
    if (!before) throw notFound('Link')
    const [after] = await db(ctx)
      .update(fileLink)
      .set({ deletedAt: now(ctx) })
      .where(eq(fileLink.id, before.id))
      .returning()
    await logChange(ctx, 'file_link', before.id, 'delete', before, after)
  })
}

async function views(ctx: Ctx, rows: StoredFile[]): Promise<FileView[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const links = await db(ctx)
    .select({
      link: fileLink,
      item: { id: checklistItem.id, title: checklistItem.title, status: checklistItem.status },
      itemDeleted: checklistItem.deletedAt,
    })
    .from(fileLink)
    .leftJoin(checklistItem, eq(checklistItem.id, fileLink.checklistItemId))
    .where(and(inArray(fileLink.fileId, ids), isNull(fileLink.deletedAt)))
    .orderBy(asc(fileLink.createdAt))
  const refs = await programRefs(
    ctx,
    links.map((l) => l.link.programId),
  )
  const changed = new Map<string, string>()
  for (const cvId of new Set(rows.map((r) => r.cvId).filter((x): x is string => !!x))) {
    changed.set(cvId, await cvChangedAt(ctx, cvId))
  }
  return rows.map((r) => {
    const own: FileLinkView[] = links
      .filter((l) => l.link.fileId === r.id && refs.has(l.link.programId))
      .map((l) => ({
        ...l.link,
        program: refs.get(l.link.programId)!,
        checklistItem: l.item?.id && !l.itemDeleted ? l.item : null,
      }))
    let present: boolean
    try {
      present = existsSync(storedPath(ctx, r))
    } catch {
      present = false
    }
    const cvAt = r.cvId ? changed.get(r.cvId) : undefined
    return { ...r, links: own, present, outdated: !!cvAt && cvAt > r.createdAt }
  })
}

export async function listFiles(ctx: Ctx, raw: unknown = {}): Promise<FileView[]> {
  const f = FileFilter.parse(raw ?? {})
  const where: (SQL | undefined)[] = [isNull(file.deletedAt)]
  if (f.kind) where.push(eq(file.kind, f.kind))
  if (f.q?.trim()) {
    const q = `%${f.q.trim()}%`
    where.push(or(like(file.name, q), like(file.kind, q), like(file.note, q)))
  }
  const linked = sql`EXISTS (SELECT 1 FROM file_link fl JOIN program p ON p.id = fl.program_id WHERE fl.file_id = ${file.id} AND fl.deleted_at IS NULL AND p.deleted_at IS NULL`
  if (f.programId) where.push(sql`${linked} AND fl.program_id = ${f.programId})`)
  if (f.unlinked) where.push(sql`NOT ${linked})`)
  const rows = await db(ctx)
    .select()
    .from(file)
    .where(and(...where))
    .orderBy(desc(file.createdAt))
  return views(ctx, rows)
}

export async function getFile(ctx: Ctx, id: string): Promise<FileView> {
  const [v] = await views(ctx, [await requireFile(ctx, id)])
  return v!
}

/** Kinds in use, most used first (suggestions for the kind field). */
export async function fileKinds(ctx: Ctx): Promise<string[]> {
  const rows = await db(ctx)
    .select({ kind: file.kind, n: sql<number>`count(*)` })
    .from(file)
    .where(and(isNull(file.deletedAt), sql`${file.kind} IS NOT NULL`))
    .groupBy(file.kind)
    .orderBy(desc(sql`count(*)`))
  return rows.map((r) => r.kind!).filter(Boolean)
}

/** A program's files: one group per document requirement on its checklist, then the rest. */
export async function programFiles(ctx: Ctx, programId: string): Promise<ProgramFiles> {
  await requireProgram(ctx, programId)
  const files = await listFiles(ctx, { programId })
  const items = await db(ctx)
    .select()
    .from(checklistItem)
    .where(
      and(
        eq(checklistItem.programId, programId),
        isNull(checklistItem.deletedAt),
        sql`${checklistItem.fieldValueId} IS NOT NULL`,
      ),
    )
    .orderBy(asc(checklistItem.sortOrder))
  const onItem = (itemId: string) =>
    files.filter((f) =>
      f.links.some((l) => l.programId === programId && l.checklistItemId === itemId),
    )
  const required = items.map((item) => {
    const own = onItem(item.id)
    return { item, files: own, missing: item.status !== 'not_needed' && own.length === 0 }
  })
  const shown = new Set(required.flatMap((r) => r.files.map((f) => f.id)))
  const variant = await cvForProgram(ctx, programId)
  return {
    required,
    other: files.filter((f) => !shown.has(f.id)),
    cv: variant ? { id: variant.id, name: variant.name, updatedAt: variant.updatedAt } : null,
  }
}

/** Number of document requirements on a program's checklist with no file yet. */
export async function missingFileCount(ctx: Ctx, programId: string): Promise<number> {
  return (await programFiles(ctx, programId)).required.filter((r) => r.missing).length
}

/** Absolute path of a live file's bytes, for opening or copying out. */
export async function filePath(ctx: Ctx, id: string): Promise<string> {
  const f = await requireFile(ctx, id)
  const p = storedPath(ctx, f)
  if (!existsSync(p)) throw new CoreError('The stored copy of this file is missing')
  return p
}

/**
 * Stores a rendered CV PDF for an export job and attaches it. Older exports of
 * the same CV are detached from the same checklist item, so it holds the latest.
 */
export async function storeCvExport(
  ctx: Ctx,
  job: { cvId: string; programId: string | null; checklistItemId: string | null },
  bytes: Uint8Array,
): Promise<StoredFile> {
  return write(ctx, async () => {
    const [c] = await db(ctx).select().from(cv).where(eq(cv.id, job.cvId))
    if (!c) throw notFound('CV')
    const stored = await storeFileBytes(ctx, {
      bytes,
      name: `${c.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'CV'}.pdf`,
      kind: 'CV',
      source: 'cv_export',
      cvId: c.id,
      programId: job.programId,
      checklistItemId: job.checklistItemId,
    })
    if (job.programId) {
      const old = await db(ctx)
        .select({ link: fileLink })
        .from(fileLink)
        .innerJoin(file, eq(file.id, fileLink.fileId))
        .where(
          and(
            eq(file.cvId, c.id),
            eq(fileLink.programId, job.programId),
            job.checklistItemId
              ? eq(fileLink.checklistItemId, job.checklistItemId)
              : isNull(fileLink.checklistItemId),
            isNull(fileLink.deletedAt),
            sql`${file.id} <> ${stored.id}`,
          ),
        )
      for (const { link } of old) {
        const [after] = await db(ctx)
          .update(fileLink)
          .set({ deletedAt: now(ctx) })
          .where(eq(fileLink.id, link.id))
          .returning()
        await logChange(ctx, 'file_link', link.id, 'delete', link, after)
      }
    }
    return stored
  })
}

/**
 * Removes stored bytes that no file row (live or in Recently Deleted) refers
 * to, and their cached thumbnails.
 */
export async function cleanUpUnusedFiles(ctx: Ctx): Promise<{ removed: number; bytes: number }> {
  const dir = filesDir(ctx)
  if (!existsSync(dir)) return { removed: 0, bytes: 0 }
  const used = new Set((await db(ctx).select({ sha: file.sha256 }).from(file)).map((r) => r.sha))
  let removed = 0
  let bytes = 0
  for (const sub of readdirSync(dir)) {
    if (!/^[0-9a-f]{2}$/.test(sub)) continue
    for (const name of readdirSync(join(dir, sub))) {
      const sha = name.split('.')[0]!
      if (used.has(sha)) continue
      const p = join(dir, sub, name)
      bytes += statSync(p).size
      rmSync(p, { force: true })
      removed++
    }
  }
  const thumbs = join(dir, '.thumbs')
  if (existsSync(thumbs)) {
    for (const name of readdirSync(thumbs)) {
      if (!used.has(name.split('.')[0]!)) rmSync(join(thumbs, name), { force: true })
    }
  }
  return { removed, bytes }
}

export type BackupBlob = { entry: string; path: string }

/**
 * Stored bytes of every file row (live or in Recently Deleted), once each, for
 * a backup zip. `entry` is the path inside the zip (files/<sha[0..2]>/<name>).
 * Bytes missing from disk are skipped and counted.
 */
export async function blobsForBackup(ctx: Ctx): Promise<{ blobs: BackupBlob[]; missing: number }> {
  const rows = await db(ctx).selectDistinct({ sha256: file.sha256, ext: file.ext }).from(file)
  const blobs: BackupBlob[] = []
  let missing = 0
  for (const r of rows) {
    const path = storedPath(ctx, r)
    if (!existsSync(path)) {
      missing++
      continue
    }
    blobs.push({ entry: `files/${r.sha256.slice(0, 2)}/${basename(path)}`, path })
  }
  return { blobs, missing }
}

const BLOB_NAME = /^([0-9a-f]{64})(?:\.([a-z0-9]{1,10}))?$/

/**
 * Adds stored bytes from a backup, named `<sha>[.ext]`. The content must match
 * its SHA-256. Bytes already in the store are kept as they are (`open` is not
 * called); nothing is ever overwritten or removed. Returns whether it was added.
 */
export async function importBlob(
  ctx: Ctx,
  name: string,
  open: () => Promise<Readable>,
): Promise<boolean> {
  const m = BLOB_NAME.exec(name)
  if (!m) throw new CoreError('That backup is damaged (a stored file has an odd name)')
  const sha = m[1]!
  const target = storedPath(ctx, { sha256: sha, ext: m[2] ?? '' })
  if (existsSync(target)) return false
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.tmp`
  const hash = createHash('sha256')
  const hashing = new Transform({
    transform(chunk: Buffer, _enc, done) {
      hash.update(chunk)
      done(null, chunk)
    },
  })
  try {
    await pipeline(await open(), hashing, createWriteStream(tmp))
    if (hash.digest('hex') !== sha) {
      throw new CoreError('That backup is damaged (a stored file does not match its checksum)')
    }
    renameSync(tmp, target)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
  return true
}
