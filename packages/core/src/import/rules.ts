// Pure rules for turning spreadsheet text into tracker values, and the
// suggested column mapping. Web-safe: the renderer uses suggestMapping to
// pre-fill the mapping sheet; core/import/plan.ts applies the rest.
import {
  DEGREE_LEVELS,
  FUNDING_MODELS,
  POLICY_VALUES,
  PROGRAM_TYPES,
  STAGES,
  type DegreeLevel,
  type FundingModel,
  type PolicyValue,
  type ProgramType,
  type Stage,
} from '../enums.ts'
import type { ColumnTarget, ImportMapping } from '../shared/schemas.ts'

const lower = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

// ── University & department ────────────────────────────────────────────────

/**
 * "Northbridge University — Computer Science" → university + department.
 * Splits on the first spaced em dash; a spaced en dash or hyphen is used only
 * when there is no em dash. Unspaced dashes ("Nebraska–Lincoln") never split.
 */
export function splitUniversityDepartment(text: string): {
  university: string
  department: string | null
} {
  for (const sep of [' — ', ' – ', ' - ']) {
    const i = text.indexOf(sep)
    if (i > 0) {
      const university = text.slice(0, i).trim()
      const department = text.slice(i + sep.length).trim()
      if (university) return { university, department: department || null }
    }
  }
  return { university: text.trim(), department: null }
}

// ── Verified markers ───────────────────────────────────────────────────────

/**
 * Whether a cell says its value was checked: "3 (verified)" → true.
 * "confirm", "Not confirmed", "unverified" and plain values → false.
 */
export function isMarkedVerified(text: string): boolean {
  const t = lower(text)
  if (/\b(not|un|un-)\s*verified\b|\bconfirm/.test(t)) return false
  return /\bverified\b/.test(t)
}

/** Whether a cell asks for the value to be checked ("confirm", "Not confirmed", "?"). */
export function asksToConfirm(text: string): boolean {
  return /\bconfirm|\bnot verified\b|\bunverified\b|\?/.test(lower(text))
}

// ── Policies (GRE and the like) ────────────────────────────────────────────

const POLICY_PATTERNS: [RegExp, PolicyValue][] = [
  [/\bnot\s+required\b|\bno\s+longer\s+required\b|\bwaived\b/, 'not_required'],
  [
    /\bnot\s+accepted\b|\bnot\s+considered\b|\bnot\s+reviewed\b|\bdo(?:es)?\s+not\s+accept\b/,
    'not_accepted',
  ],
  [/\bnot\s+confirmed\b|\bunknown\b|\bunclear\b|\bn\/a\b|\btbd\b/, 'unknown'],
  [/\boptional\b|\brecommended\b|\bencouraged\b/, 'optional'],
  [/\brequired\b|\bmandatory\b|\bmust\b/, 'required'],
]

/** "Not required (optional)" → not_required: the earliest phrase in the text wins. */
export function parsePolicy(text: string): PolicyValue | null {
  const t = lower(text)
  if (!t) return null
  if ((POLICY_VALUES as readonly string[]).includes(t.replace(/ /g, '_'))) {
    return t.replace(/ /g, '_') as PolicyValue
  }
  let best: { at: number; value: PolicyValue } | null = null
  for (const [re, value] of POLICY_PATTERNS) {
    const m = re.exec(t)
    if (m && (!best || m.index < best.at)) best = { at: m.index, value }
  }
  return best?.value ?? null
}

// ── Numbers, booleans ──────────────────────────────────────────────────────

/** First whole number in the text: "3 (verified)" → 3, "At least 2" → 2. */
export function parseCount(text: string): number | null {
  const m = /\d+/.exec(text)
  return m ? Number(m[0]) : null
}

