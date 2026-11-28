import type { McpClientConfig, McpConfigInfo } from '../shared/ipc.ts'

export type McpConfigInput = {
  /** Bundled MCP server entry (a .js/.mjs ES module). */
  serverPath: string
  serverBuilt: boolean
  dbPath: string
  /** This app's own executable, which runs the server with ELECTRON_RUN_AS_NODE=1. */
  appExecutable: string
  packaged: boolean
  platform: NodeJS.Platform
}

/**
 * Quotes one argument for the user's shell: POSIX single quotes on macOS/Linux;
 * on Windows double quotes, which cmd.exe and PowerShell both accept (Windows
 * paths cannot contain a double quote).
 */
export function shellQuote(arg: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') return `"${arg.replaceAll('"', '\\"')}"`
  return `'${arg.replaceAll("'", `'\\''`)}'`
}

function client(
  command: string,
  args: string[],
  env: Record<string, string>,
  platform: NodeJS.Platform,
): McpClientConfig {
  const config = { mcpServers: { 'uni-logbook': { command, args, env } } }
  const q = (s: string) => shellQuote(s, platform)
  const envFlags = Object.entries(env).map(([k, v]) => `--env ${q(`${k}=${v}`)}`)
  return {
    snippet: JSON.stringify(config, null, 2),
    claudeCodeCommand: [
      'claude mcp add uni-logbook',
      ...envFlags,
      '--',
      command === 'node' ? command : q(command),
      ...args.map(q),
    ].join(' '),
  }
}

/** The client configs shown in the MCP screen (PLAN.md section 5). */
export function mcpConfig(input: McpConfigInput): McpConfigInfo {
  const { serverPath, dbPath, platform } = input
  return {
    serverPath,
    serverBuilt: input.serverBuilt,
    dbPath,
    packaged: input.packaged,
    node: client('node', [serverPath], { TRACKER_DB: dbPath }, platform),
    app: client(
      input.appExecutable,
      [serverPath],
      { ELECTRON_RUN_AS_NODE: '1', TRACKER_DB: dbPath },
      platform,
    ),
  }
}
