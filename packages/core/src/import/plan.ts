// Spreadsheet import: column mapping → per-row plan (dry run) → one
// transaction that writes every row with actor 'import'.
import { and, eq, isNull } from 'drizzle-orm'
import { parseLooseDate, todayIn } from '../dates.ts'
import {
  contact as contactTable,
  dateEvent,
  fieldDefinition,
  program,
  programContact,
  ranking,
} from '../db/schema.ts'
import type { DateEventKind, FieldType } from '../enums.ts'
import { formatFieldValue, parseFieldValue, type FieldDefLike } from '../shared/fields.ts'
import type { FieldDefinition } from '../shared/model.ts'
import { parseRankMin } from '../shared/ranking.ts'
import {
  FieldDefinitionInput,
  HttpUrl,
  ImportMapping,
  ImportOptions,
  ProgramCreate,
  type ColumnTarget,
} from '../shared/schemas.ts'
import { CoreError, db, logChange, write, type Ctx } from '../services/context.ts'
import { fieldByKey, insertField, upsertValue } from '../services/fields.ts'
import { homeTimezone } from '../services/settings.ts'
import type { SheetCell, SheetData, SheetRow } from './read.ts'
import {
  guessDegreeLevel,
  isMarkedVerified,
  normalizeHeader,
  optionValue,
  parseBoolean,
  parseCount,
  parseFundingModel,
  parseNumber,
  parsePolicy,
  parseProgramType,
  parseStage,
  splitUniversityDepartment,
} from './rules.ts'
import { guessTimezone } from './timezones.ts'
import type { ImportPreview, ImportPreviewRow, SpreadsheetImportResult } from './types.ts'

type Option = { value: string; label: string }
type Def = FieldDefLike & { label: string; options: Option[] | null; id: string | null }

type PlannedValue = {
  key: string
  value: unknown
  verified: boolean
  note: string | null
  sourceUrl: string | null
}
type PlannedEvent = {
  kind: DateEventKind
  label: string | null
  date: string
  time: string | null
  timezone: string
  timezoneAssumed: boolean
  isEstimated: boolean
  note: string | null
}
type PlannedContact = {
  name: string
  role: string | null
  email: string | null
  profileUrl: string | null
  labName: string | null
  labUrl: string | null
  researchFit: string | null
}
type PlannedRow = ImportPreviewRow & {
  program: ProgramCreate | null
  rankings: { system: string; year: number | null; rankText: string }[]
  contact: PlannedContact | null
  events: PlannedEvent[]
  values: PlannedValue[]
}

type Plan = {
  defs: Map<string, Def>
  newFields: (FieldDefinitionInput & { key: string })[]
  optionAdds: Map<string, Option[]>
  rows: PlannedRow[]
  preview: ImportPreview
}

const MAX_TEXT = 2000