export function parseNumber(text: string): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?|-?\.\d+/.exec(text)
  if (!m) return null
  const n = Number(m[0].replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function parseBoolean(text: string): boolean | null {
  const t = lower(text)
  if (/^(yes|y|true|1|✓|✔|x)\b/.test(t)) return true
  if (/^(no|n|false|0|✗|✘|-)\b/.test(t) || t === '—') return false
  return null
}

// ── Funding ────────────────────────────────────────────────────────────────

/**
 * Funding model from the leading keyword of a cell such as
 * "CENTRAL: every PhD student…" or "PROFESSOR GRANT (mostly RA): …".
 * Only the lead (up to the first ":" or sentence) is read.
 */
export function parseFundingModel(text: string): FundingModel | null {
  const lead = lower(text.split(/[:.;\n]/)[0] ?? '')
  if (!lead) return null
  if ((FUNDING_MODELS as readonly string[]).includes(lead.replace(/ /g, '_'))) {
    return lead.replace(/ /g, '_') as FundingModel
  }
  const prof = /\b(professor|prof|pi|supervisor|advisor|faculty|grant|ra)\b/.test(lead)
  const central = /\b(central|department|dept|university|school|college|guaranteed)\b/.test(lead)
  if (/\bmixed\b|\bboth\b/.test(lead) || (prof && central)) return 'mixed'
  if (prof) return 'professor_grant'
  if (central) return 'central'
  if (/\bscholarship|\bfellowship/.test(lead)) return 'scholarship'
  if (/\bself\b|\bself-funded\b|\bprivate\b/.test(lead)) return 'self_funded'
  return null
}

// ── Stage, degree level, program type ──────────────────────────────────────

const STAGE_PATTERNS: [RegExp, Stage][] = [
  [/\bwithdr[ae]w/, 'withdrawn'],
  [/\bdeclined\b|\bturned down\b/, 'declined'],
  [/\breject|\bunsuccessful\b|\bdenied\b/, 'rejected'],
  [/\baccepted\b|\benrolled\b|\bcommitted\b/, 'accepted'],
  [/\boffer\b|\badmitted\b|\badmit\b/, 'offer'],
  [/\binterview/, 'interview'],
  [/\bsubmitted\b|\bapplied\b|\bsent\b/, 'submitted'],
  [/\bpreparing\b|\bin progress\b|\bdraft|\bworking\b|\bwriting\b/, 'preparing'],
  [/\bcontact|\bemailed\b|\boutreach\b|\breached out\b/, 'contacting'],
  [
    /\bnot started\b|\bresearch|\bto do\b|\btodo\b|\bplanning\b|\bshortlist|\bidea\b|\bconsider/,
    'researching',
  ],
]

export function parseStage(text: string): Stage | null {
  const t = lower(text)
  if (!t) return null
  if ((STAGES as readonly string[]).includes(t)) return t as Stage
  for (const [re, stage] of STAGE_PATTERNS) if (re.test(t)) return stage
  return null
}

/** Degree level from common degree names ("PhD", "MSc", "BEng"…). null when unclear. */
export function guessDegreeLevel(text: string): DegreeLevel | null {
  const t = lower(text).replace(/\./g, '')
  if ((DEGREE_LEVELS as readonly string[]).includes(t)) return t as DegreeLevel
  if (/\bpostdoc/.test(t)) return 'postdoctoral'
  if (/\b(phd|dphil|doctor\w*|deng|edd|dba)\b/.test(t)) return 'doctoral'
  if (/\b(master\w*|msc|ms|ma|meng|masc|mres|mphil|mba|mfa|llm|mtech|mpp|mph)\b/.test(t)) {
    return 'masters'
  }
  if (/\b(bachelor\w*|bsc|bs|ba|beng|btech|llb|undergrad\w*)\b/.test(t)) return 'bachelors'
  if (/\b(diploma|certificate)\b/.test(t)) return 'diploma_certificate'
  return null
}

export function parseProgramType(text: string): ProgramType | null {
  const t = lower(text).replace(/[\s-]+/g, '_')
  if ((PROGRAM_TYPES as readonly string[]).includes(t)) return t as ProgramType
  if (/postdoc/.test(t)) return 'postdoc'
  if (/fellowship/.test(t)) return 'fellowship'
  if (/scholarship/.test(t)) return 'scholarship'
  if (/exchange/.test(t)) return 'exchange'
  if (/short|summer_school/.test(t)) return 'short_course'
  return null
}

// ── Select options ─────────────────────────────────────────────────────────

/** Option value for a spreadsheet label: "Reach" → "reach", "Tier 1" → "tier_1". */
export function optionValue(label: string): string {
  const v = label
    .trim()
    .toLowerCase()
    .replace(/[\s:]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60)
  return v || 'option'
}

/** Ranking system and year from a header such as "QS 2027" or "THE World 2026". */
export function rankingFromHeader(header: string): { system: string; year: number | null } | null {
  const m = /^\s*([A-Za-z][A-Za-z .&-]*?)\s*(?:rank(?:ing)?s?)?\s*((?:19|20|21)\d{2})?\s*$/i.exec(
    header,
  )
  if (!m) return null
  const system = m[1]!.trim()
  const known = /^(qs|the|arwu|us ?news|cwur|cwts|leiden|nature index|shanghai)$/i
  if (!known.test(system) && !/rank/i.test(header)) return null
  return {
    system: /^(qs|the|arwu|cwur|cwts)$/i.test(system) ? system.toUpperCase() : system,
    year: m[2] ? Number(m[2]) : null,
  }
}

// ── Suggested mapping ──────────────────────────────────────────────────────

type FieldTarget = Extract<ColumnTarget, { kind: 'field' }>
const field = (key: string, create: NonNullable<FieldTarget['create']>, ownValue?: boolean) =>
  ({ kind: 'field', key, create, ...(ownValue ? { ownValue } : {}) }) as FieldTarget

/**
 * Column rules for the Application_Tracker_2027.xlsx layout (PLAN section 6).
 * Matched by normalised header text, so "Professor / supervisor (hyperlink)"
 * and "Professor / supervisor" both match.
 */
const TRACKER_2027_RULES: [RegExp, (header: string) => ColumnTarget][] = [
  [
    /^tier$/,
    () =>
      field(
        'tier',
        {
          label: 'Tier',
          type: 'select',
          group: 'Other',
          showAsTag: true,
          showInTable: true,
        },
        true,
      ),
  ],
  [
    /^university (&|and|\/) department$/,
    () => ({ kind: 'program', field: 'university_department' }),
  ],
  [
    /^qs( world)?( rank(ing)?s?)? ?\d{4}$/,
    (h) => ({ kind: 'ranking', system: 'QS', year: rankingFromHeader(h)?.year ?? null }),
  ],
  [/^(professor|supervisor|advisor)\b/, () => ({ kind: 'contact', field: 'name' })],
  [/^(topic|research) fit$/, () => ({ kind: 'contact', field: 'research_fit' })],
  [/^lab( name)?$/, () => ({ kind: 'contact', field: 'lab' })],
  [/^funding( route| model)?\b/, () => ({ kind: 'program', field: 'funding' })],
  [
    /^gre$/,
    () =>
      field('gre', {
        label: 'GRE',
        type: 'policy',
        group: 'Tests',
        showAsTag: false,
        showInTable: true,
      }),
  ],
  [
    /^(no\.?|number) of (lors|letters|recommendations)$|^lors?$/,
    () =>
      field('lor_count', {
        label: 'Number of letters',
        type: 'count',
        group: 'Recommendations',
        showAsTag: false,
        showInTable: true,
      }),
  ],
  [/^summer\b.*\bdeadline$/, () => ({ kind: 'date_note', eventKind: 'final_deadline' })],
  [
    /^(fall|autumn)\b.*\bdeadline$/,
    () => ({ kind: 'date', eventKind: 'final_deadline', timezone: null }),
  ],
  [/^deadline notes?$/, () => ({ kind: 'date_note', eventKind: 'final_deadline' })],
]

/** General rules for other spreadsheets. */
const GENERAL_RULES: [RegExp, (header: string) => ColumnTarget][] = [
  [
    /^(university|institution|school|college)( name)?$/,
    () => ({ kind: 'program', field: 'university' }),
  ],
  [/^(department|dept|faculty)$/, () => ({ kind: 'program', field: 'department' })],
  [
    /^(program|programme|course)( name| title)?$/,
    () => ({ kind: 'program', field: 'programName' }),
  ],
  [/^country$/, () => ({ kind: 'program', field: 'country' })],
  [/^city$|^location$/, () => ({ kind: 'program', field: 'city' })],
  [/^degree( type)?$/, () => ({ kind: 'program', field: 'degree' })],
  [/^(degree )?level$/, () => ({ kind: 'program', field: 'degreeLevel' })],
  [/^(program )?type$/, () => ({ kind: 'program', field: 'programType' })],
  [/^intake|^start( term)?$/, () => ({ kind: 'program', field: 'intake' })],
  [/^language/, () => ({ kind: 'program', field: 'languageOfInstruction' })],
  [/^portal/, () => ({ kind: 'program', field: 'portalUrl' })],
  [/^(program )?(url|website|link|web ?page)$/, () => ({ kind: 'program', field: 'programUrl' })],
  [/^priority$/, () => ({ kind: 'program', field: 'priority' })],
  [/^(status|stage)$/, () => ({ kind: 'program', field: 'stage' })],
  [/^notes?$|^comments?$/, () => ({ kind: 'program', field: 'notes' })],
  [/^tags?$/, () => ({ kind: 'program', field: 'tags' })],
  [/^e-?mail$/, () => ({ kind: 'contact', field: 'email' })],
  [/^(contact|professor|supervisor)\b/, () => ({ kind: 'contact', field: 'name' })],
  [
    /\bpriority deadline$/,
    () => ({ kind: 'date', eventKind: 'priority_deadline', timezone: null }),
  ],
  [/\bfunding deadline$/, () => ({ kind: 'date', eventKind: 'funding_deadline', timezone: null })],
  [
    /\bscholarship deadline$/,
    () => ({ kind: 'date', eventKind: 'scholarship_deadline', timezone: null }),
  ],
  [
    /\b(opens?|opening)\b/,
    () => ({ kind: 'date', eventKind: 'application_opens', timezone: null }),
  ],
  [/\binterview\b/, () => ({ kind: 'date', eventKind: 'interview', timezone: null })],
  [/deadline$/, () => ({ kind: 'date', eventKind: 'final_deadline', timezone: null })],
]

/** Lower-case, single-spaced header without a trailing "(hyperlink)"/"(link)". */
export function normalizeHeader(header: string): string {
  return lower(header.replace(/\((hyper)?links?\)/gi, ''))
}

/** Suggested target for one column header, or ignore. */
export function suggestTarget(header: string): ColumnTarget {
  const h = normalizeHeader(header)
  for (const [re, make] of [...TRACKER_2027_RULES, ...GENERAL_RULES]) {
    if (re.test(h)) return make(header)
  }
  const rank = rankingFromHeader(header)
  if (rank) return { kind: 'ranking', system: rank.system, year: rank.year }
  return { kind: 'ignore' }
}

/** A mapping for these headers: the 2027 tracker rules first, then general ones. */
export function suggestMapping(headers: string[]): ImportMapping {
  return {
    columns: Object.fromEntries(headers.map((h) => [h, suggestTarget(h)])),
    fallbackTimezone: null,
  }
}

/** Keeps a preset's targets for headers in this file and suggests the rest. */
export function applyPreset(headers: string[], preset: ImportMapping): ImportMapping {
  const byNorm = new Map(Object.entries(preset.columns).map(([h, t]) => [normalizeHeader(h), t]))
  return {
    columns: Object.fromEntries(
      headers.map((h) => [
        h,
        preset.columns[h] ?? byNorm.get(normalizeHeader(h)) ?? suggestTarget(h),
      ]),
    ),
    fallbackTimezone: preset.fallbackTimezone ?? null,
  }
}
