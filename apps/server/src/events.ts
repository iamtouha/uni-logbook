// Server-sent events to open browser tabs: "the data changed, refetch" (the
// desktop app's DATA_CHANGED_EVENT). Bursts of writes become one event.
import type { IncomingMessage, ServerResponse } from 'node:http'

export const DATA_CHANGED = 'data-changed'
const HEARTBEAT_MS = 25_000

export type EventHub = ReturnType<typeof createEventHub>

export function createEventHub(debounceMs = 150) {
  const clients = new Set<ServerResponse>()
  let pending: ReturnType<typeof setTimeout> | null = null
  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n')
  }, HEARTBEAT_MS)
  heartbeat.unref()

  return {
    attach(req: IncomingMessage, res: ServerResponse) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        // Tells nginx-style proxies not to buffer the stream.
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: 3000\n\n')
      clients.add(res)
      req.on('close', () => clients.delete(res))
    },
    /** Tells every tab to refetch, soon. */
    changed() {
      if (pending) return
      pending = setTimeout(() => {
        pending = null
        for (const res of clients) res.write(`event: ${DATA_CHANGED}\ndata: {}\n\n`)
      }, debounceMs)
    },
    get size() {
      return clients.size
    },
    close() {
      clearInterval(heartbeat)
      if (pending) clearTimeout(pending)
      for (const res of clients) res.end()
      clients.clear()
    },
  }
}