function humanKind(kind: string): string {
  const s = kind.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function isHttpUrl(s: string): boolean {
  return HttpUrl.safeParse(s).success
}

/** The cell's http(s) link: its hyperlink, or its text when that is a URL. */
function linkOf(cell: SheetCell): string | null {
  if (cell.hyperlink && isHttpUrl(cell.hyperlink)) return cell.hyperlink
  if (isHttpUrl(cell.text)) return cell.text
  return null
}

function programKey(university: string, department: string | null | undefined, name: string) {
  return [university, department ?? '', name].map((s) => s.trim().toLowerCase()).join('|')
}

/** "PhD" + "Department of Civil Engineering" → "PhD in Civil Engineering". */
export function deriveProgramName(
  degree: string | null | undefined,
  department: string | null | undefined,
  university: string,
): string {
  const dept = department?.replace(/^(department|dept\.?|faculty) of\s+/i, '').trim()
  if (degree && dept) return `${degree} in ${dept}`
  return degree || dept || university
}

function matchOption(options: Option[], text: string): string | null {
  const t = text.trim().toLowerCase()
  return (
    options.find((o) => o.value.toLowerCase() === t || o.label.toLowerCase() === t)?.value ?? null
  )
}

function splitList(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function parseMoney(text: string): { amount: number; currency: string } | null {
  const amount = parseNumber(text)
  if (amount === null || amount < 0) return null
  const code = /\b([A-Z]{3})\b/.exec(text.toUpperCase())?.[1]
  const symbol = /[€£₹¥]/.exec(text)?.[0]
  const bySymbol: Record<string, string> = { '€': 'EUR', '£': 'GBP', '₹': 'INR', '¥': 'JPY' }
  const currency = code ?? (symbol ? bySymbol[symbol] : undefined)
  return currency ? { amount, currency } : null
}

function parseTestRequirement(text: string) {
  const m = /^\s*([A-Za-z][A-Za-z ]*?)\s*[:\-–]?\s*(\d+(?:\.\d+)?)/.exec(text)
  if (!m) return null
  const minBand = /(?:no band below|min(?:imum)? band|each band|all bands)\D*(\d+(?:\.\d+)?)/i.exec(
    text,
  )
  return {
    test: m[1]!.trim(),
    overall: Number(m[2]),
    ...(minBand ? { min_band: Number(minBand[1]) } : {}),
  }
}

/** Typed value for a field from a cell; null when it cannot be read. */
function fieldValueFrom(def: Def, cell: SheetCell, today: string): unknown {
  const t = cell.text
  switch (def.type as FieldType) {
    case 'text':
      return t.slice(0, MAX_TEXT)
    case 'long_text':
      return t
    case 'number':
      return parseNumber(t)
    case 'count': {
      const n = parseCount(t)
      return n !== null && n <= 1000 ? n : null
    }
    case 'boolean':
      return parseBoolean(t)
    case 'date':
      return parseLooseDate(t, today)?.date ?? null
    case 'url':
      return linkOf(cell)
    case 'select':
      return matchOption(def.options ?? [], t)
    case 'multi_select': {
      const values = splitList(t).map((s) => matchOption(def.options ?? [], s))
      return values.every((v) => v !== null) ? [...new Set(values)] : null
    }
    case 'policy':
      return parsePolicy(t)
    case 'money':
      return parseMoney(t)
    case 'test_requirement':
      return parseTestRequirement(t)
    case 'document':
      return { requirement: parsePolicy(t) ?? 'required', details: t.slice(0, 300) }
  }
}

/** Distinct labels in a column, in first-seen order (for select options). */
function distinctLabels(rows: SheetRow[], header: string, multi: boolean): string[] {
  const seen = new Map<string, string>()
  for (const r of rows) {
    const t = r.cells[header]?.text ?? ''
    for (const label of multi ? splitList(t) : t ? [t] : []) {
      const k = label.toLowerCase()
      if (!seen.has(k)) seen.set(k, label.slice(0, 100))
    }
  }
  return [...seen.values()]
}

function addOptions(existing: Option[], labels: string[]): Option[] {
  const added: Option[] = []
  const all = [...existing]
  for (const label of labels) {
    if (matchOption(all, label)) continue
    let value = optionValue(label)
    for (let n = 2; all.some((o) => o.value === value); n++) value = `${optionValue(label)}_${n}`
    const o = { value, label }
    all.push(o)
    added.push(o)
  }
  return added
}

async function planFields(
  ctx: Ctx,
  sheet: SheetData,
  entries: [string, ColumnTarget][],
): Promise<Pick<Plan, 'defs' | 'newFields' | 'optionAdds'>> {
  const defs = new Map<string, Def>()
  const newFields: Plan['newFields'] = []
  const optionAdds = new Map<string, Option[]>()

  for (const [header, target] of entries) {
    if (target.kind !== 'field') continue
    let def = defs.get(target.key)
    if (!def) {
      const existing: FieldDefinition | null = await fieldByKey(ctx, target.key)
      if (existing) {
        if (existing.scope !== 'global') {
          throw new CoreError(`Column “${header}”: “${existing.label}” is a one-off field`)
        }
        def = { ...existing, options: existing.options ?? null, id: existing.id }
      } else if (target.create) {
        def = {
          key: target.key,
          label: target.create.label,
          type: target.create.type,
          options: null,
          showAsTag: target.create.showAsTag ?? false,
          id: null,
        }
        newFields.push({
          key: target.key,
          label: target.create.label,
          type: target.create.type,
          group: target.create.group ?? 'Other',
          showAsTag: target.create.showAsTag ?? false,
          showInTable: target.create.showInTable ?? false,
          scope: 'global',
        })
      } else {
        throw new CoreError(`Column “${header}”: there is no field with key “${target.key}”`)
      }
      defs.set(target.key, def)
    }
    if (def.type === 'select' || def.type === 'multi_select') {
      const labels = distinctLabels(sheet.rows, header, def.type === 'multi_select')
      const added = addOptions(def.options ?? [], labels)
      if (added.length) {
        def.options = [...(def.options ?? []), ...added]
        if (def.id) optionAdds.set(def.key, [...(optionAdds.get(def.key) ?? []), ...added])
      }
    }
  }

  for (const f of newFields) {
    const def = defs.get(f.key)!
    f.options = def.options
    const r = FieldDefinitionInput.safeParse(f)
    if (!r.success) {
      const issue = r.error.issues[0]
      const message =
        f.options === null && (f.type === 'select' || f.type === 'multi_select')
          ? 'the column has no values to make options from'
          : (issue?.message ?? 'invalid field')
      throw new CoreError(`New field “${f.label}”: ${message}`)
    }
  }
  return { defs, newFields, optionAdds }
}

const PROGRAM_STRING_FIELDS = new Set([
  'university',
  'department',
  'programName',
  'country',
  'city',
  'degree',
  'intake',
  'languageOfInstruction',
])
const PLAIN_NOTE_HEADERS = new Set(['note', 'notes', 'comment', 'comments'])

type RowEnv = {
  today: string
  fallbackTz: string
  defs: Map<string, Def>
  existing: Set<string>
  skipDuplicates: boolean
}

function planRow(row: SheetRow, entries: [string, ColumnTarget][], env: RowEnv): PlannedRow {
  const warnings: string[] = []
  const unverified: string[] = []
  const details: string[] = []
  const p: Record<string, unknown> = {}
  const notes: string[] = []
  const rankings: PlannedRow['rankings'] = []
  const c: Partial<PlannedContact> = {}
  let contactRole: string | null = null
  const events: PlannedEvent[] = []
  const eventNotes = new Map<DateEventKind, string[]>()
  const values = new Map<string, PlannedValue>()
  let levelSet = false
  let placeText = ''

  // Program columns first: dates need the country and university for a time zone.
  const ordered = [...entries].sort(
    (a, b) => Number(b[1].kind === 'program') - Number(a[1].kind === 'program'),
  )

  for (const [header, target] of ordered) {
    const cell = row.cells[header] ?? { text: '' }
    const t = cell.text
    if (!t && !cell.hyperlink) continue

    switch (target.kind) {
      case 'ignore':
        break

      case 'program': {
        const f = target.field
        if (f === 'university_department') {
          const split = splitUniversityDepartment(t)
          p.university = split.university
          if (split.department) p.department = split.department
          placeText = t
        } else if (PROGRAM_STRING_FIELDS.has(f)) {
          p[f] = t
          if (f === 'university' || f === 'city') placeText += ` ${t}`
        } else if (f === 'degreeLevel') {
          const level = guessDegreeLevel(t)
          if (level) {
            p.degreeLevel = level
            levelSet = true
          } else warnings.push(`${header}: “${t}” is not a degree level I know`)
        } else if (f === 'programType') {
          const type = parseProgramType(t)
          if (type) p.programType = type
          else warnings.push(`${header}: “${t}” is not a program type I know`)
        } else if (f === 'programUrl' || f === 'portalUrl') {
          const url = linkOf(cell)
          if (url) p[f] = url
          else warnings.push(`${header}: no http(s) link in “${t}”`)
        } else if (f === 'funding' || f === 'fundingModel') {
          const model = parseFundingModel(t)
          p.fundingModel = model ?? 'unknown'
          if (!model) {
            const lead = t.split(/[:.;\n]/)[0]!.trim()
            warnings.push(`${header}: “${lead}” is not a funding model I know; set to unknown`)
          }
          if (f === 'funding') p.fundingNotes = t
        } else if (f === 'fundingNotes') {
          p.fundingNotes = t
        } else if (f === 'priority') {
          const n = parseCount(t)
          if (n !== null && n >= 1 && n <= 5) p.priority = n
          else warnings.push(`${header}: priority must be 1–5, got “${t}”`)
        } else if (f === 'stage') {
          const stage = parseStage(t)
          if (stage) p.stage = stage
          else {
            warnings.push(`${header}: “${t}” is not a stage I know; kept in notes`)
            notes.push(`${header}: ${t}`)
          }
        } else if (f === 'notes') {
          notes.push(PLAIN_NOTE_HEADERS.has(normalizeHeader(header)) ? t : `${header}: ${t}`)
        } else if (f === 'tags') {
          p.tags = [...new Set(splitList(t).map((s) => s.slice(0, 50)))]
        }
        break
      }

      case 'ranking': {
        if (/^(n\/?a|—|-|–|none|unranked|not ranked)$/i.test(t)) break
        if (parseRankMin(t) === null) warnings.push(`${header}: no rank number in “${t}”`)
        rankings.push({
          system: target.system,
          year: target.year ?? null,
          rankText: t.slice(0, 30),
        })
        details.push(`${target.system}${target.year ? ` ${target.year}` : ''}: ${t}`)
        break
      }

      case 'contact': {
        const f = target.field
        if (f === 'name') {
          c.name = t || cell.hyperlink || ''
          c.profileUrl = linkOf(cell)
          contactRole ??= header.replace(/\((hyper)?links?\)/gi, '').trim()
        } else if (f === 'lab') {
          c.labName = t || null
          c.labUrl = linkOf(cell)
        } else if (f === 'research_fit') c.researchFit = t
        else if (f === 'email') {
          const email = cell.hyperlink?.startsWith('mailto:') ? cell.hyperlink.slice(7) : t
          c.email = email
        } else if (f === 'role') c.role = t
        if (cell.hyperlink && !isHttpUrl(cell.hyperlink) && !cell.hyperlink.startsWith('mailto:')) {
          warnings.push(`${header}: link “${cell.hyperlink}” is not http(s); dropped`)
        }
        break
      }

      case 'date': {
        const parsed = parseLooseDate(t, env.today)
        if (!parsed) {
          warnings.push(`${header}: no date in “${t}”; kept in notes`)
          notes.push(`${header}: ${t}`)
          break
        }
        let timezone: string
        let assumed: boolean
        let tzNote = ''
        if (target.timezone) {
          timezone = target.timezone
          assumed = false
        } else {
          const guess = guessTimezone(p.country as string | undefined, [placeText])
          assumed = true
          if (guess) {
            timezone = guess.timezone
            if (guess.basis === 'country_multi') tzNote = `; ${String(p.country)} has several zones`
          } else {
            timezone = env.fallbackTz
            warnings.push(`${header}: no country to guess a time zone from; used ${timezone}`)
          }
        }
        if (parsed.yearGuessed) {
          warnings.push(`${header}: no year in “${t}”; used ${parsed.date.slice(0, 4)}`)
        }
        if (parsed.ambiguous) {
          warnings.push(`${header}: “${t}” could be day/month or month/day; read as month/day`)
        }
        const time = parsed.time ?? (target.eventKind.endsWith('_deadline') ? '23:59' : null)
        const label = target.label ?? null
        events.push({
          kind: target.eventKind,
          label,
          date: parsed.date,
          time,
          timezone,
          timezoneAssumed: assumed,
          isEstimated: parsed.yearGuessed,
          note: null,
        })
        const name = label ?? humanKind(target.eventKind)
        details.push(
          `${name}: ${parsed.date}${time ? ` ${time}` : ''} ${timezone}${assumed ? ` (time zone assumed${tzNote})` : ''}`,
        )
        if (assumed) unverified.push(`${name} time zone`)
        if (parsed.yearGuessed) unverified.push(`${name} year`)
        break
      }

      case 'date_note': {
        const list = eventNotes.get(target.eventKind) ?? []
        list.push(`${header}: ${t}`)
        eventNotes.set(target.eventKind, list)
        break
      }

      case 'field': {
        const def = env.defs.get(target.key)!
        const raw = fieldValueFrom(def, cell, env.today)
        const parsed = raw === null ? null : parseFieldValue(def, raw)
        const value = parsed?.ok ? parsed.value : null
        if (value === null) warnings.push(`${def.label}: could not read “${t}”; kept as a note`)
        const verified = value !== null && (target.ownValue === true || isMarkedVerified(t))
        const shown = value === null ? '' : formatFieldValue(def, value)
        const note = shown.toLowerCase() === t.toLowerCase() ? null : t.slice(0, 1000)
        const sourceUrl = def.type !== 'url' && cell.hyperlink && isHttpUrl(cell.hyperlink)
        values.set(def.key, {
          key: def.key,
          value,
          verified,
          note,
          sourceUrl: sourceUrl ? cell.hyperlink! : null,
        })
        if (value !== null) {
          details.push(`${def.label}: ${shown}${verified ? ' ✓' : ''}`)
          if (!verified) unverified.push(def.label)
        }
        break
      }
    }
  }

  // Notes for date columns go on the row's event of that kind, else into the program notes.
  for (const [kind, list] of eventNotes) {
    const ev = events.find((e) => e.kind === kind)
    if (ev) ev.note = list.join('\n')
    else notes.push(...list)
  }

  let contact: PlannedContact | null = null
  const contactName = c.name || c.labName
  if (contactName) {
    contact = {
      name: contactName.slice(0, 200),
      role: c.role ?? (c.name ? contactRole : null),
      email: c.email ?? null,
      profileUrl: c.profileUrl ?? null,
      labName: c.labName ?? null,
      labUrl: c.labUrl ?? null,
      researchFit: c.researchFit ?? null,
    }
    const links = [contact.profileUrl && 'profile', contact.labUrl && 'lab'].filter(Boolean)
    details.push(
      `Contact: ${[contact.name, contact.labName].filter(Boolean).join(' · ')}${links.length ? ` (${links.join(' + ')} link)` : ''}`,
    )
  }

  const university = typeof p.university === 'string' ? p.university : ''
  if (!p.programName && university) {
    p.programName = deriveProgramName(
      p.degree as string | undefined,
      p.department as string | undefined,
      university,
    )
  }
  if (!levelSet && typeof p.degree === 'string') {
    const level = guessDegreeLevel(p.degree)
    if (level) p.degreeLevel = level
  }
  if (notes.length) p.notes = notes.join('\n')
  if (p.fundingModel) details.unshift(`Funding: ${String(p.fundingModel).replace(/_/g, ' ')}`)
  if (p.stage) details.unshift(`Stage: ${String(p.stage)}`)

  const base: PlannedRow = {
    rowNumber: row.rowNumber,
    action: 'create',
    reason: null,
    university,
    department: (p.department as string | undefined) ?? null,
    programName: (p.programName as string | undefined) ?? '',
    country: (p.country as string | undefined) ?? null,
    details,
    warnings,
    unverified,
    program: null,
    rankings,
    contact,
    events,
    values: [...values.values()],
  }

  if (!university) return { ...base, action: 'skip', reason: 'No university in this row' }
  const parsed = ProgramCreate.safeParse(p)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ...base,
      action: 'skip',
      reason: `${issue?.path.join('.') ?? 'row'}: ${issue?.message ?? 'invalid'}`,
    }
  }
  const key = programKey(university, parsed.data.department, parsed.data.programName)
  if (env.existing.has(key)) {
    if (env.skipDuplicates) {
      return { ...base, program: parsed.data, action: 'skip', reason: 'Already in the tracker' }
    }
    warnings.push('A program with this university, department and name already exists')
  }
  env.existing.add(key)
  return { ...base, program: parsed.data }
}

