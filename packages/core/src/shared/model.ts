// Row and result types returned by core services. Type-only, web-safe.
import type {
  changeLog,
  checklistItem,
  contact,
  cv,
  cvEntry,
  cvExportJob,
  cvSection,
  dateEvent,
  expense,
  fieldDefinition,
  fieldValue,
  file,
  fileLink,
  letterRequest,
  myProfile,
  outreach,
  pendingChange,
  program,
  programTemplate,
  ranking,
  recommender,
  requirementTemplate,
  savedView,
} from '../db/schema.ts'
import type { Countdown, Moment, UnverifiedReason, Urgency } from '../dates.ts'
import type { DateEventKind, McpWriteMode, ReplyStatus, Stage } from '../enums.ts'
import type { Eligibility } from './eligibility.ts'
import type { ApplyPlan } from './templatePlan.ts'

export type Program = typeof program.$inferSelect
export type Ranking = typeof ranking.$inferSelect
export type FieldDefinition = typeof fieldDefinition.$inferSelect
export type FieldValueRow = typeof fieldValue.$inferSelect
export type RequirementTemplate = typeof requirementTemplate.$inferSelect
export type ProgramTemplateLink = typeof programTemplate.$inferSelect
export type ChecklistItem = typeof checklistItem.$inferSelect
export type DateEvent = typeof dateEvent.$inferSelect
export type SavedView = typeof savedView.$inferSelect
export type ChangeLogRow = typeof changeLog.$inferSelect
export type Contact = typeof contact.$inferSelect
export type Outreach = typeof outreach.$inferSelect
export type Recommender = typeof recommender.$inferSelect
export type LetterRequest = typeof letterRequest.$inferSelect
export type Profile = typeof myProfile.$inferSelect
export type Expense = typeof expense.$inferSelect
export type Cv = typeof cv.$inferSelect
export type CvSection = typeof cvSection.$inferSelect
export type CvEntry = typeof cvEntry.$inferSelect
/** A row of the `file` table (named so it does not clash with the DOM File). */
export type StoredFile = typeof file.$inferSelect
export type FileLink = typeof fileLink.$inferSelect
export type CvExportJob = typeof cvExportJob.$inferSelect

export type ProgramListItem = Program & {
  rankings: Ranking[]
  /** Custom field values by field key (null = attached but empty). */
  values: Record<string, unknown>
  /** Field values marked not verified, estimated, or both. */
  unverified: string[]
  /** `key:value` chips from fields marked show_as_tag. */
  fieldTags: string[]
  /** Eligibility of each test_requirement value, by field key. */
  eligibility: Record<string, Eligibility>
}

export type ProgramField = {
  definition: FieldDefinition
  value: FieldValueRow
}

export type ProgramDetail = {
  program: Program
  rankings: Ranking[]
  fields: ProgramField[]
  fieldTags: string[]
  /** Eligibility of each test_requirement value, by field key. */
  eligibility: Record<string, Eligibility>
  checklist: ChecklistItem[]
  dates: DateEvent[]
  templates: {
    template: Pick<RequirementTemplate, 'id' | 'name' | 'version'>
    appliedVersion: number
    appliedAt: string
  }[]
}

export type TemplateUsage = {
  programId: string
  university: string
  programName: string
  appliedVersion: number
  behind: boolean
}

export type TemplateSummary = RequirementTemplate & {
  usedBy: number
  behind: number
  fieldCount: number
}

export type TemplateDetail = RequirementTemplate & {
  fields: { key: string; defaultValue?: unknown; definition: FieldDefinition | null }[]
  usage: TemplateUsage[]
}

export type ApplyPreview = ApplyPlan & {
  programId: string
  templates: { id: string; name: string; version: number }[]
}

export type PushPreview = {
  templateId: string
  templateName: string
  version: number
  programs: (ApplyPlan & {
    programId: string
    university: string
    programName: string
    appliedVersion: number
  })[]
}

/** The program an event belongs to, with what the calendar filters and colours by. */
export type EventProgram = Pick<
  Program,
  'id' | 'university' | 'programName' | 'department' | 'country' | 'degreeLevel' | 'stage'
> & {
  fieldTags: string[]
  /** Values of select / multi_select fields by key (one entry per chosen option). */
  selectValues: Record<string, string[]>
}

/** A live date event with its moments computed for the home zone. */
export type EventView = DateEvent & {
  start: Moment
  /** Window close (end_date, 23:59 in the event's zone); null when there is no end date. */
  end: Moment | null
  unverifiedReasons: UnverifiedReason[]
  /** From the time of the query to the start, and to the end of a window. */
  countdown: Countdown
  endCountdown: Countdown | null
  /** Home-zone calendar days from today to the start (negative = past). */
  daysLeft: number
  program: EventProgram | null
}

