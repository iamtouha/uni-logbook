// zod input schemas shared by the desktop IPC layer, forms and (phase 5) MCP
// tools. Web-safe: no Node imports, so the renderer can use them too.
import { z } from 'zod'
import {
  CHECKLIST_STATUSES,
  CV_DATE_POSITIONS,
  CV_FONTS,
  CV_LAYOUTS,
  CV_MARGINS,
  CV_SECTION_KINDS,
  CV_SPACINGS,
  DATE_EVENT_KINDS,
  DEGREE_LEVELS,
  EXPENSE_STATUSES,
  FIELD_TYPES,
  FUNDING_MODELS,
  LETTER_STATUSES,
  PAPER_SIZES,
  POLICY_VALUES,
  PROGRAM_TYPES,
  REPLY_STATUSES,
  STAGES,
  TUITION_PERIODS,
  type FieldType,
} from '../enums.ts'

export const Id = z.uuid()
export const IsoDate = z.iso.date()
export const WallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm (24-hour)')
export const HttpUrl = z.url({ protocol: /^https?$/, message: 'Use an http(s) link' })
export const Currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. USD')

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz.includes('/') || tz === 'UTC'
  } catch {
    return false
  }
}
export const Timezone = z.string().refine(isValidTimezone, 'Use an IANA time zone, e.g. Asia/Dhaka')

const text = (max: number) => z.string().trim().max(max)
const optText = (max = 500) => text(max).nullish()

/** Field keys: lower-case slug, starts with a letter. */
export const FieldKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,49}$/, 'Lower-case letters, digits and _ only, starting with a letter')

/** 'global' or 'program:<uuid>' (a one-off field). */
export const FieldScope = z.union([
  z.literal('global'),
  z.string().regex(/^program:[0-9a-f-]{36}$/, 'Scope is global or program:<id>'),
])

const programFields = {
  university: text(200).min(1, 'University is required'),
  department: optText(200),
  programName: text(300).min(1, 'Program name is required'),
  country: optText(100),
  city: optText(100),
  degree: optText(60),
  programType: z.enum(PROGRAM_TYPES),
  degreeLevel: z.enum(DEGREE_LEVELS),
  intake: optText(60),
  intakeStart: IsoDate.nullish(),
  languageOfInstruction: optText(60),
  durationMonths: z.int().min(0).max(240).nullish(),
  programUrl: HttpUrl.nullish(),
  portalUrl: HttpUrl.nullish(),
  portalUsername: optText(200),
  tuitionAmount: z.number().nonnegative().nullish(),
  tuitionCurrency: Currency.nullish(),
  tuitionPeriod: z.enum(TUITION_PERIODS).nullish(),
  fundingModel: z.enum(FUNDING_MODELS),
  fundingNotes: optText(5000),
  priority: z.int().min(1).max(5),
  tags: z.array(text(50).min(1)).max(50),
  notes: optText(100_000),
  stage: z.enum(STAGES),
}

export const ProgramCreate = z.strictObject({
  ...programFields,
  programType: programFields.programType.optional(),
  degreeLevel: programFields.degreeLevel.optional(),
  fundingModel: programFields.fundingModel.optional(),
  priority: programFields.priority.optional(),
  tags: programFields.tags.optional(),
  stage: programFields.stage.optional(),
})
export type ProgramCreate = z.infer<typeof ProgramCreate>

export const ProgramPatch = z.strictObject(programFields).partial()
export type ProgramPatch = z.infer<typeof ProgramPatch>

export const ProgramUpdate = z.strictObject({ id: Id, patch: ProgramPatch })

export const RankingInput = z.strictObject({
  programId: Id,
  system: text(50).min(1, 'Ranking system is required'),
  year: z.int().min(1900).max(2200).nullish(),
  rankText: text(30).min(1, 'Rank is required'),
})
export type RankingInput = z.infer<typeof RankingInput>
export const RankingUpdate = z.strictObject({
  id: Id,
  patch: RankingInput.omit({ programId: true }).partial(),
})

export const FIELD_FILTER_OPS = ['eq', 'neq', 'contains', 'empty', 'not_empty', 'gt', 'lt'] as const
export const FieldFilter = z.strictObject({
  key: FieldKey,
  op: z.enum(FIELD_FILTER_OPS),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
})
export type FieldFilter = z.infer<typeof FieldFilter>

