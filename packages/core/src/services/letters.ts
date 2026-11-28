// Recommenders and letter requests. A request with a reminder date keeps one
// generated follow_up date_event (linked by letter_request_id) until its
// letter is in. The missing-letters rule compares letters in with the
// program's letter-count field near its earliest deadline.
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { todayIn } from '../dates.ts'
import {
  dateEvent,
  fieldDefinition,
  fieldValue,
  letterRequest,
  program,
  recommender,
} from '../db/schema.ts'
import type {
  LetterRequest,
  LetterView,
  MissingLetters,
  ProgramLetters,
  ProgramRef,
  Recommender,
  RecommenderView,
} from '../shared/model.ts'
import {
  DEFAULT_LETTER_COUNT_FIELD,
  LETTER_COUNT_FIELD_SETTING,
  isLetterIn,
  letterNeedsReminder,
  lettersMissing,
} from '../shared/people.ts'
import {
  LetterRequestCreate,
  LetterRequestUpdate,
  RecommenderInput,
  RecommenderUpdate,
} from '../shared/schemas.ts'
import { db, logChange, notFound, now, write, type Ctx } from './context.ts'
import { nextDeadlines } from './profile.ts'
import { requireProgram } from './programs.ts'
import { getSetting, homeTimezone } from './settings.ts'

/** Reminders for generated letter reminders: two days ahead and on the day. */
const LETTER_REMIND = [2, 0]

// ── Recommenders ───────────────────────────────────────────────────────────

async function requireRecommender(ctx: Ctx, id: string): Promise<Recommender> {
  const [row] = await db(ctx)
    .select()
    .from(recommender)
    .where(and(eq(recommender.id, id), isNull(recommender.deletedAt)))
  if (!row) throw notFound('Recommender')
  return row
}

export async function createRecommender(ctx: Ctx, raw: unknown): Promise<Recommender> {
  const input = RecommenderInput.parse(raw)
  return write(ctx, async () => {
    const [row] = await db(ctx).insert(recommender).values(input).returning()
    await logChange(ctx, 'recommender', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateRecommender(ctx: Ctx, raw: unknown): Promise<Recommender> {
  const { id, patch } = RecommenderUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireRecommender(ctx, id)
    const [after] = await db(ctx)
      .update(recommender)
      .set(patch)
      .where(eq(recommender.id, id))
      .returning()
    await logChange(ctx, 'recommender', id, 'update', before, after)
    if (patch.name !== undefined && patch.name !== before.name) {
      for (const r of await liveRequests(ctx, { recommenderId: id }))
        await syncReminder(ctx, r, after!.name)
    }
    return after!
  })
}

/** Soft delete, with the recommender's letter requests and reminders. */
export async function deleteRecommender(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireRecommender(ctx, id)
    for (const r of await liveRequests(ctx, { recommenderId: id })) await deleteRequestInner(ctx, r)
    const [after] = await db(ctx)
      .update(recommender)
      .set({ deletedAt: now(ctx) })
      .where(eq(recommender.id, id))
      .returning()
    await logChange(ctx, 'recommender', id, 'delete', before, after)
  })
}

// ── Letter requests ────────────────────────────────────────────────────────

async function liveRequests(
  ctx: Ctx,
  by: { recommenderId?: string; programId?: string },
): Promise<LetterRequest[]> {
  return db(ctx)
    .select()
    .from(letterRequest)
    .where(
      and(
        isNull(letterRequest.deletedAt),
        by.recommenderId ? eq(letterRequest.recommenderId, by.recommenderId) : undefined,
        by.programId ? eq(letterRequest.programId, by.programId) : undefined,
      ),
    )
}

async function requireRequest(ctx: Ctx, id: string): Promise<LetterRequest> {
  const [row] = await db(ctx)
    .select()
    .from(letterRequest)
    .where(and(eq(letterRequest.id, id), isNull(letterRequest.deletedAt)))
  if (!row) throw notFound('Letter request')
  return row
}

