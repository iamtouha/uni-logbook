// A CV as it prints: the master's sections and entries, with a variant's
// overlay (hidden items, order, text overrides) applied, and profile sections
// filled in. One HTML renderer serves the in-app preview and the PDF.
import type {
  CvDatePosition,
  CvFont,
  CvLayout,
  CvMargins,
  CvSectionKind,
  CvSpacing,
  PaperSize,
} from '../enums.ts'
import { escapeHtml, markdownToHtml } from './markdown.ts'
import type { Cv, CvEntry, CvSection, Profile } from './model.ts'
import type { CvHeader, CvOverlay, CvTheme } from './schemas.ts'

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
  side: boolean
  numbered: boolean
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
  /** Design, paper and theme are always the master's. */
  layout: CvLayout
  paper: PaperSize
  theme: ResolvedTheme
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
      side: s.side,
      numbered: s.numbered,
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
    layout: master.layout,
    paper: master.paper,
    theme: resolveTheme(master.layout, master.theme),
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

/** A theme with every knob filled in (the design's defaults under the CV's choices). */
export type ResolvedTheme = {
  accent: string
  font: CvFont
  size: number
  spacing: CvSpacing
  margins: CvMargins
  dates: CvDatePosition
}

export type CvDesign = {
  label: string
  description: string
  defaults: ResolvedTheme
  /** Design-specific CSS, after the shared rules. */
  css: string
}

/** System font stacks only: nothing is downloaded or bundled. */
export const CV_FONT_STACKS: Record<CvFont, { label: string; stack: string }> = {
  serif: { label: 'Serif', stack: "Georgia, Cambria, 'Times New Roman', serif" },
  book: { label: 'Book serif', stack: "'Palatino Linotype', Palatino, 'Book Antiqua', serif" },
  sans: {
    label: 'Sans',
    stack: "-apple-system, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
  },
  humanist: {
    label: 'Humanist sans',
    stack: "Optima, Candara, 'Gill Sans', 'Segoe UI', sans-serif",
  },
}

/** Suggested accent colours (any #rrggbb works). */
export const CV_ACCENTS = [
  '#111111',
  '#555555',
  '#1f5f99',
  '#2b6b6b',
  '#3d6b2b',
  '#7a1f1f',
  '#9a5a12',
  '#5b3f8c',
] as const

const SPACING: Record<CvSpacing, { lh: number; gap: number }> = {
  tight: { lh: 1.3, gap: 0.75 },
  normal: { lh: 1.38, gap: 1 },
  relaxed: { lh: 1.5, gap: 1.3 },
}

/** Page margins: [top and bottom, left and right]. */
const MARGINS: Record<CvMargins, [string, string]> = {
  narrow: ['12mm', '12mm'],
  normal: ['16mm', '17mm'],
  wide: ['21mm', '22mm'],
}

