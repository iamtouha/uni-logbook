// A CV as it prints: the master's sections and entries, with a variant's
// overlay (hidden items, order, text overrides) applied, and profile sections
// filled in. One HTML renderer serves the in-app preview and the PDF.
import type { CvLayout, CvSectionKind, PaperSize } from '../enums.ts'
import { escapeHtml, markdownToHtml } from './markdown.ts'
import type { Cv, CvEntry, CvSection, Profile } from './model.ts'
import type { CvHeader, CvOverlay } from './schemas.ts'

/** Whose text is shown: the master's, the variant's own, or the variant's although the master changed since. */
export type TextState = 'master' | 'edited' | 'stale'

export type ResolvedEntry = {
  id: string
  /** False for entries made from the profile (they cannot be hidden one by one). */
  editable: boolean
  title: string
  org: string | null
  location: string | null
  start: string | null
  end: string | null
  url: string | null
  description: string | null
  tags: string[]
  hidden: boolean
  state: { title: TextState; description: TextState }
  master: { title: string; description: string | null }
}

export type ResolvedSection = {
  id: string
  kind: CvSectionKind
  title: string
  body: string | null
  hidden: boolean
  state: { title: TextState; body: TextState }
  master: { title: string; body: string | null }
  entries: ResolvedEntry[]
}

export type CvModel = {
  cvId: string
  masterId: string
  programId: string | null
  name: string
  layout: CvLayout
  paper: PaperSize
  header: CvHeader
  summary: string | null
  summaryState: TextState
  masterSummary: string | null
  sections: ResolvedSection[]
  /** Override paths whose master text changed after the override was made. */
  stale: string[]
}

export const EMPTY_OVERLAY: CvOverlay = { hidden: { sections: [], entries: [] }, text: {} }