export type ProgramDates = {
  homeTimezone: string
  today: string
  nextDeadline: EventView | null
  events: EventView[]
}

export type CalendarData = {
  homeTimezone: string
  today: string
  events: EventView[]
  /** Warnings to mark on events: overdue follow-ups, missing letters at a deadline. */
  warnings: { eventId: string; kind: 'overdue_follow_up' | 'missing_letters'; text: string }[]
}

/** One dated row on the dashboard: an event's start, or a window's close. */
export type DashboardItem = {
  event: EventView
  part: 'start' | 'end'
  moment: Moment
  daysLeft: number
  countdown: Countdown
  urgency: Urgency
}

export type Dashboard = {
  homeTimezone: string
  today: string
  /** Earliest upcoming *_deadline across all programs. */
  nextDeadline: EventView | null
  /** Events in the next 30 days (home zone), soonest first. */
  upcoming: DashboardItem[]
  /** Application windows opening in the current home-zone month. */
  opensThisMonth: EventView[]
  stageCounts: { stage: Stage; count: number }[]
  /** Fields marked show_as_tag, to pick the tag count from. */
  tagFields: { key: string; label: string }[]
  tagField: string | null
  tagCounts: { value: string; label: string; count: number }[]
  unverified: {
    /** Upcoming date events marked not verified or estimated. */
    dates: EventView[]
    /** Programs with unverified or estimated requirement values. */
    fields: { programId: string; university: string; programName: string; labels: string[] }[]
  }
  /** Emails still waiting for a reply whose follow-up date has passed. */
  overdueFollowUps: OutreachView[]
  /** Programs short of letters within 14 days of their earliest deadline. */
  missingLetters: MissingLetters[]
  programCount: number
}

export type ProgramRef = Pick<Program, 'id' | 'university' | 'programName' | 'department'>

export type OutreachView = Outreach & {
  contact: Pick<Contact, 'id' | 'name' | 'email' | 'role' | 'labName'>
  program: ProgramRef | null
  /** Home-zone days until the follow-up (negative = overdue); null without one. */
  followUpDaysLeft: number | null
  overdue: boolean
}

export type OutreachList = {
  today: string
  followUpDays: number
  items: OutreachView[]
  /** Counts by reply status, over every email (not just the filtered ones). */
  counts: Record<ReplyStatus, number>
  overdue: number
}

export type ContactView = Contact & {
  programs: ProgramRef[]
  /** Newest first. */
  outreach: OutreachView[]
}

/** A sent email read from a saved email, ready for the Log Email sheet. */
export type EmailDraft = {
  /** A known contact the email went to, else null and `newContact` is filled. */
  contactId: string | null
  newContact: { name: string; email: string } | null
  programId: string | null
  sentAt: string
  subject: string | null
  summary: string | null
  messageId: string | null
  /** The From address, remembered as the user's own once the email is logged. */
  myAddress: string | null
  /** True when nothing showed whether the user sent or received it. */
  guessed: boolean
}

export type EmailProposal =
  | { kind: 'sent'; draft: EmailDraft }
  | {
      kind: 'reply'
      outreachId: string
      contactName: string
      repliedAt: string
      replyMessageId: string | null
    }
  | { kind: 'duplicate'; outreachId: string; contactName: string }
  /** From a contact with no logged email to mark as replied. */
  | { kind: 'unmatched'; contactName: string | null; from: string | null }

export type ProgramPeople = {
  today: string
  followUpDays: number
  /** Contacts linked to the program, or written to about it. */
  contacts: ContactView[]
}

/** A program's earliest upcoming deadline. */
export type DeadlineRef = {
  eventId: string
  kind: DateEventKind
  label: string | null
  /** As published, in the university's zone. */
  date: string
  timezone: string
  /** Home-zone days from today. */
  daysLeft: number
}

export type MissingLetters = ProgramRef & {
  required: number
  received: number
  deadline: DeadlineRef
}

export type LetterView = LetterRequest & {
  recommender: Pick<Recommender, 'id' | 'name' | 'email' | 'relation'>
  program: ProgramRef
}

export type RecommenderView = Recommender & {
  letters: LetterView[]
}

export type ProgramLetters = {
  today: string
  /** Key of the count field that says how many letters are needed. */
  countField: string
  /** null = the program has no value for that field. */
  required: number | null
  received: number
  deadline: DeadlineRef | null
  missing: boolean
  letters: LetterView[]
}

export type ChangeView = ChangeLogRow & { description: string; undoable: boolean }

export type UndoResult = { undone: number }

