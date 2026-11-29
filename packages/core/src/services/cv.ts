// CVs: masters own sections and entries; a variant (one per master and
// program) holds only an overlay of choices on its master, so edits to the
// master flow through except where the variant changed the text itself.
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm'
import { cv, cvEntry, cvExportJob, cvSection, file, fileLink, program } from '../db/schema.ts'
import { resolveCv, textHash, EMPTY_OVERLAY, type CvModel } from '../shared/cv.ts'
import type {
  Cv,
  CvDetail,
  CvEntry,
  CvExportJob,
  CvListItem,
  CvSection,
  ProgramRef,
} from '../shared/model.ts'
import {
  CvCreate,
  CvDuplicate,
  CvEntryCreate,
  CvEntryUpdate,
  CvExportRequest,
  CvOverlay,
  CvSectionCreate,
  CvSectionUpdate,
  CvUpdate,
  CvVariantCreate,
  type CvTheme,
  ReorderCvEntries,
  ReorderCvSections,
  TailorCv,
} from '../shared/schemas.ts'
import { CoreError, db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { getProfile } from './profile.ts'
import { requireProgram } from './programs.ts'

const STARTER_SECTIONS: { title: string; kind: CvSection['kind'] }[] = [
  { title: 'Education', kind: 'entries' },
  { title: 'Experience', kind: 'entries' },
  { title: 'Skills', kind: 'text' },
]

export async function programRefs(
  ctx: Ctx,
  ids: (string | null)[],
): Promise<Map<string, ProgramRef>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (want.length === 0) return new Map()
  const rows = await db(ctx)
    .select({
      id: program.id,
      university: program.university,
      programName: program.programName,
      department: program.department,
    })
    .from(program)
    .where(and(inArray(program.id, want), isNull(program.deletedAt)))
  return new Map(rows.map((r) => [r.id, r]))
}

export async function requireCv(ctx: Ctx, id: string): Promise<Cv> {
  const [row] = await db(ctx)
    .select()
    .from(cv)
    .where(and(eq(cv.id, id), isNull(cv.deletedAt)))
  if (!row) throw notFound('CV')
  return row
}

async function requireMaster(ctx: Ctx, id: string): Promise<Cv> {
  const row = await requireCv(ctx, id)
  if (row.baseId) throw new CoreError('This is a program CV: edit its master CV instead')
  return row
}

async function requireVariant(ctx: Ctx, id: string): Promise<Cv> {
  const row = await requireCv(ctx, id)
  if (!row.baseId) throw new CoreError('Tailoring needs a program CV, not a master')
  return row
}

async function requireSection(ctx: Ctx, id: string): Promise<CvSection> {
  const [row] = await db(ctx)
    .select()
    .from(cvSection)
    .where(and(eq(cvSection.id, id), isNull(cvSection.deletedAt)))
  if (!row) throw notFound('CV section')
  return row
}

async function requireEntry(ctx: Ctx, id: string): Promise<CvEntry> {
  const [row] = await db(ctx)
    .select()
    .from(cvEntry)
    .where(and(eq(cvEntry.id, id), isNull(cvEntry.deletedAt)))
  if (!row) throw notFound('CV entry')
  return row
}

async function masterContent(ctx: Ctx, masterId: string) {
  const sections = await db(ctx)
    .select()
    .from(cvSection)
    .where(and(eq(cvSection.cvId, masterId), isNull(cvSection.deletedAt)))
    .orderBy(asc(cvSection.sortOrder))
  const entries = sections.length
    ? await db(ctx)
        .select()
        .from(cvEntry)
        .where(
          and(
            inArray(
              cvEntry.sectionId,
              sections.map((s) => s.id),
            ),
            isNull(cvEntry.deletedAt),
          ),
        )
        .orderBy(asc(cvEntry.sortOrder))
    : []
  return { sections, entries }
}

export async function listCvs(ctx: Ctx): Promise<CvListItem[]> {
  const rows = await db(ctx).select().from(cv).where(isNull(cv.deletedAt)).orderBy(asc(cv.name))
  const refs = await programRefs(
    ctx,
    rows.map((r) => r.programId),
  )
  // A variant whose program was deleted is hidden with it.
  const live = rows.filter((r) => !r.programId || refs.has(r.programId))
  return live.map((r) => ({
    ...r,
    program: r.programId ? (refs.get(r.programId) ?? null) : null,
    variants: live.filter((v) => v.baseId === r.id).length,
  }))
}

