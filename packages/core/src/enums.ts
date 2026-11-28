// Closed value sets used by the schema, zod types and UI. Keep these neutral:
// nothing country-, region- or degree-specific belongs here.

export const PROGRAM_TYPES = [
  'degree',
  'exchange',
  'short_course',
  'postdoc',
  'fellowship',
  'scholarship',
  'other',
] as const

export const DEGREE_LEVELS = [
  'bachelors',
  'masters',
  'doctoral',
  'postdoctoral',
  'diploma_certificate',
  'none',
  'other',
] as const

export const FUNDING_MODELS = [
  'central',
  'professor_grant',
  'mixed',
  'scholarship',
  'self_funded',
  'unknown',
] as const

export const TUITION_PERIODS = ['year', 'semester', 'month', 'total', 'other'] as const

export const STAGES = [
  'researching',
  'contacting',
  'preparing',
  'submitted',
  'interview',
  'offer',
  'accepted',
  'rejected',
  'declined',
  'withdrawn',
] as const

export const REPLY_STATUSES = ['waiting', 'positive', 'no_funding', 'negative', 'no_reply'] as const

export const LETTER_STATUSES = ['pending', 'invited', 'submitted', 'confirmed'] as const

/** A fee is planned (still to pay) or paid. */
export const EXPENSE_STATUSES = ['planned', 'paid'] as const

export const CHECKLIST_STATUSES = ['todo', 'in_progress', 'done', 'not_needed'] as const

export const FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'boolean',
  'date',
  'url',
  'select',
  'multi_select',
  'count',
  'money',
  'test_requirement',
  'document',
  'policy',
] as const

export const POLICY_VALUES = [
  'required',
  'optional',
  'not_required',
  'not_accepted',
  'unknown',
] as const

export const DATE_EVENT_KINDS = [
  'application_opens',
  'priority_deadline',
  'funding_deadline',
  'final_deadline',
  'scholarship_deadline',
  'lor_deadline',
  'document_deadline',
  'interview',
  'test_date',
  'decision_expected',
  'offer_response',
  'follow_up',
  'payment_due',
  'custom',
] as const

export const ACTORS = ['ui', 'mcp', 'import'] as const

export const CHANGE_OPS = ['create', 'update', 'delete'] as const

export const MCP_WRITE_MODES = ['off', 'ask', 'on'] as const

/** A write an MCP client asked for while the write mode is `ask`. */
export const PENDING_STATUSES = ['pending', 'applied', 'rejected', 'failed'] as const

export type ProgramType = (typeof PROGRAM_TYPES)[number]
export type DegreeLevel = (typeof DEGREE_LEVELS)[number]
export type FundingModel = (typeof FUNDING_MODELS)[number]
export type TuitionPeriod = (typeof TUITION_PERIODS)[number]
export type Stage = (typeof STAGES)[number]
export type ReplyStatus = (typeof REPLY_STATUSES)[number]
export type LetterStatus = (typeof LETTER_STATUSES)[number]
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number]
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number]
export type FieldType = (typeof FIELD_TYPES)[number]
export type PolicyValue = (typeof POLICY_VALUES)[number]
export type DateEventKind = (typeof DATE_EVENT_KINDS)[number]
export type Actor = (typeof ACTORS)[number]
export type ChangeOp = (typeof CHANGE_OPS)[number]
export type McpWriteMode = (typeof MCP_WRITE_MODES)[number]
export type PendingStatus = (typeof PENDING_STATUSES)[number]
