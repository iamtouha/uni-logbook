// Markdown renderings for MCP resources.
import type { programSummary, upcomingEvents } from '@uni/core'

type Summary = Awaited<ReturnType<typeof programSummary>>
type Upcoming = Awaited<ReturnType<typeof upcomingEvents>>

const show = (v: unknown): string =>
  v === null || v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v)

function when(e: Upcoming['events'][number]): string {
  const home = `${e.home.date}${e.home.time ? ` ${e.home.time}` : ''}`
  const local = `${e.local.date}${e.local.time ? ` ${e.local.time}` : ''} ${e.local.timezone}`
  return `${home} (${local})`
}

export function programMarkdown(s: Summary): string {
  const p = s.program
  const lines = [
    `# ${p.university} — ${p.programName}`,
    '',
    [p.department, p.degree, p.country, p.city, p.intake].filter(Boolean).join(' · '),
    '',
    `- Stage: ${p.stage} · Priority: ${p.priority}`,
    `- Funding: ${p.fundingModel}${p.fundingNotes ? ` — ${p.fundingNotes}` : ''}`,
  ]
  if (p.tags.length) lines.push(`- Tags: ${p.tags.join(', ')}`)
  if (p.programUrl) lines.push(`- Program page: ${p.programUrl}`)
  if (s.rankings.length)
    lines.push(
      `- Rankings: ${s.rankings.map((r) => `${r.system} ${r.year ?? ''} ${r.rank}`).join('; ')}`,
    )
  if (s.requirements.length) {
    lines.push('', '## Requirements')
    for (const r of s.requirements) {
      const flags = [
        'unverified' in r ? 'not verified' : null,
        'estimated' in r ? 'estimated' : null,
      ]
        .filter(Boolean)
        .join(', ')
      const elig =
        'eligibility' in r && r.eligibility ? ` — eligibility: ${r.eligibility.result}` : ''
      lines.push(`- ${r.label}: ${show(r.value)}${flags ? ` (${flags})` : ''}${elig}`)
    }
  }
  if (s.dates.length) {
    lines.push('', '## Dates')
    for (const d of s.dates) lines.push(`- ${d.label ?? d.kind}: ${when(d)}`)
  }
  if (s.contacts.length) {
    lines.push('', '## People')
    for (const c of s.contacts) {
      lines.push(`- ${c.name}${c.lab ? ` (${c.lab})` : ''}${c.email ? ` <${c.email}>` : ''}`)
      for (const o of c.outreach)
        lines.push(
          `  - ${o.sentAt} “${o.subject ?? ''}” — ${o.replyStatus}${o.overdue ? ' (follow-up overdue)' : ''}`,
        )
    }
  }
  lines.push(
    '',
    '## Letters',
    `${s.letters.received} of ${s.letters.required ?? '?'} in${s.letters.missing ? ' — missing letters' : ''}`,
  )
  for (const l of s.letters.requests) lines.push(`- ${l.recommender}: ${l.status}`)
  if (s.checklist.length) {
    lines.push('', '## Checklist')
    for (const c of s.checklist)
      lines.push(`- [${c.status === 'done' ? 'x' : ' '}] ${c.title} (${c.status})`)
  }
  if (p.notes) lines.push('', '## Notes', p.notes)
  return `${lines.join('\n')}\n`
}

export function calendarMarkdown(u: Upcoming): string {
  const lines = [
    `# Next ${u.days} days`,
    '',
    `Times in ${u.homeTimezone}; today is ${u.today}.`,
    '',
  ]
  if (u.events.length === 0) lines.push('Nothing due.')
  for (const e of u.events) {
    const who = e.program ? `${e.program.university} — ${e.program.programName}` : ''
    const flag = 'unverified' in e ? ' (unverified)' : ''
    lines.push(`- ${when(e)} · ${e.label ?? e.kind.replaceAll('_', ' ')} · ${who}${flag}`)
  }
  return `${lines.join('\n')}\n`
}
