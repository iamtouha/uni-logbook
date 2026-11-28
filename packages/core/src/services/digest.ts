// Daily digest: what needs attention today, assembled from the dashboard,
// spending and the MCP approval queue. Rendering (markdown, the notification
// line) lives in shared/digest.ts so the renderer and MCP share it.
import { eq, sql } from 'drizzle-orm'
import { pendingChange } from '../db/schema.ts'
import type { Digest } from '../shared/model.ts'
import { DEFAULT_DIGEST_DAYS, DigestInput } from '../shared/schemas.ts'
import { db, type Ctx } from './context.ts'
import { dashboard } from './events.ts'
import { listExpenses } from './spending.ts'

export async function digest(ctx: Ctx, raw: unknown = {}): Promise<Digest> {
  const days = DigestInput.parse(raw ?? {}).days ?? DEFAULT_DIGEST_DAYS
  const [d, planned, [pending]] = await Promise.all([
    dashboard(ctx, {}),
    listExpenses(ctx, { status: 'planned' }),
    db(ctx)
      .select({ n: sql<number>`count(*)` })
      .from(pendingChange)
      .where(eq(pendingChange.status, 'pending')),
  ])
  const dueToday = d.upcoming.filter((i) => i.daysLeft === 0)
  const upcoming = d.upcoming.filter((i) => i.daysLeft > 0 && i.daysLeft <= days)
  const overduePayments = planned.filter((x) => x.overdue)
  const pendingChanges = Number(pending?.n ?? 0)
  return {
    homeTimezone: d.homeTimezone,
    today: d.today,
    days,
    dueToday,
    upcoming,
    overduePayments,
    overdueFollowUps: d.overdueFollowUps,
    missingLetters: d.missingLetters,
    unverifiedDates: d.unverified.dates.length,
    pendingChanges,
    isEmpty:
      dueToday.length +
        upcoming.length +
        overduePayments.length +
        d.overdueFollowUps.length +
        d.missingLetters.length +
        pendingChanges ===
      0,
  }
}
