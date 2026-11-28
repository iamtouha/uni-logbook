import { describe, expect, it } from 'vitest'
import { mcpConfig } from './mcpConfig.ts'

describe('mcpConfig', () => {
  it('quotes Windows paths with double quotes and keeps JSON backslashes escaped', () => {
    const c = mcpConfig({
      serverPath: 'C:\\Program Files\\Uni Tracker\\resources\\mcp\\uni-tracker-mcp.mjs',
      serverBuilt: true,
      dbPath: 'C:\\Users\\me\\AppData\\Roaming\\Uni Tracker\\tracker.db',
      appExecutable: 'C:\\Program Files\\Uni Tracker\\Uni Tracker.exe',
      packaged: true,
      platform: 'win32',
    })
    expect(c.app.claudeCodeCommand).toBe(
      'claude mcp add uni-tracker --env "ELECTRON_RUN_AS_NODE=1" ' +
        '--env "TRACKER_DB=C:\\Users\\me\\AppData\\Roaming\\Uni Tracker\\tracker.db" -- ' +
        '"C:\\Program Files\\Uni Tracker\\Uni Tracker.exe" ' +
        '"C:\\Program Files\\Uni Tracker\\resources\\mcp\\uni-tracker-mcp.mjs"',
    )
    const parsed = JSON.parse(c.app.snippet) as {
      mcpServers: Record<string, { command: string; env: Record<string, string> }>
    }
    expect(parsed.mcpServers['uni-tracker']!.command).toBe(
      'C:\\Program Files\\Uni Tracker\\Uni Tracker.exe',
    )
    expect(parsed.mcpServers['uni-tracker']!.env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('uses POSIX single quotes on macOS', () => {
    const c = mcpConfig({
      serverPath: "/Users/o'neil/mcp.mjs",
      serverBuilt: true,
      dbPath: '/Users/me/Library/Application Support/Uni Tracker/tracker.db',
      appExecutable: '/Applications/Uni Tracker.app/Contents/MacOS/Uni Tracker',
      packaged: true,
      platform: 'darwin',
    })
    expect(c.node.claudeCodeCommand).toBe(
      "claude mcp add uni-tracker --env 'TRACKER_DB=/Users/me/Library/Application Support/Uni Tracker/tracker.db' -- node '/Users/o'\\''neil/mcp.mjs'",
    )
  })
})
