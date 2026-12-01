// What the shared handlers (./handlers.ts) need from the program running them:
// the Electron main process (main/ipc.ts) or the self-hosted web server
// (apps/server). `S` is the host's own handle on the caller (Electron: the
// sender's WebContents; web: the HTTP request's state).
import type { Ctx, PaperSize, Tracker } from '@uni/core'
import type {
  LiveCalendarInfo,
  McpConfigInfo,
  Navigation,
  ReminderSettings,
  UpdateStatus,
} from '../shared/ipc.ts'

export type FileFilter = { name: string; extensions: string[] }

export type OpenFilesOptions = {
  title: string
  filters?: FileFilter[]
  multiple?: boolean
  /** Start in the user's Documents folder (Electron). */
  inDocuments?: boolean
}

export type SaveFileOptions = {
  title: string
  /** Suggested file name, without a folder. */
  name: string
  filters?: FileFilter[]
  inDocuments?: boolean
}

export type PdfRenderer = (html: string, paper: PaperSize) => Promise<Uint8Array>

export type Host<S> = {
  /** Files the user picked to read (open dialog or upload); null or [] when cancelled. */
  openFiles(sender: S, options: OpenFilesOptions): Promise<string[] | null>
  /** Where to write a file the user is saving; null when cancelled. */
  saveFile(sender: S, options: SaveFileOptions): Promise<string | null>
  /** Called after a file was written to a saveFile path (the web host offers it as a download). */
  saved(sender: S, path: string): void | Promise<void>
  /**
   * A path the renderer sent (files dropped on the window). Returns the path to
   * read, or throws when this host must not read it.
   */
  droppedPath(sender: S, path: string): string | Promise<string>
  /** Opens a stored file in another program (or a browser tab). */
  openStoredFile(sender: S, ctx: Ctx, id: string): Promise<void>
  /** macOS Quick Look; elsewhere opens the file. */
  quickLook(sender: S, ctx: Ctx, id: string): Promise<void>
  /** Shows a file in Finder / Explorer. */
  reveal(sender: S, path: string): void | Promise<void>
  openExternal(sender: S, url: string): void | Promise<void>
  writeClipboard(sender: S, text: string): void | Promise<void>
  /** A PNG/JPEG data URL for a stored file, or null. */
  thumbnail(ctx: Ctx, id: string, size: number): Promise<string | null>
  /** Folder picker; null when cancelled. */
  chooseDataFolder(sender: S): Promise<{ dir: string; hasData: boolean } | null>
  /** Saves the data folder and restarts on it. */
  setDataFolder(dir: string): void
  renderPdf: PdfRenderer
}

/** The open database. Importing a backup swaps `tracker` for a new connection. */
export type DbHolder = { tracker: Tracker }

export type BackendContext = {
  db: DbHolder
  dbPath: string
  lockedByEnv: boolean
  dataDir: string
  appVersion: string
  /** Called after any call that changed the database. */
  onDataChanged: () => void
  liveCalendar: { info: () => LiveCalendarInfo; reveal: () => void | Promise<void> }
  reminders: {
    get: () => Promise<ReminderSettings>
    set: (patch: {
      notificationsEnabled?: boolean
      digestEnabled?: boolean
      openAtLogin?: boolean
    }) => Promise<ReminderSettings>
    test: () => void
  }
  updates: {
    status: () => UpdateStatus
    check: () => Promise<void>
    install: () => void
    setAutoCheck: (on: boolean) => Promise<UpdateStatus>
  }
  /** Screen a clicked notification asked to open, cleared once read. */
  takeNavigation: () => Navigation
  /** How MCP clients reach this database (the MCP screen's snippets). */
  mcpConfig: () => McpConfigInfo
  /** Renders queued CV PDF exports (resolves when the current pass is done). */
  runExports: () => Promise<void>
}
