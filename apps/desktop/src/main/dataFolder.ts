// The data folder (database, stored files, live calendar) is wherever the user
// chose; the app asks before it opens anything until one is chosen.
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { DB_FILE_NAME } from '@uni/core'

/** Why the app cannot keep its data in `dir`, or null when it can. */
export function folderProblem(dir: string): string | null {
  if (!isAbsolute(dir)) return 'Choose a folder by its full path.'
  try {
    if (!statSync(dir).isDirectory()) return 'That is not a folder.'
    const probe = join(dir, `.uni-logbook-probe-${process.pid}`)
    writeFileSync(probe, '')
    rmSync(probe, { force: true })
    return null
  } catch {
    return 'Uni Logbook cannot write to that folder.'
  }
}

export function folderHasData(dir: string): boolean {
  return existsSync(join(dir, DB_FILE_NAME))
}

/** Folder dialog, repeated until the folder is usable. null = cancelled. */
export async function pickDataFolder(win: BrowserWindow | null): Promise<string | null> {
  for (;;) {
    const options: Electron.OpenDialogOptions = {
      title: 'Choose Data Folder',
      buttonLabel: 'Use Folder',
      properties: ['openDirectory', 'createDirectory'],
    }
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const dir = r.canceled ? null : (r.filePaths[0] ?? null)
    if (!dir) return null
    const problem = folderProblem(dir)
    if (!problem) return dir
    dialog.showErrorBox('Choose another folder', problem)
  }
}

/** First launch (or no folder saved yet): explain, then ask. null = quit. */
export async function askForDataFolder(): Promise<string | null> {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: 'Choose where Uni Logbook keeps its data',
    detail:
      'Your database and stored files go in this folder. Pick a folder that already has Uni Logbook data to use it.',
    buttons: ['Choose Folder…', 'Quit'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response !== 0) return null
  return pickDataFolder(null)
}