export async function getCv(ctx: Ctx, id: string): Promise<CvDetail> {
  const row = await requireCv(ctx, id)
  const master = row.baseId ? await requireCv(ctx, row.baseId) : row
  const { sections, entries } = await masterContent(ctx, master.id)
  const variants = row.baseId
    ? []
    : await db(ctx)
        .select({ id: cv.id, name: cv.name, programId: cv.programId, updatedAt: cv.updatedAt })
        .from(cv)
        .where(and(eq(cv.baseId, row.id), isNull(cv.deletedAt)))
        .orderBy(asc(cv.name))
  const refs = await programRefs(ctx, [row.programId, ...variants.map((v) => v.programId)])
  return {
    cv: row,
    master,
    sections,
    entries,
    program: row.programId ? (refs.get(row.programId) ?? null) : null,
    variants: variants
      .filter((v) => v.programId && refs.has(v.programId))
      .map((v) => ({ ...v, program: refs.get(v.programId!) ?? null })),
  }
}

/** The CV ready to print or show: overlay applied, profile sections filled in. */
export async function resolveCvById(ctx: Ctx, id: string): Promise<CvModel> {
  const d = await getCv(ctx, id)
  return resolveCv({ ...d, profile: await getProfile(ctx) })
}

export async function cvForProgram(ctx: Ctx, programId: string): Promise<Cv | null> {
  const [row] = await db(ctx)
    .select()
    .from(cv)
    .where(and(eq(cv.programId, programId), isNull(cv.deletedAt)))
    .orderBy(asc(cv.createdAt))
  return row ?? null
}

/** Last time anything that shapes the CV's text changed (for "export out of date"). */
export async function cvChangedAt(ctx: Ctx, id: string): Promise<string> {
  const row = await db(ctx).select().from(cv).where(eq(cv.id, id))
  const c = row[0]
  if (!c) return ''
  const masterId = c.baseId ?? c.id
  const [m] = await db(ctx).select({ at: cv.updatedAt }).from(cv).where(eq(cv.id, masterId))
  const [s] = await db(ctx)
    .select({ at: max(cvSection.updatedAt) })
    .from(cvSection)
    .where(eq(cvSection.cvId, masterId))
  const [e] = await db(ctx)
    .select({ at: max(cvEntry.updatedAt) })
    .from(cvEntry)
    .innerJoin(cvSection, eq(cvSection.id, cvEntry.sectionId))
    .where(eq(cvSection.cvId, masterId))
  return (
    [c.updatedAt, m?.at, s?.at, e?.at]
      .filter((x): x is string => !!x)
      .sort()
      .at(-1) ?? ''
  )
}

async function insertSection(ctx: Ctx, values: typeof cvSection.$inferInsert): Promise<CvSection> {
  const [row] = await db(ctx).insert(cvSection).values(values).returning()
  await logChange(ctx, 'cv_section', row!.id, 'create', null, row)
  return row!
}

export async function createCv(ctx: Ctx, raw: unknown): Promise<Cv> {
  const { starter, ...input } = CvCreate.parse(raw)
  return write(ctx, async () => {
    const [row] = await db(ctx).insert(cv).values(input).returning()
    await logChange(ctx, 'cv', row!.id, 'create', null, row)
    if (starter) {
      for (const [i, s] of STARTER_SECTIONS.entries()) {
        await insertSection(ctx, { cvId: row!.id, ...s, sortOrder: i })
      }
    }
    return row!
  })
}

export async function updateCv(ctx: Ctx, raw: unknown): Promise<Cv> {
  const { id, patch } = CvUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireCv(ctx, id)
    if (before.baseId && (patch.header !== undefined || patch.summary !== undefined)) {
      throw new CoreError(
        'A program CV takes its header from its master; change the summary for this program with tailor_cv (path "summary")',
      )
    }
    if (
      before.baseId &&
      (patch.layout !== undefined || patch.paper !== undefined || patch.theme !== undefined)
    ) {
      throw new CoreError('A program CV uses its master’s design; change it on the master CV')
    }
    const set: Partial<Cv> = { ...patch, theme: undefined }
    if (patch.theme) {
      // Merged into the stored theme; a null key goes back to the design's default.
      const theme: Record<string, unknown> = { ...before.theme }
      for (const [k, v] of Object.entries(patch.theme)) {
        if (v == null) delete theme[k]
        else theme[k] = v
      }
      set.theme = theme as CvTheme
    }
    const [after] = await db(ctx).update(cv).set(set).where(eq(cv.id, id)).returning()
    await logChange(ctx, 'cv', id, 'update', before, after)
    return after!
  })
}

