import { describe, expect, it } from 'vitest'
import { mcpConfig } from './mcpConfig.ts'

describe('mcpConfig', () => {
  it('quotes Windows paths with double quotes and keeps JSON backslashes escaped', () => {
    const c = mcpConfig({
      serverPath: 'C:\\Program Files\\Uni Logbook\\resources\\mcp\\uni-logbook-mcp.mjs',
      serverBuilt: true,
      dbPath: 'C:\\Users\\me\\AppData\\Roaming\\Uni Logbook\\tracker.db',
      appExecutable: 'C:\\Program Files\\Uni Logbook\\Uni Logbook.exe',
      packaged: true,
      platform: 'win32',
    })
    expect(c.app.claudeCodeCommand).toBe(
      'claude mcp add uni-logbook --env "ELECTRON_RUN_AS_NODE=1" ' +
        '--env "TRACKER_DB=C:\\Users\\me\\AppData\\Roaming\\Uni Logbook\\tracker.db" -- ' +
        '"C:\\Program Files\\Uni Logbook\\Uni Logbook.exe" ' +
        '"C:\\Program Files\\Uni Logbook\\resources\\mcp\\uni-logbook-mcp.mjs"',
    )
    const parsed = JSON.parse(c.app.snippet) as {
      mcpServers: Record<string, { command: string; env: Record<string, string> }>
    }
    expect(parsed.mcpServers['uni-logbook']!.command).toBe(
      'C:\\Program Files\\Uni Logbook\\Uni Logbook.exe',
    )
    expect(parsed.mcpServers['uni-logbook']!.env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('uses POSIX single quotes on macOS', () => {
    const c = mcpConfig({
      serverPath: "/Users/o'neil/mcp.mjs",
      serverBuilt: true,
      dbPath: '/Users/me/Library/Application Support/Uni Logbook/tracker.db',
      appExecutable: '/Applications/Uni Logbook.app/Contents/MacOS/Uni Logbook',
      packaged: true,
      platform: 'darwin',
    })
    expect(c.node.claudeCodeCommand).toBe(
      "claude mcp add uni-logbook --env 'TRACKER_DB=/Users/me/Library/Application Support/Uni Logbook/tracker.db' -- node '/Users/o'\\''neil/mcp.mjs'",
    )
  })
})
