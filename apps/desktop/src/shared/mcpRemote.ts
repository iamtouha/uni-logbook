import type { McpClientConfig } from './ipc.ts'

/** Client config for the self-hosted server's MCP endpoint (Streamable HTTP). */
export function remoteMcpClient(url: string): McpClientConfig {
  return {
    snippet: JSON.stringify({ mcpServers: { 'uni-logbook': { type: 'http', url } } }, null, 2),
    claudeCodeCommand: `claude mcp add --transport http uni-logbook '${url.replaceAll("'", '%27')}'`,
  }
}