/** Builds the full plan (no writes). Used by the dry run and, inside the transaction, by the import. */
async function buildPlan(
  ctx: Ctx,
  fileName: string,
  sheet: SheetData,
  rawMapping: unknown,
  rawOptions: unknown,
): Promise<Plan> {
  const mapping = ImportMapping.parse(rawMapping)
  const options = ImportOptions.parse(rawOptions ?? {})
  const entries = sheet.headers
    .map((h) => [h, mapping.columns[h] ?? { kind: 'ignore' }] as [string, ColumnTarget])
    .filter(([, t]) => t.kind !== 'ignore')
  if (entries.length === 0) throw new CoreError('Map at least one column')
  const mapsUniversity = entries.some(
    ([, t]) =>
      t.kind === 'program' && (t.field === 'university' || t.field === 'university_department'),
  )
  if (!mapsUniversity)
    throw new CoreError('Map a column to University (or University — Department)')

  const fields = await planFields(ctx, sheet, entries)
  const home = await homeTimezone(ctx)
  const existingRows = await db(ctx)
    .select({ u: program.university, d: program.department, n: program.programName })
    .from(program)
    .where(isNull(program.deletedAt))
  const env: RowEnv = {
    today: todayIn(home, ctx.clock),
    fallbackTz: mapping.fallbackTimezone ?? home,
    defs: fields.defs,
    existing: new Set(existingRows.map((r) => programKey(r.u, r.d, r.n))),
    skipDuplicates: options.skipDuplicates,
  }
  const rows = sheet.rows.map((r) => planRow(r, entries, env))

  const preview: ImportPreview = {
    fileName,
    sheet: sheet.name,
    mappedColumns: entries.map(([h]) => h),
    ignoredColumns: sheet.headers.filter((h) => !entries.some(([e]) => e === h)),
    emptyRows: sheet.emptyRows,
    newFields: fields.newFields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      showAsTag: f.showAsTag ?? false,
      options: (f.options ?? []).map((o) => o.label),
    })),
    optionAdds: [...fields.optionAdds].map(([key, opts]) => ({
      key,
      label: fields.defs.get(key)!.label,
      options: opts.map((o) => o.label),
    })),
    rows: rows.map((r) => ({
      rowNumber: r.rowNumber,
      action: r.action,
      reason: r.reason,
      university: r.university,
      department: r.department,
      programName: r.programName,
      country: r.country,
      details: r.details,
      warnings: r.warnings,
      unverified: r.unverified,
    })),
    counts: {
      create: rows.filter((r) => r.action === 'create').length,
      skip: rows.filter((r) => r.action === 'skip').length + sheet.emptyRows.length,
      warnings: rows.reduce((n, r) => n + (r.action === 'create' ? r.warnings.length : 0), 0),
      unverified: rows.reduce((n, r) => n + (r.action === 'create' ? r.unverified.length : 0), 0),
    },
  }
  return { ...fields, rows, preview }
}

