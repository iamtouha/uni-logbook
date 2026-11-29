// MCP write modes, pending approvals, the change log and undo.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, isNull } from 'drizzle-orm'
import { openTracker, type Tracker } from '../db/open.ts'
import { changeLog, contact, dateEvent, outreach, program } from '../db/schema.ts'
import type { Ctx } from '../services/context.ts'
import { defineField } from '../services/fields.ts'
import { createProgram, getProgram, updateProgram } from '../services/programs.ts'
import {
  approvePendingChange,
  listPendingChanges,
  mcpActivity,
  requestWrite,
  setWriteMode,
  undoMcp,
} from './gate.ts'
import { READ_OPS } from './reads.ts'

let tracker: Tracker
let ui: Ctx
let mcp: Ctx
const clock = () => new Date('2026-11-28T04:00:00Z')

beforeEach(() => {
  tracker = openTracker(':memory:')
  ui = { tracker, actor: 'ui', clock }
  mcp = { tracker, actor: 'mcp', clientName: 'test-client', sessionId: 's1', clock }
})
afterEach(() => tracker.close())

const live = async () => tracker.db.select().from(program).where(isNull(program.deletedAt))

describe('write modes', () => {
  it('defaults to ask: the write waits until approved in the app', async () => {
    const r = await requestWrite(mcp, 'create_program', { university: 'Uni A', programName: 'PhD' })
    expect(r.status).toBe('pending')
    expect(await live()).toHaveLength(0)
    expect(await listPendingChanges(ui)).toHaveLength(1)

    const done = await approvePendingChange(ui, (r as { id: string }).id)
    expect(done.status).toBe('applied')
    const [p] = await live()
    expect(p?.university).toBe('Uni A')
    const log = await tracker.db.select().from(changeLog).where(eq(changeLog.entity, 'program'))
    expect(log[0]).toMatchObject({ actor: 'mcp', clientName: 'test-client', sessionId: 's1' })
    expect(log[0]!.batchId).toBe((r as { id: string }).id)
    expect(await listPendingChanges(ui)).toHaveLength(0)
  })

  it('off refuses writes; reads still work', async () => {
    await setWriteMode(ui, 'off')
    await expect(
      requestWrite(mcp, 'create_program', { university: 'Uni A', programName: 'PhD' }),
    ).rejects.toThrow(/Write access is off/)
    await expect(READ_OPS.list_programs.run(mcp, {})).resolves.toMatchObject({ count: 0 })
  })

  it('on writes at once and logs every row with actor mcp', async () => {
    await setWriteMode(ui, 'on')
    const r = await requestWrite(mcp, 'log_outreach', {
      contact: { name: 'Prof. X', labName: 'Y Lab' },
      subject: 'PhD inquiry',
    })
    expect(r.status).toBe('applied')
    const [o] = await tracker.db.select().from(outreach)
    expect(o?.sentAt).toBe('2026-11-28')
    const log = await tracker.db.select().from(changeLog).where(eq(changeLog.actor, 'mcp'))
    // contact + outreach + follow-up date
    expect(log.map((l) => l.entity).sort()).toEqual(['contact', 'date_event', 'outreach'])
    expect(new Set(log.map((l) => l.batchId))).toEqual(new Set([(r as { id: string }).id]))
  })
})

describe('LLM values default to unverified', () => {
  it('values are not marked unverified unless the call says so', async () => {
    await setWriteMode(ui, 'on')
    await defineField(ui, { key: 'gre', label: 'GRE', type: 'policy' })
    const p = await createProgram(ui, { university: 'Uni A', programName: 'PhD' })
    await requestWrite(mcp, 'set_field_value', { programId: p.id, key: 'gre', value: 'optional' })
    let d = await getProgram(ui, p.id)
    expect(d.fields[0]?.value.unverified).toBe(false)
    await requestWrite(mcp, 'set_field_value', {
      programId: p.id,
      key: 'gre',
      value: 'optional',
      unverified: true,
    })
    d = await getProgram(ui, p.id)
    expect(d.fields[0]?.value.unverified).toBe(true)
  })
})

