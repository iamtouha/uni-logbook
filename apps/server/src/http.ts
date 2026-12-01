// HTTP routes of the self-hosted server. Authentication is the reverse proxy's
// job (deploy/Caddyfile); this layer keeps other web pages from driving the
// API (CSRF, DNS rebinding) and serves only the built UI, the API, stored
// files by id, the calendar feed and /mcp.
import { createReadStream, existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import * as core from '@uni/core'
import type { Ctx } from '@uni/core'
import type { Backend } from '../../desktop/src/backend/handlers.ts'
import { isChannel } from '../../desktop/src/shared/channels.ts'
import type { EventHub } from './events.ts'
import { disposition, HttpError, readJson, sendJson, sendText } from './respond.ts'
import { TooLarge, type Transfers } from './transfers.ts'
import type { WebCall } from './webHost.ts'

/** The renderer's own CSP (apps/desktop/src/renderer/index.html), plus no framing. */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** Header the web app sends on every API call; a cross-site form or image cannot. */
export const API_HEADER = 'x-uni-logbook'
const MAX_INVOKE_BYTES = 10 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const STATIC_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
}

/** Stored files a browser may show in a tab; everything else downloads. */
const INLINE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain; charset=utf-8',
}

export type AppDeps = {
  backend: Backend<WebCall>
  transfers: Transfers
  events: EventHub
  ui: () => Ctx
  liveCalendarPath: string
  mcp: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  webRoot: string
  /** When set, the only Host served (besides /healthz): blocks DNS rebinding. */
  publicHost: string | null
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}

/** A request from a page on another origin (browsers send Origin on cross-site requests). */
function crossOrigin(req: IncomingMessage, publicHost: string | null): boolean {
  const origin = header(req, 'origin')
  if (!origin) return false
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    return true
  }
  const expected = publicHost ?? header(req, 'x-forwarded-host') ?? header(req, 'host')
  return host !== expected
}

function securityHeaders(res: ServerResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
}

async function sendFile(
  res: ServerResponse,
  path: string,
  headers: Record<string, string | number>,
): Promise<void> {
  const size = statSync(path).size
  res.writeHead(200, { 'Content-Length': size, ...headers })
  await pipeline(createReadStream(path), res)
}

export function createRequestHandler(deps: AppDeps) {
  const { backend, transfers, events } = deps

  async function invoke(req: IncomingMessage, res: ServerResponse, channel: string) {
    if (!isChannel(channel)) throw new HttpError(404, 'Unknown channel')
    if (!header(req, 'content-type')?.startsWith('application/json')) {
      throw new HttpError(415, 'Send JSON')
    }
    const body = (await readJson(req, MAX_INVOKE_BYTES)) as { input?: unknown } | undefined
    const uploads = (header(req, 'x-uploads') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => UUID.test(s))
      .slice(0, 50)
    const call: WebCall = { uploads, effects: [] }
    try {
      const result = await backend.dispatch(channel, body?.input, call)
      sendJson(res, 200, { ok: true, result: result ?? null, effects: call.effects })
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message })
    }
  }

  async function upload(req: IncomingMessage, res: ServerResponse, url: URL) {
    const name = url.searchParams.get('name') ?? 'file'
    try {
      const id = await transfers.receive(name, req)
      sendJson(res, 200, { id })
    } catch (err) {
      if (err instanceof TooLarge) throw new HttpError(413, err.message)
      throw err
    }
  }

  async function download(res: ServerResponse, token: string) {
    const d = transfers.take(token)
    if (!d || !existsSync(d.path)) throw new HttpError(404, 'This download has expired')
    try {
      await sendFile(res, d.path, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': disposition('attachment', d.name),
        'Cache-Control': 'no-store',
      })
    } finally {
      await transfers.discard(d.path)
    }
  }

  async function storedFile(res: ServerResponse, id: string) {
    const ctx = deps.ui()
    let f: Awaited<ReturnType<typeof core.getFile>>
    let path: string
    try {
      f = await core.getFile(ctx, id)
      path = await core.filePath(ctx, id)
    } catch (err) {
      if (err instanceof core.CoreError) throw new HttpError(404, err.message)
      throw err
    }
    const inline = INLINE_TYPES[f.ext.toLowerCase()]
    await sendFile(res, path, {
      'Content-Type': inline ?? 'application/octet-stream',
      'Content-Disposition': disposition(inline ? 'inline' : 'attachment', f.name),
      'Cache-Control': 'private, no-cache',
    })
  }

  async function calendar(res: ServerResponse) {
    if (!existsSync(deps.liveCalendarPath)) throw new HttpError(404, 'Not written yet')
    await sendFile(res, deps.liveCalendarPath, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'no-cache',
    })
  }

  async function staticFile(res: ServerResponse, pathname: string) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1))
    const full = normalize(join(deps.webRoot, rel))
    if (!full.startsWith(deps.webRoot + sep) || !existsSync(full) || !statSync(full).isFile()) {
      throw new HttpError(404, 'Not found')
    }
    const type = STATIC_TYPES[extname(full)] ?? 'application/octet-stream'
    const isHtml = type.startsWith('text/html')
    await sendFile(res, full, {
      'Content-Type': type,
      // Vite names assets by content hash; the page itself must always be fresh.
      'Cache-Control': rel.startsWith('assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
      ...(isHtml ? { 'Content-Security-Policy': CSP } : {}),
    })
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { pathname } = url
    const method = req.method ?? 'GET'

    if (pathname === '/healthz') return sendText(res, 200, 'ok')
    if (deps.publicHost && header(req, 'host') !== deps.publicHost) {
      throw new HttpError(421, 'Unknown host')
    }
    if (crossOrigin(req, deps.publicHost)) throw new HttpError(403, 'Cross-origin request refused')

    if (pathname === '/mcp') return deps.mcp(req, res)

    if (pathname.startsWith('/api/')) {
      const isRead = method === 'GET' || method === 'HEAD'
      // Writes need our header: a cross-site page cannot add it without a CORS
      // preflight, which this server never answers.
      if (!isRead && header(req, API_HEADER) !== '1') {
        throw new HttpError(403, 'Missing API header')
      }
      const [, , kind, arg = ''] = pathname.split('/')
      if (method === 'POST' && kind === 'invoke') return invoke(req, res, decodeURIComponent(arg))
      if (method === 'PUT' && kind === 'upload' && !arg) return upload(req, res, url)
      if (isRead && kind === 'events' && !arg) return events.attach(req, res)
      if (isRead && kind === 'download' && UUID.test(arg)) return download(res, arg)
      if (isRead && kind === 'files' && arg) return storedFile(res, decodeURIComponent(arg))
      throw new HttpError(404, 'Not found')
    }

    if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed')
    if (pathname === '/calendar.ics') return calendar(res)
    return staticFile(res, pathname)
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    securityHeaders(res)
    route(req, res).catch((err: unknown) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (err instanceof HttpError) return sendText(res, err.status, err.message)
      console.error('[http]', req.method, req.url, err)
      sendText(res, 500, 'Something went wrong')
    })
  }
}
