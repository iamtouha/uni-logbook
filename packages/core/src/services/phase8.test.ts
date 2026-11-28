// CVs (overlay, render), stored files and the Recently Deleted cleanup.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog, cvEntry, dateEvent, program } from '../db/schema.ts'
import { renderCvHtml } from '../shared/cv.ts'
import { parseMarkdown } from '../shared/markdown.ts'
import type { Ctx } from './context.ts'
import {
  createCv,
  createCvEntry,
  createCvSection,
  createCvVariant,
  deleteCvSection,
  resolveCvById,
  tailorCv,
  updateCvEntry,
} from './cv.ts'
import { createDateEvent } from './events.ts'
import {
  addFileFromPath,
  deleteFile,
  deleteFiles,
  listFiles,
  storedPath,
  storeFileBytes,
} from './files.ts'
import { undoChanges } from './history.ts'
import { requestWrite, setWriteMode, undoMcp } from '../mcp/gate.ts'
import { createProgram, deleteProgram } from './programs.ts'
import { listTrash, purgeDeleted, restoreItem, runTrashCleanup } from './trash.ts'

let dir: string
let tracker: Tracker
let ctx: Ctx
let clock = new Date('2026-11-28T04:00:00Z')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uni-p8-'))
  tracker = openTracker(join(dir, 'tracker.db'))
  clock = new Date('2026-11-28T04:00:00Z')
  ctx = { tracker, actor: 'ui', clock: () => clock }
})
afterEach(() => {
  tracker.close()
  rmSync(dir, { recursive: true, force: true })
})

async function masterWithEntries() {
  const master = await createCv(ctx, { name: 'Academic CV', summary: 'Engineer.' })
  const s = await createCvSection(ctx, { cvId: master.id, title: 'Research' })
  const a = await createCvEntry(ctx, {
    sectionId: s.id,
    title: 'RA',
    description: '- built a model',
  })
  const b = await createCvEntry(ctx, { sectionId: s.id, title: 'Intern' })
  return { master, s, a, b }
}

it('applies a program CV overlay and flags an override whose master text changed', async () => {
  const p = await createProgram(ctx, { university: 'Westmere', programName: 'PhD CS' })
  const { master, s, a, b } = await masterWithEntries()
  const v = await createCvVariant(ctx, { baseId: master.id, programId: p.id })
  await expect(createCvVariant(ctx, { baseId: master.id, programId: p.id })).rejects.toThrow(
    /already has a CV/,
  )

  await tailorCv(ctx, {
    id: v.id,
    hide: { entries: [b.id] },
    entryOrder: { sectionId: s.id, ids: [b.id, a.id] },
    setText: [{ path: `entry:${a.id}.description`, value: '- built a **PINN**' }],
  })
  let m = await resolveCvById(ctx, v.id)
  const entries = m.sections[0]!.entries
  expect(entries.map((e) => [e.title, e.hidden])).toEqual([
    ['Intern', true],
    ['RA', false],
  ])
  expect(entries[1]).toMatchObject({
    description: '- built a **PINN**',
    state: { description: 'edited' },
  })
  expect(m.stale).toEqual([])

  // The master changes under the override: the variant keeps its text, flagged.
  await updateCvEntry(ctx, { id: a.id, patch: { description: '- built and released a model' } })
  m = await resolveCvById(ctx, v.id)
  expect(m.stale).toEqual([`entry:${a.id}.description`])
  // Master edits without an override flow through.
  await updateCvEntry(ctx, { id: a.id, patch: { title: 'Research Assistant' } })
  m = await resolveCvById(ctx, v.id)
  expect(m.sections[0]!.entries[1]!.title).toBe('Research Assistant')

  const html = renderCvHtml(m)
  expect(html).toContain('<strong>PINN</strong>')
  expect(html).not.toContain('Intern')
})

