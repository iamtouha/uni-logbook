// The web host for the shared handlers (apps/desktop/src/backend): files come
// in as uploads and go out as downloads; anything that needs the user's own
// computer (Finder, the data-folder picker) is not available here.
import { readFile } from 'node:fs/promises'
import * as core from '@uni/core'
import type { Host, PdfRenderer } from '../../desktop/src/backend/host.ts'
import type { Transfers } from './transfers.ts'

/** Something the browser does once the call returns (web/api.ts applies them). */
export type Effect =
  | { type: 'download'; url: string; name: string }
  | { type: 'open'; url: string }
  | { type: 'clipboard'; text: string }

/** One HTTP call to /api/invoke: the files uploaded for it and the effects it produced. */
export type WebCall = { uploads: string[]; effects: Effect[] }

/** Images small enough to show as their own thumbnail. */
const THUMB_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
const MAX_THUMB_BYTES = 2 * 1024 * 1024

export const notInWebApp = (what: string) =>
  new core.CoreError(`${what} is not available in the web app`)

export function storedFileUrl(id: string): string {
  return `/api/files/${encodeURIComponent(id)}`
}

export function webHost(transfers: Transfers, renderPdf: PdfRenderer): Host<WebCall> {
  return {
    async openFiles(call, { multiple }) {
      const paths: string[] = []
      for (const id of call.uploads) {
        const path = await transfers.uploadPath(id)
        if (!path)
          throw new core.CoreError('That upload is no longer available; choose the file again')
        paths.push(path)
      }
      if (paths.length === 0) return null
      return multiple ? paths : paths.slice(0, 1)
    },
    saveFile: (_call, { name }) => transfers.reserve(name),
    saved(call, path) {
      const { token, name } = transfers.offer(path)
      call.effects.push({ type: 'download', url: `/api/download/${token}`, name })
    },
    droppedPath: (_call, path) => transfers.resolveDropped(path),
    async openStoredFile(call, ctx, id) {
      await core.getFile(ctx, id)
      call.effects.push({ type: 'open', url: storedFileUrl(id) })
    },
    async quickLook(call, ctx, id) {
      await core.getFile(ctx, id)
      call.effects.push({ type: 'open', url: storedFileUrl(id) })
    },
    reveal() {
      throw notInWebApp('Showing files in a folder')
    },
    openExternal(call, url) {
      call.effects.push({ type: 'open', url })
    },
    writeClipboard(call, text) {
      call.effects.push({ type: 'clipboard', text })
    },
    async thumbnail(ctx, id) {
      const f = await core.getFile(ctx, id)
      const type = THUMB_TYPES[f.ext.toLowerCase()]
      if (!f.present || !type || f.size > MAX_THUMB_BYTES) return null
      const bytes = await readFile(await core.filePath(ctx, id))
      return `data:${type};base64,${bytes.toString('base64')}`
    },
    chooseDataFolder() {
      throw notInWebApp('Changing the data folder')
    },
    setDataFolder() {
      throw notInWebApp('Changing the data folder')
    },
    renderPdf,
  }
}