/** Inner (no transaction): the reminder event exists while the letter is not in. */
async function syncReminder(ctx: Ctx, r: LetterRequest, name?: string): Promise<void> {
  const [existing] = await db(ctx)
    .select()
    .from(dateEvent)
    .where(and(eq(dateEvent.letterRequestId, r.id), isNull(dateEvent.deletedAt)))
  const wanted = !r.deletedAt && letterNeedsReminder(r.status) && !!r.reminderDue
  if (!wanted) {
    if (existing) {
      const [after] = await db(ctx)
        .update(dateEvent)
        .set({ deletedAt: now(ctx) })
        .where(eq(dateEvent.id, existing.id))
        .returning()
      await logChange(ctx, 'date_event', existing.id, 'delete', existing, after)
    }
    return
  }
  const who = name ?? (await requireRecommender(ctx, r.recommenderId)).name
  const fields = {
    programId: r.programId,
    label: `Letter reminder: ${who}`.slice(0, 100),
    date: r.reminderDue!,
  }
  if (existing) {
    if (
      existing.programId === fields.programId &&
      existing.label === fields.label &&
      existing.date === fields.date
    )
      return
    const [after] = await db(ctx)
      .update(dateEvent)
      .set(fields)
      .where(eq(dateEvent.id, existing.id))
      .returning()
    await logChange(ctx, 'date_event', existing.id, 'update', existing, after)
    return
  }
  const [row] = await db(ctx)
    .insert(dateEvent)
    .values({
      ...fields,
      letterRequestId: r.id,
      kind: 'follow_up',
      time: null,
      timezone: await homeTimezone(ctx),
      verified: true,
      remindDaysBefore: LETTER_REMIND,
    })
    .returning()
  await logChange(ctx, 'date_event', row!.id, 'create', null, row)
}

export async function createLetterRequest(ctx: Ctx, raw: unknown): Promise<LetterRequest> {
  const input = LetterRequestCreate.parse(raw)
  return write(ctx, async () => {
    const rec = await requireRecommender(ctx, input.recommenderId)
    await requireProgram(ctx, input.programId)
    const [row] = await db(ctx).insert(letterRequest).values(input).returning()
    await logChange(ctx, 'letter_request', row!.id, 'create', null, row)
    await syncReminder(ctx, row!, rec.name)
    return row!
  })
}

export async function updateLetterRequest(ctx: Ctx, raw: unknown): Promise<LetterRequest> {
  const { id, patch } = LetterRequestUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireRequest(ctx, id)
    const [after] = await db(ctx)
      .update(letterRequest)
      .set(patch)
      .where(eq(letterRequest.id, id))
      .returning()
    await logChange(ctx, 'letter_request', id, 'update', before, after)
    await syncReminder(ctx, after!)
    return after!
  })
}

async function deleteRequestInner(ctx: Ctx, before: LetterRequest): Promise<void> {
  const [after] = await db(ctx)
    .update(letterRequest)
    .set({ deletedAt: now(ctx) })
    .where(eq(letterRequest.id, before.id))
    .returning()
  await logChange(ctx, 'letter_request', before.id, 'delete', before, after)
  await syncReminder(ctx, after!)
}

export async function deleteLetterRequest(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => deleteRequestInner(ctx, await requireRequest(ctx, id)))
}

// ── Views ──────────────────────────────────────────────────────────────────

const programRef = {
  id: program.id,
  university: program.university,
  programName: program.programName,
  department: program.department,
}

async function letterViews(
  ctx: Ctx,
  by: { programId?: string; recommenderIds?: string[] },
): Promise<LetterView[]> {
  const rows = await db(ctx)
    .select({
      l: letterRequest,
      r: {
        id: recommender.id,
        name: recommender.name,
        email: recommender.email,
        relation: recommender.relation,
      },
      p: programRef,
    })
    .from(letterRequest)
    .innerJoin(recommender, eq(recommender.id, letterRequest.recommenderId))
    .innerJoin(program, eq(program.id, letterRequest.programId))
    .where(
      and(
        isNull(letterRequest.deletedAt),
        isNull(recommender.deletedAt),
        isNull(program.deletedAt),
        by.programId ? eq(letterRequest.programId, by.programId) : undefined,
        by.recommenderIds ? inArray(letterRequest.recommenderId, by.recommenderIds) : undefined,
      ),
    )
    .orderBy(asc(program.university), asc(recommender.name))
  return rows.map((x) => ({ ...x.l, recommender: x.r, program: x.p }))
}

