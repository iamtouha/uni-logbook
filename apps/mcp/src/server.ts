// The Uni Logbook MCP server: a thin layer over @uni/core. Tools, write modes,
// change logging and undo all live in core; this file only registers them and
// turns results into MCP content.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import {
  CoreError,
  READ_OPS,
  WRITE_OPS,
  getProfile,
  listFieldDefinitions,
  listPrograms,
  listTemplates,
  missingItems,
  programSummary,
  requestWrite,
  upcomingEvents,
  type Clock,
  type Ctx,
  type Tracker,
  type WriteOutcome,
} from '@uni/core'
import { calendarMarkdown, programMarkdown } from './markdown.ts'

export const SERVER_NAME = 'uni-logbook'
export const SERVER_VERSION = '0.1.0'

export type ServerOptions = {
  /** One server process = one MCP session in the change log. */
  sessionId?: string
  clock?: Clock
  /** Tools not to offer (the self-hosted server leaves out add_file, which reads a local path). */
  exclude?: readonly string[]
}

const json = (v: unknown) => JSON.stringify(v)

function text(t: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) }
}

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'issues' in err) {
    const issue = (err as { issues: { path: PropertyKey[]; message: string }[] }).issues[0]
    if (issue) return `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`
  }
  if (err instanceof CoreError) return err.message
  const cause = (err as { cause?: { message?: string } }).cause?.message
  if (cause?.includes('UNIQUE')) return 'That already exists'
  return err instanceof Error ? err.message : String(err)
}

/** One-line summary on top of a read tool's JSON. */
function readSummary(name: string, r: unknown): string {
  const o = r as Record<string, unknown>
  switch (name) {
    case 'list_programs':
      return `${String(o.count)} program(s)`
    case 'upcoming_events':
      return `${(o.events as unknown[]).length} date(s) in the next ${String(o.days)} days (home zone ${String(o.homeTimezone)}, today ${String(o.today)})`
    case 'missing_items': {
      const n = (k: string) => (o[k] as unknown[]).length
      return `${n('overdueFollowUps')} overdue follow-up(s), ${n('missingLetters')} program(s) missing letters, ${n('eligibilityFailures')} eligibility failure(s), ${n('unverifiedValues')} program(s) with unverified values, ${n('unverifiedDates')} unverified date(s)`
    }
    case 'list_expenses':
      return `${(r as unknown[]).length} expense(s)`
    case 'spending_summary':
      return o.homeCurrency
        ? `Paid ${String(o.paid)} ${String(o.homeCurrency)}, planned ${String(o.planned)} ${String(o.homeCurrency)}`
        : 'No home currency set: totals are by currency'
    case 'convert_currency':
      return `${String(o.amount)} ${String(o.from)} = ${String(o.result)} ${String(o.to)}`
    case 'get_digest':
      return `Digest for ${String(o.today)}`
    case 'list_contacts':
      return `${(r as unknown[]).length} contact(s)`
    case 'list_cvs':
      return `${(r as unknown[]).length} CV(s)`
    case 'get_cv':
      return `CV “${String(o.name)}”`
    case 'list_files':
      return `${(o.files as unknown[]).length} file(s)`
    case 'list_deleted':
      return `${(o.items as unknown[]).length} item(s) in Recently Deleted`
    case 'list_fields':
    case 'list_templates':
      return `${(r as unknown[]).length} ${name === 'list_fields' ? 'field(s)' : 'template(s)'}`
    case 'get_program': {
      const p = (o.program ?? {}) as Record<string, unknown>
      return `${String(p.university)} — ${String(p.programName)}`
    }
    case 'search': {
      const n = (k: string) => (o[k] as unknown[]).length
      return `${n('programs')} program(s), ${n('contacts')} contact(s), ${n('outreach')} email(s)`
    }
    default:
      return name.replaceAll('_', ' ')
  }
}

function writeText(o: WriteOutcome): string {
  switch (o.status) {
    case 'preview':
      return `Preview — ${o.summary}. Nothing changed; call again with confirm: true to apply.\n${json(o.result)}`
    case 'pending':
      return `Queued for approval in Uni Logbook — ${o.summary}. The user approves or rejects it in the app (MCP → Pending). Change id ${o.id}; check it with get_change_status.`
    case 'applied':
      return `Done — ${o.summary}. Change id ${o.id} (the user can undo it in the app).\n${json(o.result)}`
  }
}

/**
 * `tracker` may be a function: the self-hosted server (apps/server) shares the
 * app's connection, which a backup restore replaces.
 */