export const ProgramFilter = z.strictObject({
  text: z.string().trim().max(200).optional(),
  stage: z.array(z.enum(STAGES)).optional(),
  degreeLevel: z.array(z.enum(DEGREE_LEVELS)).optional(),
  programType: z.array(z.enum(PROGRAM_TYPES)).optional(),
  country: z.array(z.string()).optional(),
  fields: z.array(FieldFilter).max(20).optional(),
})
export type ProgramFilter = z.infer<typeof ProgramFilter>

export const SavedViewInput = z.strictObject({
  name: text(80).min(1, 'Name the view'),
  filter: ProgramFilter.default({}),
  columns: z.array(z.string().max(80)).max(100).default([]),
  sort: z
    .array(z.strictObject({ id: z.string().max(80), desc: z.boolean() }))
    .max(5)
    .default([]),
})
export type SavedViewInput = z.input<typeof SavedViewInput>
export const SavedViewUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject({
    name: text(80).min(1).optional(),
    filter: ProgramFilter.optional(),
    columns: z.array(z.string().max(80)).max(100).optional(),
    sort: z
      .array(z.strictObject({ id: z.string().max(80), desc: z.boolean() }))
      .max(5)
      .optional(),
    sortOrder: z.int().optional(),
  }),
})

export const SelectOption = z.strictObject({
  value: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\s:]+$/, 'Option values cannot contain spaces or ":"'),
  label: text(100).min(1),
})

export const AppliesTo = z.strictObject({
  degreeLevel: z.array(z.enum(DEGREE_LEVELS)).optional(),
  country: z.array(z.string().trim().min(1)).optional(),
})

/** Field types whose value can be shown as a key:value tag. */
export const TAGGABLE_TYPES: readonly FieldType[] = [
  'select',
  'multi_select',
  'policy',
  'boolean',
  'text',
  'number',
  'count',
]

const fieldDefinitionFields = {
  key: FieldKey,
  label: text(100).min(1, 'Label is required'),
  group: text(60).min(1).default('Other'),
  helpText: optText(1000),
  type: z.enum(FIELD_TYPES),
  options: z.array(SelectOption).max(100).nullish(),
  appliesTo: AppliesTo.default({}),
  showInTable: z.boolean().default(false),
  showAsTag: z.boolean().default(false),
  sortOrder: z.int().default(0),
  scope: FieldScope.default('global'),
}

function checkDefinition(
  d: { type: FieldType; options?: { value: string }[] | null; showAsTag?: boolean },
  ctx: z.RefinementCtx,
) {
  const needsOptions = d.type === 'select' || d.type === 'multi_select'
  if (needsOptions && !(d.options && d.options.length > 0)) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least one option' })
  }
  if (!needsOptions && d.options && d.options.length > 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'Only select fields have options',
    })
  }
  if (d.options) {
    const seen = new Set<string>()
    for (const o of d.options) {
      if (seen.has(o.value)) {
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: `Duplicate option "${o.value}"`,
        })
      }
      seen.add(o.value)
    }
  }
  if (d.showAsTag && !TAGGABLE_TYPES.includes(d.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['showAsTag'],
      message: 'This field type cannot be shown as a tag',
    })
  }
}

export const FieldDefinitionInput = z
  .strictObject(fieldDefinitionFields)
  .superRefine(checkDefinition)
export type FieldDefinitionInput = z.input<typeof FieldDefinitionInput>

/** Key and type are fixed once a field exists. */
export const FieldDefinitionUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject({
    label: fieldDefinitionFields.label.optional(),
    group: text(60).min(1).optional(),
    helpText: fieldDefinitionFields.helpText,
    options: fieldDefinitionFields.options,
    appliesTo: AppliesTo.optional(),
    showInTable: z.boolean().optional(),
    showAsTag: z.boolean().optional(),
    sortOrder: z.int().optional(),
  }),
})

export const TestRequirementValue = z.strictObject({
  test: text(40).min(1, 'Name the test, e.g. IELTS'),
  overall: z.number().min(0).nullish(),
  min_band: z.number().min(0).nullish(),
  bands: z.record(z.string().trim().min(1).max(20), z.number().min(0)).nullish(),
  note: optText(300),
})
export type TestRequirementValue = z.infer<typeof TestRequirementValue>

export const MoneyValue = z.strictObject({ amount: z.number().nonnegative(), currency: Currency })
export type MoneyValue = z.infer<typeof MoneyValue>

export const DocumentValue = z.strictObject({
  requirement: z.enum(POLICY_VALUES),
  details: optText(300),
})
export type DocumentValue = z.infer<typeof DocumentValue>

