import type {
  DateEventKind,
  DegreeLevel,
  FundingModel,
  ProgramType,
  Stage,
  TuitionPeriod,
} from '@uni/core/shared'

export const STAGE_LABELS: Record<Stage, string> = {
  researching: 'Researching',
  contacting: 'Contacting',
  preparing: 'Preparing',
  submitted: 'Submitted',
  interview: 'Interview',
  offer: 'Offer',
  accepted: 'Accepted',
  rejected: 'Rejected',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
}

export const LEVEL_LABELS: Record<DegreeLevel, string> = {
  bachelors: 'Bachelor’s',
  masters: 'Master’s',
  doctoral: 'Doctoral',
  postdoctoral: 'Postdoctoral',
  diploma_certificate: 'Diploma / certificate',
  none: 'None',
  other: 'Other',
}

export const TYPE_LABELS: Record<ProgramType, string> = {
  degree: 'Degree',
  exchange: 'Exchange',
  short_course: 'Short course',
  postdoc: 'Postdoc',
  fellowship: 'Fellowship',
  scholarship: 'Scholarship',
  other: 'Other',
}

export const FUNDING_LABELS: Record<FundingModel, string> = {
  central: 'Central',
  professor_grant: 'Professor grant',
  mixed: 'Mixed',
  scholarship: 'Scholarship',
  self_funded: 'Self-funded',
  unknown: 'Unknown',
}

export const PERIOD_LABELS: Record<TuitionPeriod, string> = {
  year: 'per year',
  semester: 'per semester',
  month: 'per month',
  total: 'total',
  other: 'other',
}

export const DATE_KIND_LABELS: Record<DateEventKind, string> = {
  application_opens: 'Application opens',
  priority_deadline: 'Priority deadline',
  funding_deadline: 'Funding deadline',
  final_deadline: 'Final deadline',
  scholarship_deadline: 'Scholarship deadline',
  lor_deadline: 'Letter deadline',
  document_deadline: 'Document deadline',
  interview: 'Interview',
  test_date: 'Test date',
  decision_expected: 'Decision expected',
  offer_response: 'Offer response',
  follow_up: 'Follow-up',
  custom: 'Custom',
}

export const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
