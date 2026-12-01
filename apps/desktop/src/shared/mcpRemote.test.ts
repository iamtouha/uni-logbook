import { describe, expect, it } from 'vitest'
import { remoteMcpClient } from './mcpRemote.ts'

describe('remoteMcpClient', () => {
  it('points clients at the HTTP endpoint', () => {
    const c = remoteMcpClient('https://logbook.example.com/mcp')
    expect(JSON.parse(c.snippet)).toEqual({
      mcpServers: { 'uni-logbook': { type: 'http', url: 'https://logbook.example.com/mcp' } },
    })
    expect(c.claudeCodeCommand).toBe(
      "claude mcp add --transport http uni-logbook 'https://logbook.example.com/mcp'",
    )
  })
})