export const SetFieldValue = z.strictObject({
  programId: Id,
  fieldId: Id,
  /** null = the field is attached to the program but has no value yet. */
  value: z.unknown(),
  sourceUrl: HttpUrl.nullish(),
  unverified: z.boolean().optional(),
  checkedAt: IsoDate.nullish(),
  isEstimated: z.boolean().optional(),
  note: optText(1000),
})
export type SetFieldValue = z.infer<typeof SetFieldValue>

export const AttachField = z.strictObject({ programId: Id, fieldId: Id })

export const TemplateItems = z.strictObject({
  fields: z
    .array(z.strictObject({ key: FieldKey, defaultValue: z.unknown().optional() }))
    .max(200)
    .refine((f) => new Set(f.map((x) => x.key)).size === f.length, 'A field appears twice'),
  checklist: z
    .array(z.strictObject({ title: text(200).min(1), link: HttpUrl.nullish() }))
    .max(200)
    .default([]),
  dates: z
    .array(
      z.strictObject({
        kind: z.enum(DATE_EVENT_KINDS),
        label: optText(100),
        month: z.int().min(1).max(12),
        day: z.int().min(1).max(31),
        time: WallTime.nullish(),
        timezone: Timezone,
      }),
    )
    .max(50)
    .default([]),
})
export type TemplateItemsInput = z.input<typeof TemplateItems>

export const TemplateInput = z.strictObject({
  name: text(100).min(1, 'Name the template'),
  description: optText(1000),
  tags: z.array(text(50).min(1)).max(20).default([]),
  items: TemplateItems,
})
export type TemplateInput = z.input<typeof TemplateInput>

export const TemplateUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject({
    name: text(100).min(1).optional(),
    description: optText(1000),
    tags: z.array(text(50).min(1)).max(20).optional(),
    items: TemplateItems.optional(),
  }),
})

export const SaveTemplateFromProgram = z.strictObject({
  programId: Id,
  name: text(100).min(1, 'Name the template'),
  description: optText(1000),
  includeValues: z.boolean().default(true),
  includeChecklist: z.boolean().default(true),
  includeDates: z.boolean().default(false),
})

const Decision = z.enum(['keep', 'replace'])
export type Decision = z.infer<typeof Decision>

export const ApplyTemplates = z.strictObject({
  programId: Id,
  templateIds: z.array(Id).min(1).max(10),
  /** For fields the program already has a different value for: keep (default) or replace. */
  decisions: z.record(FieldKey, Decision).default({}),
})

export const PushTemplate = z.strictObject({
  templateId: Id,
  programIds: z.array(Id).min(1),
  decisions: z.record(Id, z.record(FieldKey, Decision)).default({}),
})

export const TEMPLATE_FILE_FORMAT = 'uni-logbook-template'

export const TemplateFile = z.object({
  format: z.literal(TEMPLATE_FILE_FORMAT),
  formatVersion: z.literal(1),
  template: z.object({
    name: text(100).min(1),
    description: optText(1000),
    tags: z.array(z.string()).default([]),
    version: z.int().min(1).default(1),
    items: TemplateItems,
  }),
  fields: z.array(
    z.object({
      key: FieldKey,
      label: text(100).min(1),
      group: text(60).min(1).default('Other'),
      helpText: optText(1000),
      type: z.enum(FIELD_TYPES),
      options: z.array(SelectOption).nullish(),
      appliesTo: AppliesTo.default({}),
      showInTable: z.boolean().default(false),
      showAsTag: z.boolean().default(false),
    }),
  ),
})
export type TemplateFile = z.infer<typeof TemplateFile>

const RemindDaysBefore = z
  .array(z.int().min(0, 'Use 0 or more days').max(365, 'At most 365 days'))
  .max(10, 'At most 10 reminders')

const dateEventFields = {
  kind: z.enum(DATE_EVENT_KINDS),
  label: optText(100),
  date: IsoDate,
  /** Wall time in `timezone`; deadlines without one use 23:59. */
  time: WallTime.nullish(),
  timezone: Timezone,
  /** Last day of a window (e.g. applications open Sep 1 – Dec 15). */
  endDate: IsoDate.nullish(),
  isEstimated: z.boolean(),
  sourceUrl: HttpUrl.nullish(),
  /** Marked "not verified" by hand; off by default. */
  unverified: z.boolean(),
  note: optText(5000),
  remindDaysBefore: RemindDaysBefore,
}

function endNotBeforeStart(e: { date?: string; endDate?: string | null }, ctx: z.RefinementCtx) {
  if (e.date && e.endDate && e.endDate < e.date) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The end date is before the start' })
  }
}

