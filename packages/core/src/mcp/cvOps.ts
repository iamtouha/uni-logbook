// MCP tools for CVs, stored files and Recently Deleted: everything the app can
// do with them, through the same core services. Deletes are soft (they go to
// Recently Deleted) and, like every write, wait for approval in mode `ask`.
import { z } from 'zod'
import { cvToMarkdown } from '../shared/cv.ts'
import {
  AddFilePath,
  CvCreate,
  CvDuplicate,
  CvEntryCreate,
  CvEntryUpdate,
  CvExportRequest,
  CvSectionCreate,
  CvSectionUpdate,
  CvUpdate,
  CvVariantCreate,
  FileFilter,
  FileLinkInput,
  FileUpdate,
  Id,
  ReorderCvEntries,
  ReorderCvSections,
  TailorCv,
  TrashRef,
} from '../shared/schemas.ts'
import type { FileView } from '../shared/model.ts'
import { CoreError, type Ctx } from '../services/context.ts'
import {
  createCv,
  createCvEntry,
  createCvSection,
  createCvVariant,
  cvForProgram,
  deleteCv,
  deleteCvEntry,
  deleteCvSection,
  duplicateCv,
  getCv,
  getExportJob,
  listCvs,
  reorderCvEntries,
  reorderCvSections,
  requestCvExport,
  requireCv,
  resolveCvById,
  tailorCv,
  updateCv,
  updateCvEntry,
  updateCvSection,
} from '../services/cv.ts'
import {
  addFileFromPath,
  deleteFile,
  deleteFiles,
  fileKinds,
  getFile,
  linkFile,
  listFiles,
  unlinkFile,
  updateFile,
} from '../services/files.ts'
import { requireProgram } from '../services/programs.ts'
import { listTrash, restoreItem } from '../services/trash.ts'
import type { ReadOp } from './reads.ts'
import type { WriteOp } from './writes.ts'

function read<S extends z.ZodType>(o: ReadOp<S>): ReadOp<S> {
  return o
}
function write<S extends z.ZodType>(o: WriteOp<S>): WriteOp<S> {
  return o
}

async function cvName(ctx: Ctx, id: string): Promise<string> {
  return `“${(await requireCv(ctx, id)).name}”`
}

async function programLabel(ctx: Ctx, id: string): Promise<string> {
  const p = await requireProgram(ctx, id)
  return `${p.university} — ${p.programName}`
}

function fileOut(f: FileView) {
  return {
    id: f.id,
    name: f.name,
    kind: f.kind,
    note: f.note,
    size: f.size,
    ext: f.ext,
    source: f.source,
    cvId: f.cvId,
    outdated: f.outdated,
    present: f.present,
    addedAt: f.createdAt,
    links: f.links.map((l) => ({
      programId: l.programId,
      program: `${l.program.university} — ${l.program.programName}`,
      checklistItemId: l.checklistItemId,
      checklistItem: l.checklistItem?.title ?? null,
    })),
  }
}

