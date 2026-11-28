// Stored files on this computer: open a copy, Quick Look, reveal, thumbnails.
// The stored bytes are named by their hash and shared, so the app never hands
// that copy to another program to edit: "Open" opens a temporary copy under
// the file's own name.
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, nativeImage, shell, type WebContents } from 'electron'
import * as core from '@uni/core'
import type { Ctx } from '@uni/core'

/** A file name that is safe on macOS and Windows. */
export function safeName(name: string): string {
  const printable = [...name].filter((ch) => ch.charCodeAt(0) >= 32).join('')
  return printable.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'file'
}

/** Copies the stored bytes to a temporary file under the file's own name. */
async function tempCopy(ctx: Ctx, id: string): Promise<string> {
  const f = await core.getFile(ctx, id)
  const src = await core.filePath(ctx, id)
  const dir = join(tmpdir(), 'Uni Tracker', f.id)
  await mkdir(dir, { recursive: true })
  const dest = join(dir, safeName(f.name))
  await copyFile(src, dest)
  return dest
}

export async function openFile(ctx: Ctx, id: string): Promise<void> {
  const error = await shell.openPath(await tempCopy(ctx, id))
  if (error) throw new core.CoreError(error)
}

/** macOS Quick Look; elsewhere opens the file. */
export async function quickLook(ctx: Ctx, id: string, sender: WebContents): Promise<void> {
  const win = BrowserWindow.fromWebContents(sender)
  if (process.platform === 'darwin' && win) {
    const f = await core.getFile(ctx, id)
    win.previewFile(await core.filePath(ctx, id), f.name)
    return
  }
  await openFile(ctx, id)
}

export async function revealFile(ctx: Ctx, id: string): Promise<void> {
  shell.showItemInFolder(await core.filePath(ctx, id))
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

/**
 * A PNG thumbnail as a data URL (the renderer's CSP allows data: images), or
 * null when the system cannot make one. Cached in files/.thumbs.
 */
export async function thumbnail(ctx: Ctx, id: string, size: number): Promise<string | null> {
  const f = await core.getFile(ctx, id)
  if (!f.present) return null
  const cache = join(core.filesDir(ctx), '.thumbs', `${f.sha256}-${size}.png`)
  if (existsSync(cache))
    return `data:image/png;base64,${(await readFile(cache)).toString('base64')}`
  const src = await core.filePath(ctx, id)
  let img: Electron.NativeImage | null = null
  try {
    if (process.platform === 'darwin' || process.platform === 'win32') {
      img = await nativeImage.createThumbnailFromPath(src, { width: size, height: size })
    } else if (IMAGE_EXTS.has(f.ext)) {
      img = nativeImage.createFromPath(src).resize({ width: size })
    }
  } catch {
    img = null
  }
  if (!img || img.isEmpty()) return null
  const png = img.toPNG()
  await mkdir(join(core.filesDir(ctx), '.thumbs'), { recursive: true })
  await writeFile(cache, png)
  return `data:image/png;base64,${png.toString('base64')}`
}