export const DateEventCreate = z
  .strictObject({
    ...dateEventFields,
    programId: Id,
    isEstimated: dateEventFields.isEstimated.optional(),
    unverified: dateEventFields.unverified.optional(),
    remindDaysBefore: RemindDaysBefore.optional(),
  })
  .superRefine(endNotBeforeStart)
export type DateEventCreate = z.input<typeof DateEventCreate>

export const DateEventPatch = z.strictObject(dateEventFields).partial()
export type DateEventPatch = z.input<typeof DateEventPatch>
export const DateEventUpdate = z.strictObject({ id: Id, patch: DateEventPatch })

/** Drag in the calendar: move the start, the end (window close) or the whole span. */
export const RescheduleDateEvent = z.strictObject({
  id: Id,
  edge: z.enum(['start', 'end', 'span']),
  days: z.int().min(-3650).max(3650),
  /** Only for timed starts (week view). */
  minutes: z.int().min(-1440).max(1440).default(0),
})
export type RescheduleDateEvent = z.input<typeof RescheduleDateEvent>

export const CalendarExport = z.strictObject({
  eventIds: z.array(Id).max(10_000),
  /** Application windows as one span instead of "opens" and "closes" markers. */
  spans: z.boolean().default(false),
})

export const DashboardInput = z.strictObject({ tagField: FieldKey.nullish() })

/** Daily digest: what needs attention today and in the next `days` days. */
export const DigestInput = z.strictObject({ days: z.int().min(1).max(30).optional() })
export const DEFAULT_DIGEST_DAYS = 7

export const ChecklistStatusSchema = z.enum(CHECKLIST_STATUSES)

export const ChecklistItemCreate = z.strictObject({
  programId: Id,
  title: text(200).min(1, 'Name the item'),
  status: ChecklistStatusSchema.optional(),
  dueDate: IsoDate.nullish(),
  link: HttpUrl.nullish(),
})
export type ChecklistItemCreate = z.input<typeof ChecklistItemCreate>

/** Items made from a document requirement keep the requirement's title. */
export const ChecklistItemUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject({
    title: text(200).min(1, 'Name the item').optional(),
    status: ChecklistStatusSchema.optional(),
    dueDate: IsoDate.nullish(),
    link: HttpUrl.nullish(),
    sortOrder: z.int().optional(),
  }),
})

const contactFields = {
  name: text(200).min(1, 'Name is required'),
  email: optText(200),
  role: optText(200),
  profileUrl: HttpUrl.nullish(),
  labName: optText(200),
  labUrl: HttpUrl.nullish(),
  researchFit: optText(5000),
}

export const ContactInput = z.strictObject({
  ...contactFields,
  programIds: z.array(Id).max(50).optional(),
})
export type ContactInput = z.input<typeof ContactInput>
export const ContactUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(contactFields).partial(),
})
export const ContactLink = z.strictObject({ programId: Id, contactId: Id })

const outreachFields = {
  contactId: Id,
  programId: Id.nullish(),
  sentAt: IsoDate,
  subject: optText(300),
  summary: optText(5000),
  replyStatus: z.enum(REPLY_STATUSES),
  repliedAt: IsoDate.nullish(),
  /** Defaults to sent date + the follow-up-days setting. */
  followUpDue: IsoDate.nullish(),
  nextStep: optText(500),
  /** Message-ID header of the sent email; the same email is not logged twice. */
  messageId: optText(1000),
  /** Message-ID header of the reply. */
  replyMessageId: optText(1000),
}

export const OutreachLog = z.strictObject({
  ...outreachFields,
  replyStatus: outreachFields.replyStatus.optional(),
})
export type OutreachLog = z.input<typeof OutreachLog>
export const OutreachUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(outreachFields).partial(),
})
export type OutreachUpdate = z.input<typeof OutreachUpdate>
const EmailAddress = z.strictObject({
  name: z.string().trim().max(200).nullish(),
  address: z.string().trim().toLowerCase().max(320),
})
export type EmailAddress = z.infer<typeof EmailAddress>

/** The parts of an email the outreach log uses, from a saved .eml/.msg or an MCP client. */
export const ParsedEmail = z.strictObject({
  messageId: z.string().trim().max(1000).nullish(),
  inReplyTo: z.string().trim().max(1000).nullish(),
  references: z.array(z.string().trim().max(1000)).max(500).default([]),
  from: EmailAddress.nullish(),
  to: z.array(EmailAddress).max(500).default([]),
  cc: z.array(EmailAddress).max(500).default([]),
  /** When it was sent, an ISO instant. Missing means today. */
  date: z.iso.datetime({ offset: true }).nullish(),
  subject: z.string().trim().max(1000).nullish(),
  text: z.string().max(500_000).nullish(),
})
export type ParsedEmail = z.infer<typeof ParsedEmail>