/** Dry run: what an import with this mapping would create. Writes nothing. */
export async function previewImport(
  ctx: Ctx,
  fileName: string,
  sheet: SheetData,
  mapping: unknown,
  options?: unknown,
): Promise<ImportPreview> {
  return (await buildPlan(ctx, fileName, sheet, mapping, options)).preview
}

/**
 * Imports the sheet in one transaction. Every write is logged with actor
 * 'import', the file name as client_name and one batch id as session_id.
 */
export async function runImport(
  base: Ctx,
  fileName: string,
  sheet: SheetData,
  mapping: unknown,
  options?: unknown,
): Promise<SpreadsheetImportResult> {
  const batchId = crypto.randomUUID()
  const ctx: Ctx = { ...base, actor: 'import', clientName: fileName, sessionId: batchId }
  return write(ctx, async () => {
    const plan = await buildPlan(ctx, fileName, sheet, mapping, options)
    const fieldIds = new Map<string, string>()
    for (const [key, def] of plan.defs) if (def.id) fieldIds.set(key, def.id)

    for (const f of plan.newFields) {
      const row = await insertField(ctx, f)
      fieldIds.set(f.key, row.id)
    }
    for (const [key, added] of plan.optionAdds) {
      const id = fieldIds.get(key)!
      const [before] = await db(ctx)
        .select()
        .from(fieldDefinition)
        .where(eq(fieldDefinition.id, id))
      const options: Option[] = [...(before!.options ?? []), ...added]
      const [after] = await db(ctx)
        .update(fieldDefinition)
        .set({ options })
        .where(eq(fieldDefinition.id, id))
        .returning()
      await logChange(ctx, 'field_definition', id, 'update', before, after)
    }

    const contactsByKey = new Map<string, string>()
    const programIds: string[] = []
    for (const r of plan.rows) {
      if (r.action !== 'create' || !r.program) continue
      const [p] = await db(ctx).insert(program).values(r.program).returning()
      await logChange(ctx, 'program', p!.id, 'create', null, p)
      programIds.push(p!.id)

      for (const rk of r.rankings) {
        const [row] = await db(ctx)
          .insert(ranking)
          .values({ programId: p!.id, ...rk, rankMin: parseRankMin(rk.rankText) })
          .returning()
        await logChange(ctx, 'ranking', row!.id, 'create', null, row)
      }

      if (r.contact) {
        const contactId = await findOrCreateContact(ctx, r.contact, contactsByKey)
        const [link] = await db(ctx)
          .insert(programContact)
          .values({ programId: p!.id, contactId })
          .returning()
        await logChange(ctx, 'program_contact', link!.id, 'create', null, link)
      }

      for (const ev of r.events) {
        const [row] = await db(ctx)
          .insert(dateEvent)
          .values({ programId: p!.id, ...ev, verified: false })
          .returning()
        await logChange(ctx, 'date_event', row!.id, 'create', null, row)
      }

      for (const v of r.values) {
        await upsertValue(ctx, {
          programId: p!.id,
          fieldId: fieldIds.get(v.key)!,
          value: v.value,
          verified: v.verified,
          note: v.note,
          sourceUrl: v.sourceUrl,
        })
      }
    }

    return {
      batchId,
      created: programIds.length,
      skipped: plan.preview.counts.skip,
      programIds,
      createdFields: plan.newFields.map((f) => f.key),
    }
  })
}

/** Reuses a contact with the same profile link (or, within this import, the same name and lab). */
async function findOrCreateContact(
  ctx: Ctx,
  c: PlannedContact,
  seen: Map<string, string>,
): Promise<string> {
  const key = c.profileUrl ?? `${c.name.toLowerCase()}|${(c.labName ?? '').toLowerCase()}`
  const known = seen.get(key)
  if (known) return known
  if (c.profileUrl) {
    const [existing] = await db(ctx)
      .select({ id: contactTable.id })
      .from(contactTable)
      .where(and(eq(contactTable.profileUrl, c.profileUrl), isNull(contactTable.deletedAt)))
    if (existing) {
      seen.set(key, existing.id)
      return existing.id
    }
  }
  const [row] = await db(ctx).insert(contactTable).values(c).returning()
  await logChange(ctx, 'contact', row!.id, 'create', null, row)
  seen.set(key, row!.id)
  return row!.id
}
