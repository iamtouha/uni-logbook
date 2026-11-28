// Typed IPC contract between renderer and main. The main process parses every
// input with the channel's zod schema before calling core (which validates
// again). Outputs are typed only. Add a channel here, in ./channels.ts and in
// main/ipc.ts.
import { z } from 'zod'
import {
  ApplyTemplates,
  AttachField,
  FieldDefinitionInput,
  FieldDefinitionUpdate,
  Id,
  ImportMapping,
  ImportOptions,
  ImportPreset,
  ProgramCreate,
  ProgramFilter,
  ProgramUpdate,
  ProgramsExport,
  PushTemplate,
  RankingInput,
  RankingUpdate,
  SaveTemplateFromProgram,
  SavedViewInput,
  SavedViewUpdate,
  SetFieldValue,
  TemplateInput,
  TemplateUpdate,
  type ApplyPreview,
  type FieldDefinition,
  type FieldValueRow,
  type ImportFile,
  type ImportPreview,
  type Program,
  type ProgramDetail,
  type ProgramListItem,
  type PushPreview,
  type Ranking,
  type RequirementTemplate,
  type SavedView,
  type SpreadsheetImportResult,
  type TemplateDetail,
  type TemplateSummary,
} from '@uni/core/shared'
import type { Channel } from './channels.ts'

export type Backup = { path: string; name: string; sizeBytes: number }

export type AppInfo = {
  appVersion: string
  electron: string
  node: string
  dataDir: string
  db: {
    path: string
    journalMode: string
    foreignKeys: boolean
    sqliteVersion: string
    migrations: string[]
    tables: string[]
  }
  launchBackup: Backup | null
}

export type RestoreSummary = {
  restoredFrom: string
  /** Backup of the data that was replaced. */
  safetyBackup: Backup | null
  programs: number
}

export type Saved = { saved: boolean; path?: string }

/** A request against a file opened with import:open. */
const ImportRequest = z.strictObject({
  token: z.uuid(),
  sheet: z.string().min(1).max(200),
  mapping: ImportMapping,
  options: ImportOptions.optional(),
})

export type ImportResult = {
  template: RequirementTemplate
  createdFields: string[]
  reusedFields: string[]
}

/** A channel: its zod input schema plus a phantom output type. */
function ch<Out>() {
  return <In extends z.ZodType>(input: In) => ({ input, output: undefined as unknown as Out })
}

const none = z.undefined()
const byId = z.strictObject({ id: Id })

export const contract = {
  'app:getInfo': ch<AppInfo>()(none),
  'backup:create': ch<Backup>()(none),
  'backup:list': ch<Backup[]>()(none),
  /** Restores a backup from the backups folder, by file name. */
  'backup:restore': ch<RestoreSummary>()(
    z.strictObject({ name: z.string().regex(/^tracker-\d{8}-\d{4}(-\d+)?\.db$/) }),
  ),
  /** Shows an open dialog in main and restores the chosen file. null = cancelled. */
  'backup:restoreFile': ch<RestoreSummary | null>()(none),
  'shell:openExternal': ch<void>()(z.strictObject({ url: z.url({ protocol: /^https?$/ }) })),

  'programs:list': ch<ProgramListItem[]>()(ProgramFilter.optional()),
  'programs:get': ch<ProgramDetail>()(byId),
  'programs:create': ch<Program>()(ProgramCreate),
  'programs:update': ch<Program>()(ProgramUpdate),
  'programs:delete': ch<void>()(byId),
  'programs:suggestions': ch<{
    degree: string[]
    country: string[]
    rankingSystem: string[]
    group: string[]
  }>()(none),

  'rankings:add': ch<Ranking>()(RankingInput),
  'rankings:update': ch<Ranking>()(RankingUpdate),
  'rankings:delete': ch<void>()(byId),

  'fields:list': ch<FieldDefinition[]>()(
    z.strictObject({ programId: Id.optional(), includeOneOff: z.boolean().optional() }).optional(),
  ),
  'fields:usage': ch<Record<string, number>>()(none),
  'fields:define': ch<FieldDefinition>()(FieldDefinitionInput),
  'fields:update': ch<FieldDefinition>()(FieldDefinitionUpdate),
  'fields:delete': ch<void>()(byId),

  'values:set': ch<FieldValueRow>()(SetFieldValue),
  'values:attach': ch<FieldValueRow>()(AttachField),
  'values:detach': ch<void>()(AttachField),

  'templates:list': ch<TemplateSummary[]>()(none),
  'templates:get': ch<TemplateDetail>()(byId),
  'templates:create': ch<RequirementTemplate>()(TemplateInput),
  'templates:update': ch<RequirementTemplate>()(TemplateUpdate),
  'templates:duplicate': ch<RequirementTemplate>()(byId),
  'templates:delete': ch<void>()(byId),
  'templates:saveFromProgram': ch<{ template: RequirementTemplate; promotedFields: string[] }>()(
    SaveTemplateFromProgram,
  ),
  'templates:previewApply': ch<ApplyPreview>()(ApplyTemplates),
  'templates:apply': ch<{ writes: number; preview: ApplyPreview }>()(ApplyTemplates),
  'templates:previewPush': ch<PushPreview>()(byId),
  'templates:push': ch<{ writes: number }>()(PushTemplate),
  /** Shows a save dialog in main and writes the JSON file there. */
  'templates:export': ch<{ saved: boolean; path?: string }>()(byId),
  /** Shows an open dialog in main, reads and imports the file. null = cancelled. */
  'templates:import': ch<ImportResult | null>()(none),

  'views:list': ch<SavedView[]>()(none),
  'views:create': ch<SavedView>()(SavedViewInput),
  'views:update': ch<SavedView>()(SavedViewUpdate),
  'views:delete': ch<void>()(byId),

  /** Shows an open dialog in main, reads the spreadsheet and keeps it there. null = cancelled. */
  'import:open': ch<ImportFile | null>()(none),
  /** Dry run of an import: writes nothing. */
  'import:preview': ch<ImportPreview>()(ImportRequest),
  'import:run': ch<SpreadsheetImportResult>()(ImportRequest),
  /** Forgets an opened file. */
  'import:close': ch<void>()(z.strictObject({ token: z.uuid() })),
  'import:listPresets': ch<ImportPreset[]>()(none),
  'import:savePreset': ch<ImportPreset[]>()(ImportPreset),
  'import:deletePreset': ch<ImportPreset[]>()(z.strictObject({ name: z.string().min(1).max(80) })),

  /** Builds the export in core, shows a save dialog in main and writes the file. */
  'export:programs': ch<Saved>()(ProgramsExport),
  /** Full JSON dump of every table, written through a save dialog. */
  'export:json': ch<Saved>()(none),
} as const satisfies Record<Channel, { input: z.ZodType; output: unknown }>

export type Input<C extends Channel> = z.input<(typeof contract)[C]['input']>
export type Output<C extends Channel> = (typeof contract)[C]['output']

/** What the preload exposes on window.api. */
export type Api = {
  invoke<C extends Channel>(
    channel: C,
    ...input: undefined extends Input<C> ? [Input<C>?] : [Input<C>]
  ): Promise<Output<C>>
}