/** Whether the user sent or received the email, when the caller knows. */
export const EMAIL_DIRECTIONS = ['sent', 'received'] as const

/** Logs a sent email from a draft the user confirmed. */
export const EmailLog = z.strictObject({
  outreach: OutreachLog,
  /** The user's own From address, remembered so later emails are recognised as sent. */
  myAddress: z.string().trim().toLowerCase().max(320).nullish(),
  /** Saved on the contact when it has no email address yet. */
  contactEmail: z.string().trim().toLowerCase().max(200).nullish(),
})
export type EmailLog = z.input<typeof EmailLog>

export const OutreachFilter = z.strictObject({
  replyStatus: z.array(z.enum(REPLY_STATUSES)).optional(),
  programId: Id.optional(),
  contactId: Id.optional(),
})

const recommenderFields = {
  name: text(200).min(1, 'Name is required'),
  email: optText(200),
  relation: optText(200),
}
export const RecommenderInput = z.strictObject(recommenderFields)
export const RecommenderUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(recommenderFields).partial(),
})

export const LetterRequestCreate = z.strictObject({
  recommenderId: Id,
  programId: Id,
  requestedAt: IsoDate.nullish(),
  status: z.enum(LETTER_STATUSES).optional(),
  /** When to remind the recommender; creates a reminder date. */
  reminderDue: IsoDate.nullish(),
})
export type LetterRequestCreate = z.input<typeof LetterRequestCreate>
export const LetterRequestUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject({
    requestedAt: IsoDate.nullish(),
    status: z.enum(LETTER_STATUSES).optional(),
    reminderDue: IsoDate.nullish(),
  }),
})

const Amount = z.number().nonnegative().max(1_000_000_000)
const Category = text(60).min(1, 'Pick a category')

const expenseFields = {
  programId: Id.nullish(),
  category: Category,
  label: text(200).min(1, 'Say what the expense is'),
  amount: Amount,
  currency: Currency,
  status: z.enum(EXPENSE_STATUSES),
  /** When a planned expense has to be paid; creates a "Payment due" date. */
  dueDate: IsoDate.nullish(),
  /** Defaults to today when an expense is marked paid. */
  paidOn: IsoDate.nullish(),
  url: HttpUrl.nullish(),
  note: optText(2000),
}
export const ExpenseCreate = z.strictObject({
  ...expenseFields,
  status: expenseFields.status.optional(),
})
export type ExpenseCreate = z.input<typeof ExpenseCreate>
export const ExpenseUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(expenseFields).partial(),
})
export type ExpenseUpdate = z.input<typeof ExpenseUpdate>
export const ExpenseFilter = z.strictObject({
  programId: Id.optional(),
  status: z.enum(EXPENSE_STATUSES).optional(),
})
export type ExpenseFilter = z.input<typeof ExpenseFilter>
export const MarkExpensePaid = z.strictObject({ id: Id, paidOn: IsoDate.optional() })

/** `rate` home-currency units for one unit of `currency`, typed in by me or fetched on request. */
export const ExchangeRate = z.strictObject({
  currency: Currency,
  rate: z.number().positive(),
  asOf: IsoDate,
  /** Where the rate came from; missing on rates saved before rates could be fetched (typed). */
  source: z.enum(['manual', 'online']).optional(),
})
export type ExchangeRate = z.infer<typeof ExchangeRate>
export const SpendingSettings = z.strictObject({
  homeCurrency: Currency.nullable(),
  rates: z.array(ExchangeRate).max(200),
  budget: Amount.nullable(),
  categories: z.array(Category).max(100),
})
export type SpendingSettings = z.infer<typeof SpendingSettings>
export const SpendingSettingsUpdate = z
  .strictObject({
    ...SpendingSettings.shape,
    /** Category renames; matching expenses are renamed too. */
    renames: z.array(z.strictObject({ from: Category, to: Category })).max(100),
  })
  .partial()