export const CV_DESIGNS: Record<CvLayout, CvDesign> = {
  classic: {
    label: 'Classic',
    description: 'Serif, centred header, ruled capital headings.',
    defaults: {
      accent: '#111111',
      font: 'serif',
      size: 10.5,
      spacing: 'normal',
      margins: 'normal',
      dates: 'right',
    },
    css: `
header{text-align:center;margin-bottom:10pt}
h1{font-size:2em;letter-spacing:.3pt}
h2{font-size:.95em;text-transform:uppercase;letter-spacing:1pt;border-bottom:.6pt solid var(--accent);padding-bottom:1.5pt}`,
  },
  compact: {
    label: 'Compact',
    description: 'Sans, dense, ruled header; fits more on a page.',
    defaults: {
      accent: '#111111',
      font: 'sans',
      size: 9.5,
      spacing: 'tight',
      margins: 'normal',
      dates: 'right',
    },
    css: `
header{margin-bottom:6pt;border-bottom:1.2pt solid var(--accent);padding-bottom:5pt}
h1{font-size:1.8em}
h2{font-size:.95em;text-transform:uppercase;letter-spacing:.8pt;color:#333}`,
  },
  modern: {
    label: 'Modern',
    description: 'Sans, coloured name and headings with a thin rule.',
    defaults: {
      accent: '#1f5f99',
      font: 'sans',
      size: 10,
      spacing: 'normal',
      margins: 'normal',
      dates: 'right',
    },
    css: `
header{margin-bottom:8pt}
h1{font-size:2.2em;font-weight:700;color:var(--accent);letter-spacing:-.2pt}
.headline{font-size:1.1em;color:#444}
h2{font-size:1.05em;font-weight:700;color:var(--accent);border-bottom:.8pt solid var(--accent);padding-bottom:1.5pt}
.when{color:#666}`,
  },
  sidebar: {
    label: 'Sidebar',
    description: 'Two columns: a tinted side column for contact and the sections you choose.',
    defaults: {
      accent: '#2b6b6b',
      font: 'sans',
      size: 9.5,
      spacing: 'normal',
      margins: 'normal',
      dates: 'right',
    },
    css: `
.cols{display:flex;align-items:flex-start}
.bg{position:fixed;top:0;bottom:0;left:0;width:31%;background:color-mix(in srgb,var(--accent) 9%,#fff)}
aside,main{position:relative;padding-top:var(--my);padding-bottom:var(--my);box-decoration-break:clone}
aside{width:31%;flex:none;padding-left:var(--mx);padding-right:12pt}
main{flex:1;min-width:0;padding-left:14pt;padding-right:var(--mx)}
aside .contact{margin-top:0;font-size:1em;color:#222}
aside .contact div{margin-bottom:2pt;overflow-wrap:anywhere}
aside .entry{display:block}
aside .row{display:block}
aside .when{display:block;font-size:.92em}
header{margin-bottom:8pt}
h1{font-size:2.1em;color:var(--accent)}
.headline{font-size:1.1em;color:#444}
h2{font-size:.95em;text-transform:uppercase;letter-spacing:.8pt;color:var(--accent)}
aside section:first-child h2{margin-top:0}`,
  },
  academic: {
    label: 'Academic',
    description: 'Serif, small-caps headings, dates in a left column.',
    defaults: {
      accent: '#111111',
      font: 'serif',
      size: 10.5,
      spacing: 'normal',
      margins: 'normal',
      dates: 'left',
    },
    css: `
header{text-align:center;margin-bottom:10pt}
h1{font-size:1.75em;font-variant:small-caps;letter-spacing:.6pt;font-weight:normal}
h2{font-size:1.15em;font-variant:small-caps;font-weight:normal;letter-spacing:.6pt;border-bottom:.5pt solid var(--accent);padding-bottom:1pt}`,
  },
  scholar: {
    label: 'Scholar',
    description: 'Book serif, small-caps name, coloured headings, indented details.',
    defaults: {
      accent: '#7a1f1f',
      font: 'book',
      size: 10.5,
      spacing: 'normal',
      margins: 'wide',
      dates: 'right',
    },
    css: `
header{margin-bottom:10pt}
h1{font-size:1.9em;font-variant:small-caps;letter-spacing:.5pt;font-weight:normal}
h2{font-size:1.05em;font-weight:700;color:var(--accent)}
.eb .md{padding-left:1.2em}`,
  },
  minimal: {
    label: 'Minimal',
    description: 'Light headings, no rules, plenty of white space.',
    defaults: {
      accent: '#555555',
      font: 'sans',
      size: 10,
      spacing: 'relaxed',
      margins: 'wide',
      dates: 'right',
    },
    css: `
header{margin-bottom:12pt}
h1{font-size:2.3em;font-weight:300;letter-spacing:-.3pt}
.headline{color:#555}
h2{font-size:1em;font-weight:600;color:var(--accent)}
.when{color:#777}`,
  },
}

/** The design's defaults under a CV's own choices (null or missing = default). */
export function resolveTheme(layout: CvLayout, own: CvTheme | null | undefined): ResolvedTheme {
  const out = { ...CV_DESIGNS[layout].defaults }
  for (const [k, v] of Object.entries(own ?? {})) {
    if (v != null) (out as Record<string, unknown>)[k] = v
  }
  return out
}

function entryHtml(e: ResolvedEntry, datesLeft: boolean): string {
  const title = e.url
    ? `<a href="${escapeHtml(e.url)}">${escapeHtml(e.title)}</a>`
    : escapeHtml(e.title)
  const org = [e.org, e.location].filter((x) => x?.trim()).map((x) => escapeHtml(x!))
  const when = dates(e)
  const whenHtml = when ? `<span class="when">${escapeHtml(when)}</span>` : ''
  const head = `<span><strong>${title}</strong>${
    org.length ? ` <span class="org">· ${org.join(', ')}</span>` : ''
  }</span>`
  const desc = e.description?.trim() ? `<div class="md">${markdownToHtml(e.description)}</div>` : ''
  return datesLeft
    ? `<div class="entry">${whenHtml || '<span class="when"></span>'}<div class="eb"><div class="row">${head}</div>${desc}</div></div>`
    : `<div class="entry"><div class="eb"><div class="row">${head}${whenHtml}</div>${desc}</div></div>`
}