export async function listRecommenders(ctx: Ctx): Promise<RecommenderView[]> {
  const people = await db(ctx)
    .select()
    .from(recommender)
    .where(isNull(recommender.deletedAt))
    .orderBy(asc(recommender.name))
  const letters = people.length
    ? await letterViews(ctx, { recommenderIds: people.map((p) => p.id) })
    : []
  return people.map((p) => ({ ...p, letters: letters.filter((l) => l.recommenderId === p.id) }))
}

async function letterCountField(ctx: Ctx): Promise<string> {
  const v = await getSetting<string>(ctx, LETTER_COUNT_FIELD_SETTING)
  return typeof v === 'string' && v ? v : DEFAULT_LETTER_COUNT_FIELD
}

/** Required letters per program, from the letter-count field. */
async function requiredLetters(ctx: Ctx, key: string, programIds?: string[]) {
  const rows = await db(ctx)
    .select({ programId: fieldValue.programId, value: fieldValue.value, p: programRef })
    .from(fieldValue)
    .innerJoin(fieldDefinition, eq(fieldDefinition.id, fieldValue.fieldId))
    .innerJoin(program, eq(program.id, fieldValue.programId))
    .where(
      and(
        eq(fieldDefinition.key, key),
        isNull(fieldDefinition.deletedAt),
        isNull(fieldValue.deletedAt),
        isNull(program.deletedAt),
        programIds ? inArray(fieldValue.programId, programIds) : undefined,
      ),
    )
  const out = new Map<string, { required: number; p: ProgramRef }>()
  for (const r of rows) {
    if (typeof r.value === 'number' && r.value > 0)
      out.set(r.programId, { required: r.value, p: r.p })
  }
  return out
}

async function lettersIn(ctx: Ctx, programIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (programIds.length === 0) return out
  const rows = await db(ctx)
    .select({ programId: letterRequest.programId, status: letterRequest.status })
    .from(letterRequest)
    .innerJoin(recommender, eq(recommender.id, letterRequest.recommenderId))
    .where(
      and(
        inArray(letterRequest.programId, programIds),
        isNull(letterRequest.deletedAt),
        isNull(recommender.deletedAt),
      ),
    )
  for (const r of rows)
    if (isLetterIn(r.status)) out.set(r.programId, (out.get(r.programId) ?? 0) + 1)
  return out
}

/** Programs short of letters within 14 days of their earliest deadline, soonest first. */
export async function missingLetters(ctx: Ctx): Promise<MissingLetters[]> {
  const required = await requiredLetters(ctx, await letterCountField(ctx))
  const ids = [...required.keys()]
  const [deadlines, received] = await Promise.all([
    nextDeadlines(ctx, ids, await homeTimezone(ctx)),
    lettersIn(ctx, ids),
  ])
  const out: MissingLetters[] = []
  for (const [id, { required: n, p }] of required) {
    const deadline = deadlines.get(id)
    const got = received.get(id) ?? 0
    if (deadline && lettersMissing(n, got, deadline.daysLeft))
      out.push({ ...p, required: n, received: got, deadline })
  }
  return out.sort((a, b) => a.deadline.daysLeft - b.deadline.daysLeft)
}

/** Letters tab. */
export async function programLetters(ctx: Ctx, programId: string): Promise<ProgramLetters> {
  await requireProgram(ctx, programId)
  const homeTz = await homeTimezone(ctx)
  const countField = await letterCountField(ctx)
  const [required, deadlines, letters] = await Promise.all([
    requiredLetters(ctx, countField, [programId]),
    nextDeadlines(ctx, [programId], homeTz),
    letterViews(ctx, { programId }),
  ])
  const n = required.get(programId)?.required ?? null
  const received = letters.filter((l) => isLetterIn(l.status)).length
  const deadline = deadlines.get(programId) ?? null
  return {
    today: todayIn(homeTz, ctx.clock),
    countField,
    required: n,
    received,
    deadline,
    missing: lettersMissing(n, received, deadline?.daysLeft ?? null),
    letters,
  }
}
