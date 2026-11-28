import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import {
  createBackup,
  describeDatabase,
  listBackups,
  type BackupInfo,
  type Tracker,
} from '@uni/core'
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

type Handlers = { [C in Channel]: (input: Input<C>) => Output<C> | Promise<Output<C>> }

export function registerIpc(ctx: IpcContext): void {
  const handlers: Handlers = {
    'app:getInfo': (): AppInfo => ({
      appVersion: ctx.appVersion,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      dataDir: ctx.dataDir,
      db: describeDatabase(ctx.tracker),
      launchBackup: ctx.launchBackup,
    }),
    'backup:create': () => {
      const b = createBackup(ctx.dbPath, ctx.backupsDir)
      if (!b) throw new Error('No database file to back up')
      return b
    },
    'backup:list': () => listBackups(ctx.backupsDir),
    'shell:openExternal': async ({ url }) => {
      await shell.openExternal(url)
    },
  }

  for (const channel of Object.keys(handlers) as Channel[]) {
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!ctx.isTrustedSender(event)) throw new Error('Untrusted IPC sender')
      const input = contract[channel].input.parse(raw)
      const handler = handlers[channel] as (input: unknown) => unknown
      return handler(input)
    })
  }
}