export type SpendingSettingsUpdate = z.input<typeof SpendingSettingsUpdate>
export const SpendingSummaryInput = z.strictObject({ programId: Id.optional() })
/** Currencies to fetch rates for, against my home currency. */
export const FetchRatesInput = z.strictObject({
  homeCurrency: Currency,
  currencies: z.array(Currency).min(1, 'Add a currency first').max(200),
})
export type FetchRatesInput = z.input<typeof FetchRatesInput>
export const ConvertInput = z.strictObject({
  amount: Amount,
  from: Currency,
  /** Defaults to the home currency. */
  to: Currency.optional(),
})

const Markdown = (max = 20_000) => z.string().max(max)

export const CvLink = z.strictObject({
  label: optText(60),
  url: HttpUrl,
})
export const CvHeader = z.strictObject({
  fullName: optText(120),
  headline: optText(200),
  email: optText(200),
  phone: optText(60),
  location: optText(200),
  links: z.array(CvLink).max(10).optional(),
})
export type CvHeader = z.infer<typeof CvHeader>

/**
 * Where a variant overrides its master's text: `summary`,
 * `section:<id>.title`, `section:<id>.body`, `entry:<id>.title`,
 * `entry:<id>.description`.
 */
export const CvTextPath = z
  .string()
  .regex(
    /^(summary|(section:[0-9a-f-]{36}\.(title|body))|(entry:[0-9a-f-]{36}\.(title|description)))$/,
    'Use summary, section:<id>.title|body or entry:<id>.title|description',
  )

/** A variant's text for one path, with a hash of the master text it replaced. */
export const CvOverride = z.strictObject({
  value: Markdown(),
  /** Hash of the master's text when the override was made; differs → master changed since. */
  baseHash: z.string().max(40),
})

export const CvOverlay = z.strictObject({
  /** Section ids in the variant's order; sections not listed follow in master order. */
  sectionOrder: z.array(Id).max(100).optional(),
  hidden: z
    .strictObject({
      sections: z.array(Id).max(100),
      entries: z.array(Id).max(1000),
    })
    .default({ sections: [], entries: [] }),
  /** Entry ids by section id, in the variant's order. */
  entryOrder: z.record(Id, z.array(Id).max(500)).optional(),
  text: z.record(CvTextPath, CvOverride).default({}),
})
export type CvOverlay = z.infer<typeof CvOverlay>

/**
 * A CV's choices on top of its design's defaults; a missing or null key means
 * the design's default. Only enums, a number and a #rrggbb colour, so nothing
 * free-form reaches the CSS.
 */
export const CvTheme = z.strictObject({
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour')
    .nullish(),
  font: z.enum(CV_FONTS).nullish(),
  /** Base font size in pt. */
  size: z.number().min(8).max(13).multipleOf(0.5).nullish(),
  spacing: z.enum(CV_SPACINGS).nullish(),
  margins: z.enum(CV_MARGINS).nullish(),
  dates: z.enum(CV_DATE_POSITIONS).nullish(),
})
export type CvTheme = z.infer<typeof CvTheme>

const cvFields = {
  name: text(120).min(1, 'Name the CV'),
  layout: z.enum(CV_LAYOUTS),
  paper: z.enum(PAPER_SIZES),
  theme: CvTheme,
  header: CvHeader,
  summary: Markdown(5000).nullish(),
}
export const CvCreate = z.strictObject({
  ...cvFields,
  layout: cvFields.layout.optional(),
  paper: cvFields.paper.optional(),
  theme: cvFields.theme.optional(),
  header: cvFields.header.optional(),
  /** Start with neutral Education, Experience and Skills sections. */
  starter: z.boolean().optional(),
})
export type CvCreate = z.input<typeof CvCreate>
export const CvUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(cvFields).partial(),
})
export type CvUpdate = z.input<typeof CvUpdate>
export const CvVariantCreate = z.strictObject({
  baseId: Id,
  programId: Id,
  name: text(120).min(1).optional(),
})
export const CvDuplicate = z.strictObject({ id: Id, name: text(120).min(1).optional() })

const cvSectionFields = {
  title: text(120).min(1, 'Name the section'),
  kind: z.enum(CV_SECTION_KINDS),
  body: Markdown().nullish(),
  /** In the Sidebar design, print in the side column. */
  side: z.boolean(),
  /** Number the entries (e.g. a publication list). */
  numbered: z.boolean(),
}
export const CvSectionCreate = z.strictObject({
  cvId: Id,
  ...cvSectionFields,
  kind: cvSectionFields.kind.optional(),
  side: cvSectionFields.side.optional(),
  numbered: cvSectionFields.numbered.optional(),
})
export type CvSectionCreate = z.input<typeof CvSectionCreate>
export const CvSectionUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(cvSectionFields).partial(),
})
export const ReorderCvSections = z.strictObject({ cvId: Id, ids: z.array(Id).max(100) })

