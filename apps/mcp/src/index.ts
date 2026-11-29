// stdio entry point: `node apps/mcp/dist/index.js`. Opens the same tracker.db
// as the desktop app (TRACKER_DB, or the data folder chosen in the app). stdout carries the
// MCP protocol, so diagnostics go to stderr only.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { openTracker, resolveDbPath } from '@uni/core'
import { createServer } from './server.ts'

const dbPath = resolveDbPath()
if (!dbPath) {
  console.error('[uni-logbook mcp] Open Uni Logbook and choose a data folder first')
  process.exit(1)
}
const tracker = openTracker(dbPath)
const server = createServer(tracker)

const shutdown = () => {
  void server.close().finally(() => {
    tracker.close()
    process.exit(0)
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.stdin.on('close', shutdown)

await server.connect(new StdioServerTransport())
console.error(`[uni-logbook mcp] serving ${dbPath}`)
