// Drizzle schema for every table in PLAN.md section 3.
// Conventions: uuid text ids, ISO-8601 UTC timestamps as text, soft delete via
// deleted_at, booleans as 0/1 integers, JSON as text. Calendar dates are
// 'YYYY-MM-DD' text and wall-clock times 'HH:mm' text, always paired with an
// IANA timezone (see core/dates.ts).
import { sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { nowIso } from '../dates.ts'
import {
  ACTORS,
  CHANGE_OPS,
  CHECKLIST_STATUSES,
  CV_LAYOUTS,
  CV_SECTION_KINDS,
  DATE_EVENT_KINDS,
  DEGREE_LEVELS,
  EXPENSE_STATUSES,
  EXPORT_JOB_STATUSES,
  FIELD_TYPES,
  FILE_SOURCES,
  FUNDING_MODELS,
  LETTER_STATUSES,
  PAPER_SIZES,
  PENDING_STATUSES,
  PROGRAM_TYPES,
  REPLY_STATUSES,
  STAGES,
  TUITION_PERIODS,
} from '../enums.ts'
import type { DateEventKind, DegreeLevel } from '../enums.ts'
import type { CvHeader, CvOverlay, CvTheme, ProgramFilter } from '../shared/schemas.ts'

const notDeleted = sql`deleted_at IS NULL`

/** Columns every table carries. A function so each table gets fresh column builders. */
function base() {
  return {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    createdAt: text('created_at')
      .notNull()
      .$defaultFn(() => nowIso()),
    updatedAt: text('updated_at')
      .notNull()
      .$defaultFn(() => nowIso())
      .$onUpdateFn(() => nowIso()),
    deletedAt: text('deleted_at'),
  }
}

function bool(name: string) {
  return integer(name, { mode: 'boolean' }).notNull().default(false)
}

export const program = sqliteTable(
  'program',
  {
    ...base(),
    university: text('university').notNull(),
    department: text('department'),
    programName: text('program_name').notNull(),
    country: text('country'),
    city: text('city'),
    degree: text('degree'),
    programType: text('program_type', { enum: PROGRAM_TYPES }).notNull().default('degree'),
    degreeLevel: text('degree_level', { enum: DEGREE_LEVELS }).notNull().default('other'),
    intake: text('intake'),
    intakeStart: text('intake_start'),
    languageOfInstruction: text('language_of_instruction'),
    durationMonths: integer('duration_months'),
    programUrl: text('program_url'),
    portalUrl: text('portal_url'),
    portalUsername: text('portal_username'),
    tuitionAmount: real('tuition_amount'),
    tuitionCurrency: text('tuition_currency'),
    tuitionPeriod: text('tuition_period', { enum: TUITION_PERIODS }),
    fundingModel: text('funding_model', { enum: FUNDING_MODELS }).notNull().default('unknown'),
    fundingNotes: text('funding_notes'),
    priority: integer('priority').notNull().default(3),
    tags: text('tags', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    notes: text('notes'),
    stage: text('stage', { enum: STAGES }).notNull().default('researching'),
  },
  (t) => [
    check('program_priority_range', sql`${t.priority} BETWEEN 1 AND 5`),
    index('program_stage_idx').on(t.stage),
  ],
)

export const ranking = sqliteTable(
  'ranking',
  {
    ...base(),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    system: text('system').notNull(),
    year: integer('year'),
    rankText: text('rank_text').notNull(),
    rankMin: integer('rank_min'),
  },
  (t) => [index('ranking_program_idx').on(t.programId)],
)

export const contact = sqliteTable('contact', {
  ...base(),
  name: text('name').notNull(),
  email: text('email'),
  role: text('role'),
  profileUrl: text('profile_url'),
  labName: text('lab_name'),
  labUrl: text('lab_url'),
  researchFit: text('research_fit'),
})

export const programContact = sqliteTable(
  'program_contact',
  {
    ...base(),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    contactId: text('contact_id')
      .notNull()
      .references(() => contact.id),
  },
  (t) => [
    uniqueIndex('program_contact_unique').on(t.programId, t.contactId).where(notDeleted),
    index('program_contact_contact_idx').on(t.contactId),
  ],
)

export const outreach = sqliteTable(
  'outreach',
  {
    ...base(),
    contactId: text('contact_id')
      .notNull()
      .references(() => contact.id),
    programId: text('program_id').references(() => program.id),
    sentAt: text('sent_at').notNull(),
    subject: text('subject'),
    summary: text('summary'),
    replyStatus: text('reply_status', { enum: REPLY_STATUSES }).notNull().default('waiting'),
    repliedAt: text('replied_at'),
    followUpDue: text('follow_up_due'),
    nextStep: text('next_step'),
    /** Message-ID header of the sent email, when it was logged from a saved email or by MCP. */
    messageId: text('message_id'),
    /** Message-ID header of the reply, so the same reply is not recorded twice. */
    replyMessageId: text('reply_message_id'),
  },
  (t) => [
    index('outreach_contact_idx').on(t.contactId),
    index('outreach_program_idx').on(t.programId),
    uniqueIndex('outreach_message_id_unique').on(t.messageId).where(notDeleted),
  ],
)

export const recommender = sqliteTable('recommender', {
  ...base(),
  name: text('name').notNull(),
  email: text('email'),
  relation: text('relation'),
})

export const letterRequest = sqliteTable(
  'letter_request',
  {
    ...base(),
    recommenderId: text('recommender_id')
      .notNull()
      .references(() => recommender.id),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    requestedAt: text('requested_at'),
    status: text('status', { enum: LETTER_STATUSES }).notNull().default('pending'),
    reminderDue: text('reminder_due'),
  },
  (t) => [
    index('letter_request_program_idx').on(t.programId),
    index('letter_request_recommender_idx').on(t.recommenderId),
  ],
)

/** A fee or cost, planned or paid, in its own currency; optionally tied to a program. */
export const expense = sqliteTable(
  'expense',
  {
    ...base(),
    programId: text('program_id').references(() => program.id),
    category: text('category').notNull(),
    label: text('label').notNull(),
    amount: real('amount').notNull(),
    currency: text('currency').notNull(),
    status: text('status', { enum: EXPENSE_STATUSES }).notNull().default('planned'),
    dueDate: text('due_date'),
    paidOn: text('paid_on'),
    url: text('url'),
    note: text('note'),
  },
  (t) => [index('expense_program_idx').on(t.programId)],
)

export type SelectOption = { value: string; label: string }
export type AppliesTo = { degreeLevel?: DegreeLevel[]; country?: string[] }

export const fieldDefinition = sqliteTable(
  'field_definition',
  {
    ...base(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    group: text('group').notNull().default('Other'),
    helpText: text('help_text'),
    type: text('type', { enum: FIELD_TYPES }).notNull(),
    options: text('options', { mode: 'json' }).$type<SelectOption[]>(),
    appliesTo: text('applies_to', { mode: 'json' })
      .$type<AppliesTo>()
      .notNull()
      .default(sql`'{}'`),
    showInTable: bool('show_in_table'),
    showAsTag: bool('show_as_tag'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** 'global' or 'program:<id>' for a one-off field. */
    scope: text('scope').notNull().default('global'),
  },
  (t) => [uniqueIndex('field_definition_key_unique').on(t.key).where(notDeleted)],
)

export const fieldValue = sqliteTable(
  'field_value',
  {
    ...base(),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    fieldId: text('field_id')
      .notNull()
      .references(() => fieldDefinition.id),
    /** NULL = the field is attached to the program but has no value yet. */
    value: text('value', { mode: 'json' }).$type<unknown>(),
    sourceUrl: text('source_url'),
    /** Set by hand (UI or MCP); off by default. */
    unverified: bool('unverified'),
    checkedAt: text('checked_at'),
    isEstimated: bool('is_estimated'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('field_value_unique').on(t.programId, t.fieldId).where(notDeleted),
    index('field_value_field_idx').on(t.fieldId),
  ],
)

export const checklistItem = sqliteTable(
  'checklist_item',
  {
    ...base(),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    title: text('title').notNull(),
    status: text('status', { enum: CHECKLIST_STATUSES }).notNull().default('todo'),
    dueDate: text('due_date'),
    link: text('link'),
    fieldValueId: text('field_value_id').references(() => fieldValue.id),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('checklist_item_program_idx').on(t.programId)],
)

export type TemplateItems = {
  fields: { key: string; defaultValue?: unknown }[]
  checklist: { title: string; link?: string }[]
  dates: {
    kind: DateEventKind
    label?: string
    month: number
    day: number
    time?: string
    timezone: string
  }[]
}

export const requirementTemplate = sqliteTable('requirement_template', {
  ...base(),
  name: text('name').notNull(),
  description: text('description'),
  tags: text('tags', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  version: integer('version').notNull().default(1),
  items: text('items', { mode: 'json' })
    .$type<TemplateItems>()
    .notNull()
    .default(sql`'{"fields":[],"checklist":[],"dates":[]}'`),
})

export const programTemplate = sqliteTable(
  'program_template',
  {
    ...base(),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    templateId: text('template_id')
      .notNull()
      .references(() => requirementTemplate.id),
    templateVersion: integer('template_version').notNull(),
    appliedAt: text('applied_at').notNull(),
  },
  (t) => [
    uniqueIndex('program_template_unique').on(t.programId, t.templateId).where(notDeleted),
    index('program_template_template_idx').on(t.templateId),
  ],
)

/**
 * A CV. A master has no base_id and owns its sections and entries; a variant
 * (base_id + program_id) owns nothing but an overlay of choices on its master.
 */
export const cv = sqliteTable(
  'cv',
  {
    ...base(),
    name: text('name').notNull(),
    baseId: text('base_id').references((): AnySQLiteColumn => cv.id),
    programId: text('program_id').references(() => program.id),
    layout: text('layout', { enum: CV_LAYOUTS }).notNull().default('classic'),
    paper: text('paper', { enum: PAPER_SIZES }).notNull().default('a4'),
    /** Masters only (program CVs use their master's): overrides of the design's defaults. */
    theme: text('theme', { mode: 'json' })
      .$type<CvTheme>()
      .notNull()
      .default(sql`'{}'`),
    header: text('header', { mode: 'json' })
      .$type<CvHeader>()
      .notNull()
      .default(sql`'{}'`),
    /** Markdown. */
    summary: text('summary'),
    /** Variants only: hidden items, order and text overrides (see shared/cv.ts). */
    overlay: text('overlay', { mode: 'json' }).$type<CvOverlay>(),
  },
  (t) => [
    uniqueIndex('cv_variant_unique')
      .on(t.baseId, t.programId)
      .where(sql`deleted_at IS NULL AND base_id IS NOT NULL`),
    index('cv_program_idx').on(t.programId),
  ],
)

export const cvSection = sqliteTable(
  'cv_section',
  {
    ...base(),
    cvId: text('cv_id')
      .notNull()
      .references(() => cv.id),
    title: text('title').notNull(),
    kind: text('kind', { enum: CV_SECTION_KINDS }).notNull().default('entries'),
    /** Markdown body of a `text` section. */
    body: text('body'),
    /** Sidebar design: print in the side column. */
    side: bool('side'),
    /** Number the entries. */
    numbered: bool('numbered'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('cv_section_cv_idx').on(t.cvId)],
)

export const cvEntry = sqliteTable(
  'cv_entry',
  {
    ...base(),
    sectionId: text('section_id')
      .notNull()
      .references(() => cvSection.id),
    title: text('title').notNull(),
    org: text('org'),
    location: text('location'),
    /** Free text, e.g. "2024-09" or "Sep 2024". */
    start: text('start'),
    /** Free text, e.g. "present". */
    end: text('end'),
    url: text('url'),
    /** Markdown. */
    description: text('description'),
    tags: text('tags', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('cv_entry_section_idx').on(t.sectionId)],
)

/**
 * A stored document. The bytes live in <data dir>/files/<sha[0..2]>/<sha>.<ext>,
 * shared by rows with the same content and never removed by a soft delete.
 */
export const file = sqliteTable(
  'file',
  {
    ...base(),
    name: text('name').notNull(),
    originalName: text('original_name').notNull(),
    /** Lower-case extension without the dot ('' when none). */
    ext: text('ext').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** Free text with suggestions, e.g. "Transcript". */
    kind: text('kind'),
    note: text('note'),
    source: text('source', { enum: FILE_SOURCES }).notNull().default('upload'),
    /** The CV a `cv_export` file was made from. */
    cvId: text('cv_id').references(() => cv.id),
  },
  (t) => [index('file_sha_idx').on(t.sha256), index('file_kind_idx').on(t.kind)],
)

/** A file attached to a program, optionally to one of its checklist items. */
export const fileLink = sqliteTable(
  'file_link',
  {
    ...base(),
    fileId: text('file_id')
      .notNull()
      .references(() => file.id),
    programId: text('program_id')
      .notNull()
      .references(() => program.id),
    checklistItemId: text('checklist_item_id').references(() => checklistItem.id),
  },
  (t) => [
    uniqueIndex('file_link_program_unique')
      .on(t.fileId, t.programId)
      .where(sql`deleted_at IS NULL AND checklist_item_id IS NULL`),
    uniqueIndex('file_link_item_unique')
      .on(t.fileId, t.checklistItemId)
      .where(sql`deleted_at IS NULL AND checklist_item_id IS NOT NULL`),
    index('file_link_program_idx').on(t.programId),
    index('file_link_item_idx').on(t.checklistItemId),
  ],
)

/**
 * A CV to render to PDF. Queued by the app or an MCP client; the desktop app
 * (which has a renderer) picks it up, stores the PDF as a file and attaches it.
 */
export const cvExportJob = sqliteTable(
  'cv_export_job',
  {
    ...base(),
    cvId: text('cv_id')
      .notNull()
      .references(() => cv.id),
    /** Attach the PDF to this program (and checklist item) once made. */
    programId: text('program_id').references(() => program.id),
    checklistItemId: text('checklist_item_id').references(() => checklistItem.id),
    status: text('status', { enum: EXPORT_JOB_STATUSES }).notNull().default('queued'),
    fileId: text('file_id').references(() => file.id),
    error: text('error'),
    /** Who asked, so the stored file is attributed to them in change_log. */
    actor: text('actor', { enum: ACTORS }).notNull(),
    clientName: text('client_name'),
    sessionId: text('session_id'),
    batchId: text('batch_id'),
  },
  (t) => [index('cv_export_job_status_idx').on(t.status)],
)

export const dateEvent = sqliteTable(
  'date_event',
  {
    ...base(),
    programId: text('program_id').references(() => program.id),
    contactId: text('contact_id').references(() => contact.id),
    outreachId: text('outreach_id').references(() => outreach.id),
    letterRequestId: text('letter_request_id').references(() => letterRequest.id),
    expenseId: text('expense_id').references(() => expense.id),
    kind: text('kind', { enum: DATE_EVENT_KINDS }).notNull(),
    label: text('label'),
    date: text('date').notNull(),
    time: text('time'),
    timezone: text('timezone').notNull(),
    endDate: text('end_date'),
    isEstimated: bool('is_estimated'),
    sourceUrl: text('source_url'),
    /** Set by hand (UI or MCP); off by default. */
    unverified: bool('unverified'),
    note: text('note'),
    remindDaysBefore: text('remind_days_before', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[14,7,2,0]'`),
  },
  (t) => [
    index('date_event_date_idx').on(t.date),
    index('date_event_program_idx').on(t.programId),
    index('date_event_outreach_idx').on(t.outreachId),
    index('date_event_letter_idx').on(t.letterRequestId),
    index('date_event_expense_idx').on(t.expenseId),
  ],
)

export type TestScore = {
  test: string
  overall?: number | null
  bands?: Record<string, number> | null
  takenOn?: string | null
  expiresOn?: string | null
}
export type Gpa = {
  value: number
  scale: number
  institution?: string | null
  note?: string | null
}
export type DegreeHeld = {
  degree: string
  institution?: string | null
  year?: number | null
  field?: string | null
}

/** Single row (id 'me'). */
export const myProfile = sqliteTable(
  'my_profile',
  {
    ...base(),
    homeTimezone: text('home_timezone').notNull().default('Asia/Dhaka'),
    testScores: text('test_scores', { mode: 'json' })
      .$type<TestScore[]>()
      .notNull()
      .default(sql`'[]'`),
    gpas: text('gpas', { mode: 'json' })
      .$type<Gpa[]>()
      .notNull()
      .default(sql`'[]'`),
    degreesHeld: text('degrees_held', { mode: 'json' })
      .$type<DegreeHeld[]>()
      .notNull()
      .default(sql`'[]'`),
  },
  (t) => [check('my_profile_single_row', sql`${t.id} = 'me'`)],
)

export const setting = sqliteTable(
  'setting',
  {
    ...base(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  },
  (t) => [uniqueIndex('setting_key_unique').on(t.key)],
)

export const changeLog = sqliteTable(
  'change_log',
  {
    ...base(),
    at: text('at').notNull(),
    actor: text('actor', { enum: ACTORS }).notNull(),
    clientName: text('client_name'),
    sessionId: text('session_id'),
    /** One user action or MCP tool call; undo works on whole batches. */
    batchId: text('batch_id'),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    op: text('op', { enum: CHANGE_OPS }).notNull(),
    before: text('before', { mode: 'json' }).$type<unknown>(),
    after: text('after', { mode: 'json' }).$type<unknown>(),
    undoneAt: text('undone_at'),
    /** Set when the row this change touched was removed for good (Recently Deleted cleanup). */
    purgedAt: text('purged_at'),
  },
  (t) => [
    index('change_log_entity_idx').on(t.entity, t.entityId),
    index('change_log_session_idx').on(t.sessionId),
    index('change_log_at_idx').on(t.at),
    index('change_log_batch_idx').on(t.batchId),
  ],
)

/** MCP writes waiting for approval in the app (write mode `ask`). */
export const pendingChange = sqliteTable(
  'pending_change',
  {
    ...base(),
    requestedAt: text('requested_at').notNull(),
    clientName: text('client_name'),
    sessionId: text('session_id'),
    /** MCP tool name, e.g. `log_outreach`. */
    tool: text('tool').notNull(),
    input: text('input', { mode: 'json' }).$type<unknown>().notNull(),
    /** One line describing the change, shown in the approval list. */
    summary: text('summary').notNull(),
    status: text('status', { enum: PENDING_STATUSES }).notNull().default('pending'),
    decidedAt: text('decided_at'),
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error'),
  },
  (t) => [index('pending_change_status_idx').on(t.status, t.requestedAt)],
)

// ── Saved views (Programs table) ───────────────────────────────────────────

export const savedView = sqliteTable('saved_view', {
  ...base(),
  name: text('name').notNull(),
  filter: text('filter', { mode: 'json' })
    .$type<ProgramFilter>()
    .notNull()
    .default(sql`'{}'`),
  /** Visible column ids, in order. Built-ins by name, custom fields as 'field:<key>'. */
  columns: text('columns', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  sort: text('sort', { mode: 'json' })
    .$type<{ id: string; desc: boolean }[]>()
    .notNull()
    .default(sql`'[]'`),
  sortOrder: integer('sort_order').notNull().default(0),
})

/** Tables that exist in the database, in creation order (used by tests and diagnostics). */
export const TABLE_NAMES = [
  'program',
  'ranking',
  'contact',
  'program_contact',
  'outreach',
  'recommender',
  'letter_request',
  'expense',
  'field_definition',
  'field_value',
  'checklist_item',
  'requirement_template',
  'program_template',
  'date_event',
  'my_profile',
  'setting',
  'change_log',
  'saved_view',
  'pending_change',
  'cv',
  'cv_section',
  'cv_entry',
  'file',
  'file_link',
  'cv_export_job',
] as const
