import { homedir } from 'node:os'
import { dirname, join, posix, win32 } from 'node:path'

export const APP_DIR_NAME = 'Uni Logbook'

/**
 * Electron's app.getPath('userData') for this app, per platform:
 * macOS ~/Library/Application Support/Uni Logbook, Windows %APPDATA%\Uni Logbook,
 * Linux $XDG_CONFIG_HOME (or ~/.config)/Uni Logbook.
 */
export function appDataDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || win32.join(home, 'AppData', 'Roaming')
    return win32.join(appData, APP_DIR_NAME)
  }
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', APP_DIR_NAME)
  return posix.join(env.XDG_CONFIG_HOME?.trim() || posix.join(home, '.config'), APP_DIR_NAME)
}

/**
 * Database location shared by the desktop app and the MCP server:
 * TRACKER_DB if set, else tracker.db in the app's data folder (appDataDir).
 */
export function resolveDbPath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const fromEnv = env.TRACKER_DB?.trim()
  if (fromEnv) return fromEnv
  const dir = appDataDir(env, platform)
  return platform === 'win32' ? win32.join(dir, 'tracker.db') : posix.join(dir, 'tracker.db')
}

/** Backups live next to the database: <db dir>/backups. */
export function backupsDirFor(dbPath: string): string {
  return join(dirname(dbPath), 'backups')
}

/** Stored files live next to the database: <db dir>/files/<sha[0..2]>/<sha>.<ext>. */
export function filesDirFor(dbPath: string): string {
  return join(dirname(dbPath), 'files')
}
