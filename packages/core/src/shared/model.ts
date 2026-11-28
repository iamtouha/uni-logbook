// Row and result types returned by core services. Type-only, web-safe.
import type {
  changeLog,
  checklistItem,
  dateEvent,
  fieldDefinition,
  fieldValue,
  program,
  programTemplate,
  ranking,
  requirementTemplate,
  savedView,
} from '../db/schema.ts'
import type { Countdown, Moment, UnverifiedReason, Urgency } from '../dates.ts'
import type { Stage } from '../enums.ts'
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

/** One row of the Programs table. */
export type ProgramListItem = Program & {
  rankings: Ranking[]
  /** Custom field values by field key (null = attached but empty). */
  values: Record<string, unknown>
  /** Field values that are not verified, estimated, or both. */
  unverified: string[]
  /** `key:value` chips from fields marked show_as_tag. */
  fieldTags: string[]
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

// ── Dates and calendar ─────────────────────────────────────────────────────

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
  unverified: UnverifiedReason[]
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
    /** Upcoming date events that are unverified, estimated or have an assumed zone. */
    dates: EventView[]
    /** Programs with unverified or estimated requirement values. */
    fields: { programId: string; university: string; programName: string; labels: string[] }[]
  }
  programCount: number
}
