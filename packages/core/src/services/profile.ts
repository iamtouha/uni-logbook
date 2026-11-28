// my_profile (single row 'me'), the program deadline lookup shared by the
// eligibility check and the missing-letters rule.
import { and, eq, inArray, isNull, like } from 'drizzle-orm'
import { daysBetweenDates, eventMoment, nextDeadline, systemClock, todayIn } from '../dates.ts'
import { dateEvent, myProfile } from '../db/schema.ts'
import { checkEligibility, type Eligibility } from '../shared/eligibility.ts'
import type { DeadlineRef, Profile } from '../shared/model.ts'
import { ProfileUpdate, TestRequirementValue } from '../shared/schemas.ts'
import { db, logChange, notFound, write, type Ctx } from './context.ts'

export async function getProfile(ctx: Ctx): Promise<Profile> {
  const [row] = await db(ctx).select().from(myProfile).where(eq(myProfile.id, 'me'))
  if (!row) throw notFound('Profile')
  return row
}

export async function updateProfile(ctx: Ctx, raw: unknown): Promise<Profile> {
  const patch = ProfileUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await getProfile(ctx)
    const [after] = await db(ctx)
      .update(myProfile)
      .set(patch)
      .where(eq(myProfile.id, 'me'))
      .returning()
    await logChange(ctx, 'my_profile', 'me', 'update', before, after)
    return after!
  })
}

/** Earliest upcoming *_deadline of each program (programs without one are absent). */
export async function nextDeadlines(
  ctx: Ctx,
  programIds: string[],
  homeTz: string,
): Promise<Map<string, DeadlineRef>> {
  const out = new Map<string, DeadlineRef>()
  if (programIds.length === 0) return out
  const rows = await db(ctx)
    .select()
    .from(dateEvent)
    .where(
      and(
        inArray(dateEvent.programId, programIds),
        isNull(dateEvent.deletedAt),
        like(dateEvent.kind, '%_deadline'),
      ),
    )
  const at = (ctx.clock ?? systemClock)()
  const today = todayIn(homeTz, () => at)
  const byProgram = new Map<string, typeof rows>()
  for (const r of rows) {
    const list = byProgram.get(r.programId!) ?? []
    list.push(r)
    byProgram.set(r.programId!, list)
  }
  for (const [programId, events] of byProgram) {
    const e = nextDeadline(events, at, homeTz)
    if (!e) continue
    out.set(programId, {
      eventId: e.id,
      kind: e.kind,
      label: e.label,
      date: e.date,
      timezone: e.timezone,
      daysLeft: daysBetweenDates(today, eventMoment(e, homeTz).home.date),
    })
  }
  return out
}

/**
 * Eligibility of test_requirement values: `values` are (program, field key,
 * value) triples; the result is keyed by program id, then field key.
 */
export async function eligibilityFor(
  ctx: Ctx,
  values: { programId: string; key: string; value: unknown }[],
): Promise<Map<string, Record<string, Eligibility>>> {
  const out = new Map<string, Record<string, Eligibility>>()
  const reqs = values.flatMap((v) => {
    const r = TestRequirementValue.safeParse(v.value)
    return r.success ? [{ ...v, req: r.data }] : []
  })
  if (reqs.length === 0) return out
  const profile = await getProfile(ctx)
  const homeTz = profile.homeTimezone
  const deadlines = await nextDeadlines(ctx, [...new Set(reqs.map((r) => r.programId))], homeTz)
  const today = todayIn(homeTz, ctx.clock)
  for (const r of reqs) {
    const map = out.get(r.programId) ?? {}
    map[r.key] = checkEligibility(r.req, profile.testScores, {
      deadline: deadlines.get(r.programId)?.date ?? null,
      today,
    })
    out.set(r.programId, map)
  }
  return out
}
