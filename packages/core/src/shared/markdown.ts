// The small Markdown subset CV text is written in. Parsed to a tiny tree, so
// the renderer can draw it with React and renderCvHtml can print it as
// escaped HTML; raw HTML in the text is never passed through.
//
// Supported: paragraphs (blank line between), `- ` / `* ` / `+ ` bullets,
// **bold**, *italic* / _italic_, [text](https://link), line breaks inside a
// paragraph. Headings lose their `#`s, images keep only their alt text.

export type MdInline = { text: string; bold?: boolean; italic?: boolean; href?: string }
export type MdBlock = { type: 'p'; lines: MdInline[][] } | { type: 'ul'; items: MdInline[][] }

const BULLET = /^\s*[-*+]\s+/

export function parseMarkdown(md: string | null | undefined): MdBlock[] {
  if (!md?.trim()) return []
  const blocks: MdBlock[] = []
  const chunks = md.replace(/\r\n?/g, '\n').split(/\n\s*\n/)
  for (const chunk of chunks) {
    const lines = chunk.split('\n').filter((l) => l.trim())
    if (lines.length === 0) continue
    let para: MdInline[][] = []
    let list: MdInline[][] | null = null
    const flushPara = () => {
      if (para.length) blocks.push({ type: 'p', lines: para })
      para = []
    }
    const flushList = () => {
      if (list?.length) blocks.push({ type: 'ul', items: list })
      list = null
    }
    for (const raw of lines) {
      if (BULLET.test(raw)) {
        flushPara()
        list ??= []
        list.push(parseInline(raw.replace(BULLET, '')))
      } else if (list && /^\s+/.test(raw)) {
        // An indented line continues the bullet above it.
        const last = list[list.length - 1]!
        last.push({ text: ' ' }, ...parseInline(raw.trim()))
      } else {
        flushList()
        para.push(parseInline(raw.replace(/^\s*#{1,6}\s+/, '').trim()))
      }
    }
    flushPara()
    flushList()
  }
  return blocks
}

type Marks = Pick<MdInline, 'bold' | 'italic' | 'href'>

const PATTERNS: { re: RegExp; apply: (m: RegExpExecArray, marks: Marks) => MdInline[] }[] = [
  // Image: keep the alt text only.
  { re: /!\[([^\]]*)\]\([^)]*\)/, apply: (m, marks) => parseInline(m[1]!, marks) },
  {
    re: /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/,
    apply: (m, marks) => parseInline(m[1]!, { ...marks, href: m[2]! }),
  },
  { re: /\*\*(.+?)\*\*/, apply: (m, marks) => parseInline(m[1]!, { ...marks, bold: true }) },
  { re: /__(.+?)__/, apply: (m, marks) => parseInline(m[1]!, { ...marks, bold: true }) },
  {
    re: /(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/,
    apply: (m, marks) => parseInline(m[1]!, { ...marks, italic: true }),
  },
  {
    re: /(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/,
    apply: (m, marks) => parseInline(m[1]!, { ...marks, italic: true }),
  },
]

function parseInline(text: string, marks: Marks = {}): MdInline[] {
  const out: MdInline[] = []
  let rest = text
  while (rest) {
    let best: { m: RegExpExecArray; p: (typeof PATTERNS)[number] } | null = null
    for (const p of PATTERNS) {
      const m = p.re.exec(rest)
      if (m && (!best || m.index < best.m.index)) best = { m, p }
    }
    if (!best) {
      out.push({ text: rest, ...marks })
      break
    }
    if (best.m.index > 0) out.push({ text: rest.slice(0, best.m.index), ...marks })
    out.push(...best.p.apply(best.m, marks))
    rest = rest.slice(best.m.index + best.m[0].length)
  }
  return out
}

/** The text with all marks removed (one line per paragraph line or bullet). */
export function markdownToPlain(md: string | null | undefined): string {
  return parseMarkdown(md)
    .flatMap((b) =>
      b.type === 'p' ? b.lines.map((l) => inlineText(l)) : b.items.map((i) => `• ${inlineText(i)}`),
    )
    .join('\n')
}

function inlineText(parts: MdInline[]): string {
  return parts.map((p) => p.text).join('')
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function inlineHtml(parts: MdInline[]): string {
  return parts
    .map((p) => {
      let h = escapeHtml(p.text)
      if (p.italic) h = `<em>${h}</em>`
      if (p.bold) h = `<strong>${h}</strong>`
      if (p.href) h = `<a href="${escapeHtml(p.href)}">${h}</a>`
      return h
    })
    .join('')
}

/** Escaped HTML for the parsed text. */
export function markdownToHtml(md: string | null | undefined): string {
  return parseMarkdown(md)
    .map((b) =>
      b.type === 'p'
        ? `<p>${b.lines.map(inlineHtml).join('<br>')}</p>`
        : `<ul>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ul>`,
    )
    .join('')
}