const cvEntryFields = {
  title: text(300).min(1, 'Give the entry a title'),
  org: optText(300),
  location: optText(200),
  start: optText(40),
  end: optText(40),
  url: HttpUrl.nullish(),
  description: Markdown().nullish(),
  tags: z.array(text(40).min(1)).max(30),
}
export const CvEntryCreate = z.strictObject({
  sectionId: Id,
  ...cvEntryFields,
  tags: cvEntryFields.tags.optional(),
})
export type CvEntryCreate = z.input<typeof CvEntryCreate>
export const CvEntryUpdate = z.strictObject({
  id: Id,
  patch: z.strictObject(cvEntryFields).partial(),
})
export type CvEntryUpdate = z.input<typeof CvEntryUpdate>
export const ReorderCvEntries = z.strictObject({ sectionId: Id, ids: z.array(Id).max(500) })

/** Changes to a variant's overlay; everything optional, applied in this order. */
export const TailorCv = z.strictObject({
  id: Id,
  /** Drop every choice and override first. */
  reset: z.boolean().optional(),
  hide: z
    .strictObject({
      sections: z.array(Id).max(100).optional(),
      entries: z.array(Id).max(500).optional(),
    })
    .optional(),
  show: z
    .strictObject({
      sections: z.array(Id).max(100).optional(),
      entries: z.array(Id).max(500).optional(),
    })
    .optional(),
  sectionOrder: z.array(Id).max(100).optional(),
  entryOrder: z.strictObject({ sectionId: Id, ids: z.array(Id).max(500) }).optional(),
  setText: z
    .array(z.strictObject({ path: CvTextPath, value: Markdown() }))
    .max(100)
    .optional(),
  clearText: z.array(CvTextPath).max(100).optional(),
})
export type TailorCv = z.input<typeof TailorCv>

export const CvExportRequest = z.strictObject({
  cvId: Id,
  /** Attach the PDF to this program (defaults to a variant's own program). */
  programId: Id.nullish(),
  checklistItemId: Id.nullish(),
})
export type CvExportRequest = z.input<typeof CvExportRequest>

const fileFields = {
  name: text(255).min(1, 'Name the file'),
  kind: optText(60),
  note: optText(2000),
}
export const FileUpdate = z.strictObject({ id: Id, patch: z.strictObject(fileFields).partial() })
export type FileUpdate = z.input<typeof FileUpdate>
export const FileLinkInput = z.strictObject({
  fileId: Id,
  programId: Id,
  checklistItemId: Id.nullish(),
})
export type FileLinkInput = z.input<typeof FileLinkInput>
export const FileFilter = z.strictObject({
  programId: Id.optional(),
  kind: text(60).optional(),
  q: text(200).optional(),
  /** Only files linked to no program. */
  unlinked: z.boolean().optional(),
})
export type FileFilter = z.input<typeof FileFilter>
/** Add a file from a local path (desktop drag-drop and dialogs; MCP add_file). */
export const AddFilePath = z.strictObject({
  path: z.string().min(1).max(4096),
  name: text(255).min(1).optional(),
  kind: optText(60),
  note: optText(2000),
  programId: Id.nullish(),
  checklistItemId: Id.nullish(),
})
export type AddFilePath = z.input<typeof AddFilePath>

export const TrashRef = z.strictObject({ entity: z.string().regex(/^[a-z_]{1,40}$/), id: Id })
export type TrashRef = z.infer<typeof TrashRef>
export const TRASH_DAYS_SETTING = 'trash_days'
export const TrashDays = z.int().min(1).max(365)

const Score = z.number().min(0).max(10_000)
export const TestScoreInput = z.strictObject({
  test: text(40).min(1, 'Name the test, e.g. IELTS'),
  overall: Score.nullish(),
  /** Band or section scores by name, e.g. { Writing: 6 }. */
  bands: z.record(z.string().trim().min(1).max(20), Score).nullish(),
  takenOn: IsoDate.nullish(),
  expiresOn: IsoDate.nullish(),
})
export type TestScoreInput = z.infer<typeof TestScoreInput>

export const GpaInput = z.strictObject({
  value: z.number().min(0),
  scale: z.number().positive(),
  institution: optText(200),
  note: optText(300),
})
export const DegreeHeldInput = z.strictObject({
  degree: text(100).min(1, 'Name the degree'),
  institution: optText(200),
  year: z.int().min(1900).max(2200).nullish(),
  field: optText(200),
})