/** Soft delete. Deleting a master deletes its program CVs with it (restored together). */
export async function deleteCv(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireCv(ctx, id)
    const variants = before.baseId
      ? []
      : await db(ctx)
          .select()
          .from(cv)
          .where(and(eq(cv.baseId, id), isNull(cv.deletedAt)))
    const stamp = now(ctx)
    for (const row of [before, ...variants]) {
      const [after] = await db(ctx)
        .update(cv)
        .set({ deletedAt: stamp })
        .where(eq(cv.id, row.id))
        .returning()
      await logChange(ctx, 'cv', row.id, 'delete', row, after)
    }
  })
}

/** A new master with copies of a master's sections and entries. */
export async function duplicateCv(ctx: Ctx, raw: unknown): Promise<Cv> {
  const input = CvDuplicate.parse(raw)
  return write(ctx, async () => {
    const src = await requireMaster(ctx, input.id)
    const [row] = await db(ctx)
      .insert(cv)
      .values({
        name: input.name ?? `${src.name} copy`,
        layout: src.layout,
        paper: src.paper,
        theme: src.theme,
        header: src.header,
        summary: src.summary,
      })
      .returning()
    await logChange(ctx, 'cv', row!.id, 'create', null, row)
    const { sections, entries } = await masterContent(ctx, src.id)
    for (const s of sections) {
      const copy = await insertSection(ctx, {
        cvId: row!.id,
        title: s.title,
        kind: s.kind,
        body: s.body,
        side: s.side,
        numbered: s.numbered,
        sortOrder: s.sortOrder,
      })
      for (const e of entries.filter((x) => x.sectionId === s.id)) {
        const [ec] = await db(ctx)
          .insert(cvEntry)
          .values({
            sectionId: copy.id,
            title: e.title,
            org: e.org,
            location: e.location,
            start: e.start,
            end: e.end,
            url: e.url,
            description: e.description,
            tags: e.tags,
            sortOrder: e.sortOrder,
          })
          .returning()
        await logChange(ctx, 'cv_entry', ec!.id, 'create', null, ec)
      }
    }
    return row!
  })
}

/** A program's CV, tailored from a master. One per master and program. */
export async function createCvVariant(ctx: Ctx, raw: unknown): Promise<Cv> {
  const input = CvVariantCreate.parse(raw)
  return write(ctx, async () => {
    const base = await requireMaster(ctx, input.baseId)
    const p = await requireProgram(ctx, input.programId)
    const [existing] = await db(ctx)
      .select({ id: cv.id })
      .from(cv)
      .where(and(eq(cv.baseId, base.id), eq(cv.programId, p.id), isNull(cv.deletedAt)))
    if (existing) throw new CoreError('This program already has a CV made from that master')
    const [row] = await db(ctx)
      .insert(cv)
      .values({
        name: input.name ?? `${base.name} – ${p.university}`.slice(0, 120),
        baseId: base.id,
        programId: p.id,
        layout: base.layout,
        paper: base.paper,
        overlay: EMPTY_OVERLAY,
      })
      .returning()
    await logChange(ctx, 'cv', row!.id, 'create', null, row)
    return row!
  })
}

/** The master's current text at an overlay path (and checks the path belongs to it). */
async function masterText(ctx: Ctx, master: Cv, path: string): Promise<string | null> {
  if (path === 'summary') return master.summary
  const [, kind, id, field] = /^(section|entry):([0-9a-f-]{36})\.(\w+)$/.exec(path) ?? []
  if (kind === 'section') {
    const s = await requireSection(ctx, id!)
    if (s.cvId !== master.id) throw new CoreError(`Section ${id} is not in this CV`)
    return field === 'title' ? s.title : s.body
  }
  const e = await requireEntry(ctx, id!)
  const s = await requireSection(ctx, e.sectionId)
  if (s.cvId !== master.id) throw new CoreError(`Entry ${id} is not in this CV`)
  return field === 'title' ? e.title : e.description
}

