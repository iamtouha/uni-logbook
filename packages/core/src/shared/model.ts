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
