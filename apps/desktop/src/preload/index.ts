import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { DATA_CHANGED_EVENT, isChannel } from '../shared/channels.ts'
import type { Api } from '../shared/ipc.ts'

// The only bridge into the renderer: a typed invoke restricted to known
// channels. Inputs are validated again with zod in the main process.
const api: Api = {
  invoke: (channel, ...input) => {
    if (!isChannel(channel)) return Promise.reject(new Error(`Unknown channel: ${String(channel)}`))
    return ipcRenderer.invoke(channel, input[0])
  },
  onDataChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(DATA_CHANGED_EVENT, handler)
    return () => ipcRenderer.removeListener(DATA_CHANGED_EVENT, handler)
  },
  platform: process.platform,
  pathForFile: (file) => webUtils.getPathForFile(file),
}

contextBridge.exposeInMainWorld('api', api)