export const CV_READ_OPS = {
  list_cvs: read({
    description:
      'My CVs: masters (own sections and entries) and program CVs (variants tailored from a master for one program).',
    input: z.strictObject({}),
    run: async (ctx) =>
      (await listCvs(ctx)).map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.baseId ? 'program' : 'master',
        masterId: c.baseId,
        programId: c.programId,
        program: c.program ? `${c.program.university} — ${c.program.programName}` : null,
        variants: c.variants,
        // A program CV prints with its master's design.
        layout: c.baseId ? null : c.layout,
        paper: c.baseId ? null : c.paper,
        updatedAt: c.updatedAt,
      })),
  }),

  get_cv: read({
    description:
      'One CV as it prints (Markdown) plus its structure: sections and entries with ids, what a program CV hides, text it overrides (state "edited", or "stale" when the master text changed since). Give cvId, or programId for that program’s CV.',
    input: z.strictObject({ cvId: Id.optional(), programId: Id.optional() }),
    run: async (ctx, i) => {
      const id = i.cvId ?? (i.programId ? (await cvForProgram(ctx, i.programId))?.id : undefined)
      if (!id) throw new CoreError('No CV found: give cvId, or a programId that has a program CV')
      const m = await resolveCvById(ctx, id)
      const d = await getCv(ctx, id)
      return {
        id: m.cvId,
        name: m.name,
        kind: d.cv.baseId ? 'program' : 'master',
        masterId: m.masterId,
        programId: m.programId,
        layout: m.layout,
        paper: m.paper,
        theme: m.theme,
        header: m.header,
        summary: { text: m.summary, state: m.summaryState },
        stale: m.stale,
        sections: m.sections.map((s) => ({
          id: s.id,
          kind: s.kind,
          title: s.title,
          body: s.body,
          side: s.side,
          numbered: s.numbered,
          hidden: s.hidden,
          state: s.state,
          entries: s.entries.map((e) => ({
            id: e.editable ? e.id : null,
            title: e.title,
            org: e.org,
            location: e.location,
            start: e.start,
            end: e.end,
            url: e.url,
            description: e.description,
            tags: e.tags,
            hidden: e.hidden,
            state: e.state,
          })),
        })),
        variants: d.variants.map((v) => ({ id: v.id, name: v.name, programId: v.programId })),
        markdown: cvToMarkdown(m),
      }
    },
  }),

  get_export_status: read({
    description:
      'Status of a CV PDF export from export_cv_pdf: queued, done (with fileId) or failed.',
    input: z.strictObject({ exportId: Id }),
    run: async (ctx, { exportId }) => {
      const j = await getExportJob(ctx, exportId)
      return { exportId: j.id, status: j.status, fileId: j.fileId, error: j.error }
    },
  }),

  list_files: read({
    description:
      'My stored files (transcripts, statements, CV PDFs…) with their kind and the programs and checklist items they are attached to. Filter by programId, kind, q (search) or unlinked. Contents are not returned.',
    input: FileFilter,
    run: async (ctx, i) => ({
      kinds: await fileKinds(ctx),
      files: (await listFiles(ctx, i)).map(fileOut),
    }),
  }),

  get_file: read({
    description: 'One stored file’s details and attachments.',
    input: z.strictObject({ id: Id }),
    run: async (ctx, { id }) => fileOut(await getFile(ctx, id)),
  }),

  list_deleted: read({
    description:
      'Recently Deleted: items deleted in the app or by MCP, with the days left before they are removed for good. restore_item brings one back.',
    input: z.strictObject({}),
    run: async (ctx) => {
      const t = await listTrash(ctx)
      return {
        keepDays: t.days,
        items: t.items.map((x) => ({
          entity: x.entity,
          id: x.id,
          type: x.type,
          name: x.name,
          detail: x.detail,
          deletedAt: x.deletedAt,
          deletedBy: x.deletedBy,
          daysLeft: x.daysLeft,
        })),
      }
    },
  }),
}

