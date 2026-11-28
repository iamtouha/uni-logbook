// Typed IPC contract between renderer and main. The main process parses every
// input with the channel's zod schema before calling core (which validates
// again). Outputs are typed only. Add a channel here, in ./channels.ts and in
// main/ipc.ts.
import { z } from 'zod'
import {
  ApplyTemplates,
  AttachField,
  CalendarExport,
  ChecklistItemCreate,
  ChecklistItemUpdate,
  ContactInput,
  ContactLink,
  ContactUpdate,
  LetterRequestCreate,
  LetterRequestUpdate,
  OutreachFilter,
  OutreachLog,
  OutreachUpdate,
  ProfileUpdate,
  RecommenderInput,
  RecommenderUpdate,
  DashboardInput,
  DateEventCreate,
  DateEventUpdate,
  DigestInput,
  ExpenseCreate,
  ExpenseFilter,
  ExpenseUpdate,
  MarkExpensePaid,
  SpendingSettingsUpdate,
  SpendingSummaryInput,
  RescheduleDateEvent,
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
  type CalendarData,
  type ChecklistItem,
  type Contact,
  type ContactView,
  type LetterRequest,
  type Outreach,
  type OutreachList,
  type Profile,
  type ProgramLetters,
  type ProgramPeople,
  type Recommender,
  type RecommenderView,
  type Dashboard,
  type Digest,
  type Expense,
  type ExpenseView,
  type SpendingSettings,
  type SpendingSummary,
  type DateEvent,
  type ProgramDates,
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
  type ApproveResult,
  type ChangeView,
  type McpActivity,
  type McpStatus,
  type PendingChange,
  type UndoResult,
  MCP_WRITE_MODES,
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

/** What a clicked notification asks the window to open. */
export type Navigation = { programId: string } | { screen: 'mcp' | 'digest' | 'database' } | null

/** One way to launch the MCP server, as a client config. */
export type McpClientConfig = {
  /** claude_desktop_config.json / .mcp.json snippet. */
  snippet: string
  /** One-line `claude mcp add` command for Claude Code. */
  claudeCodeCommand: string
}

/** How to connect an MCP client to this database (Settings → MCP). */
export type McpConfigInfo = {
  /** Bundled server entry (apps/mcp/dist/index.js, or the copy inside the installed app). */
  serverPath: string
  /** False until `npm run mcp:build` has been run (development only). */
  serverBuilt: boolean
  dbPath: string
  /** True in the installed app. */
  packaged: boolean
  /** Runs the server with Node 24 (`node`). */
  node: McpClientConfig
  /** Runs the server with this app's own binary (ELECTRON_RUN_AS_NODE=1); no Node needed. */
  app: McpClientConfig
}

export type LiveCalendarInfo = {
  /** The .ics file kept up to date next to the database. */
  path: string
  /** Last time it was written, or null before the first write. */
  updatedAt: string | null
  events: number
}

/** install: downloads and installs in the app. notify: only links to the release. off: development. */
export type UpdateMode = 'off' | 'install' | 'notify'

export type UpdateStatus = {
  mode: UpdateMode
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  currentVersion: string
  /** The newer version, once one is found. */
  version?: string
  /** Download progress, 0–100. */
  percent?: number
  error?: string
  /** Checks at launch and every few hours. */
  autoCheck: boolean
}

export type ReminderSettings = {
  notificationsEnabled: boolean
  /** One morning notification with the day's digest. */
  digestEnabled: boolean
  /** Opens the app when I log in, so reminders arrive. */
  openAtLogin: boolean
  notificationsSupported: boolean
}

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
  /** The renderer's own clipboard needs a permission the app denies; main writes it. */
  'clipboard:writeText': ch<void>()(z.strictObject({ text: z.string().max(100_000) })),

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

  /** Screen to open after a notification was clicked (cleared once read). */
  'app:takeNavigation': ch<Navigation>()(none),

  'dates:forProgram': ch<ProgramDates>()(z.strictObject({ programId: Id })),
  'dates:create': ch<DateEvent>()(DateEventCreate),
  'dates:update': ch<DateEvent>()(DateEventUpdate),
  'dates:delete': ch<void>()(byId),
  'dates:reschedule': ch<DateEvent>()(RescheduleDateEvent),

  'calendar:list': ch<CalendarData>()(none),
  /** Writes the given events to an .ics file chosen in a save dialog. */
  'calendar:exportIcs': ch<Saved>()(CalendarExport),
  'calendar:liveFile': ch<LiveCalendarInfo>()(none),
  'calendar:revealLiveFile': ch<void>()(none),

  'dashboard:get': ch<Dashboard>()(DashboardInput.optional()),

  'reminders:getSettings': ch<ReminderSettings>()(none),
  'reminders:setSettings': ch<ReminderSettings>()(
    z.strictObject({
      notificationsEnabled: z.boolean().optional(),
      digestEnabled: z.boolean().optional(),
      openAtLogin: z.boolean().optional(),
    }),
  ),
  /** Shows a sample notification. */
  'updates:status': ch<UpdateStatus>()(none),
  'updates:check': ch<void>()(none),
  /** Restarts into a downloaded update, or opens the release page (notify mode). */
  'updates:install': ch<void>()(none),
  'updates:setSettings': ch<UpdateStatus>()(z.strictObject({ autoCheck: z.boolean() })),
  'reminders:test': ch<void>()(none),

  'contacts:list': ch<ContactView[]>()(none),
  'contacts:create': ch<Contact>()(ContactInput),
  'contacts:update': ch<Contact>()(ContactUpdate),
  'contacts:delete': ch<void>()(byId),
  'contacts:link': ch<void>()(ContactLink),
  'contacts:unlink': ch<void>()(ContactLink),
  'people:forProgram': ch<ProgramPeople>()(z.strictObject({ programId: Id })),

  'outreach:list': ch<OutreachList>()(OutreachFilter.optional()),
  'outreach:log': ch<Outreach>()(OutreachLog),
  'outreach:update': ch<Outreach>()(OutreachUpdate),
  'outreach:delete': ch<void>()(byId),

  'recommenders:list': ch<RecommenderView[]>()(none),
  'recommenders:create': ch<Recommender>()(RecommenderInput),
  'recommenders:update': ch<Recommender>()(RecommenderUpdate),
  'recommenders:delete': ch<void>()(byId),
  'letters:forProgram': ch<ProgramLetters>()(z.strictObject({ programId: Id })),
  'letters:create': ch<LetterRequest>()(LetterRequestCreate),
  'letters:update': ch<LetterRequest>()(LetterRequestUpdate),
  'letters:delete': ch<void>()(byId),

  'expenses:list': ch<ExpenseView[]>()(ExpenseFilter.optional()),
  'expenses:create': ch<Expense>()(ExpenseCreate),
  'expenses:update': ch<Expense>()(ExpenseUpdate),
  'expenses:delete': ch<void>()(byId),
  'expenses:markPaid': ch<Expense>()(MarkExpensePaid),
  'spending:summary': ch<SpendingSummary>()(SpendingSummaryInput.optional()),
  'spending:getSettings': ch<SpendingSettings>()(none),
  'spending:setSettings': ch<SpendingSettings>()(SpendingSettingsUpdate),

  'digest:get': ch<Digest>()(DigestInput.optional()),

  'checklist:create': ch<ChecklistItem>()(ChecklistItemCreate),
  'checklist:update': ch<ChecklistItem>()(ChecklistItemUpdate),
  'checklist:delete': ch<void>()(byId),

  'profile:get': ch<Profile>()(none),
  'profile:update': ch<Profile>()(ProfileUpdate),

  /** Change log of a program and its rows, newest first. */
  'history:forProgram': ch<ChangeView[]>()(z.strictObject({ programId: Id })),
  'history:undo': ch<UndoResult>()(
    z.union([z.strictObject({ changeId: Id }), z.strictObject({ batchId: Id })]),
  ),

  'mcp:status': ch<McpStatus>()(none),
  'mcp:setMode': ch<McpStatus>()(z.strictObject({ mode: z.enum(MCP_WRITE_MODES) })),
  'mcp:config': ch<McpConfigInfo>()(none),
  'mcp:pending': ch<PendingChange[]>()(none),
  'mcp:approve': ch<ApproveResult>()(byId),
  'mcp:approveAll': ch<ApproveResult[]>()(none),
  'mcp:reject': ch<void>()(byId),
  'mcp:activity': ch<McpActivity[]>()(none),
  /** change_log rows of one MCP call. */
  'mcp:changes': ch<ChangeView[]>()(byId),
  /** Undo one MCP call, or everything one MCP session did. */
  'mcp:undo': ch<UndoResult>()(
    z.union([
      z.strictObject({ id: Id }),
      z.strictObject({ sessionId: z.string().min(1).max(100) }),
    ]),
  ),
} as const satisfies Record<Channel, { input: z.ZodType; output: unknown }>

export type Input<C extends Channel> = z.input<(typeof contract)[C]['input']>
export type Output<C extends Channel> = (typeof contract)[C]['output']

/** What the preload exposes on window.api. */
export type Api = {
  invoke<C extends Channel>(
    channel: C,
    ...input: undefined extends Input<C> ? [Input<C>?] : [Input<C>]
  ): Promise<Output<C>>
  /** Called when another process (the MCP server) changed the database. Returns an unsubscribe. */
  onDataChanged(listener: () => void): () => void
  /** Called when the in-app update status changes. Returns an unsubscribe. */
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
  /** process.platform of the app ('darwin', 'win32', …): shortcut labels and window chrome. */
  platform: string
}
