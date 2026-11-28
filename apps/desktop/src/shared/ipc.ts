// Typed IPC contract between renderer and main. The main process parses every
// input with the channel's zod schema before calling core; outputs are typed
// for the renderer. Add a channel here, in ./channels.ts and in main/ipc.ts.
import { z } from 'zod'
import type { Channel } from './channels.ts'

const Backup = z.object({ path: z.string(), name: z.string(), sizeBytes: z.number() })

const AppInfo = z.object({
  appVersion: z.string(),
  electron: z.string(),
  node: z.string(),
  dataDir: z.string(),
  db: z.object({
    path: z.string(),
    journalMode: z.string(),
    foreignKeys: z.boolean(),
    sqliteVersion: z.string(),
    migrations: z.array(z.string()),
    tables: z.array(z.string()),
  }),
  launchBackup: Backup.nullable(),
})

export const contract = {
  'app:getInfo': { input: z.undefined(), output: AppInfo },
  'backup:create': { input: z.undefined(), output: Backup },
  'backup:list': { input: z.undefined(), output: z.array(Backup) },
  'shell:openExternal': {
    input: z.object({ url: z.url({ protocol: /^https?$/ }) }),
    output: z.void(),
  },
} as const satisfies Record<Channel, { input: z.ZodType; output: z.ZodType }>

export type Input<C extends Channel> = z.input<(typeof contract)[C]['input']>
export type Output<C extends Channel> = z.output<(typeof contract)[C]['output']>
export type AppInfo = z.output<typeof AppInfo>
export type Backup = z.output<typeof Backup>

/** What the preload exposes on window.api. */
export type Api = {
  invoke<C extends Channel>(
    channel: C,
    ...input: Input<C> extends undefined ? [] : [Input<C>]
  ): Promise<Output<C>>
}