/** An MCP write request: queued (write mode ask), applied, rejected or failed. */
export type PendingChange = typeof pendingChange.$inferSelect

export type McpActivity = PendingChange & {
  /** change_log rows the call made. */
  changes: number
  /** Rows not yet undone. */
  live: number
  undoable: boolean
}

export type Page<T> = { items: T[]; total: number }

export type PageQuery = { limit?: number; offset?: number }

export type ApproveResult =
  | { status: 'applied'; id: string; result: unknown }
  | { status: 'failed'; id: string; error: string }

export type McpStatus = { mode: McpWriteMode; pending: number }

export type ExpenseView = Expense & {
  program: ProgramRef | null
  /** Amount in the home currency, or null without a home currency or a rate. */
  homeAmount: number | null
  /** Home-zone days until a planned expense is due (negative = overdue); null otherwise. */
  daysLeft: number | null
  overdue: boolean
}

export type SpendingTotals = { paid: number; planned: number }

export type SpendingSummary = SpendingTotals & {
  homeCurrency: string | null
  budget: number | null
  /** Budget less paid and planned; null without a budget or a home currency. */
  remaining: number | null
  /** Converted amounts by category, largest first. */
  byCategory: (SpendingTotals & { category: string })[]
  /** Converted amounts by program (null = not tied to a program), largest first. */
  byProgram: (SpendingTotals & { program: ProgramRef | null })[]
  /** Amounts that could not be converted, by currency. */
  unconverted: (SpendingTotals & { currency: string })[]
  /** Currencies in use with no rate to the home currency. */
  missingRates: string[]
  count: number
  overdue: number
}

/** Rates fetched on request; nothing is saved until the settings are. */
export type FetchedRates = {
  /** The rates' own date (the source updates daily). */
  asOf: string
  /** Home units per one unit of each currency, with source 'online'. */
  rates: { currency: string; rate: number; asOf: string; source: 'online' }[]
  /** Requested currencies the source does not cover. */
  missing: string[]
}

export type Conversion = {
  amount: number
  from: string
  to: string
  result: number
  /** `to` units per one `from`. */
  rate: number
  /** Date of the older rate used; null when no rate was needed. */
  asOf: string | null
}

export type Digest = {
  homeTimezone: string
  today: string
  days: number
  /** Dates (and windows closing) today, home zone. */
  dueToday: DashboardItem[]
  /** Dates in the next `days` days after today. */
  upcoming: DashboardItem[]
  /** Planned expenses past their due date. */
  overduePayments: ExpenseView[]
  overdueFollowUps: OutreachView[]
  missingLetters: MissingLetters[]
  /** Upcoming dates marked not verified or estimated. */
  unverifiedDates: number
  /** MCP changes waiting for my approval. */
  pendingChanges: number
  /** Nothing above needs attention (unverified dates alone do not count). */
  isEmpty: boolean
}

/** A master CV with everything it owns, or a variant with its master's content. */
export type CvDetail = {
  cv: Cv
  /** The CV whose sections are shown: itself for a master, its base for a variant. */
  master: Cv
  sections: CvSection[]
  entries: CvEntry[]
  program: ProgramRef | null
  /** Variants of this master (empty for a variant). */
  variants: (Pick<Cv, 'id' | 'name' | 'programId' | 'updatedAt'> & { program: ProgramRef | null })[]
}

export type CvListItem = Cv & { program: ProgramRef | null; variants: number }

export type FileLinkView = FileLink & {
  program: ProgramRef
  checklistItem: Pick<ChecklistItem, 'id' | 'title' | 'status'> | null
}

export type FileView = StoredFile & {
  links: FileLinkView[]
  /** The stored bytes are on disk (false after e.g. restoring an older database). */
  present: boolean
  /** A cv_export file whose CV changed after the export. */
  outdated: boolean
}

/** A program's files: one row per document checklist item, then the other files. */
export type ProgramFiles = {
  required: {
    item: ChecklistItem
    files: FileView[]
    missing: boolean
  }[]
  other: FileView[]
  cv: Pick<Cv, 'id' | 'name' | 'updatedAt'> | null
}

export type TrashItem = {
  entity: string
  id: string
  /** e.g. Program, CV entry, File. */
  type: string
  name: string
  /** Short context, e.g. the program a date belongs to. */
  detail: string | null
  deletedAt: string
  /** From change_log: who deleted it. */
  deletedBy: { actor: string; clientName: string | null } | null
  /** Whole days left before the startup cleanup removes it (0 = next launch). */
  daysLeft: number
}

export type TrashList = { days: number; items: TrashItem[] }

export type PurgeResult = {
  /** Rows removed, by table. */
  removed: Record<string, number>
  total: number
}
