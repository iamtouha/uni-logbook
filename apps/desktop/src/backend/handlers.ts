// The handler for every channel in ../shared/channels.ts, shared by the
// Electron main process (main/ipc.ts) and the self-hosted web server
// (apps/server). Business rules stay in @uni/core; anything that needs the
// operating system or the browser goes through the injected Host.
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ZodError } from 'zod'
import * as core from '@uni/core'
import type { BackupInspection, Ctx, ImportFile, Tracker, Workbook } from '@uni/core'
import type { Channel } from '../shared/channels.ts'
import {
  contract,
  type AppInfo,
  type EmailFileResult,
  type Input,
  type Output,
} from '../shared/ipc.ts'
import { cvPdf } from './exports.ts'
import type { BackendContext, Host } from './host.ts'

type Handlers<S> = {
  [C in Channel]: (input: Input<C>, sender: S) => Output<C> | Promise<Output<C>>
}

const MAX_TEMPLATE_FILE_BYTES = 1024 * 1024
/** Opened spreadsheets kept between preview and import (newest last). */
const MAX_OPEN_IMPORTS = 3

/** A file name that is safe on macOS and Windows. */
export function safeName(name: string): string {
  const printable = [...name].filter((ch) => ch.charCodeAt(0) >= 32).join('')
  return printable.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'file'
}

function safeFileName(name: string, fallback = 'template'): string {
  return name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || fallback
}

function fileStamp(): string {
  return core.backupStamp(new Date())
}

function summarize(token: string, wb: Workbook): ImportFile {
  return {
    token,
    fileName: wb.fileName,
    sheet: core.defaultSheet(wb)?.name ?? '',
    sheets: wb.sheets.map((s) => ({
      name: s.name,
      headers: s.headers,
      rowCount: s.rows.length,
      sample: s.rows
        .slice(0, 3)
        .map((r) => Object.fromEntries(s.headers.map((h) => [h, r.cells[h]?.text ?? '']))),
      linkedHeaders: s.headers.filter((h) => s.rows.some((r) => r.cells[h]?.hyperlink)),
    })),
  }
}

export type Backend<S> = {
  /** Validates the input, runs the channel's handler and returns its output; errors are user-readable. */
  dispatch(channel: Channel, raw: unknown, sender: S): Promise<unknown>
  /** Reports writes made outside dispatch (e.g. MCP tools on the same connection). */
  noticeChanges(): void
}

