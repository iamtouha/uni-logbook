import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yazl from 'yazl'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Ctx } from '../services/context.ts'
import { storedPath, storeFileBytes } from '../services/files.ts'
import { createProgram, listPrograms } from '../services/programs.ts'
import { discardInspection, exportArchive, importBackup, inspectBackup } from './archive.ts'
import { openTracker, type Tracker } from './open.ts'

let dir: string
let open: Tracker[] = []

function tracker(name: string): Tracker {
  const t = openTracker(join(dir, name, 'tracker.db'))
  open.push(t)
  return t
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uni-archive-'))
})
afterEach(() => {
  for (const t of open) {
    try {
      t.close()
    } catch {
      // closed by an import
    }
  }
  open = []
  rmSync(dir, { recursive: true, force: true })
})

async function zipOf(path: string, entries: Record<string, string>) {
  const zip = new yazl.ZipFile()
  for (const [name, text] of Object.entries(entries)) zip.addBuffer(Buffer.from(text), name)
  const done = pipeline(zip.outputStream, createWriteStream(path))
  zip.end()
  await done
}

describe('backup zip', () => {
  it('carries the database and stored files into another data folder', async () => {
    const a = tracker('a')
    const ctxA: Ctx = { tracker: a, actor: 'ui' }
    await createProgram(ctxA, { university: 'Kept University', programName: 'PhD' })
    const bytes = new TextEncoder().encode('transcript bytes')
    const stored = await storeFileBytes(ctxA, { bytes, name: 'transcript.pdf' })
    const zip = join(dir, 'backup.zip')
    const exported = await exportArchive(a, zip, { appVersion: '1.0.0' })
    expect(exported).toMatchObject({ programs: 1, files: 1, missingFiles: 0 })

    let b = tracker('b')
    const safetyPath = join(dir, 'b', 'before-import.zip')
    const first = await importBackup({
      tracker: b,
      inspection: await inspectBackup(zip),
      safetyPath,
    })
    b = first.tracker
    open.push(b)
    const ctxB: Ctx = { tracker: b, actor: 'ui' }
    expect((await listPrograms(ctxB)).map((p) => p.university)).toEqual(['Kept University'])
    expect(first.filesAdded).toBe(1)
    expect(readFileSync(storedPath(ctxB, stored))).toEqual(Buffer.from(bytes))

    // The safety zip holds what was replaced (an empty database), and the
    // next import replaces it.
    const before = await inspectBackup(safetyPath)
    expect(before.programs).toBe(0)
    discardInspection(before)
    const second = await importBackup({
      tracker: b,
      inspection: await inspectBackup(zip),
      safetyPath,
    })
    open.push(second.tracker)
    expect(second.filesAdded).toBe(0)
    const after = await inspectBackup(safetyPath)
    expect(after.programs).toBe(1)
    discardInspection(after)
  })

  it('refuses zips that are not backups or hold unexpected items', async () => {
    const a = tracker('a')
    await createProgram({ tracker: a, actor: 'ui' }, { university: 'U', programName: 'PhD' })
    const good = join(dir, 'good.zip')
    await exportArchive(a, good)

    const notBackup = join(dir, 'not.zip')
    await zipOf(notBackup, { 'manifest.json': '{"format":"something-else"}', 'tracker.db': 'x' })
    await expect(inspectBackup(notBackup)).rejects.toThrow(/not a Uni Logbook backup/)

    const extra = join(dir, 'extra.zip')
    const manifest = JSON.stringify({
      format: 'uni-logbook-backup',
      version: 1,
      createdAt: '2026-11-30T00:00:00.000Z',
      appVersion: null,
      migrations: [],
      programs: 0,
      files: 0,
    })
    await zipOf(extra, { 'manifest.json': manifest, 'tracker.db': 'x', 'evil/run.sh': 'echo' })
    await expect(inspectBackup(extra)).rejects.toThrow(/unexpected item/)

    await expect(inspectBackup(join(dir, 'a', 'tracker.db'))).rejects.toThrow(
      /not a Uni Logbook backup/,
    )
    expect(existsSync(good)).toBe(true)
  })
})
