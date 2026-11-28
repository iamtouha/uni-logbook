// Programs table → rows of cells for xlsx/CSV export (custom fields as
// columns, hyperlinks kept as cell links).
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { contact, programContact } from '../db/schema.ts'
import { STAGES } from '../enums.ts'
import { PROGRAM_COLUMNS, defaultProgramColumns } from '../shared/columns.ts'
import { formatFieldValue } from '../shared/fields.ts'
import type { FieldDefinition, ProgramListItem } from '../shared/model.ts'
import { ProgramsExport } from '../shared/schemas.ts'
import { notFound, type Ctx, db } from '../services/context.ts'
import { listFieldDefinitions } from '../services/fields.ts'
import { listPrograms } from '../services/programs.ts'
import { listViews } from '../services/views.ts'

export type LinkCell = { text: string; hyperlink: string }
export type ExportCell = string | number | null | LinkCell
export type ExportTable = {
  name: string
  headers: string[]
  columns: string[]
  rows: ExportCell[][]
}

export function isLinkCell(c: ExportCell): c is LinkCell {
  return typeof c === 'object' && c !== null
}

export function cellText(c: ExportCell): string {
  if (c === null) return ''
  return isLinkCell(c) ? c.text : String(c)
}

type Contact = { name: string; profileUrl: string | null }

const link = (text: string, url: string | null | undefined): ExportCell =>
  url ? { text: text || url, hyperlink: url } : text || null

function builtInCell(id: string, p: ProgramListItem, contacts: Contact[]): ExportCell {
  switch (id) {
    case 'university':
      return link(p.university, p.programUrl)
    case 'department':
      return p.department
    case 'programName':
      return p.programName
    case 'country':
      return p.country
    case 'city':
      return p.city
    case 'degree':
      return p.degree
    case 'degreeLevel':
      return p.degreeLevel
    case 'programType':
      return p.programType
    case 'stage':
      return p.stage
    case 'intake':
      return p.intake
    case 'funding':
      return p.fundingModel
    case 'fundingNotes':
      return p.fundingNotes
    case 'priority':
      return p.priority
    case 'ranking':
      return (
        p.rankings
          .map((r) => `${r.system}${r.year ? ` ${r.year}` : ''}: ${r.rankText}`)
          .join('; ') || null
      )
    case 'contacts':
      return link(contacts.map((c) => c.name).join('; '), contacts[0]?.profileUrl)
    case 'programUrl':
      return link(p.programUrl ?? '', p.programUrl)
    case 'portalUrl':
      return link(p.portalUrl ?? '', p.portalUrl)
    case 'tags':
      return [...p.fieldTags, ...p.tags].join(', ') || null
    case 'checks':
      return p.unverified.length
        ? `${p.unverified.length} unverified`
        : Object.keys(p.values).length
          ? 'Verified'
          : null
    case 'notes':
      return p.notes
    default:
      return null
  }
}

function fieldCell(def: FieldDefinition, p: ProgramListItem): ExportCell {
  const v = p.values[def.key]
  if (v === null || v === undefined) return null
  if (def.type === 'number' || def.type === 'count') return v as number
  if (def.type === 'url') return link(String(v), String(v))
  return formatFieldValue(def, v) || null
}

function sortKey(id: string, p: ProgramListItem, cell: ExportCell): string | number | null {
  if (id === 'stage') return STAGES.indexOf(p.stage)
  if (id === 'ranking') return p.rankings[0]?.rankMin ?? null
  if (typeof cell === 'number') return cell
  const t = cellText(cell)
  return t ? t.toLowerCase() : null
}

/** The rows an export of a saved view, or of the table as shown, contains. */
export async function programsTable(ctx: Ctx, raw: unknown): Promise<ExportTable> {
  const req = ProgramsExport.parse(raw)
  let name = 'Programs'
  let filter = req.filter ?? {}
  let columns = req.columns ?? []
  let sort = req.sort ?? []
  if (req.viewId) {
    const view = (await listViews(ctx)).find((v) => v.id === req.viewId)
    if (!view) throw notFound('View')
    name = view.name
    filter = view.filter
    columns = view.columns
    sort = view.sort
  }
  const fields = (await listFieldDefinitions(ctx)).filter((f) => f.scope === 'global')
  const byKey = new Map(fields.map((f) => [`field:${f.key}`, f]))
  const builtIn = new Map<string, string>(PROGRAM_COLUMNS.map((c) => [c.id, c.label]))
  if (req.allColumns) columns = [...builtIn.keys(), ...byKey.keys()]
  else if (columns.length === 0) columns = defaultProgramColumns(fields)
  columns = [...new Set(columns)].filter((id) => builtIn.has(id) || byKey.has(id))

  const programs = await listPrograms(ctx, filter)
  const contacts = await contactsFor(
    ctx,
    programs.map((p) => p.id),
  )

  const built = programs.map((p) => {
    const cells = columns.map((id) => {
      const def = byKey.get(id)
      return def ? fieldCell(def, p) : builtInCell(id, p, contacts.get(p.id) ?? [])
    })
    return { p, cells }
  })

  for (const s of [...sort].reverse()) {
    const i = columns.indexOf(s.id)
    if (i < 0) continue
    built.sort((a, b) => {
      const x = sortKey(s.id, a.p, a.cells[i]!)
      const y = sortKey(s.id, b.p, b.cells[i]!)
      if (x === y) return 0
      if (x === null) return 1
      if (y === null) return -1
      const cmp =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true })
      return s.desc ? -cmp : cmp
    })
  }

  return {
    name,
    columns,
    headers: columns.map((id) => builtIn.get(id) ?? byKey.get(id)!.label),
    rows: built.map((b) => b.cells),
  }
}

async function contactsFor(ctx: Ctx, programIds: string[]): Promise<Map<string, Contact[]>> {
  const out = new Map<string, Contact[]>()
  if (programIds.length === 0) return out
  const rows = await db(ctx)
    .select({
      programId: programContact.programId,
      name: contact.name,
      profileUrl: contact.profileUrl,
    })
    .from(programContact)
    .innerJoin(contact, eq(contact.id, programContact.contactId))
    .where(
      and(
        inArray(programContact.programId, programIds),
        isNull(programContact.deletedAt),
        isNull(contact.deletedAt),
      ),
    )
  for (const r of rows) out.set(r.programId, [...(out.get(r.programId) ?? []), r])
  return out
}
