import { and, asc, eq, isNull } from 'drizzle-orm'
import { savedView } from '../db/schema.ts'
import type { SavedView } from '../shared/model.ts'
import { SavedViewInput, SavedViewUpdate } from '../shared/schemas.ts'
import { db, logChange, notFound, now, write, type Ctx } from './context.ts'

export async function listViews(ctx: Ctx): Promise<SavedView[]> {
  return db(ctx)
    .select()
    .from(savedView)
    .where(isNull(savedView.deletedAt))
    .orderBy(asc(savedView.sortOrder), asc(savedView.name))
}

async function requireView(ctx: Ctx, id: string): Promise<SavedView> {
  const [row] = await db(ctx)
    .select()
    .from(savedView)
    .where(and(eq(savedView.id, id), isNull(savedView.deletedAt)))
  if (!row) throw notFound('View')
  return row
}

export async function createView(ctx: Ctx, raw: unknown): Promise<SavedView> {
  const input = SavedViewInput.parse(raw)
  return write(ctx, async () => {
    const count = (await listViews(ctx)).length
    const [row] = await db(ctx)
      .insert(savedView)
      .values({ ...input, sortOrder: count })
      .returning()
    await logChange(ctx, 'saved_view', row!.id, 'create', null, row)
    return row!
  })
}

export async function updateView(ctx: Ctx, raw: unknown): Promise<SavedView> {
  const { id, patch } = SavedViewUpdate.parse(raw)
  return write(ctx, async () => {
    const before = await requireView(ctx, id)
    const [after] = await db(ctx)
      .update(savedView)
      .set(patch)
      .where(eq(savedView.id, id))
      .returning()
    await logChange(ctx, 'saved_view', id, 'update', before, after)
    return after!
  })
}

export async function deleteView(ctx: Ctx, id: string): Promise<void> {
  await write(ctx, async () => {
    const before = await requireView(ctx, id)
    const [after] = await db(ctx)
      .update(savedView)
      .set({ deletedAt: now(ctx) })
      .where(eq(savedView.id, id))
      .returning()
    await logChange(ctx, 'saved_view', id, 'delete', before, after)
  })
}
