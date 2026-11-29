import { copyFile, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { ZodError } from 'zod'
import * as core from '@uni/core'
import type { BackupInspection, Ctx, ImportFile, Tracker, Workbook } from '@uni/core'
import type { Channel } from '../shared/channels.ts'
import {
  contract,
  type AppInfo,
  type EmailFileResult,
  type Input,
  type LiveCalendarInfo,
  type McpConfigInfo,
  type Navigation,
  type Output,
  type ReminderSettings,
  type UpdateStatus,
} from '../shared/ipc.ts'
import { folderHasData, folderProblem, pickDataFolder } from './dataFolder.ts'
import { openFile, quickLook, revealFile, safeName, thumbnail } from './files.ts'
import { cvPdf } from './pdf.ts'

/** The open database. Importing a backup swaps `tracker` for a new connection. */
export type DbHolder = { tracker: Tracker }

export type IpcContext = {
  db: DbHolder
  dbPath: string
  /** Electron userData: holds data-location.json. */
  configDir: string
  /** TRACKER_DB is set, so the data folder cannot be changed in the app. */
  lockedByEnv: boolean
  /** The data folder (the database's folder). */
  dataDir: string
  appVersion: string
  /** True when the IPC call comes from our own renderer page. */
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean
  /** Called after any IPC call that changed the database. */
  onDataChanged: () => void
  liveCalendar: { info: () => LiveCalendarInfo; reveal: () => void }
  reminders: {
    get: () => Promise<ReminderSettings>
    set: (patch: {
      notificationsEnabled?: boolean
      digestEnabled?: boolean
      openAtLogin?: boolean
    }) => Promise<ReminderSettings>
    test: () => void
  }
  updates: {
    status: () => UpdateStatus
    check: () => Promise<void>
    install: () => void
    setAutoCheck: (on: boolean) => Promise<UpdateStatus>
  }
  /** Screen a clicked notification asked to open, cleared once read. */
  takeNavigation: () => Navigation
  /** How MCP clients reach this database (the MCP screen's snippets). */
  mcpConfig: () => McpConfigInfo
  /** Renders queued CV PDF exports (resolves when the current pass is done). */
  runExports: () => Promise<void>
}

type Handlers = {
  [C in Channel]: (input: Input<C>, sender: WebContents) => Output<C> | Promise<Output<C>>
}

const MAX_TEMPLATE_FILE_BYTES = 1024 * 1024
/** Opened spreadsheets kept in main between preview and import (newest last). */
const MAX_OPEN_IMPORTS = 3

function safeFileName(name: string, fallback = 'template'): string {
  return name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || fallback
}

function fileStamp(): string {
  return core.backupStamp(new Date())
}

async function openDialog(
  sender: WebContents,
  options: Electron.OpenDialogOptions,
): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

async function saveDialog(
  sender: WebContents,
  options: Electron.SaveDialogOptions,
): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return r.canceled ? null : (r.filePath ?? null)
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

export function registerIpc(ctx: IpcContext): void {
  // Every write from the app's own UI is attributed to actor 'ui'; each IPC
  // call is one batch, so History undoes a whole action at once. A function,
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

  const handlers: Handlers = {
    'app:getInfo': (): AppInfo => ({
      appVersion: ctx.appVersion,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      dataDir: ctx.dataDir,
      db: core.describeDatabase(ctx.db.tracker),
    }),
    'backup:export': async (_input, sender) => {
      const path = await saveDialog(sender, {
        title: 'Export Backup',
        defaultPath: join(app.getPath('documents'), `Uni Logbook backup ${fileStamp()}.zip`),
        filters: [{ name: 'Uni Logbook backup', extensions: ['zip'] }],
      })
      if (!path) return { saved: false }
      const r = await core.exportArchive(ctx.db.tracker, path, { appVersion: ctx.appVersion })
      return { saved: true, path: r.path, files: r.files, missingFiles: r.missingFiles }
    },
    'backup:pick': async (_input, sender) => {
      const path = await openDialog(sender, {
        title: 'Import Backup',
        defaultPath: app.getPath('documents'),
        properties: ['openFile'],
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
    'dataFolder:reveal': () => shell.showItemInFolder(ctx.dbPath),
    'dataFolder:choose': async (_input, sender) => {
      const dir = await pickDataFolder(BrowserWindow.fromWebContents(sender))
      return dir ? { dir, hasData: folderHasData(dir) } : null
    },
    'dataFolder:set': ({ dir }) => {
      if (ctx.lockedByEnv) {
        throw new core.CoreError('The data folder is set by TRACKER_DB')
      }
      const problem = isAbsolute(dir) ? folderProblem(dir) : 'Choose a folder by its full path.'
      if (problem) throw new core.CoreError(problem)
      core.writeDataLocation(ctx.configDir, dir)
      app.relaunch()
      app.exit(0)
    },
    'shell:openExternal': async ({ url }) => {
      await shell.openExternal(url)
    },
    'clipboard:writeText': ({ text }) => clipboard.writeText(text),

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
      const path = await saveDialog(sender, {
        title: 'Export Template',
        defaultPath: `${safeFileName(file.template.name)}.uni-template.json`,
        filters: [{ name: 'Uni Logbook template', extensions: ['json'] }],
      })
      if (!path) return { saved: false }
      await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
      return { saved: true, path }
    },
    'templates:import': async (_input, sender) => {
      const path = await openDialog(sender, {
        title: 'Import Template',
        properties: ['openFile'],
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
      const path = await openDialog(sender, {
        title: 'Import Spreadsheet',
        properties: ['openFile'],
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
      const path = await saveDialog(sender, {
        title: 'Export Programs',
        defaultPath: `${safeFileName(table.name, 'Programs')} ${fileStamp()}.${ext}`,
        filters: [
          ext === 'xlsx'
            ? { name: 'Excel workbook', extensions: ['xlsx'] }
            : { name: 'CSV', extensions: ['csv'] },
        ],
      })
      if (!path) return { saved: false }
      if (ext === 'xlsx') await writeFile(path, await core.tableToXlsx(table))
      else await writeFile(path, `\uFEFF${core.tableToCsv(table)}\r\n`, 'utf8')
      return { saved: true, path }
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
      const path = await saveDialog(sender, {
        title: 'Export Calendar',
        defaultPath: `Uni Logbook calendar ${fileStamp()}.ics`,
        filters: [{ name: 'iCalendar', extensions: ['ics'] }],
      })
      if (!path) return { saved: false }
      const ics = core.eventsToIcs(events, { name: 'Uni Logbook', spans, now: new Date() })
      await writeFile(path, ics, 'utf8')
      return { saved: true, path }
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
    'email:read': ({ paths, programId }) => readEmails(paths, programId),
    'email:pick': async ({ programId }, sender) => {
      const win = BrowserWindow.fromWebContents(sender)
      const options: Electron.OpenDialogOptions = {
        title: 'Import Email',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Saved emails', extensions: ['eml', 'msg'] }],
      }
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      if (r.canceled || r.filePaths.length === 0) return []
      return readEmails(r.filePaths.slice(0, 50), programId)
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
      const { bytes, name } = await cvPdf(ui(), id)
      const path = await saveDialog(sender, {
        title: 'Export CV as PDF',
        defaultPath: `${safeName(name)}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      })
      if (!path) return { saved: false }
      await writeFile(path, bytes)
      return { saved: true, path }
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
      const win = BrowserWindow.fromWebContents(sender)
      const options: Electron.OpenDialogOptions = {
        title: 'Add Files',
        properties: ['openFile', 'multiSelections'],
      }
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      if (r.canceled) return []
      return addPaths(r.filePaths, target)
    },
    'files:addPaths': ({ paths, ...target }) => addPaths(paths, target),
    'files:update': (input) => core.updateFile(ui(), input),
    'files:delete': ({ id }) => core.deleteFile(ui(), id),
    'files:deleteMany': ({ ids }) => core.deleteFiles(ui(), ids),
    'files:link': (input) => core.linkFile(ui(), input),
    'files:unlink': (input) => core.unlinkFile(ui(), input),
    'files:open': ({ id }) => openFile(ui(), id),
    'files:quickLook': ({ id }, sender) => quickLook(ui(), id, sender),
    'files:reveal': ({ id }) => revealFile(ui(), id),
    'files:saveCopy': async ({ id }, sender) => {
      const c = ui()
      const f = await core.getFile(c, id)
      const src = await core.filePath(c, id)
      const path = await saveDialog(sender, { title: 'Save a Copy', defaultPath: safeName(f.name) })
      if (!path) return { saved: false }
      await copyFile(src, path)
      return { saved: true, path }
    },
    'files:thumbnail': ({ id, size }) => thumbnail(ui(), id, size),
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

    'export:json': async (_input, sender) => {
      const path = await saveDialog(sender, {
        title: 'Export All Data as JSON',
        defaultPath: `Uni Logbook dump ${fileStamp()}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (!path) return { saved: false }
      const dump = core.dumpDatabase(ctx.db.tracker)
      await writeFile(path, `${JSON.stringify(dump, null, 2)}\n`, 'utf8')
      return { saved: true, path }
    },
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

  for (const channel of Object.keys(handlers) as Channel[]) {
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!ctx.isTrustedSender(event)) throw new Error('Untrusted IPC sender')
      try {
        const input = contract[channel].input.parse(raw)
        const handler = handlers[channel] as (input: unknown, sender: WebContents) => unknown
        return await handler(input, event.sender)
      } catch (err) {
        throw toUserError(err, channel)
      } finally {
        noticeChanges()
      }
    })
  }
}

/** Errors cross IPC as plain messages; make them readable. */
function toUserError(err: unknown, channel: string): Error {
  if (err instanceof ZodError) {
    const issue = err.issues[0]
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    return new Error(`${where}${issue?.message ?? 'Invalid input'}`)
  }
  if (err instanceof core.CoreError) return new Error(err.message)
  const cause = (err as { cause?: { message?: string } }).cause?.message
  if (cause?.includes('UNIQUE')) return new Error('That already exists')
  console.error(`[ipc] ${channel} failed`, err)
  return new Error((err as Error).message ?? 'Something went wrong')
}
