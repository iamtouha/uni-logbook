import { join } from 'node:path'
import { app, BrowserWindow, session, shell, type IpcMainInvokeEvent } from 'electron'
import {
  backupsDirFor,
  createBackup,
  ensureStarterTemplate,
  openTracker,
  type BackupInfo,
  type Tracker,
} from '@uni/core'
import { registerIpc } from './ipc.ts'

const devServerUrl = process.env.ELECTRON_RENDERER_URL
const rendererFile = join(__dirname, '../renderer/index.html')
let tracker: Tracker | null = null

function databasePath(): string {
  return process.env.TRACKER_DB?.trim() || join(app.getPath('userData'), 'tracker.db')
}

/** Only our own page (dev server or bundled index.html) may navigate or call IPC. */
function isAppUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    if (devServerUrl) return url.origin === new URL(devServerUrl).origin
    return url.protocol === 'file:' && decodeURIComponent(url.pathname) === rendererFile
  } catch {
    return false
  }
}

function openExternalSafe(raw: string): void {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.href)
  } catch {
    // ignore malformed URLs
  }
}

function hardenContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) {
        event.preventDefault()
        openExternalSafe(url)
      }
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      openExternalSafe(url)
      return { action: 'deny' }
    })
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Uni Tracker',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  if (devServerUrl) void win.loadURL(devServerUrl)
  else void win.loadFile(rendererFile)
  return win
}

void app.whenReady().then(async () => {
  hardenContents()
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  )

  const dbPath = databasePath()
  const backupsDir = backupsDirFor(dbPath)
  // Back up the existing file before migrations touch it (first launch: nothing to back up).
  const launchBackup: BackupInfo | null = createBackup(dbPath, backupsDir)
  tracker = openTracker(dbPath)
  // Optional neutral starter, created once per database ("Basic application").
  await ensureStarterTemplate({ tracker, actor: 'import', clientName: 'starter' })

  registerIpc({
    tracker,
    dbPath,
    backupsDir,
    dataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    launchBackup,
    isTrustedSender: (event: IpcMainInvokeEvent) => isAppUrl(event.senderFrame?.url),
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  tracker?.close()
  tracker = null
})