export const ProfileUpdate = z.strictObject({
  homeTimezone: Timezone.optional(),
  testScores: z.array(TestScoreInput).max(30).optional(),
  gpas: z.array(GpaInput).max(10).optional(),
  degreesHeld: z.array(DegreeHeldInput).max(10).optional(),
})
export type ProfileUpdate = z.input<typeof ProfileUpdate>

/** Built-in program targets a column can map to. */
export const PROGRAM_IMPORT_FIELDS = [
  'university',
  'department',
  /** "University — Department" in one cell, split on " — ". */
  'university_department',
  'programName',
  'country',
  'city',
  'degree',
  'degreeLevel',
  'programType',
  'intake',
  'languageOfInstruction',
  'programUrl',
  'portalUrl',
  /** Leading keyword → funding_model, full text → funding_notes. */
  'funding',
  'fundingModel',
  'fundingNotes',
  'priority',
  'stage',
  'notes',
  'tags',
] as const
export type ProgramImportField = (typeof PROGRAM_IMPORT_FIELDS)[number]

/** Contact targets: one contact per row, linked to the program. */
export const CONTACT_IMPORT_FIELDS = ['name', 'lab', 'research_fit', 'email', 'role'] as const
export type ContactImportField = (typeof CONTACT_IMPORT_FIELDS)[number]

export const NewFieldSpec = z.strictObject({
  label: text(100).min(1, 'Label is required'),
  type: z.enum(FIELD_TYPES),
  group: text(60).min(1).default('Other'),
  showAsTag: z.boolean().default(false),
  showInTable: z.boolean().default(false),
})
export type NewFieldSpec = z.input<typeof NewFieldSpec>

export const ColumnTarget = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ignore') }),
  z.strictObject({ kind: z.literal('program'), field: z.enum(PROGRAM_IMPORT_FIELDS) }),
  z.strictObject({
    kind: z.literal('ranking'),
    system: text(50).min(1, 'Name the ranking system'),
    year: z.int().min(1900).max(2200).nullish(),
  }),
  z.strictObject({ kind: z.literal('contact'), field: z.enum(CONTACT_IMPORT_FIELDS) }),
  z.strictObject({
    kind: z.literal('date'),
    eventKind: z.enum(DATE_EVENT_KINDS),
    label: optText(100),
    /** Fixed zone for the whole column; null = guess from the row's location. */
    timezone: Timezone.nullish(),
  }),
  /** Text added to the note of the row's event of this kind (or to the program notes). */
  z.strictObject({ kind: z.literal('date_note'), eventKind: z.enum(DATE_EVENT_KINDS) }),
  z.strictObject({
    kind: z.literal('field'),
    key: FieldKey,
    /** Create the field on import when no field has this key. */
    create: NewFieldSpec.nullish(),
    /** The column holds my own judgement (e.g. a tier), so values are never marked not verified. */
    ownValue: z.boolean().optional(),
  }),
])
export type ColumnTarget = z.infer<typeof ColumnTarget>

export const ImportMapping = z.strictObject({
  /** Source column header → target. Headers not listed are ignored. */
  columns: z.record(z.string().max(300), ColumnTarget),
  /** Zone for dates whose location gives no guess. null = home time zone. */
  fallbackTimezone: Timezone.nullish(),
})
export type ImportMapping = z.infer<typeof ImportMapping>

export const ImportPreset = z.strictObject({
  name: text(80).min(1, 'Name the preset'),
  mapping: ImportMapping,
})
export type ImportPreset = z.infer<typeof ImportPreset>

export const ImportOptions = z.strictObject({
  /** Skip rows whose university, department and program name match a live program. */
  skipDuplicates: z.boolean().default(true),
})

export const EXPORT_FORMATS = ['xlsx', 'csv'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export const ProgramsExport = z.strictObject({
  format: z.enum(EXPORT_FORMATS),
  /** Export a saved view (its filter, columns and sort)… */
  viewId: Id.optional(),
  /** …or the Programs table as it is on screen. */
  filter: ProgramFilter.optional(),
  columns: z.array(z.string().max(80)).max(200).optional(),
  sort: z
    .array(z.strictObject({ id: z.string().max(80), desc: z.boolean() }))
    .max(5)
    .optional(),
  /** Export every built-in column and every global custom field instead of the visible ones. */
  allColumns: z.boolean().default(false),
})
export type ProgramsExport = z.input<typeof ProgramsExport>
