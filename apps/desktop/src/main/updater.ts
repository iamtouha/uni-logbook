import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { autoUpdater } from 'electron-updater'
import type { UpdateMode, UpdateStatus } from '../shared/ipc.ts'

/** Where releases are published (electron-builder.yml `publish`). */
const RELEASES_URL = 'https://github.com/iamtouha/uni-logbook/releases'
/** First check shortly after launch, then every few hours while the app runs. */
const FIRST_CHECK_MS = 10_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/**
 * install: download and install in the app (Windows; macOS when Developer
 * ID-signed, which Squirrel.Mac requires). notify: only say a newer version
 * exists and open its release page (unsigned macOS). off: development runs.
 */
export function updateMode(o: {
  packaged: boolean
  platform: NodeJS.Platform
  macDeveloperIdSigned: boolean
}): UpdateMode {
  if (!o.packaged) return 'off'
  if (o.platform === 'win32') return 'install'
  if (o.platform === 'darwin') return o.macDeveloperIdSigned ? 'install' : 'notify'
  return 'off'
}

/** True when the running .app has an Apple-issued (Developer ID) signature; ad-hoc signatures fail. */
export function macDeveloperIdSigned(execPath: string): Promise<boolean> {
  const bundle = resolve(execPath, '../../..')
  return new Promise((done) =>
    execFile('/usr/bin/codesign', ['--verify', '-R=anchor apple generic', bundle], (err) =>
      done(!err),
    ),
  )
}

export type Updater = {
  status: () => UpdateStatus
  check: () => Promise<void>
  /** Restarts into the downloaded update, or opens the release page (notify mode). */
  install: () => void
  setAutoCheck: (on: boolean) => void
  stop: () => void
}

export function createUpdater(o: {
  /** Resolved after launch: the macOS signature check takes up to a second or so. */
  mode: Promise<UpdateMode>
  currentVersion: string
  autoCheck: boolean
  onStatus: (s: UpdateStatus) => void
  /** A new version is ready to install (install mode) or to download (notify mode). */
  onNewVersion: (version: string) => void
  openExternal: (url: string) => void
}): Updater {
  let status: UpdateStatus = {
    mode: 'off',
    state: 'idle',
    currentVersion: o.currentVersion,
    autoCheck: o.autoCheck,
  }
  let timer: NodeJS.Timeout | null = null
  /** Bumped on each reschedule, so a check that was running does not start a second timer chain. */
  let generation = 0
  let stopped = false
  let notified: string | null = null

  const set = (patch: Partial<UpdateStatus>) => {
    status = { ...status, ...patch }
    o.onStatus(status)
  }
  const announce = (version: string) => {
    if (notified === version) return
    notified = version
    o.onNewVersion(version)
  }

  const check = async () => {
    if (status.mode === 'off' || status.state === 'downloading' || status.state === 'ready') return
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // reported through the 'error' event
    }
  }

  const schedule = () => {
    const g = ++generation
    if (timer) clearTimeout(timer)
    timer = null
    if (stopped || status.mode === 'off' || !status.autoCheck) return
    const run = (delay: number) => {
      timer = setTimeout(() => {
        void check().finally(() => {
          if (g === generation) run(CHECK_INTERVAL_MS)
        })
      }, delay)
    }
    run(FIRST_CHECK_MS)
  }

  const start = (mode: UpdateMode) => {
    if (mode === 'off' || stopped) return
    autoUpdater.logger = console
    autoUpdater.autoDownload = mode === 'install'
    autoUpdater.autoInstallOnAppQuit = mode === 'install'
    autoUpdater.on('checking-for-update', () => set({ state: 'checking', error: undefined }))
    autoUpdater.on('update-not-available', () => set({ state: 'none', version: undefined }))
    autoUpdater.on('update-available', (info) => {
      if (mode === 'install') {
        set({ state: 'downloading', version: info.version, percent: 0 })
      } else {
        set({ state: 'available', version: info.version })
        announce(info.version)
      }
    })
    autoUpdater.on('download-progress', (p) =>
      set({ state: 'downloading', percent: Math.round(p.percent) }),
    )
    autoUpdater.on('update-downloaded', (info) => {
      set({ state: 'ready', version: info.version, percent: undefined })
      announce(info.version)
    })
    // electron-updater errors carry the HTTP headers and stack; keep the first line.
    autoUpdater.on('error', (err) =>
      set({ state: 'error', error: err.message.split('\n')[0]?.slice(0, 200) }),
    )
    set({ mode })
    schedule()
  }
  void o.mode.then(start, (err: unknown) => console.error('[updates]', err))

  return {
    status: () => status,
    check,
    install: () => {
      if (status.mode === 'install' && status.state === 'ready') autoUpdater.quitAndInstall()
      else if (status.mode === 'notify' && status.version)
        o.openExternal(`${RELEASES_URL}/tag/v${status.version}`)
    },
    setAutoCheck: (on) => {
      set({ autoCheck: on })
      schedule()
    },
    stop: () => {
      stopped = true
      generation++
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