export function createBackend<S>(ctx: BackendContext, host: Host<S>): Backend<S> {
  // Every write from the app's own UI is attributed to actor 'ui'; each call
  // is one batch, so History undoes a whole action at once. A function,
  // because restoring a backup replaces the connection.
  const ui = (): Ctx => ({ tracker: ctx.db.tracker, actor: 'ui', batchId: crypto.randomUUID() })
  const imports = new Map<string, Workbook>()
  const appStartedAt = core.nowIso()

  function sheetFor(token: string, name: string) {
    const wb = imports.get(token)
    if (!wb) throw new core.CoreError('Open the spreadsheet again: it is no longer loaded')
    const sheet = wb.sheets.find((s) => s.name === name)
    if (!sheet) throw new core.CoreError(`No sheet named “${name}” in ${wb.fileName}`)
    return { wb, sheet }
  }

  // The one backup zip checked and waiting for the user to confirm its import.
  let picked: { token: string; inspection: BackupInspection } | null = null
  function dropPicked() {
    if (picked) core.discardInspection(picked.inspection)
    picked = null
  }

  /** Stores files one by one, all in one undo batch. */
  async function addPaths(
    paths: string[],
    target: { programId?: string | null; checklistItemId?: string | null; kind?: string | null },
  ) {
    const c = ui()
    return core.write(c, async () => {
      const out = []
      for (const path of paths) out.push(await core.addFileFromPath(c, { path, ...target }))
      return out
    })
  }

  async function readEmails(paths: string[], programId: string | null | undefined) {
    const c = ui()
    const out: EmailFileResult[] = []
    for (const path of paths) {
      const fileName = basename(path)
      try {
        if (!/\.(eml|msg)$/i.test(fileName)) {
          throw new core.CoreError('Not a saved email (.eml or .msg)')
        }
        if ((await stat(path)).size > core.MAX_EMAIL_BYTES) {
          throw new core.CoreError('This email file is too large')
        }
        const parsed = await core.parseEmail(new Uint8Array(await readFile(path)), fileName)
        out.push({ fileName, proposal: await core.proposeEmail(c, parsed, { programId }) })
      } catch (err) {
        out.push({ fileName, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return out
  }

  const dropped = (sender: S, paths: string[]) =>
    Promise.all(paths.map((p) => host.droppedPath(sender, p)))

  async function openOne(sender: S, options: Parameters<Host<S>['openFiles']>[1]) {
    const paths = await host.openFiles(sender, options)
    return paths?.[0] ?? null
  }

  /** Save dialog, then `write(path)`; the host is told once the file exists. */
  async function saveAs(
    sender: S,
    options: Parameters<Host<S>['saveFile']>[1],
    write: (path: string) => Promise<void>,
  ): Promise<{ saved: false } | { saved: true; path: string }> {
    const path = await host.saveFile(sender, options)
    if (!path) return { saved: false }
    await write(path)
    await host.saved(sender, path)
    return { saved: true, path }
  }

  const handlers: Handlers<S> = {
    'app:getInfo': (): AppInfo => ({
      appVersion: ctx.appVersion,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      dataDir: ctx.dataDir,
      db: core.describeDatabase(ctx.db.tracker),
    }),
    'backup:export': async (_input, sender) => {
      const path = await host.saveFile(sender, {
        title: 'Export Backup',
        name: `Uni Logbook backup ${fileStamp()}.zip`,
        filters: [{ name: 'Uni Logbook backup', extensions: ['zip'] }],
        inDocuments: true,
      })
      if (!path) return { saved: false }
      const r = await core.exportArchive(ctx.db.tracker, path, { appVersion: ctx.appVersion })
      await host.saved(sender, r.path)
      return { saved: true, path: r.path, files: r.files, missingFiles: r.missingFiles }
    },
    'backup:pick': async (_input, sender) => {
      const path = await openOne(sender, {
        title: 'Import Backup',
        inDocuments: true,
        filters: [{ name: 'Uni Logbook backup', extensions: ['zip'] }],
      })
      if (!path) return null
      dropPicked()
      const inspection = await core.inspectBackup(path)
      picked = { token: crypto.randomUUID(), inspection }
      return {
        token: picked.token,
        fileName: inspection.fileName,
        createdAt: inspection.createdAt,
        programs: inspection.programs,
        files: inspection.files,
      }
    },
    'backup:import': async ({ token }) => {
      if (picked?.token !== token) {
        throw new core.CoreError('Choose the backup again: it is no longer loaded')
      }
      const { inspection } = picked
      picked = null
      try {
        const r = await core.importBackup({
          tracker: ctx.db.tracker,
          inspection,
          safetyPath: join(ctx.dataDir, 'before-import.zip'),
          appVersion: ctx.appVersion,
        })
        ctx.db.tracker = r.tracker
        return { programs: r.programs, filesAdded: r.filesAdded, safetyPath: r.safety.path }
      } catch (err) {
        if (err instanceof core.RestoreError) ctx.db.tracker = err.tracker
        core.discardInspection(inspection)
        throw err
      }
    },
    'dataFolder:get': () => ({ dir: ctx.dataDir, lockedByEnv: ctx.lockedByEnv }),
    'dataFolder:reveal': (_input, sender) => host.reveal(sender, ctx.dbPath),
    'dataFolder:choose': (_input, sender) => host.chooseDataFolder(sender),
    'dataFolder:set': ({ dir }) => {
      if (ctx.lockedByEnv) {
        throw new core.CoreError('The data folder is set by TRACKER_DB')
      }
      host.setDataFolder(dir)
    },
    'shell:openExternal': ({ url }, sender) => host.openExternal(sender, url),
    'clipboard:writeText': ({ text }, sender) => host.writeClipboard(sender, text),

    'programs:list': (filter) => core.listPrograms(ui(), filter ?? {}),
    'programs:get': ({ id }) => core.getProgram(ui(), id),
    'programs:create': (input) => core.createProgram(ui(), input),
    'programs:update': (input) => core.updateProgram(ui(), input),
    'programs:delete': ({ id }) => core.deleteProgram(ui(), id),
    'programs:suggestions': () => core.suggestions(ui()),

    'rankings:add': (input) => core.addRanking(ui(), input),
    'rankings:update': (input) => core.updateRanking(ui(), input),
    'rankings:delete': ({ id }) => core.deleteRanking(ui(), id),

    'fields:list': (opts) => core.listFieldDefinitions(ui(), opts ?? {}),
    'fields:usage': () => core.fieldUsage(ui()),
    'fields:define': (input) => core.defineField(ui(), input),
    'fields:update': (input) => core.updateField(ui(), input),
    'fields:delete': ({ id }) => core.deleteField(ui(), id),

    'values:set': (input) => core.setFieldValue(ui(), input),
    'values:attach': (input) => core.attachField(ui(), input),
    'values:detach': (input) => core.detachField(ui(), input),

    'templates:list': () => core.listTemplates(ui()),
    'templates:get': ({ id }) => core.getTemplate(ui(), id),
    'templates:create': (input) => core.createTemplate(ui(), input),
    'templates:update': (input) => core.updateTemplate(ui(), input),
    'templates:duplicate': ({ id }) => core.duplicateTemplate(ui(), id),
    'templates:delete': ({ id }) => core.deleteTemplate(ui(), id),
    'templates:saveFromProgram': (input) => core.saveTemplateFromProgram(ui(), input),
    'templates:previewApply': (input) => core.previewApplyTemplates(ui(), input),
    'templates:apply': (input) => core.applyTemplates(ui(), input),
    'templates:previewPush': ({ id }) => core.previewPushTemplate(ui(), id),
    'templates:push': (input) => core.pushTemplate(ui(), input),
    'templates:export': async ({ id }, sender) => {
      const file = await core.exportTemplate(ui(), id)
      return saveAs(
        sender,
        {
          title: 'Export Template',
          name: `${safeFileName(file.template.name)}.uni-template.json`,
          filters: [{ name: 'Uni Logbook template', extensions: ['json'] }],
        },
        (path) => writeFile(path, `${JSON.stringify(file, null, 2)}\n`, 'utf8'),
      )
    },
    'templates:import': async (_input, sender) => {
      const path = await openOne(sender, {
        title: 'Import Template',
        filters: [{ name: 'Uni Logbook template', extensions: ['json'] }],
      })
      if (!path) return null
      if ((await stat(path)).size > MAX_TEMPLATE_FILE_BYTES) {
        throw new core.CoreError('That file is too large to be a template (over 1 MB)')
      }
      let data: unknown
      try {
        data = JSON.parse(await readFile(path, 'utf8'))
      } catch {
        throw new core.CoreError('That file is not valid JSON')
      }
      return core.importTemplate(ui(), data)
    },

    'views:list': () => core.listViews(ui()),
    'views:create': (input) => core.createView(ui(), input),
    'views:update': (input) => core.updateView(ui(), input),
    'views:delete': ({ id }) => core.deleteView(ui(), id),

    'import:open': async (_input, sender) => {
      const path = await openOne(sender, {
        title: 'Import Spreadsheet',
        filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'csv'] }],
      })
      if (!path) return null
      if ((await stat(path)).size > core.MAX_IMPORT_FILE_BYTES) {
        throw new core.CoreError('That file is too large to import (over 10 MB)')
      }
      const wb = await core.readSpreadsheet(await readFile(path), basename(path))
      if (!wb.sheets.some((s) => s.rows.length)) {
        throw new core.CoreError('That file has no rows to import')
      }
      const token = crypto.randomUUID()
      imports.set(token, wb)
      for (const old of [...imports.keys()].slice(0, -MAX_OPEN_IMPORTS)) imports.delete(old)
      return summarize(token, wb)
    },
    'import:preview': ({ token, sheet, mapping, options }) => {
      const s = sheetFor(token, sheet)
      return core.previewImport(ui(), s.wb.fileName, s.sheet, mapping, options)
    },
    'import:run': async ({ token, sheet, mapping, options }) => {
      const s = sheetFor(token, sheet)
      const result = await core.runImport(ui(), s.wb.fileName, s.sheet, mapping, options)
      imports.delete(token)
      return result
    },
    'import:close': ({ token }) => {
      imports.delete(token)
    },
    'import:listPresets': () => core.listImportPresets(ui()),
    'import:savePreset': (input) => core.saveImportPreset(ui(), input),
    'import:deletePreset': ({ name }) => core.deleteImportPreset(ui(), name),

    'export:programs': async (input, sender) => {
      const table = await core.programsTable(ui(), input)
      const ext = input.format
      return saveAs(
        sender,
        {
          title: 'Export Programs',
          name: `${safeFileName(table.name, 'Programs')} ${fileStamp()}.${ext}`,
          filters: [
            ext === 'xlsx'
              ? { name: 'Excel workbook', extensions: ['xlsx'] }
              : { name: 'CSV', extensions: ['csv'] },
          ],
        },
        async (path) => {
          if (ext === 'xlsx') await writeFile(path, await core.tableToXlsx(table))
          else await writeFile(path, `\uFEFF${core.tableToCsv(table)}\r\n`, 'utf8')
        },
      )
    },
    'app:takeNavigation': () => ctx.takeNavigation(),

    'dates:forProgram': ({ programId }) => core.listProgramDates(ui(), programId),
    'dates:create': (input) => core.createDateEvent(ui(), input),
    'dates:update': (input) => core.updateDateEvent(ui(), input),
    'dates:delete': ({ id }) => core.deleteDateEvent(ui(), id),
    'dates:reschedule': (input) => core.rescheduleDateEvent(ui(), input),

    'calendar:list': () => core.listCalendarEvents(ui()),
    'calendar:exportIcs': async ({ eventIds, spans }, sender) => {
      const events = await core.eventViews(ui(), eventIds)
      if (events.length === 0) throw new core.CoreError('No events to export')
      return saveAs(
        sender,
        {
          title: 'Export Calendar',
          name: `Uni Logbook calendar ${fileStamp()}.ics`,
          filters: [{ name: 'iCalendar', extensions: ['ics'] }],
        },
        (path) =>
          writeFile(
            path,
            core.eventsToIcs(events, { name: 'Uni Logbook', spans, now: new Date() }),
            'utf8',
          ),
      )
    },
    'calendar:liveFile': () => ctx.liveCalendar.info(),
    'calendar:revealLiveFile': () => ctx.liveCalendar.reveal(),

    'dashboard:get': (input) => core.dashboard(ui(), input ?? {}),

    'reminders:getSettings': () => ctx.reminders.get(),
    'reminders:setSettings': (patch) => ctx.reminders.set(patch),
    'reminders:test': () => ctx.reminders.test(),
    'updates:status': () => ctx.updates.status(),
    'updates:check': () => ctx.updates.check(),
    'updates:install': () => ctx.updates.install(),
    'updates:setSettings': ({ autoCheck }) => ctx.updates.setAutoCheck(autoCheck),

    'contacts:list': () => core.listContacts(ui()),
    'contacts:create': (input) => core.createContact(ui(), input),
    'contacts:update': (input) => core.updateContact(ui(), input),
    'contacts:delete': ({ id }) => core.deleteContact(ui(), id),
    'contacts:link': (input) => core.linkContact(ui(), input),
    'contacts:unlink': (input) => core.unlinkContact(ui(), input),
    'people:forProgram': ({ programId }) => core.programPeople(ui(), programId),

    'outreach:list': (filter) => core.listOutreach(ui(), filter ?? {}),
    'outreach:log': (input) => core.logOutreach(ui(), input),
    'outreach:update': (input) => core.updateOutreach(ui(), input),
    'outreach:delete': ({ id }) => core.deleteOutreach(ui(), id),
    'email:read': async ({ paths, programId }, sender) =>
      readEmails(await dropped(sender, paths), programId),
    'email:pick': async ({ programId }, sender) => {
      const paths = await host.openFiles(sender, {
        title: 'Import Email',
        multiple: true,
        filters: [{ name: 'Saved emails', extensions: ['eml', 'msg'] }],
      })
      if (!paths?.length) return []
      return readEmails(paths.slice(0, 50), programId)
    },
    'email:log': (input) => core.logEmail(ui(), input),

    'recommenders:list': () => core.listRecommenders(ui()),
    'recommenders:create': (input) => core.createRecommender(ui(), input),
    'recommenders:update': (input) => core.updateRecommender(ui(), input),
    'recommenders:delete': ({ id }) => core.deleteRecommender(ui(), id),
    'letters:forProgram': ({ programId }) => core.programLetters(ui(), programId),
    'letters:create': (input) => core.createLetterRequest(ui(), input),
    'letters:update': (input) => core.updateLetterRequest(ui(), input),
    'letters:delete': ({ id }) => core.deleteLetterRequest(ui(), id),

    'expenses:list': (filter) => core.listExpenses(ui(), filter ?? {}),
    'expenses:create': (input) => core.createExpense(ui(), input),
    'expenses:update': (input) => core.updateExpense(ui(), input),
    'expenses:delete': ({ id }) => core.deleteExpense(ui(), id),
    'expenses:markPaid': (input) => core.markExpensePaid(ui(), input),
    'spending:summary': (input) => core.spendingSummary(ui(), input ?? {}),
    'spending:getSettings': () => core.getSpendingSettings(ui()),
    'spending:setSettings': (input) => core.updateSpendingSettings(ui(), input),
    'spending:fetchRates': (input) => core.fetchExchangeRates(input),

    'digest:get': (input) => core.digest(ui(), input ?? {}),

    'checklist:create': (input) => core.createChecklistItem(ui(), input),
    'checklist:update': (input) => core.updateChecklistItem(ui(), input),
    'checklist:delete': ({ id }) => core.deleteChecklistItem(ui(), id),

    'cv:list': () => core.listCvs(ui()),
    'cv:get': ({ id }) => core.getCv(ui(), id),
    'cv:resolve': ({ id }) => core.resolveCvById(ui(), id),
    'cv:create': (input) => core.createCv(ui(), input),
    'cv:update': (input) => core.updateCv(ui(), input),
    'cv:delete': ({ id }) => core.deleteCv(ui(), id),
    'cv:duplicate': (input) => core.duplicateCv(ui(), input),
    'cv:createVariant': (input) => core.createCvVariant(ui(), input),
    'cv:tailor': (input) => core.tailorCv(ui(), input),
    'cv:sectionCreate': (input) => core.createCvSection(ui(), input),
    'cv:sectionUpdate': (input) => core.updateCvSection(ui(), input),
    'cv:sectionDelete': ({ id }) => core.deleteCvSection(ui(), id),
    'cv:sectionReorder': (input) => core.reorderCvSections(ui(), input),
    'cv:entryCreate': (input) => core.createCvEntry(ui(), input),
    'cv:entryUpdate': (input) => core.updateCvEntry(ui(), input),
    'cv:entryDelete': ({ id }) => core.deleteCvEntry(ui(), id),
    'cv:entryReorder': (input) => core.reorderCvEntries(ui(), input),
    'cv:exportPdf': async ({ id }, sender) => {
      const { bytes, name } = await cvPdf(ui(), id, host.renderPdf)
      return saveAs(
        sender,
        {
          title: 'Export CV as PDF',
          name: `${safeName(name)}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        },
        (path) => writeFile(path, bytes),
      )
    },
    'cv:exportAndAttach': async (input) => {
      const c = ui()
      const job = await core.requestCvExport(c, input)
      // A pass already running may have started before this job was queued.
      for (let i = 0; i < 3; i++) {
        await ctx.runExports()
        const done = await core.getExportJob(c, job.id)
        if (done.status === 'failed') throw new core.CoreError(done.error ?? 'Export failed')
        if (done.status === 'done' && done.fileId) return core.getFile(c, done.fileId)
      }
      throw new core.CoreError('The export is still running; it will appear in Files')
    },

    'files:list': (filter) => core.listFiles(ui(), filter ?? {}),
    'files:kinds': () => core.fileKinds(ui()),
    'files:forProgram': ({ programId }) => core.programFiles(ui(), programId),
    'files:add': async (target, sender) => {
      const paths = await host.openFiles(sender, { title: 'Add Files', multiple: true })
      if (!paths?.length) return []
      return addPaths(paths, target)
    },
    'files:addPaths': async ({ paths, ...target }, sender) =>
      addPaths(await dropped(sender, paths), target),
    'files:update': (input) => core.updateFile(ui(), input),
    'files:delete': ({ id }) => core.deleteFile(ui(), id),
    'files:deleteMany': ({ ids }) => core.deleteFiles(ui(), ids),
    'files:link': (input) => core.linkFile(ui(), input),
    'files:unlink': (input) => core.unlinkFile(ui(), input),
    'files:open': ({ id }, sender) => host.openStoredFile(sender, ui(), id),
    'files:quickLook': ({ id }, sender) => host.quickLook(sender, ui(), id),
    'files:reveal': async ({ id }, sender) => host.reveal(sender, await core.filePath(ui(), id)),
    'files:saveCopy': async ({ id }, sender) => {
      const c = ui()
      const f = await core.getFile(c, id)
      const src = await core.filePath(c, id)
      return saveAs(sender, { title: 'Save a Copy', name: safeName(f.name) }, (path) =>
        copyFile(src, path),
      )
    },
    'files:thumbnail': ({ id, size }) => host.thumbnail(ui(), id, size),
    'files:cleanUp': () => core.cleanUpUnusedFiles(ui()),

    'trash:list': () => core.listTrash(ui()),
    'trash:restore': (input) => core.restoreItem(ui(), input),
    'trash:purge': (input) => core.purgeDeleted(ui(), { only: input }),
    'trash:empty': () => core.emptyTrash(ui()),
    'trash:setDays': ({ days }) => core.setTrashDays(ui(), days),

    'profile:get': () => core.getProfile(ui()),
    'profile:update': (input) => core.updateProfile(ui(), input),

    'history:forProgram': ({ programId, ...page }) => core.programHistory(ui(), programId, page),
    'history:undo': (target) => core.undoChanges(ui(), target),

    'mcp:status': () => core.mcpStatus(ui()),
    'mcp:setMode': async ({ mode }) => {
      await core.setWriteMode(ui(), mode)
      return core.mcpStatus(ui())
    },
    'mcp:config': () => ctx.mcpConfig(),
    'mcp:pending': () => core.listPendingChanges(ui()),
    'mcp:approve': ({ id }) => core.approvePendingChange(ui(), id),
    'mcp:approveAll': () => core.approveAllPending(ui()),
    'mcp:reject': ({ id }) => core.rejectPendingChange(ui(), id),
    'mcp:activity': (page) => core.mcpActivity(ui(), { ...page, since: appStartedAt }),
    'mcp:changes': ({ id }) => core.changesInBatch(ui(), id),
    'mcp:undo': (target) => core.undoMcp(ui(), target, appStartedAt),

    'export:json': async (_input, sender) =>
      saveAs(
        sender,
        {
          title: 'Export All Data as JSON',
          name: `Uni Logbook dump ${fileStamp()}.json`,
          filters: [{ name: 'JSON', extensions: ['json'] }],
        },
        (path) =>
          writeFile(
            path,
            `${JSON.stringify(core.dumpDatabase(ctx.db.tracker), null, 2)}\n`,
            'utf8',
          ),
      ),
  }

  // Writes are noticed by the connection's change counter (restore swaps the
  // connection, which counts as a change too), so the live calendar file and
  // the reminder scheduler follow every write without a list of write channels.
  const changeCount = (t: Tracker) =>
    (t.sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n
  let seen = { tracker: ctx.db.tracker, changes: changeCount(ctx.db.tracker) }
  function noticeChanges() {
    const t = ctx.db.tracker
    const changes = changeCount(t)
    if (t === seen.tracker && changes === seen.changes) return
    seen = { tracker: t, changes }
    ctx.onDataChanged()
  }

  return {
    async dispatch(channel, raw, sender) {
      try {
        const input = contract[channel].input.parse(raw)
        const handler = handlers[channel] as (input: unknown, sender: S) => unknown
        return await handler(input, sender)
      } catch (err) {
        throw toUserError(err, channel)
      } finally {
        noticeChanges()
      }
    },
    noticeChanges,
  }
}

/** Errors reach the renderer as plain messages; make them readable. */
export function toUserError(err: unknown, channel: string): Error {
  if (err instanceof ZodError) {
    const issue = err.issues[0]
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    return new Error(`${where}${issue?.message ?? 'Invalid input'}`)
  }
  if (err instanceof core.CoreError) return new Error(err.message)
  const cause = (err as { cause?: { message?: string } }).cause?.message
  if (cause?.includes('UNIQUE')) return new Error('That already exists')
  console.error(`[backend] ${channel} failed`, err)
  return new Error((err as Error).message ?? 'Something went wrong')
}