/** Changes a program CV's choices: hide or show items, reorder, override text. */
export async function tailorCv(ctx: Ctx, raw: unknown): Promise<Cv> {
  const input = TailorCv.parse(raw)
  return write(ctx, async () => {
    const before = await requireVariant(ctx, input.id)
    const master = await requireCv(ctx, before.baseId!)
    const o: CvOverlay = input.reset
      ? structuredClone(EMPTY_OVERLAY)
      : CvOverlay.parse(before.overlay ?? EMPTY_OVERLAY)
    const toggle = (list: string[], add: string[] = [], remove: string[] = []) => {
      const set = new Set(list)
      for (const x of add) set.add(x)
      for (const x of remove) set.delete(x)
      return [...set]
    }
    o.hidden = {
      sections: toggle(o.hidden.sections, input.hide?.sections, input.show?.sections),
      entries: toggle(o.hidden.entries, input.hide?.entries, input.show?.entries),
    }
    if (input.sectionOrder) o.sectionOrder = input.sectionOrder
    if (input.entryOrder) {
      o.entryOrder = { ...o.entryOrder, [input.entryOrder.sectionId]: input.entryOrder.ids }
    }
    for (const path of input.clearText ?? []) delete o.text[path]
    for (const t of input.setText ?? []) {
      const base = await masterText(ctx, master, t.path)
      if (t.value === (base ?? '')) delete o.text[t.path]
      else o.text[t.path] = { value: t.value, baseHash: textHash(base) }
    }
    const [after] = await db(ctx)
      .update(cv)
      .set({ overlay: o })
      .where(eq(cv.id, before.id))
      .returning()
    await logChange(ctx, 'cv', before.id, 'update', before, after)
    return after!
  })
}

export async function createCvSection(ctx: Ctx, raw: unknown): Promise<CvSection> {
  const input = CvSectionCreate.parse(raw)
  return write(ctx, async () => {
    await requireMaster(ctx, input.cvId)
    const [n] = await db(ctx)
      .select({ n: max(cvSection.sortOrder) })
      .from(cvSection)
      .where(and(eq(cvSection.cvId, input.cvId), isNull(cvSection.deletedAt)))
    return insertSection(ctx, { ...input, sortOrder: (n?.n ?? -1) + 1 })
  })
}

export async function updateCvSection(ctx: Ctx, raw: unknown): Promise<CvSection> {
  const { id, patch } = CvSectionUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireSection(ctx, id)
    const [after] = await db(ctx)
      .update(cvSection)
      .set(patch)
      .where(eq(cvSection.id, id))
      .returning()
    await logChange(ctx, 'cv_section', id, 'update', before, after)
    return after!
  })
}

/** Soft delete; its entries go with it (and come back with it). */
export async function deleteCvSection(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireSection(ctx, id)
    const stamp = now(ctx)
    const entries = await db(ctx)
      .select()
      .from(cvEntry)
      .where(and(eq(cvEntry.sectionId, id), isNull(cvEntry.deletedAt)))
    for (const e of entries) {
      const [after] = await db(ctx)
        .update(cvEntry)
        .set({ deletedAt: stamp })
        .where(eq(cvEntry.id, e.id))
        .returning()
      await logChange(ctx, 'cv_entry', e.id, 'delete', e, after)
    }
    const [after] = await db(ctx)
      .update(cvSection)
      .set({ deletedAt: stamp })
      .where(eq(cvSection.id, id))
      .returning()
    await logChange(ctx, 'cv_section', id, 'delete', before, after)
  })
}

export async function reorderCvSections(ctx: Ctx, raw: unknown): Promise<void> {
  const input = ReorderCvSections.parse(raw)
  await write(ctx, async () => {
    await requireMaster(ctx, input.cvId)
    for (const [i, id] of input.ids.entries()) {
      const before = await requireSection(ctx, id)
      if (before.cvId !== input.cvId) throw new CoreError(`Section ${id} is not in this CV`)
      if (before.sortOrder === i) continue
      const [after] = await db(ctx)
        .update(cvSection)
        .set({ sortOrder: i })
        .where(eq(cvSection.id, id))
        .returning()
      await logChange(ctx, 'cv_section', id, 'update', before, after)
    }
  })
}

