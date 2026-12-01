// Files moving between the browser and the server: uploads stand in for the
// desktop app's open dialogs and dropped files, downloads for its save dialogs.
// Both live in a private temporary folder and expire; nothing here touches the
// data folder (stored files go through core/services/files.ts).
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { CoreError } from '@uni/core'

/** The path a dropped file stands for in the web app (see web/api.ts). */
export const UPLOAD_SCHEME = 'upload://'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** A file name without folders or control characters. */
export function uploadName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  const printable = [...base].filter((ch) => ch.charCodeAt(0) >= 32 && ch !== '\u007f').join('')
  const name = printable.replace(/[:*?"<>|]+/g, ' ').trim()
  return name && name !== '.' && name !== '..' ? name.slice(0, 200) : 'file'
}

export class TooLarge extends Error {}

export type Transfers = ReturnType<typeof createTransfers>

export function createTransfers(root: string, opts: { maxUploadBytes: number; ttlMs?: number }) {
  const uploads = join(root, 'uploads')
  const downloads = join(root, 'downloads')
  const ttlMs = opts.ttlMs ?? 60 * 60 * 1000
  /** Download token → file, removed once fetched or expired. */
  const ready = new Map<string, { path: string; name: string; at: number }>()

  /** Each transfer is a folder named by its id holding one file under its own name. */
  async function only(dir: string, id: string): Promise<string | null> {
    if (!UUID.test(id)) return null
    try {
      const [name] = await readdir(join(dir, id))
      return name ? join(dir, id, name) : null
    } catch {
      return null
    }
  }

  return {
    /** Streams an upload to disk; rejects with TooLarge past the limit. Returns its id. */
    async receive(name: string, body: Readable): Promise<string> {
      const id = crypto.randomUUID()
      const dir = join(uploads, id)
      await mkdir(dir, { recursive: true })
      let size = 0
      const limit = new Transform({
        transform(chunk: Buffer, _enc, done) {
          size += chunk.length
          if (size > opts.maxUploadBytes) done(new TooLarge('That file is too large to upload'))
          else done(null, chunk)
        },
      })
      try {
        await pipeline(body, limit, createWriteStream(join(dir, uploadName(name))))
      } catch (err) {
        await rm(dir, { recursive: true, force: true })
        throw err
      }
      return id
    },

    /** The stored path of an upload id, or null. */
    uploadPath: (id: string) => only(uploads, id),

    /**
     * Resolves an `upload://<id>` path sent by the web app. Any other path is
     * refused: the server never reads files the browser names by path.
     */
    async resolveDropped(path: string): Promise<string> {
      // upload://<id>, optionally followed by /<file name> for the renderer's extension checks.
      const id = path.startsWith(UPLOAD_SCHEME)
        ? path.slice(UPLOAD_SCHEME.length).split('/')[0]!
        : ''
      const found = id ? await only(uploads, id) : null
      if (!found) throw new CoreError('That file is no longer uploaded; add it again')
      return found
    },

    /** A fresh path to write a download to, under the name the user will see. */
    async reserve(name: string): Promise<string> {
      const dir = join(downloads, crypto.randomUUID())
      await mkdir(dir, { recursive: true })
      return join(dir, uploadName(name))
    },

    /** Makes a written file downloadable once; returns its token. */
    offer(path: string): { token: string; name: string } {
      const token = crypto.randomUUID()
      const name = path.split(/[\\/]/).pop() ?? 'file'
      ready.set(token, { path, name, at: Date.now() })
      return { token, name }
    },

    /** Takes a download token (it works once). */
    take(token: string): { path: string; name: string } | null {
      const d = ready.get(token)
      if (!d) return null
      ready.delete(token)
      return { path: d.path, name: d.name }
    },

    /** Removes a delivered download from disk. */
    async discard(path: string): Promise<void> {
      if (!path.startsWith(downloads)) return
      await rm(join(path, '..'), { recursive: true, force: true })
    },

    /** Deletes uploads and downloads older than the time-to-live. */
    async sweep(now = Date.now()): Promise<void> {
      for (const [token, d] of ready) if (now - d.at > ttlMs) ready.delete(token)
      for (const dir of [uploads, downloads]) {
        let ids: string[]
        try {
          ids = await readdir(dir)
        } catch {
          continue
        }
        for (const id of ids) {
          try {
            const st = await stat(join(dir, id))
            if (now - st.mtimeMs > ttlMs) await rm(join(dir, id), { recursive: true, force: true })
          } catch {
            // already gone
          }
        }
      }
    },
  }
}