it('parses the Markdown subset and never passes HTML through', async () => {
  expect(parseMarkdown('- one **two**\n- [three](https://x.example)\n\nplain *it*')).toEqual([
    {
      type: 'ul',
      items: [
        [{ text: 'one ' }, { text: 'two', bold: true }],
        [{ text: 'three', href: 'https://x.example' }],
      ],
    },
    { type: 'p', lines: [[{ text: 'plain ' }, { text: 'it', italic: true }]] },
  ])
  const master = await createCv(ctx, {
    name: 'X',
    header: { fullName: '<script>alert(1)</script>' },
    summary: '<img src=x onerror=alert(1)> [bad](javascript:alert(1))',
  })
  const html = renderCvHtml(await resolveCvById(ctx, master.id))
  expect(html).not.toMatch(/<script>|<img|href="javascript/)
  expect(html).toContain('&lt;script&gt;')
})

it('stores identical bytes once and keeps them after a delete', async () => {
  const src = join(dir, 'Transcript.pdf')
  writeFileSync(src, 'same bytes')
  const a = await addFileFromPath(ctx, { path: src, kind: 'Transcript' })
  const b = await storeFileBytes(ctx, {
    bytes: new TextEncoder().encode('same bytes'),
    name: 'copy.pdf',
  })
  expect(a.sha256).toBe(b.sha256)
  expect(storedPath(ctx, a)).toBe(storedPath(ctx, b))
  expect(() => storedPath(ctx, { sha256: '../../etc/passwd', ext: '' })).toThrow(/Damaged/)

  await deleteFile(ctx, a.id)
  const live = await listFiles(ctx)
  expect(live.map((f) => [f.id, f.present])).toEqual([[b.id, true]])
})

it('restores an item with what was deleted alongside it', async () => {
  const { s, a } = await masterWithEntries()
  await deleteCvSection(ctx, s.id)
  const trash = await listTrash(ctx)
  expect(trash.items.map((i) => i.type).sort()).toEqual(['CV entry', 'CV entry', 'CV section'])
  await restoreItem(ctx, { entity: 'cv_section', id: s.id })
  const [e] = await tracker.db.select().from(cvEntry).where(eq(cvEntry.id, a.id))
  expect(e!.deletedAt).toBeNull()
})

it('removes for good what was deleted before the window, with its dependants', async () => {
  const old = await createProgram(ctx, { university: 'Old U', programName: 'MSc' })
  await createDateEvent(ctx, {
    programId: old.id,
    kind: 'final_deadline',
    date: '2027-01-15',
    timezone: 'Europe/Oslo',
  })
  const recent = await createProgram(ctx, { university: 'New U', programName: 'MSc' })
  const delOld = { ...ctx, batchId: crypto.randomUUID() }
  await deleteProgram(delOld, old.id)

  clock = new Date('2026-12-20T04:00:00Z')
  await deleteProgram(ctx, recent.id)
  clock = new Date('2026-12-30T04:00:00Z') // 32 days after the first delete, 10 after the second

  const r = await runTrashCleanup(ctx)
  expect(r.removed).toMatchObject({ program: 1, date_event: 1 })
  const left = await tracker.db.select({ id: program.id }).from(program)
  expect(left.map((x) => x.id)).toEqual([recent.id])
  expect(await tracker.db.select().from(dateEvent)).toHaveLength(0)

  const [gone] = await tracker.db.select().from(changeLog).where(eq(changeLog.entityId, old.id))
  expect(gone).toMatchObject({ before: null, after: null })
  expect(gone!.purgedAt).not.toBeNull()
  await expect(undoChanges(ctx, { batchId: delOld.batchId! })).rejects.toThrow(
    /permanently deleted/,
  )

  // Delete Now removes one item regardless of age.
  await purgeDeleted(ctx, { only: { entity: 'program', id: recent.id } })
  expect(await tracker.db.select().from(program)).toHaveLength(0)
})

it('MCP CV and file writes are logged and can be undone', async () => {
  await setWriteMode(ctx, 'on')
  const mcp: Ctx = { tracker, actor: 'mcp', sessionId: 's1', clock: () => clock }
  const src = join(dir, 'SOP.pdf')
  writeFileSync(src, 'sop')
  const cvCall = await requestWrite(mcp, 'create_cv', { name: 'Industry CV', starter: true })
  const fileCall = await requestWrite(mcp, 'add_file', { path: src, kind: 'Statement' })
  expect([cvCall.status, fileCall.status]).toEqual(['applied', 'applied'])
  await undoMcp(ctx, { sessionId: 's1' })
  expect(await listFiles(ctx)).toHaveLength(0)
  expect((await listTrash(ctx)).items.map((i) => i.type)).toEqual(
    expect.arrayContaining(['CV', 'File']),
  )
})

it('bulk-deletes files so each can be restored on its own', async () => {
  const bytes = (t: string) => new TextEncoder().encode(t)
  const a = await storeFileBytes(ctx, { bytes: bytes('a'), name: 'a.pdf' })
  const b = await storeFileBytes(ctx, { bytes: bytes('b'), name: 'b.pdf' })
  await deleteFiles({ ...ctx, batchId: crypto.randomUUID() }, [a.id, b.id])
  expect(await listFiles(ctx)).toHaveLength(0)
  await restoreItem(ctx, { entity: 'file', id: a.id })
  expect((await listFiles(ctx)).map((f) => f.id)).toEqual([a.id])
})