export function createServer(
  tracker: Tracker | (() => Tracker),
  options: ServerOptions = {},
): McpServer {
  const currentTracker = typeof tracker === 'function' ? tracker : () => tracker
  const sessionId = options.sessionId ?? crypto.randomUUID()
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Uni Logbook: the user's university applications (programs, custom requirement fields, dates, professor outreach, recommendation letters, checklists, spending, CVs and stored files). Dates are stored in the university's time zone and returned converted to the user's. Writes may need the user's approval in the app (write mode ask); pass unverified: true to mark a value or date as not verified (off by default). Delete tools only move items to Recently Deleted, where the user (or restore_item) can bring them back until the app removes them for good after a set number of days.",
    },
  )
  const ctx = (): Ctx => ({
    tracker: currentTracker(),
    actor: 'mcp',
    clientName: server.server.getClientVersion()?.name ?? null,
    sessionId,
    ...(options.clock ? { clock: options.clock } : {}),
  })

  for (const [name, op] of Object.entries(READ_OPS)) {
    if (options.exclude?.includes(name)) continue
    server.registerTool(
      name,
      { description: op.description, inputSchema: op.input, annotations: { readOnlyHint: true } },
      async (args: unknown) => {
        try {
          const r = await op.run(ctx(), op.input.parse(args ?? {}) as never)
          return text(`${readSummary(name, r)}\n${json(r)}`)
        } catch (err) {
          return text(errorMessage(err), true)
        }
      },
    )
  }

  for (const [name, op] of Object.entries(WRITE_OPS)) {
    if (options.exclude?.includes(name)) continue
    server.registerTool(
      name,
      {
        description: op.description,
        inputSchema: op.input,
        annotations: {
          readOnlyHint: false,
          destructiveHint: name.startsWith('delete_'),
          openWorldHint: false,
        },
      },
      async (args: unknown) => {
        try {
          return text(writeText(await requestWrite(ctx(), name, args)))
        } catch (err) {
          return text(errorMessage(err), true)
        }
      },
    )
  }

  server.registerResource(
    'program',
    new ResourceTemplate('tracker://programs/{id}', {
      list: async () => ({
        resources: (await listPrograms(ctx(), {})).map((p) => ({
          uri: `tracker://programs/${p.id}`,
          name: `${p.university} — ${p.programName}`,
          mimeType: 'text/markdown',
        })),
      }),
    }),
    { description: 'One program as a markdown summary', mimeType: 'text/markdown' },
    async (uri, { id }) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: programMarkdown(await programSummary(ctx(), String(id))),
        },
      ],
    }),
  )

  server.registerResource(
    'upcoming',
    'tracker://calendar/upcoming',
    { description: 'Dates in the next 30 days', mimeType: 'text/markdown' },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: calendarMarkdown(await upcomingEvents(ctx(), { days: 30 })),
        },
      ],
    }),
  )

  server.registerResource(
    'schema',
    'tracker://schema',
    {
      description: 'Custom field definitions and templates: what set_field_value can set',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: json({
            fields: await READ_OPS.list_fields.run(ctx(), {}),
            templates: await READ_OPS.list_templates.run(ctx(), {}),
          }),
        },
      ],
    }),
  )

  const user = (t: string) => ({
    messages: [{ role: 'user' as const, content: { type: 'text' as const, text: t } }],
  })

  server.registerPrompt(
    'draft_professor_email',
    {
      description:
        'Draft a first email to a professor about a program, using their research fit and my profile',
      argsSchema: { program_id: z.string(), contact_id: z.string() },
    },
    async ({ program_id, contact_id }) => {
      const program = await programSummary(ctx(), program_id)
      const contact = program.contacts.find((c) => c.id === contact_id)
      if (!contact) throw new CoreError('That contact is not linked to this program')
      const profile = await getProfile(ctx())
      return user(
        [
          `Draft a short, specific first email to ${contact.name} about ${program.program.programName} at ${program.program.university}.`,
          'Use their research and how my background fits it; ask about openings and funding. No flattery, under 200 words, with a subject line.',
          'Do not log it as sent: I will send it myself, then you can call log_outreach.',
          `\nContact:\n${json(contact)}`,
          `\nProgram:\n${json(program.program)}`,
          `\nMy profile:\n${json({ testScores: profile.testScores, gpas: profile.gpas, degreesHeld: profile.degreesHeld })}`,
        ].join('\n'),
      )
    },
  )

  server.registerPrompt(
    'log_emails_from_mailbox',
    {
      description:
        'Log my emails to contacts and their replies from my mailbox (needs a mail connector in this client)',
      argsSchema: {
        since: z
          .string()
          .optional()
          .describe('Look at mail from this date on (YYYY-MM-DD); default the last 30 days'),
      },
    },
    async ({ since }) =>
      user(
        [
          `Bring my outreach log up to date from my mailbox, for mail ${since ? `since ${since}` : 'from the last 30 days'}.`,
          '1. Call list_contacts to get my contacts and their email addresses.',
          '2. With the mail connector, find emails I sent to those addresses (my Sent folder) and emails I received from them.',
          '   Also look for emails I sent to professors or admissions staff who are not contacts yet, and ask me before logging those.',
          '3. Call log_email once per email, oldest first, with its headers as the connector gives them (messageId, inReplyTo and references when available).',
          '   Set direction: sent for my emails, received for theirs. For a reply, set replyStatus from what it says (positive, no_funding, negative or no_reply).',
          '4. Skip newsletters, automated mail and emails that are not about my applications.',
          '5. Finish with a short list: what was logged, which replies were recorded, and anything skipped or unmatched.',
          'If no mail connector is available, say so and stop.',
        ].join('\n'),
      ),
  )

  server.registerPrompt(
    'compare_programs',
    {
      description: 'Compare programs side by side (requirements, deadlines, funding, fit)',
      argsSchema: { ids: z.string().describe('Program ids, comma-separated') },
    },
    async ({ ids }) => {
      const list = ids.split(/[\s,]+/).filter(Boolean)
      if (list.length < 2) throw new CoreError('Give at least two program ids')
      const programs = await Promise.all(list.map((id) => programSummary(ctx(), id)))
      return user(
        [
          'Compare these programs for me in a table: deadline (in my time zone), requirements and whether I meet them, funding, letters still missing, stage. Then say which to prioritise and why. Point out unverified values.',
          ...programs.map((p) => `\n${json(p)}`),
        ].join('\n'),
      )
    },
  )

  server.registerPrompt(
    'weekly_review',
    { description: "What's due, what's stale, and what needs verifying" },
    async () => {
      const [upcoming, missing] = await Promise.all([
        upcomingEvents(ctx(), { days: 14 }),
        missingItems(ctx()),
      ])
      return user(
        [
          'Give me my weekly application review: (1) what is due in the next 14 days, soonest first; (2) overdue follow-ups and missing letters, with the next action for each; (3) eligibility problems; (4) unverified values and dates I should check, most urgent first. Be brief.',
          `\nUpcoming:\n${json(upcoming)}`,
          `\nNeeds attention:\n${json(missing)}`,
        ].join('\n'),
      )
    },
  )

  server.registerPrompt(
    'daily_briefing',
    { description: "Today's digest turned into a short plan for the day" },
    async () => {
      const d = (await READ_OPS.get_digest.run(ctx(), {})) as { markdown: string }
      return user(
        [
          "Here is today's digest from my application tracker. Turn it into a short plan for today: the few things to do first and why (deadlines in my time zone, overdue payments and follow-ups, missing letters), then anything that can wait. Be brief.",
          `\n${d.markdown}`,
        ].join('\n'),
      )
    },
  )

  server.registerPrompt(
    'extract_program_from_text',
    {
      description: 'Turn pasted program page text into a create_program call',
      argsSchema: {
        text: z.string().describe('Text copied from the program page'),
        source_url: z.string().optional().describe('Where the text came from'),
      },
    },
    async ({ text: pasted, source_url }) => {
      const [fields, templates] = await Promise.all([
        listFieldDefinitions(ctx(), {}),
        listTemplates(ctx()),
      ])
      return user(
        [
          'Extract the program from the page text below and call create_program once.',
          '- Fill built-ins (university, department, programName, country, city, degree, degreeLevel, intake, programUrl, tuition, fundingModel) only from the text.',
          '- Put requirements in fieldValues using only these existing field keys and value shapes (call define_field first only if something important has no field):',
          json(await READ_OPS.list_fields.run(ctx(), {})),
          `- Templates that may fit (pass names in templates): ${templates.map((t) => t.name).join(', ') || 'none'}.`,
          '- Add dates with the time zone where the university is; set isEstimated: true for anything inferred.',
          `- Set sourceUrl on every value and date${source_url ? ` (${source_url})` : ''}.`,
          `- ${fields.length} fields exist; do not invent values.`,
          `\nPage text:\n${pasted}`,
        ].join('\n'),
      )
    },
  )

  return server
}
