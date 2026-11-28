// End to end through the MCP protocol: every tool is listed with a schema,
// every read tool answers, and a write lands in the change log under the
// client's name and can be undone.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  READ_OPS,
  WRITE_OPS,
  createCv,
  openTracker,
  schema,
  setWriteMode,
  undoMcp,
  type Tracker,
} from '@uni/core'
import { createServer } from './server.ts'

let tracker: Tracker
let client: Client

beforeEach(async () => {
  tracker = openTracker(':memory:')
  const server = createServer(tracker, {
    sessionId: 'sess',
    clock: () => new Date('2026-11-28T04:00:00Z'),
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'Claude Desktop', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
})
afterEach(async () => {
  await client.close()
  tracker.close()
})

const textOf = (r: Awaited<ReturnType<Client['callTool']>>) =>
  (r.content as { type: string; text: string }[])[0]!.text

it('lists every tool with an object schema, and every read tool answers', async () => {
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual(
    [...Object.keys(READ_OPS), ...Object.keys(WRITE_OPS)].sort(),
  )
  for (const t of tools) expect(t.inputSchema.type).toBe('object')

  const ui = { tracker, actor: 'ui' as const }
  await setWriteMode(ui, 'on')
  const created = await client.callTool({
    name: 'create_program',
    arguments: { university: 'Uni A', programName: 'PhD in Physics' },
  })
  expect(created.isError).toBeFalsy()

  const args: Record<string, Record<string, unknown>> = {
    get_program: { nameQuery: 'uni a physics' },
    search: { text: 'physics' },
    get_change_status: { id: crypto.randomUUID() },
    convert_currency: { amount: 5, from: 'USD', to: 'USD' },
    get_cv: { cvId: (await createCv(ui, { name: 'Academic CV', starter: true })).id },
    get_file: { id: crypto.randomUUID() },
    get_export_status: { exportId: crypto.randomUUID() },
  }
  const missing: Record<string, RegExp> = {
    get_change_status: /No such MCP change/,
    get_file: /File not found/,
    get_export_status: /Export not found/,
  }
  for (const name of Object.keys(READ_OPS)) {
    const r = await client.callTool({ name, arguments: args[name] ?? {} })
    if (missing[name]) expect(textOf(r)).toMatch(missing[name])
    else expect(r.isError, `${name}: ${textOf(r)}`).toBeFalsy()
  }
})

it('a write is logged with the client name and session, and undone as one', async () => {
  const ui = { tracker, actor: 'ui' as const }
  await setWriteMode(ui, 'on')
  const r = await client.callTool({
    name: 'log_outreach',
    arguments: { contact: { name: 'Prof. X', labName: 'Y Lab' }, subject: 'PhD inquiry' },
  })
  const id = /Change id ([0-9a-f-]{36})/.exec(textOf(r))![1]!
  const log = (await tracker.db.select().from(schema.changeLog)).filter(
    (l) => l.entity !== 'setting',
  )
  expect(log.map((l) => l.entity).sort()).toEqual(['contact', 'date_event', 'outreach'])
  for (const row of log)
    expect(row).toMatchObject({
      actor: 'mcp',
      clientName: 'Claude Desktop',
      sessionId: 'sess',
      batchId: id,
    })

  await undoMcp(ui, { id })
  const live = (await tracker.db.select().from(schema.outreach)).filter((o) => !o.deletedAt)
  expect(live).toHaveLength(0)
})
