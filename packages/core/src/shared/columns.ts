// Column ids of the Programs table and its exports. Built-ins by name,
// custom fields as 'field:<key>'. Web-safe.

export const PROGRAM_COLUMNS = [
  { id: 'university', label: 'University' },
  { id: 'department', label: 'Department' },
  { id: 'programName', label: 'Program' },
  { id: 'country', label: 'Country' },
  { id: 'city', label: 'City' },
  { id: 'degree', label: 'Degree' },
  { id: 'degreeLevel', label: 'Level' },
  { id: 'programType', label: 'Type' },
  { id: 'stage', label: 'Stage' },
  { id: 'intake', label: 'Intake' },
  { id: 'funding', label: 'Funding' },
  { id: 'fundingNotes', label: 'Funding notes' },
  { id: 'priority', label: 'Priority' },
  { id: 'ranking', label: 'Ranking' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'programUrl', label: 'Program link' },
  { id: 'portalUrl', label: 'Portal' },
  { id: 'tags', label: 'Tags' },
  { id: 'checks', label: 'Checks' },
  { id: 'notes', label: 'Notes' },
] as const

export type ProgramColumnId = (typeof PROGRAM_COLUMNS)[number]['id']

export const DEFAULT_PROGRAM_COLUMNS: ProgramColumnId[] = [
  'university',
  'programName',
  'country',
  'degreeLevel',
  'stage',
  'ranking',
  'tags',
]

/** Default visible columns: the built-in set, fields marked show_in_table, then checks. */
export function defaultProgramColumns(
  fields: { key: string; showInTable: boolean; scope: string }[],
): string[] {
  return [
    ...DEFAULT_PROGRAM_COLUMNS,
    ...fields.filter((f) => f.showInTable && f.scope === 'global').map((f) => `field:${f.key}`),
    'checks',
  ]
}