export const CV_WRITE_OPS = {
  create_cv: write({
    description:
      'Create a master CV. header: { fullName, headline, email, phone, location, links: [{ label, url }] }; summary is Markdown. starter: true adds empty Education, Experience and Skills sections. layout picks the design (designs: classic | compact | modern | sidebar | academic | scholar | minimal); theme (each key optional, null resets it to the design’s default): accent #rrggbb, font serif | book | sans | humanist, size 8–13 pt in 0.5 steps, spacing tight | normal | relaxed, margins narrow | normal | wide, dates right | left (a left column).',
    input: CvCreate,
    summary: async (_ctx, i) => `Create CV “${i.name}”`,
    run: async (ctx, i) => {
      const c = await createCv(ctx, i)
      return { cvId: c.id }
    },
  }),

  update_cv: write({
    description:
      'Change a CV’s name; for a master also header, summary, layout (the design; designs: classic | compact | modern | sidebar | academic | scholar | minimal), paper (a4 | letter) and theme (each key optional, null resets it to the design’s default): accent #rrggbb, font serif | book | sans | humanist, size 8–13 pt in 0.5 steps, spacing tight | normal | relaxed, margins narrow | normal | wide, dates right | left (a left column); theme keys given are merged into the current theme. A program CV always uses its master’s design and paper; its summary is changed with tailor_cv.',
    input: CvUpdate,
    summary: async (ctx, i) =>
      `Update CV ${await cvName(ctx, i.id)}: ${Object.keys(i.patch).join(', ')}`,
    run: async (ctx, i) => {
      const c = await updateCv(ctx, i)
      return { cvId: c.id }
    },
  }),

  duplicate_cv: write({
    description: 'Copy a master CV (sections and entries) into a new master.',
    input: CvDuplicate,
    summary: async (ctx, i) => `Duplicate CV ${await cvName(ctx, i.id)}`,
    run: async (ctx, i) => {
      const c = await duplicateCv(ctx, i)
      return { cvId: c.id }
    },
  }),

  delete_cv: write({
    description:
      'Move a CV to Recently Deleted (a master takes its program CVs with it). Restorable with restore_item until it is removed for good.',
    input: z.strictObject({ id: Id }),
    summary: async (ctx, i) => `Delete CV ${await cvName(ctx, i.id)}`,
    run: async (ctx, i) => {
      await deleteCv(ctx, i.id)
      return { deleted: i.id }
    },
  }),

  add_cv_section: write({
    description:
      'Add a section to a master CV. kind: entries (dated items, default), text (one Markdown body), profile_degrees or profile_tests (filled in from my profile). side: true prints it in the side column of the sidebar design; numbered: true numbers its entries (e.g. publications).',
    input: CvSectionCreate,
    summary: async (ctx, i) => `Add section “${i.title}” to CV ${await cvName(ctx, i.cvId)}`,
    run: async (ctx, i) => {
      const s = await createCvSection(ctx, i)
      return { sectionId: s.id }
    },
  }),

  update_cv_section: write({
    description:
      'Rename a master CV section, change its kind, its Markdown body (text sections), side (side column of the sidebar design) or numbered (numbered entries).',
    input: CvSectionUpdate,
    summary: async (_ctx, i) => `Update CV section: ${Object.keys(i.patch).join(', ')}`,
    run: async (ctx, i) => {
      const s = await updateCvSection(ctx, i)
      return { sectionId: s.id }
    },
  }),

  reorder_cv_sections: write({
    description: 'Set the order of a master CV’s sections (all section ids, in order).',
    input: ReorderCvSections,
    summary: async (ctx, i) => `Reorder the sections of CV ${await cvName(ctx, i.cvId)}`,
    run: async (ctx, i) => {
      await reorderCvSections(ctx, i)
      return { ok: true }
    },
  }),

  delete_cv_section: write({
    description: 'Move a master CV section (and its entries) to Recently Deleted.',
    input: z.strictObject({ id: Id }),
    summary: async () => 'Delete a CV section and its entries',
    run: async (ctx, i) => {
      await deleteCvSection(ctx, i.id)
      return { deleted: i.id }
    },
  }),

  add_cv_entry: write({
    description:
      'Add an entry to a master CV section: title, org, location, start, end (free text like "2024-09" or "present"), url, description (Markdown: "- " bullets, **bold**, *italic*, [text](https://…)), tags (used to pick entries when tailoring).',
    input: CvEntryCreate,
    summary: async (_ctx, i) => `Add CV entry “${i.title}”`,
    run: async (ctx, i) => {
      const e = await createCvEntry(ctx, i)
      return { entryId: e.id }
    },
  }),

  update_cv_entry: write({
    description:
      'Change a master CV entry. Every program CV shows the change unless it overrides that text.',
    input: CvEntryUpdate,
    summary: async (_ctx, i) => `Update CV entry: ${Object.keys(i.patch).join(', ')}`,
    run: async (ctx, i) => {
      const e = await updateCvEntry(ctx, i)
      return { entryId: e.id }
    },
  }),

  reorder_cv_entries: write({
    description:
      'Set the order of the entries in a master CV section (ids from the same CV may move in).',
    input: ReorderCvEntries,
    summary: async () => 'Reorder CV entries',
    run: async (ctx, i) => {
      await reorderCvEntries(ctx, i)
      return { ok: true }
    },
  }),

  delete_cv_entry: write({
    description: 'Move a master CV entry to Recently Deleted.',
    input: z.strictObject({ id: Id }),
    summary: async () => 'Delete a CV entry',
    run: async (ctx, i) => {
      await deleteCvEntry(ctx, i.id)
      return { deleted: i.id }
    },
  }),

  create_cv_variant: write({
    description:
      'Make a program CV from a master (one per master and program). It shows the master’s content until tailored with tailor_cv.',
    input: CvVariantCreate,
    summary: async (ctx, i) =>
      `Make a CV for ${await programLabel(ctx, i.programId)} from ${await cvName(ctx, i.baseId)}`,
    run: async (ctx, i) => {
      const c = await createCvVariant(ctx, i)
      return { cvId: c.id }
    },
  }),

  tailor_cv: write({
    description:
      'Tailor a program CV: hide/show sections or entries (ids from get_cv), set sectionOrder or one section’s entryOrder, setText to override text for this program only (paths: summary, section:<id>.title, section:<id>.body, entry:<id>.title, entry:<id>.description; Markdown), clearText to go back to the master’s text, reset to drop every choice.',
    input: TailorCv,
    summary: async (ctx, i) => {
      const parts = [
        i.reset && 'reset',
        (i.hide?.sections?.length || i.hide?.entries?.length) && 'hide items',
        (i.show?.sections?.length || i.show?.entries?.length) && 'show items',
        (i.sectionOrder || i.entryOrder) && 'reorder',
        i.setText?.length && `edit ${i.setText.length} text${i.setText.length === 1 ? '' : 's'}`,
        i.clearText?.length && 'use master text',
      ].filter(Boolean)
      return `Tailor CV ${await cvName(ctx, i.id)}: ${parts.join(', ') || 'no change'}`
    },
    run: async (ctx, i) => {
      const c = await tailorCv(ctx, i)
      return { cvId: c.id }
    },
  }),

  export_cv_pdf: write({
    description:
      'Make a PDF of a CV and store it as a file. A program CV’s PDF is attached to its program (and to the checklist item an earlier export was on, or checklistItemId). The app renders it, so it completes while the app is open: check get_export_status.',
    input: CvExportRequest,
    summary: async (ctx, i) => `Export CV ${await cvName(ctx, i.cvId)} as PDF`,
    run: async (ctx, i) => {
      const j = await requestCvExport(ctx, i)
      return { exportId: j.id, status: j.status }
    },
  }),

  add_file: write({
    description:
      'Store a copy of a file from this computer (absolute path, up to 50 MB), with a kind (e.g. Transcript) and optionally attached to a program and checklist item.',
    input: AddFilePath,
    summary: async (ctx, i) =>
      `Add file ${i.path}${i.programId ? ` to ${await programLabel(ctx, i.programId)}` : ''}`,
    run: async (ctx, i) => {
      const f = await addFileFromPath(ctx, i)
      return { fileId: f.id, name: f.name }
    },
  }),

  update_file: write({
    description: 'Rename a stored file or change its kind or note.',
    input: FileUpdate,
    summary: async (ctx, i) =>
      `Update file “${(await getFile(ctx, i.id)).name}”: ${Object.keys(i.patch).join(', ')}`,
    run: async (ctx, i) => {
      const f = await updateFile(ctx, i)
      return { fileId: f.id }
    },
  }),

  link_file: write({
    description: 'Attach a stored file to a program, optionally to one of its checklist items.',
    input: FileLinkInput,
    summary: async (ctx, i) =>
      `Attach “${(await getFile(ctx, i.fileId)).name}” to ${await programLabel(ctx, i.programId)}`,
    run: async (ctx, i) => {
      await linkFile(ctx, i)
      return { ok: true }
    },
  }),

  unlink_file: write({
    description: 'Detach a stored file from a program (or from one checklist item).',
    input: FileLinkInput,
    summary: async (ctx, i) =>
      `Detach “${(await getFile(ctx, i.fileId)).name}” from ${await programLabel(ctx, i.programId)}`,
    run: async (ctx, i) => {
      await unlinkFile(ctx, i)
      return { ok: true }
    },
  }),

  delete_file: write({
    description: 'Move a stored file (and its attachments) to Recently Deleted.',
    input: z.strictObject({ id: Id }),
    summary: async (ctx, i) => `Delete file “${(await getFile(ctx, i.id)).name}”`,
    run: async (ctx, i) => {
      await deleteFile(ctx, i.id)
      return { deleted: i.id }
    },
  }),

  delete_files: write({
    description:
      'Move several stored files (and their attachments) to Recently Deleted at once; each can be restored on its own.',
    input: z.strictObject({ ids: z.array(Id).min(1).max(500) }),
    summary: async (_ctx, i) => `Delete ${i.ids.length} file${i.ids.length === 1 ? '' : 's'}`,
    run: async (ctx, i) => deleteFiles(ctx, i.ids),
  }),

  restore_item: write({
    description:
      'Bring back an item from Recently Deleted (entity and id from list_deleted), with what was deleted alongside it.',
    input: TrashRef,
    summary: async (_ctx, i) => `Restore ${i.entity.replaceAll('_', ' ')} from Recently Deleted`,
    run: async (ctx, i) => restoreItem(ctx, i),
  }),
}