export async function createCvEntry(ctx: Ctx, raw: unknown): Promise<CvEntry> {
  const input = CvEntryCreate.parse(raw)
  return write(ctx, async () => {
    const s = await requireSection(ctx, input.sectionId)
    if (s.kind !== 'entries') throw new CoreError(`“${s.title}” holds text, not entries`)
    const [n] = await db(ctx)
      .select({ n: max(cvEntry.sortOrder) })
      .from(cvEntry)
      .where(and(eq(cvEntry.sectionId, s.id), isNull(cvEntry.deletedAt)))
    const [row] = await db(ctx)
      .insert(cvEntry)
      .values({ ...input, sortOrder: (n?.n ?? -1) + 1 })
      .returning()
    await logChange(ctx, 'cv_entry', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateCvEntry(ctx: Ctx, raw: unknown): Promise<CvEntry> {
  const { id, patch } = CvEntryUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireEntry(ctx, id)
    const [after] = await db(ctx).update(cvEntry).set(patch).where(eq(cvEntry.id, id)).returning()
    await logChange(ctx, 'cv_entry', id, 'update', before, after)
    return after!
  })
}

export async function deleteCvEntry(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireEntry(ctx, id)
    const [after] = await db(ctx)
      .update(cvEntry)
      .set({ deletedAt: now(ctx) })
      .where(eq(cvEntry.id, id))
      .returning()
    await logChange(ctx, 'cv_entry', id, 'delete', before, after)
  })
}

/** Moves entries within a section, or into it from another section of the same CV. */
export async function reorderCvEntries(ctx: Ctx, raw: unknown): Promise<void> {
  const input = ReorderCvEntries.parse(raw)
  await write(ctx, async () => {
    const target = await requireSection(ctx, input.sectionId)
    for (const [i, id] of input.ids.entries()) {
      const before = await requireEntry(ctx, id)
      if (before.sectionId !== target.id) {
        const from = await requireSection(ctx, before.sectionId)
        if (from.cvId !== target.cvId) throw new CoreError(`Entry ${id} is not in this CV`)
      }
      if (before.sortOrder === i && before.sectionId === target.id) continue
      const [after] = await db(ctx)
        .update(cvEntry)
        .set({ sortOrder: i, sectionId: target.id })
        .where(eq(cvEntry.id, id))
        .returning()
      await logChange(ctx, 'cv_entry', id, 'update', before, after)
    }
  })
}

/**
 * Asks for a PDF of a CV. The desktop app renders it (it has Chromium) and
 * stores it as a file, attached to the program: the variant's own program by
 * default, and the checklist item an earlier export of this CV was attached to.
 */
export async function requestCvExport(ctx: Ctx, raw: unknown): Promise<CvExportJob> {
  const input = CvExportRequest.parse(raw)
  return write(ctx, async () => {
    const c = await requireCv(ctx, input.cvId)
    const programId = input.programId ?? c.programId ?? null
    let checklistItemId = input.checklistItemId ?? null
    if (programId) await requireProgram(ctx, programId)
    if (programId && !checklistItemId) {
      const [prev] = await db(ctx)
        .select({ itemId: fileLink.checklistItemId })
        .from(fileLink)
        .innerJoin(file, eq(file.id, fileLink.fileId))
        .where(
          and(
            eq(file.cvId, c.id),
            eq(fileLink.programId, programId),
            isNull(fileLink.deletedAt),
            isNull(file.deletedAt),
          ),
        )
        .orderBy(asc(fileLink.createdAt))
      checklistItemId = prev?.itemId ?? null
    }
    const [row] = await db(ctx)
      .insert(cvExportJob)
      .values({
        cvId: c.id,
        programId,
        checklistItemId,
        actor: ctx.actor,
        clientName: ctx.clientName ?? null,
        sessionId: ctx.sessionId ?? null,
        batchId: ctx.batchId ?? null,
      })
      .returning()
    await logChange(ctx, 'cv_export_job', row!.id, 'create', null, row)
    return row!
  })
}

export async function queuedExportJobs(ctx: Ctx): Promise<CvExportJob[]> {
  return db(ctx)
    .select()
    .from(cvExportJob)
    .where(and(eq(cvExportJob.status, 'queued'), isNull(cvExportJob.deletedAt)))
    .orderBy(asc(cvExportJob.createdAt))
}

export async function getExportJob(ctx: Ctx, id: string): Promise<CvExportJob> {
  const [row] = await db(ctx).select().from(cvExportJob).where(eq(cvExportJob.id, id))
  if (!row) throw notFound('Export')
  return row
}

export async function finishExportJob(
  ctx: Ctx,
  id: string,
  result: { fileId: string } | { error: string },
): Promise<CvExportJob> {
  return write(ctx, async () => {
    const before = await getExportJob(ctx, id)
    const [after] = await db(ctx)
      .update(cvExportJob)
      .set(
        'fileId' in result
          ? { status: 'done', fileId: result.fileId, error: null }
          : { status: 'failed', error: result.error.slice(0, 500) },
      )
      .where(eq(cvExportJob.id, id))
      .returning()
    await logChange(ctx, 'cv_export_job', id, 'update', before, after)
    return after!
  })
}
