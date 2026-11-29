import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix, win32 } from 'node:path'

export const APP_DIR_NAME = 'Uni Logbook'
export const DB_FILE_NAME = 'tracker.db'
const LOCATION_FILE = 'data-location.json'

/**
 * Electron's app.getPath('userData') for this app, per platform:
 * macOS ~/Library/Application Support/Uni Logbook, Windows %APPDATA%\Uni Logbook,
 * Linux $XDG_CONFIG_HOME (or ~/.config)/Uni Logbook. It holds only the
 * pointer to the data folder the user chose (data-location.json).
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

/** The data folder the user chose, or null before one is chosen. */
export function readDataLocation(configDir: string): string | null {
  try {
    const raw = JSON.parse(readFileSync(join(configDir, LOCATION_FILE), 'utf8')) as {
      dir?: unknown
    }
    return typeof raw.dir === 'string' && isAbsolute(raw.dir) ? raw.dir : null
  } catch {
    return null
  }
}

export function writeDataLocation(configDir: string, dir: string): void {
  if (!isAbsolute(dir)) throw new Error('The data folder must be an absolute path')
  mkdirSync(configDir, { recursive: true })
  const target = join(configDir, LOCATION_FILE)
  const tmp = `${target}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ dir }, null, 2)}\n`, 'utf8')
  renameSync(tmp, target)
}

/**
 * Database location shared by the desktop app and the MCP server:
 * TRACKER_DB if set, else tracker.db in the data folder the user chose
 * (readDataLocation). null when neither is set.
 */
export function resolveDbPath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  configDir: string = appDataDir(env, platform),
): string | null {
  const fromEnv = env.TRACKER_DB?.trim()
  if (fromEnv) return fromEnv
  const dir = readDataLocation(configDir)
  return dir ? join(dir, DB_FILE_NAME) : null
}

/** Stored files live next to the database: <db dir>/files/<sha[0..2]>/<sha>.<ext>. */
export function filesDirFor(dbPath: string): string {
  return join(dirname(dbPath), 'files')
}
