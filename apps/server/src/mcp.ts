// The MCP server over Streamable HTTP at /mcp: one McpServer per MCP session
// (apps/mcp/src/server.ts, the same tools as the stdio server), all on the
// app's own database connection so a backup restore is followed too.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { Tracker } from '@uni/core'
import { createServer } from '../../mcp/src/server.ts'
import { readJson, sendJson } from './respond.ts'

/**
 * add_file stores a file from a path on the machine running the server: on a
 * VPS that is the container, not the user's computer, so it is not offered.
 * Files reach the web app by upload instead.
 */
export const REMOTE_EXCLUDED_TOOLS = ['add_file'] as const

/** Sessions left idle this long are closed (clients that never sent DELETE). */
const IDLE_MS = 60 * 60 * 1000

type Session = {
  transport: StreamableHTTPServerTransport
  close: () => Promise<void>
  seen: number
}

function rpcError(res: ServerResponse, status: number, message: string) {
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null })
}

export function createMcpEndpoint(tracker: () => Tracker, afterRequest: () => void) {
  const sessions = new Map<string, Session>()

  async function open(req: IncomingMessage, res: ServerResponse, body: unknown) {
    const id = crypto.randomUUID()
    const server = createServer(tracker, { sessionId: id, exclude: REMOTE_EXCLUDED_TOOLS })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => id })
    const session: Session = {
      transport,
      seen: Date.now(),
      close: async () => {
        sessions.delete(id)
        await server.close()
      },
    }
    transport.onclose = () => void sessions.delete(id)
    await server.connect(transport)
    sessions.set(id, session)
    await transport.handleRequest(req, res, body)
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // MCP tools write on the app's connection: refresh open tabs once the call is done.
    res.on('close', afterRequest)
    const header = req.headers['mcp-session-id']
    const sid = Array.isArray(header) ? header[0] : header
    if (sid) {
      const session = sessions.get(sid)
      if (!session) return rpcError(res, 404, 'Unknown or expired MCP session')
      session.seen = Date.now()
      return session.transport.handleRequest(req, res)
    }
    if (req.method !== 'POST') return rpcError(res, 400, 'Start an MCP session with initialize')
    const body = await readJson(req, 4 * 1024 * 1024)
    if (!isInitializeRequest(body))
      return rpcError(res, 400, 'Start an MCP session with initialize')
    await open(req, res, body)
  }

  return {
    handle,
    /** Closes sessions idle for an hour. */
    async sweep(now = Date.now()) {
      for (const s of [...sessions.values()]) if (now - s.seen > IDLE_MS) await s.close()
    },
    get size() {
      return sessions.size
    },
    async close() {
      for (const s of [...sessions.values()]) await s.close()
    },
  }
}