describe('undo', () => {
  it('undoes one MCP call as a whole, including generated rows', async () => {
    await setWriteMode(ui, 'on')
    const r = await requestWrite(mcp, 'log_outreach', {
      contact: { name: 'Prof. X' },
      subject: 'Hello',
    })
    const res = await undoMcp(ui, { id: (r as { id: string }).id })
    expect(res.undone).toBe(3)
    const liveContacts = await tracker.db.select().from(contact).where(isNull(contact.deletedAt))
    const liveEvents = await tracker.db.select().from(dateEvent).where(isNull(dateEvent.deletedAt))
    const liveOutreach = await tracker.db.select().from(outreach).where(isNull(outreach.deletedAt))
    expect([liveContacts, liveEvents, liveOutreach].map((x) => x.length)).toEqual([0, 0, 0])
    expect((await mcpActivity(ui)).items[0]).toMatchObject({ changes: 3, live: 0, undoable: false })
    // The undo itself is logged, by the app.
    const undoLog = await tracker.db.select().from(changeLog).where(eq(changeLog.actor, 'ui'))
    expect(undoLog.some((l) => l.entity === 'outreach' && l.op === 'delete')).toBe(true)
  })

  it('undoes everything from one MCP session, newest first', async () => {
    await setWriteMode(ui, 'on')
    const a = await requestWrite(mcp, 'create_program', { university: 'Uni A', programName: 'PhD' })
    const id = (a as { result: { programId: string } }).result.programId
    await requestWrite(mcp, 'set_stage', { programId: id, stage: 'preparing' })
    await requestWrite(mcp, 'update_program', { id, patch: { notes: 'from the LLM' } })
    const other = { ...mcp, sessionId: 's2' }
    await requestWrite(other, 'create_program', { university: 'Uni B', programName: 'MSc' })

    await undoMcp(ui, { sessionId: 's1' })
    expect((await live()).map((p) => p.university)).toEqual(['Uni B'])
  })

  it('pages activity (waiting calls left out) and undoes only calls applied since `since`', async () => {
    await setWriteMode(ui, 'on')
    const at = (iso: string): Ctx => ({ ...mcp, clock: () => new Date(iso) })
    const old = await requestWrite(at('2026-11-27T10:00:00Z'), 'create_program', {
      university: 'Old',
      programName: 'PhD',
    })
    for (const u of ['New 1', 'New 2'])
      await requestWrite(at('2026-11-28T10:00:00Z'), 'create_program', {
        university: u,
        programName: 'PhD',
      })
    await setWriteMode(ui, 'ask')
    await requestWrite(mcp, 'create_program', { university: 'Waiting', programName: 'PhD' })

    const since = '2026-11-28T00:00:00Z'
    const page = await mcpActivity(ui, { limit: 2, offset: 1, since })
    expect(page.total).toBe(3)
    expect(page.items.map((a) => [a.summary.includes('Old'), a.undoable])).toEqual([
      [false, true],
      [true, false],
    ])
    await expect(undoMcp(ui, { id: (old as { id: string }).id }, since)).rejects.toThrow(
      /since the app was opened/,
    )
    await undoMcp(ui, { sessionId: 's1' }, since)
    expect((await live()).map((p) => p.university)).toEqual(['Old'])
  })

  it('refuses when the row was changed again after the MCP change', async () => {
    await setWriteMode(ui, 'on')
    const p = await createProgram(ui, { university: 'Uni A', programName: 'PhD' })
    const r = await requestWrite(mcp, 'set_stage', { programId: p.id, stage: 'submitted' })
    // A later edit in the app, a moment after.
    const later: Ctx = { ...ui, clock: () => new Date('2026-11-28T05:00:00Z') }
    await new Promise((res) => setTimeout(res, 5))
    await updateProgram(later, { id: p.id, patch: { notes: 'mine' } })
    await expect(undoMcp(ui, { id: (r as { id: string }).id })).rejects.toThrow(/changed again/)
    expect((await getProgram(ui, p.id)).program.notes).toBe('mine')
  })

  it('a later write in the same transaction rolls back with a failing composite call', async () => {
    await setWriteMode(ui, 'on')
    await expect(
      requestWrite(mcp, 'create_program', {
        university: 'Uni A',
        programName: 'PhD',
        fieldValues: [{ key: 'no_such_field', value: 1 }],
      }),
    ).rejects.toThrow(/No field/)
    expect(await live()).toHaveLength(0)
    const rows = await tracker.db
      .select()
      .from(changeLog)
      .where(and(eq(changeLog.entity, 'program')))
    expect(rows).toHaveLength(0)
  })
})
