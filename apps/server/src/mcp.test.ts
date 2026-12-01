import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openTracker } from '@uni/core'
import { createMcpEndpoint } from './mcp.ts'

describe('MCP over HTTP', () => {
  const tracker = openTracker(':memory:')
  let notices = 0
  const mcp = createMcpEndpoint(
    () => tracker,
    () => notices++,
  )
  let server: Server
  let url: string

  beforeAll(async () => {
    server = createServer((req, res) => void mcp.handle(req, res))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  })
  afterAll(async () => {
    await mcp.close()
    await new Promise<void>((r) => server.close(() => r()))
    tracker.close()
  })

  const headers = (sid?: string) => ({
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2025-06-18',
    ...(sid ? { 'Mcp-Session-Id': sid } : {}),
  })
  /** The JSON-RPC message in an SSE or JSON response. */
  const message = async (res: Response) => {
    const text = await res.text()
    const data = text.split('\n').find((l) => l.startsWith('data: '))
    return JSON.parse(data ? data.slice(6) : text) as { result?: { tools?: { name: string }[] } }
  }

  it('opens a session and offers the tools, without add_file', async () => {
    const init = await fetch(url, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 't', version: '1' },
        },
      }),
    })
    expect(init.status).toBe(200)
    const sid = init.headers.get('mcp-session-id')!
    expect(sid).toBeTruthy()
    await init.text()
    expect(mcp.size).toBe(1)

    const list = await fetch(url, {
      method: 'POST',
      headers: headers(sid),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    })
    const names = (await message(list)).result?.tools?.map((t) => t.name) ?? []
    expect(names).toContain('list_programs')
    expect(names).toContain('create_program')
    expect(names).not.toContain('add_file')
    expect(notices).toBeGreaterThan(0)
  })

  it('refuses unknown sessions and requests that do not initialize', async () => {
    const unknown = await fetch(url, {
      method: 'POST',
      headers: headers(crypto.randomUUID()),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(unknown.status).toBe(404)
    const noInit = await fetch(url, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(noInit.status).toBe(400)
  })

  it('closes idle sessions', async () => {
    await mcp.sweep(Date.now() + 2 * 60 * 60 * 1000)
    expect(mcp.size).toBe(0)
  })
})
