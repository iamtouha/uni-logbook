import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CoreError } from '@uni/core'
import type { Backend } from '../../desktop/src/backend/handlers.ts'
import { createEventHub } from './events.ts'
import { createRequestHandler } from './http.ts'
import { createTransfers, TooLarge, uploadName } from './transfers.ts'
import type { WebCall } from './webHost.ts'

const dir = mkdtempSync(join(tmpdir(), 'uni-server-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('transfers', () => {
  const transfers = createTransfers(join(dir, 't'), { maxUploadBytes: 16 })

  it('keeps upload names flat', () => {
    expect(uploadName('../../etc/passwd')).toBe('passwd')
    expect(uploadName('C:\\Users\\me\\cv.pdf')).toBe('cv.pdf')
    expect(uploadName('..')).toBe('file')
    expect(uploadName('a\u0000b.txt')).toBe('ab.txt')
  })

  it('resolves only upload:// paths it holds', async () => {
    const id = await transfers.receive('note.eml', Readable.from([Buffer.from('hi')]))
    expect(await transfers.resolveDropped(`upload://${id}/note.eml`)).toBe(
      join(dir, 't', 'uploads', id, 'note.eml'),
    )
    await expect(transfers.resolveDropped('/etc/passwd')).rejects.toBeInstanceOf(CoreError)
    await expect(transfers.resolveDropped('upload://../../etc')).rejects.toBeInstanceOf(CoreError)
    await expect(
      transfers.resolveDropped(`upload://${crypto.randomUUID()}`),
    ).rejects.toBeInstanceOf(CoreError)
  })

  it('refuses uploads over the limit and leaves nothing behind', async () => {
    await expect(
      transfers.receive('big.bin', Readable.from([Buffer.alloc(10), Buffer.alloc(10)])),
    ).rejects.toBeInstanceOf(TooLarge)
  })

  it('hands out a download once', async () => {
    const path = await transfers.reserve('Backup 1.zip')
    writeFileSync(path, 'zip')
    const { token, name } = transfers.offer(path)
    expect(name).toBe('Backup 1.zip')
    expect(transfers.take(token)?.path).toBe(path)
    expect(transfers.take(token)).toBeNull()
  })
})

describe('HTTP routes', () => {
  let server: Server
  let base: string
  const calls: { channel: string; input: unknown; uploads: string[] }[] = []
  const backend: Backend<WebCall> = {
    async dispatch(channel, input, call) {
      calls.push({ channel, input, uploads: call.uploads })
      if (channel === 'programs:delete') throw new Error('Nope')
      call.effects.push({ type: 'open', url: '/x' })
      return { echoed: input }
    },
    noticeChanges() {},
  }
  const webRoot = join(dir, 'web')

  beforeAll(async () => {
    mkdirSync(join(webRoot, 'assets'), { recursive: true })
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>t</title>')
    writeFileSync(join(webRoot, 'assets', 'a.js'), 'console.log(1)')
    writeFileSync(join(dir, 'secret.txt'), 'secret')
    server = createServer(
      createRequestHandler({
        backend,
        transfers: createTransfers(join(dir, 'http'), { maxUploadBytes: 1024 }),
        events: createEventHub(),
        ui: () => {
          throw new Error('not used')
        },
        liveCalendarPath: join(dir, 'none.ics'),
        mcp: async (_req, res) => {
          res.end('mcp')
        },
        webRoot,
        publicHost: null,
      }),
    )
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  const invoke = (channel: string, init: RequestInit = {}) =>
    fetch(`${base}/api/invoke/${channel}`, {
      method: 'POST',
      ...init,
      headers: {
        'X-Uni-Logbook': '1',
        'Content-Type': 'application/json',
        ...(init.headers as Record<string, string>),
      },
    })

  it('serves the UI with the CSP', async () => {
    const res = await fetch(`${base}/`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const asset = await fetch(`${base}/assets/a.js`)
    expect(asset.headers.get('cache-control')).toContain('immutable')
  })

  it('does not serve files outside the web build', async () => {
    expect((await fetch(`${base}/..%2Fsecret.txt`)).status).toBe(404)
    expect((await fetch(`${base}/assets/..%2F..%2Fsecret.txt`)).status).toBe(404)
  })

  it('runs a channel and returns its result and effects', async () => {
    const res = await invoke('programs:get', {
      body: JSON.stringify({ input: { id: 'p1' } }),
      headers: { 'X-Uploads': `${crypto.randomUUID()},not-a-uuid` },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; result: unknown; effects: unknown[] }
    expect(body).toEqual({
      ok: true,
      result: { echoed: { id: 'p1' } },
      effects: [{ type: 'open', url: '/x' }],
    })
    expect(calls.at(-1)?.uploads).toHaveLength(1)
  })

  it('returns errors as messages', async () => {
    const res = await invoke('programs:delete', { body: '{}' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ ok: false, error: 'Nope' })
  })

  it('refuses unknown channels', async () => {
    expect((await invoke('nope:nope', { body: '{}' })).status).toBe(404)
  })

  it('refuses calls without the API header (CSRF)', async () => {
    const res = await fetch(`${base}/api/invoke/programs:list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(403)
  })

  it('refuses form posts', async () => {
    const res = await invoke('programs:list', {
      body: 'a=1',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
    expect(res.status).toBe(415)
  })

  it('refuses other origins, on the API and on /mcp', async () => {
    const evil = { Origin: 'https://evil.example' }
    expect((await invoke('programs:list', { body: '{}', headers: evil })).status).toBe(403)
    expect((await fetch(`${base}/mcp`, { method: 'POST', headers: evil })).status).toBe(403)
    expect((await fetch(`${base}/api/events`, { headers: evil })).status).toBe(403)
    const same = await invoke('programs:list', { body: '{}', headers: { Origin: base } })
    expect(same.status).toBe(200)
  })

  it('needs the API header to upload', async () => {
    const res = await fetch(`${base}/api/upload?name=a.txt`, { method: 'PUT', body: 'hi' })
    expect(res.status).toBe(403)
  })

  it('refuses uploads over the limit', async () => {
    const res = await fetch(`${base}/api/upload?name=a.bin`, {
      method: 'PUT',
      headers: { 'X-Uni-Logbook': '1' },
      body: Buffer.alloc(2048),
    })
    expect(res.status).toBe(413)
  })
})

describe('PUBLIC_URL host check', () => {
  it('serves only the public host (DNS rebinding)', async () => {
    const server = createServer(
      createRequestHandler({
        backend: { dispatch: async () => null, noticeChanges() {} },
        transfers: createTransfers(join(dir, 'h2'), { maxUploadBytes: 1 }),
        events: createEventHub(),
        ui: () => {
          throw new Error('not used')
        },
        liveCalendarPath: join(dir, 'none.ics'),
        mcp: async (_req, res) => void res.end(),
        webRoot: join(dir, 'web'),
        publicHost: 'logbook.example.com',
      }),
    )
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      expect((await fetch(`${base}/`)).status).toBe(421)
      expect((await fetch(`${base}/healthz`)).status).toBe(200)
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  })
})