/** FNV-1a 32-bit, hex: enough to notice that a master text changed. */
export function textHash(s: string | null | undefined): string {
  let h = 0x811c9dc5
  for (const ch of s ?? '') {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function ordered<T extends { id: string }>(items: T[], order: string[] | undefined): T[] {
  if (!order?.length) return items
  const rank = new Map(order.map((id, i) => [id, i]))
  return [...items].sort(
    (a, b) =>
      (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) ||
      items.indexOf(a) - items.indexOf(b),
  )
}

function profileEntries(kind: CvSectionKind, sectionId: string, profile: Profile | null) {
  if (!profile) return []
  const base = {
    editable: false,
    location: null,
    url: null,
    tags: [],
    hidden: false,
    state: { title: 'master', description: 'master' } as ResolvedEntry['state'],
  }
  if (kind === 'profile_degrees') {
    return profile.degreesHeld.map((d, i): ResolvedEntry => {
      const title = d.field ? `${d.degree} in ${d.field}` : d.degree
      return {
        ...base,
        id: `${sectionId}:degree:${i}`,
        title,
        org: d.institution ?? null,
        start: null,
        end: d.year ? String(d.year) : null,
        description: null,
        master: { title, description: null },
      }
    })
  }
  if (kind === 'profile_tests') {
    return profile.testScores.map((t, i): ResolvedEntry => {
      const title = t.overall != null ? `${t.test} · ${t.overall}` : t.test
      const bands = Object.entries(t.bands ?? {})
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ')
      return {
        ...base,
        id: `${sectionId}:test:${i}`,
        title,
        org: bands || null,
        start: null,
        end: t.takenOn ?? null,
        description: null,
        master: { title, description: null },
      }
    })
  }
  return []
}

export type CvParts = {
  /** The CV asked for: a master, or a variant. */
  cv: Cv
  /** The master (the same row as `cv` for a master). */
  master: Cv
  sections: CvSection[]
  entries: CvEntry[]
  profile: Profile | null
}

/** Applies a variant's overlay to its master's content (a master resolves as is). */
export function resolveCv(parts: CvParts): CvModel {
  const { cv, master, profile } = parts
  const overlay: CvOverlay = cv.baseId ? (cv.overlay ?? EMPTY_OVERLAY) : EMPTY_OVERLAY
  const stale: string[] = []
  const pick = (path: string, masterText: string | null): [string | null, TextState] => {
    const o = overlay.text[path]
    if (!o) return [masterText, 'master']
    if (o.baseHash !== textHash(masterText)) {
      stale.push(path)
      return [o.value, 'stale']
    }
    return [o.value, 'edited']
  }
  const hiddenS = new Set(overlay.hidden.sections)
  const hiddenE = new Set(overlay.hidden.entries)

  const live = <T extends { deletedAt: string | null }>(rows: T[]) =>
    rows.filter((r) => !r.deletedAt)
  const sectionRows = ordered(
    live(parts.sections)
      .filter((s) => s.cvId === master.id)
      .sort((a, b) => a.sortOrder - b.sortOrder),
    overlay.sectionOrder,
  )
  const sections = sectionRows.map((s): ResolvedSection => {
    const [title, titleState] = pick(`section:${s.id}.title`, s.title)
    const [body, bodyState] = pick(`section:${s.id}.body`, s.body)
    const own = live(parts.entries)
      .filter((e) => e.sectionId === s.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
    const entries =
      s.kind === 'entries'
        ? ordered(own, overlay.entryOrder?.[s.id]).map((e): ResolvedEntry => {
            const [t, ts] = pick(`entry:${e.id}.title`, e.title)
            const [d, ds] = pick(`entry:${e.id}.description`, e.description)
            return {
              id: e.id,
              editable: true,
              title: t ?? e.title,
              org: e.org,
              location: e.location,
              start: e.start,
              end: e.end,
              url: e.url,
              description: d,
              tags: e.tags,
              hidden: hiddenE.has(e.id),
              state: { title: ts, description: ds },
              master: { title: e.title, description: e.description },
            }
          })
        : profileEntries(s.kind, s.id, profile)
    return {
      id: s.id,
      kind: s.kind,
      title: title ?? s.title,
      body,
      hidden: hiddenS.has(s.id),
      state: { title: titleState, body: bodyState },
      master: { title: s.title, body: s.body },
      entries,
    }
  })
  const [summary, summaryState] = pick('summary', master.summary)
  return {
    cvId: cv.id,
    masterId: master.id,
    programId: cv.programId,
    name: cv.name,
    layout: cv.layout,
    paper: cv.paper,
    header: master.header,
    summary,
    summaryState,
    masterSummary: master.summary,
    sections,
    stale,
  }
}

/** Sections and entries that print (hidden ones and empty sections dropped). */
export function visibleSections(model: CvModel): ResolvedSection[] {
  return model.sections
    .filter((s) => !s.hidden)
    .map((s) => ({ ...s, entries: s.entries.filter((e) => !e.hidden) }))
    .filter((s) => (s.kind === 'text' ? !!s.body?.trim() : s.entries.length > 0))
}

function dates(e: Pick<ResolvedEntry, 'start' | 'end'>): string {
  return [e.start, e.end].filter((x) => x?.trim()).join(' – ')
}

const PAGE: Record<PaperSize, string> = { a4: 'A4', letter: 'letter' }

const STYLES: Record<CvLayout, string> = {
  classic: `
body{font-family:Georgia,'Times New Roman',serif;font-size:10.5pt;line-height:1.38}
header{text-align:center;margin-bottom:10pt}
h1{font-size:20pt;letter-spacing:.3pt}
h2{font-size:10pt;text-transform:uppercase;letter-spacing:1pt;border-bottom:.6pt solid #111;padding-bottom:1.5pt;margin:12pt 0 5pt}
.entry{margin:0 0 6pt}`,
  compact: `
body{font-family:-apple-system,'Segoe UI','Helvetica Neue',Arial,sans-serif;font-size:9.5pt;line-height:1.32}
header{text-align:left;margin-bottom:6pt;border-bottom:1.2pt solid #111;padding-bottom:5pt}
h1{font-size:17pt}
h2{font-size:9pt;text-transform:uppercase;letter-spacing:.8pt;color:#333;margin:9pt 0 3pt}
.entry{margin:0 0 4pt}`,
}

/** The CV as a self-contained, printable HTML page (all text escaped). */
export function renderCvHtml(model: CvModel): string {
  const h = model.header
  const contact = [h.email, h.phone, h.location, ...(h.links ?? []).map((l) => l.label || l.url)]
    .filter((x) => x?.trim())
    .map((x) => escapeHtml(x!))
    .join(' · ')
  const sections = visibleSections(model)
    .map((s) => {
      const body =
        s.kind === 'text'
          ? `<div class="md">${markdownToHtml(s.body)}</div>`
          : s.entries
              .map((e) => {
                const title = e.url
                  ? `<a href="${escapeHtml(e.url)}">${escapeHtml(e.title)}</a>`
                  : escapeHtml(e.title)
                const org = [e.org, e.location].filter((x) => x?.trim()).map((x) => escapeHtml(x!))
                const when = dates(e)
                return `<div class="entry"><div class="row"><span><strong>${title}</strong>${
                  org.length ? ` <span class="org">· ${org.join(', ')}</span>` : ''
                }</span>${when ? `<span class="when">${escapeHtml(when)}</span>` : ''}</div>${
                  e.description?.trim()
                    ? `<div class="md">${markdownToHtml(e.description)}</div>`
                    : ''
                }</div>`
              })
              .join('')
      return `<section><h2>${escapeHtml(s.title)}</h2>${body}</section>`
    })
    .join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(
    h.fullName || model.name,
  )}</title><style>
@page{size:${PAGE[model.paper]};margin:16mm 17mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;color:#111;background:#fff}
h1,h2,p,ul{margin:0}
a{color:inherit;text-decoration:none}
.headline{margin-top:2pt}
.contact{margin-top:3pt;font-size:.9em;color:#444}
.summary{margin-bottom:4pt}
.row{display:flex;justify-content:space-between;gap:12pt}
.when{white-space:nowrap;color:#333}
.org{font-weight:normal}
.md p{margin:1.5pt 0}
.md ul{margin:1.5pt 0;padding-left:13pt}
.md li{margin:.5pt 0}
section{break-inside:auto}
.entry{break-inside:avoid}
${STYLES[model.layout]}
@media screen{body{padding:16mm 17mm}}
</style></head><body><header>${h.fullName ? `<h1>${escapeHtml(h.fullName)}</h1>` : ''}${
    h.headline ? `<div class="headline">${escapeHtml(h.headline)}</div>` : ''
  }${contact ? `<div class="contact">${contact}</div>` : ''}</header>${
    model.summary?.trim() ? `<div class="summary md">${markdownToHtml(model.summary)}</div>` : ''
  }${sections}</body></html>`
}

/** The CV as Markdown, for LLM clients (MCP get_cv). */
export function cvToMarkdown(model: CvModel): string {
  const h = model.header
  const out: string[] = []
  if (h.fullName) out.push(`# ${h.fullName}`)
  const contact = [h.headline, h.email, h.phone, h.location, ...(h.links ?? []).map((l) => l.url)]
  const line = contact.filter((x) => x?.trim()).join(' · ')
  if (line) out.push(line)
  if (model.summary?.trim()) out.push('', model.summary.trim())
  for (const s of visibleSections(model)) {
    out.push('', `## ${s.title}`)
    if (s.kind === 'text') {
      out.push(s.body?.trim() ?? '')
      continue
    }
    for (const e of s.entries) {
      const meta = [e.org, e.location, dates(e)].filter((x) => x?.trim()).join(' · ')
      out.push('', `**${e.title}**${meta ? ` — ${meta}` : ''}`)
      if (e.description?.trim()) out.push(e.description.trim())
    }
  }
  return out.join('\n').trim() + '\n'
}
