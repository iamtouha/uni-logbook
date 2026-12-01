import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface AppUrlOptions {
  /** Absolute path of the bundled renderer index.html. */
  rendererFile: string
  /** electron-vite dev server URL, when running in development. */
  devServerUrl?: string
  platform: NodeJS.Platform
}

/**
 * Only our own page (dev server or bundled index.html) may navigate or call IPC.
 * File URLs are compared as paths: on Windows the URL `/C:/…/index.html` and the
 * path `C:\…\index.html` name the same file, and drive-letter case can differ.
 */
export function isAppUrl(raw: string | undefined, options: AppUrlOptions): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    if (options.devServerUrl) return url.origin === new URL(options.devServerUrl).origin
    if (url.protocol !== 'file:') return false
    const windows = options.platform === 'win32'
    const path = windows ? win32 : posix
    const actual = path.normalize(fileURLToPath(url, { windows }))
    const expected = path.normalize(options.rendererFile)
    return windows ? actual.toLowerCase() === expected.toLowerCase() : actual === expected
  } catch {
    return false
  }
}
