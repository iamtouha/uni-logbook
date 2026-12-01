// The Electron host for the shared handlers (../backend/handlers.ts): native
// dialogs, Finder/Explorer, the clipboard and printToPDF, behind ipcMain.
import { isAbsolute, join } from 'node:path'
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
import * as core from '@uni/core'
import { createBackend } from '../backend/handlers.ts'
import type { BackendContext, Host } from '../backend/host.ts'
import { CHANNELS } from '../shared/channels.ts'
import { folderHasData, folderProblem, pickDataFolder } from './dataFolder.ts'
import { openFile, quickLook, thumbnail } from './files.ts'
import { renderPdf } from './pdf.ts'

export type { DbHolder } from '../backend/host.ts'

export type IpcContext = BackendContext & {
  /** Electron userData: holds data-location.json. */
  configDir: string
  /** True when the IPC call comes from our own renderer page. */
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean
}

function electronHost(ctx: IpcContext): Host<WebContents> {
  const windowOf = (sender: WebContents) => BrowserWindow.fromWebContents(sender)
  return {
    async openFiles(sender, { title, filters, multiple, inDocuments }) {
      const options: Electron.OpenDialogOptions = {
        title,
        properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
        ...(filters ? { filters } : {}),
        ...(inDocuments ? { defaultPath: app.getPath('documents') } : {}),
      }
      const win = windowOf(sender)
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      return r.canceled ? null : r.filePaths
    },
    async saveFile(sender, { title, name, filters, inDocuments }) {
      const options: Electron.SaveDialogOptions = {
        title,
        defaultPath: inDocuments ? join(app.getPath('documents'), name) : name,
        ...(filters ? { filters } : {}),
      }
      const win = windowOf(sender)
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      return r.canceled ? null : (r.filePath ?? null)
    },
    saved: () => {},
    // Our own sandboxed page sends the paths of files dropped on the window.
    droppedPath: (_sender, path) => path,
    openStoredFile: (_sender, c, id) => openFile(c, id),
    quickLook: (sender, c, id) => quickLook(c, id, sender),
    reveal: (_sender, path) => shell.showItemInFolder(path),
    openExternal: async (_sender, url) => {
      await shell.openExternal(url)
    },
    writeClipboard: (_sender, text) => clipboard.writeText(text),
    thumbnail,
    async chooseDataFolder(sender) {
      const dir = await pickDataFolder(windowOf(sender))
      return dir ? { dir, hasData: folderHasData(dir) } : null
    },
    setDataFolder(dir) {
      const problem = isAbsolute(dir) ? folderProblem(dir) : 'Choose a folder by its full path.'
      if (problem) throw new core.CoreError(problem)
      core.writeDataLocation(ctx.configDir, dir)
      app.relaunch()
      app.exit(0)
    },
    renderPdf,
  }
}

export function registerIpc(ctx: IpcContext): void {
  const backend = createBackend(ctx, electronHost(ctx))
  for (const channel of CHANNELS) {
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!ctx.isTrustedSender(event)) throw new Error('Untrusted IPC sender')
      return backend.dispatch(channel, raw, event.sender)
    })
  }
}
