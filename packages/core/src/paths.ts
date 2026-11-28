import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const APP_DIR_NAME = 'Uni Tracker'

/**
 * Database location shared by the desktop app and the MCP server:
 * TRACKER_DB if set, else ~/Library/Application Support/Uni Tracker/tracker.db
 * (what Electron's app.getPath('userData') resolves to on macOS).
 */
export function resolveDbPath(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env.TRACKER_DB?.trim()
  if (fromEnv) return fromEnv
  return join(homedir(), 'Library', 'Application Support', APP_DIR_NAME, 'tracker.db')
}

/** Backups live next to the database: <db dir>/backups. */
export function backupsDirFor(dbPath: string): string {
  return join(dirname(dbPath), 'backups')
}
