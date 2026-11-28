import { readFile, stat, writeFile } from 'node:fs/promises'
import {
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { ZodError } from 'zod'
import * as core from '@uni/core'
import type { BackupInfo, Ctx, Tracker } from '@uni/core'
import type { Channel } from '../shared/channels.ts'
import { contract, type AppInfo, type Input, type Output } from '../shared/ipc.ts'

export type IpcContext = {
  tracker: Tracker
  dbPath: string
  backupsDir: string
  dataDir: string
  appVersion: string
  launchBackup: BackupInfo | null
  /** True when the IPC call comes from our own renderer page. */
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean
}

type Handlers = {
  [C in Channel]: (input: Input<C>, sender: WebContents) => Output<C> | Promise<Output<C>>
}

const MAX_TEMPLATE_FILE_BYTES = 1024 * 1024

function safeFileName(name: string): string {
  return name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'template'
}

export function registerIpc(ctx: IpcContext): void {
  // Every write from the app's own UI is attributed to actor 'ui'.
  const ui: Ctx = { tracker: ctx.tracker, actor: 'ui' }

  const handlers: Handlers = {
    'app:getInfo': (): AppInfo => ({
      appVersion: ctx.appVersion,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      dataDir: ctx.dataDir,
      db: core.describeDatabase(ctx.tracker),
      launchBackup: ctx.launchBackup,
    }),
    'backup:create': () => {
      const b = core.createBackup(ctx.dbPath, ctx.backupsDir)
      if (!b) throw new core.CoreError('No database file to back up')
      return b
    },
    'backup:list': () => core.listBackups(ctx.backupsDir),
    'shell:openExternal': async ({ url }) => {
      await shell.openExternal(url)
    },

    'programs:list': (filter) => core.listPrograms(ui, filter ?? {}),
    'programs:get': ({ id }) => core.getProgram(ui, id),
    'programs:create': (input) => core.createProgram(ui, input),
    'programs:update': (input) => core.updateProgram(ui, input),
    'programs:delete': ({ id }) => core.deleteProgram(ui, id),
    'programs:suggestions': () => core.suggestions(ui),

    'rankings:add': (input) => core.addRanking(ui, input),
    'rankings:update': (input) => core.updateRanking(ui, input),
    'rankings:delete': ({ id }) => core.deleteRanking(ui, id),

    'fields:list': (opts) => core.listFieldDefinitions(ui, opts ?? {}),
    'fields:usage': () => core.fieldUsage(ui),
    'fields:define': (input) => core.defineField(ui, input),
    'fields:update': (input) => core.updateField(ui, input),
    'fields:delete': ({ id }) => core.deleteField(ui, id),

    'values:set': (input) => core.setFieldValue(ui, input),
    'values:attach': (input) => core.attachField(ui, input),
    'values:detach': (input) => core.detachField(ui, input),

    'templates:list': () => core.listTemplates(ui),
    'templates:get': ({ id }) => core.getTemplate(ui, id),
    'templates:create': (input) => core.createTemplate(ui, input),
    'templates:update': (input) => core.updateTemplate(ui, input),
    'templates:duplicate': ({ id }) => core.duplicateTemplate(ui, id),
    'templates:delete': ({ id }) => core.deleteTemplate(ui, id),
    'templates:saveFromProgram': (input) => core.saveTemplateFromProgram(ui, input),
    'templates:previewApply': (input) => core.previewApplyTemplates(ui, input),
    'templates:apply': (input) => core.applyTemplates(ui, input),
    'templates:previewPush': ({ id }) => core.previewPushTemplate(ui, id),
    'templates:push': (input) => core.pushTemplate(ui, input),
    'templates:export': async ({ id }, sender) => {
      const file = await core.exportTemplate(ui, id)
      const win = BrowserWindow.fromWebContents(sender)
      const options = {
        title: 'Export Template',
        defaultPath: `${safeFileName(file.template.name)}.uni-template.json`,
        filters: [{ name: 'Uni Tracker template', extensions: ['json'] }],
      }
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (r.canceled || !r.filePath) return { saved: false }
      await writeFile(r.filePath, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
      return { saved: true, path: r.filePath }
    },
    'templates:import': async (_input, sender) => {
      const win = BrowserWindow.fromWebContents(sender)
      const options = {
        title: 'Import Template',
        properties: ['openFile' as const],
        filters: [{ name: 'Uni Tracker template', extensions: ['json'] }],
      }
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      const path = r.filePaths[0]
      if (r.canceled || !path) return null
      if ((await stat(path)).size > MAX_TEMPLATE_FILE_BYTES) {
        throw new core.CoreError('That file is too large to be a template (over 1 MB)')
      }
      let data: unknown
      try {
        data = JSON.parse(await readFile(path, 'utf8'))
      } catch {
        throw new core.CoreError('That file is not valid JSON')
      }
      return core.importTemplate(ui, data)
    },

    'views:list': () => core.listViews(ui),
    'views:create': (input) => core.createView(ui, input),
    'views:update': (input) => core.updateView(ui, input),
    'views:delete': ({ id }) => core.deleteView(ui, id),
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
