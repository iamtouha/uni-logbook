// Named column mappings saved in the setting table, so another spreadsheet
// with the same layout can be imported later.
import { ImportPreset } from '../shared/schemas.ts'
import { write, type Ctx } from '../services/context.ts'
import { getSetting, putSetting } from '../services/settings.ts'

export const IMPORT_PRESETS_KEY = 'import_presets'

export async function listImportPresets(ctx: Ctx): Promise<ImportPreset[]> {
  const raw = (await getSetting<unknown[]>(ctx, IMPORT_PRESETS_KEY)) ?? []
  // Skip anything a newer or older version stored that no longer parses.
  return raw.flatMap((p) => {
    const r = ImportPreset.safeParse(p)
    return r.success ? [r.data] : []
  })
}

/** Saves a preset, replacing one with the same name (case-insensitive). */
export async function saveImportPreset(ctx: Ctx, raw: unknown): Promise<ImportPreset[]> {
  const preset = ImportPreset.parse(raw)
  return write(ctx, async () => {
    const list = (await listImportPresets(ctx)).filter(
      (p) => p.name.toLowerCase() !== preset.name.toLowerCase(),
    )
    const next = [...list, preset].sort((a, b) => a.name.localeCompare(b.name))
    await putSetting(ctx, IMPORT_PRESETS_KEY, next)
    return next
  })
}

export async function deleteImportPreset(ctx: Ctx, name: string): Promise<ImportPreset[]> {
  return write(ctx, async () => {
    const list = await listImportPresets(ctx)
    const next = list.filter((p) => p.name.toLowerCase() !== name.toLowerCase())
    if (next.length !== list.length) await putSetting(ctx, IMPORT_PRESETS_KEY, next)
    return next
  })
}
