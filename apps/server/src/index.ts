// The self-hosted Uni Logbook server (Docker image, apps/server/Dockerfile):
// the desktop app's UI in the browser, its handlers on HTTP, and the MCP
// server over Streamable HTTP, all on one database in the data volume.
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  ensureStarterTemplate,
  eventViews,
  openTracker,
  runTrashCleanup,
  syncDocumentChecklists,
  type Ctx,
} from '@uni/core'
import desktopPackage from '../../desktop/package.json' with { type: 'json' }
import { createExportRunner } from '../../desktop/src/backend/exports.ts'
import { watchExternalChanges } from '../../desktop/src/backend/externalChanges.ts'
import { createBackend } from '../../desktop/src/backend/handlers.ts'
import type { DbHolder } from '../../desktop/src/backend/host.ts'
import { createLiveCalendar } from '../../desktop/src/backend/liveCalendar.ts'
import type { UpdateStatus } from '../../desktop/src/shared/ipc.ts'
import { readConfig } from './config.ts'
import { createEventHub } from './events.ts'
import { createRequestHandler } from './http.ts'
import { createMcpEndpoint } from './mcp.ts'
import { createPdfRenderer } from './pdf.ts'
import { createTransfers } from './transfers.ts'
import { notInWebApp, webHost, type WebCall } from './webHost.ts'

const SWEEP_MS = 10 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const config = readConfig()
const appVersion = desktopPackage.version
const db: DbHolder = { tracker: openTracker(config.dbPath) }
const ui = (): Ctx => ({ tracker: db.tracker, actor: 'ui' })
const dataDir = dirname(config.dbPath)

// The same start-up work as the desktop app (apps/desktop/src/main/index.ts).
await ensureStarterTemplate({ tracker: db.tracker, actor: 'import', clientName: 'starter' })
await syncDocumentChecklists({ tracker: db.tracker, actor: 'ui' })
const cleanUp = () =>
  runTrashCleanup({ tracker: db.tracker, actor: 'ui', clientName: 'cleanup' }).catch(
    (err: unknown) => console.error('[cleanup]', err),
  )
await cleanUp()

const events = createEventHub()
const liveCalendarPath = join(dataDir, 'calendar.ics')
const liveCalendar = createLiveCalendar(liveCalendarPath, () => eventViews(ui()))
const pdf = createPdfRenderer(config.chromiumPath)
const exportRunner = createExportRunner(
  () => db.tracker,
  () => {
    liveCalendar.schedule()
    events.changed()
  },
  pdf.render,
)
const onDataChanged = () => {
  liveCalendar.schedule()
  void exportRunner.run()
  events.changed()
}

const transfers = createTransfers(join(tmpdir(), 'uni-logbook'), {
  maxUploadBytes: config.maxUploadBytes,
})
const updateStatus = (): UpdateStatus => ({
  mode: 'off',
  state: 'idle',
  currentVersion: appVersion,
  autoCheck: false,
})
const reminders = {
  notificationsEnabled: false,
  digestEnabled: false,
  openAtLogin: false,
  notificationsSupported: false,
}
const noClient = { snippet: '', claudeCodeCommand: '' }

const backend = createBackend<WebCall>(
  {
    db,
    dbPath: config.dbPath,
    lockedByEnv: true,
    dataDir,
    appVersion,
    onDataChanged,
    liveCalendar: {
      info: liveCalendar.info,
      reveal: () => {
        throw notInWebApp('Showing files in a folder')
      },
    },
    reminders: {
      get: async () => reminders,
      set: async () => reminders,
      test: () => {},
    },
    updates: {
      status: updateStatus,
      check: async () => {},
      install: () => {},
      setAutoCheck: async () => updateStatus(),
    },
    takeNavigation: () => null,
    mcpConfig: () => ({
      serverPath: '',
      serverBuilt: true,
      dbPath: config.dbPath,
      packaged: true,
      node: noClient,
      app: noClient,
      remote: { url: config.publicUrl ? new URL('/mcp', config.publicUrl).href : null },
    }),
    runExports: () => exportRunner.run(),
  },
  webHost(transfers, pdf.render),
)

// Writes by another process on the same file (e.g. `docker exec … uni-logbook-mcp`).
const external = watchExternalChanges(() => db.tracker, onDataChanged)
const mcp = createMcpEndpoint(
  () => db.tracker,
  () => backend.noticeChanges(),
)

const server = createHttpServer(
  createRequestHandler({
    backend,
    transfers,
    events,
    ui,
    liveCalendarPath,
    mcp: mcp.handle,
    webRoot: config.webRoot,
    publicHost: config.publicUrl?.host ?? null,
  }),
)
// Long-lived SSE and MCP streams: no per-request timeout; idle sockets still close.
server.requestTimeout = 0

await liveCalendar.write().catch((err: unknown) => console.error('[live calendar]', err))
external.start()
void exportRunner.run()
const timers = [
  setInterval(() => {
    void transfers.sweep()
    void mcp.sweep()
  }, SWEEP_MS),
  setInterval(() => void cleanUp(), DAY_MS),
]

server.listen(config.port, config.host, () => {
  console.log(
    `[uni-logbook] ${appVersion} serving ${config.dbPath} on ${config.host}:${config.port}`,
  )
})

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  for (const t of timers) clearInterval(t)
  external.stop()
  liveCalendar.stop()
  events.close()
  server.close()
  server.closeAllConnections()
  await mcp.close().catch(() => {})
  await pdf.close().catch(() => {})
  db.tracker.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
