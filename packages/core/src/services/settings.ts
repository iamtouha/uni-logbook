import { eq } from 'drizzle-orm'
import { myProfile, setting } from '../db/schema.ts'
import { db, logChange, write, type Ctx } from './context.ts'

export async function getSetting<T>(ctx: Ctx, key: string): Promise<T | undefined> {
  const [row] = await db(ctx).select().from(setting).where(eq(setting.key, key))
  return row?.value as T | undefined
}

/** Inner (no transaction). */
export async function putSetting(ctx: Ctx, key: string, value: unknown): Promise<void> {
  const [before] = await db(ctx).select().from(setting).where(eq(setting.key, key))
  if (before) {
    const [after] = await db(ctx)
      .update(setting)
      .set({ value })
      .where(eq(setting.key, key))
      .returning()
    await logChange(ctx, 'setting', before.id, 'update', before, after)
  } else {
    const [row] = await db(ctx).insert(setting).values({ key, value }).returning()
    await logChange(ctx, 'setting', row!.id, 'create', null, row)
  }
}

export async function setSetting(ctx: Ctx, key: string, value: unknown): Promise<void> {
  await write(ctx, () => putSetting(ctx, key, value))
}

export async function homeTimezone(ctx: Ctx): Promise<string> {
  const [p] = await db(ctx).select({ tz: myProfile.homeTimezone }).from(myProfile)
  return p?.tz ?? 'UTC'
}