function sectionHtml(s: ResolvedSection, datesLeft: boolean): string {
  const body =
    s.kind === 'text'
      ? `<div class="md">${markdownToHtml(s.body)}</div>`
      : s.entries.map((e) => entryHtml(e, datesLeft)).join('')
  const cls = s.kind !== 'text' && s.numbered ? ' class="numbered"' : ''
  return `<section${cls}><h2>${escapeHtml(s.title)}</h2>${body}</section>`
}

/** The CV as a self-contained, printable HTML page (all text escaped). */
export function renderCvHtml(model: CvModel): string {
  const h = model.header
  const t = model.theme
  const design = CV_DESIGNS[model.layout]
  const sidebar = model.layout === 'sidebar'
  const [my, mx] = MARGINS[t.margins]
  const sp = SPACING[t.spacing]
  const contactItems = [
    h.email,
    h.phone,
    h.location,
    ...(h.links ?? []).map((l) => l.label || l.url),
  ]
    .filter((x) => x?.trim())
    .map((x) => escapeHtml(x!))
  const visible = visibleSections(model)
  const datesLeft = t.dates === 'left'
  const head = `<header>${h.fullName ? `<h1>${escapeHtml(h.fullName)}</h1>` : ''}${
    h.headline ? `<div class="headline">${escapeHtml(h.headline)}</div>` : ''
  }${!sidebar && contactItems.length ? `<div class="contact">${contactItems.join(' · ')}</div>` : ''}</header>`
  const summary = model.summary?.trim()
    ? `<div class="summary md">${markdownToHtml(model.summary)}</div>`
    : ''
  const main = visible
    .filter((s) => !sidebar || !s.side)
    .map((s) => sectionHtml(s, datesLeft))
    .join('')
  let body: string
  if (sidebar) {
    const side = visible
      .filter((s) => s.side)
      .map((s) => sectionHtml(s, false))
      .join('')
    const contact = contactItems.length
      ? `<section><h2>Contact</h2><div class="contact">${contactItems.map((c) => `<div>${c}</div>`).join('')}</div></section>`
      : ''
    body = `<div class="bg"></div><div class="cols"><aside>${contact}${side}</aside><main>${head}${summary}${main}</main></div>`
  } else {
    body = `${head}${summary}${main}`
  }
  // Sidebar: no page margins, so the tinted column reaches every edge; the
  // columns' own padding repeats on each page (box-decoration-break: clone).
  const pageMargin = sidebar ? '0' : `${my} ${mx}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(
    h.fullName || model.name,
  )}</title><style>
@page{size:${PAGE[model.paper]};margin:${pageMargin}}
:root{--accent:${t.accent};--mx:${mx};--my:${my};--g:${sp.gap}}
*{box-sizing:border-box}
html,body{margin:0;padding:0;color:#111;background:#fff}
body{font-family:${CV_FONT_STACKS[t.font].stack};font-size:${t.size}pt;line-height:${sp.lh}}
h1,h2,p,ul{margin:0}
h2{margin:calc(var(--g)*12pt) 0 calc(var(--g)*5pt);break-after:avoid}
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
.entry{break-inside:avoid;margin:0 0 calc(var(--g)*6pt)}
.dl .entry{display:grid;grid-template-columns:21mm 1fr;column-gap:8pt}
.dl .when{white-space:normal;font-size:.92em}
.numbered{counter-reset:n}
.numbered .entry{counter-increment:n}
.numbered .eb{position:relative;padding-left:1.8em}
.numbered .eb::before{content:counter(n) ".";position:absolute;left:0}
${design.css}
@media screen{body{padding:${pageMargin}}}
</style></head><body${datesLeft ? ' class="dl"' : ''}>${body}</body></html>`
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
    s.entries.forEach((e, i) => {
      const meta = [e.org, e.location, dates(e)].filter((x) => x?.trim()).join(' · ')
      out.push('', `${s.numbered ? `${i + 1}. ` : ''}**${e.title}**${meta ? ` — ${meta}` : ''}`)
      if (e.description?.trim()) out.push(e.description.trim())
    })
  }
  return out.join('\n').trim() + '\n'
}
