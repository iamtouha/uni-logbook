import { contextBridge, ipcRenderer } from 'electron'
import { isChannel } from '../shared/channels.ts'
import type { Api } from '../shared/ipc.ts'

// The only bridge into the renderer: a typed invoke restricted to known
// channels. Inputs are validated again with zod in the main process.
const api: Api = {
  invoke: (channel, ...input) => {
    if (!isChannel(channel)) return Promise.reject(new Error(`Unknown channel: ${String(channel)}`))
    return ipcRenderer.invoke(channel, input[0])
  },
}

contextBridge.exposeInMainWorld('api', api)
