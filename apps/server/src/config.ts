// Settings from the environment (Dockerfile sets the defaults for the image).
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Config = {
  host: string
  port: number
  dbPath: string
  /** https://logbook.example.com: shown in MCP snippets; also the only Host accepted when set. */
  publicUrl: URL | null
  chromiumPath: string
  maxUploadBytes: number
  /** The built web UI (dist/web next to the bundled server). */
  webRoot: string
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dbPath = env.TRACKER_DB?.trim() || '/data/tracker.db'
  if (!isAbsolute(dbPath)) throw new Error('TRACKER_DB must be an absolute path')
  const port = Number(env.PORT ?? 8080)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('PORT is not a port')
  let publicUrl: URL | null = null
  if (env.PUBLIC_URL?.trim()) {
    publicUrl = new URL(env.PUBLIC_URL.trim())
    if (publicUrl.protocol !== 'https:' && publicUrl.protocol !== 'http:') {
      throw new Error('PUBLIC_URL must be an http(s) URL')
    }
  }
  const maxUploadMb = Number(env.MAX_UPLOAD_MB ?? 512)
  if (!(maxUploadMb > 0)) throw new Error('MAX_UPLOAD_MB must be a positive number')
  const here = dirname(fileURLToPath(import.meta.url))
  return {
    host: env.HOST?.trim() || '0.0.0.0',
    port,
    dbPath,
    publicUrl,
    chromiumPath: env.CHROMIUM_PATH?.trim() || '/usr/bin/chromium',
    maxUploadBytes: Math.floor(maxUploadMb * 1024 * 1024),
    webRoot: resolve(env.WEB_ROOT?.trim() || join(here, 'web')),
  }
}
