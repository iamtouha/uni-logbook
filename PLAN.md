# Uni Application Tracker — Build Plan (v2.1)

A **local desktop app (Electron)** for tracking applications to **any academic program**: bachelor's, master's, PhD, diplomas and certificates, exchange semesters, postdocs, fellowships and scholarships, in any country. Nothing about a degree type or region is built in. Each program's requirements are **custom fields** that I define. A **calendar** shows when applications open, the deadlines, interviews and follow-ups. A built-in **MCP server** lets LLM clients (Claude Desktop, Claude Code and others) read and update the tracker.

It replaces `Application_Tracker_2027.xlsx`. This file is meant to be read by Claude Code; build it phase by phase (section 8).

**Changes in v2.1 (decided 28 Nov 2026):**
- **No built-in tiers.** There are no tier rules, no computed tier and no `tier_override`. A tier is just a custom `select` field (e.g. `tier` with options high / medium / low). Any field can be marked **show as tag**, and is then shown in lists, the table and the calendar as a `key:value` chip, e.g. `tier:high`.
- **Database driver: `node:sqlite`** (built into Node 24 and into Electron's Node). No native module, so no `better-sqlite3` and no `@electron/rebuild`. The MCP server runs on plain Node 24.
- **MCP default write mode: ask.**
- The UI is a **native macOS-style app** (sidebar source list, compact toolbars, tables, inspectors, sheets), not a web page. Design canvas: Uni Application Tracker artifact.

---

## 1. Goals and non-goals

**Goals**
1. **Works for any academic program, anywhere.** Programs differ in what they ask for, how intakes work, currencies, grading scales and portals. So requirements are not hard-coded columns. I set up each program's requirements from fields I define, then **save that setup as a template** (e.g. "US programs", "PhD", "Scholarship X") to reuse on the next program.
2. **Never miss a date.** Application opening dates, several deadlines per program, interviews and decision dates. Each is stored in the university's time zone and shown in mine (Asia/Dhaka), in a calendar view and on a dashboard, with desktop notifications.
3. **Professor outreach and recommendation letters.** Track the emails I've sent, follow-ups due, and which letters are still missing before each deadline.
4. **A verification trail.** Every requirement value can carry a source URL, a verified flag and a "checked on" date, so guessed values stand out.
5. **LLM access via MCP.** An LLM can answer "what's due in the next 2 weeks?", "add this program from this page I pasted" or "log that Prof. X replied", working on my real data. All of its writes are logged and can be undone.
6. **Local and private.** One SQLite file on my Mac, no account and no cloud. Import from and export to `.xlsx`/CSV. Self-hosting on my own server is optional (phase 9): the same app in a browser, behind a login I run, never a hosted service.

**Non-goals (for now):** multiple users or sync; storing portal passwords (never); scraping university sites inside the app (an LLM can do the research and then write the results through MCP).

---

## 2. Stack

| Layer | Choice | Notes |
|---|---|---|
| Shell | **Electron** via **electron-vite**, with TypeScript strict | `contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer |
| UI | React + Tailwind with the app's own native macOS-style controls (`apps/desktop/src/renderer/src/ui`); TanStack Table v9 (grid); **FullCalendar** (`@fullcalendar/react`, MIT core: dayGrid, timeGrid, list) | shadcn/ui dropped: its web look fights the native style |
| DB | **SQLite via `node:sqlite`** + **Drizzle ORM** (`sqlite-proxy` driver over `node:sqlite`) and drizzle-kit migrations | WAL mode on, because the app and the MCP server open the same file |
| Validation | `zod`, shared by the IPC layer, forms and MCP tool schemas | |
| Dates | `date-fns` + `date-fns-tz` | |
| Import/export | `exceljs` (xlsx with hyperlinks), `papaparse` (CSV), `ics` | |
| MCP | `@modelcontextprotocol/sdk` (TypeScript), stdio transport | |
| Packaging | `electron-builder` → macOS `.dmg` (Apple silicon only) and Windows NSIS installer | No native modules to rebuild |
| Tests | Vitest (core + MCP), Playwright for Electron (a few end-to-end flows) | |

### Repo layout (npm workspaces)
```
packages/core/      # schema, migrations, domain logic (dates, requirements, tags), zod types — no Electron imports
apps/desktop/       # Electron main + preload + React renderer
apps/mcp/           # MCP server (stdio); uses packages/core directly against the same DB file
fixtures/           # Application_Tracker_2027.synthetic.xlsx (committed, fictional rows) + the real
                    # Application_Tracker_2027.xlsx (gitignored: personal data; its test skips when absent)
```
**Rule:** all business logic lives in `packages/core`. The Electron main process and the MCP server are thin layers on top of it, so the UI and LLMs always follow the same rules.

### Where the data lives
- DB: `tracker.db` in a data folder the user chooses on first launch (asked before anything opens; Database → Data folder switches it and restarts). The choice is stored in `data-location.json` in Electron's `userData` (`core/paths.ts`: `readDataLocation`, `resolveDbPath`). The app and the MCP server both honour the `TRACKER_DB` env var first.
- Backups: made only by hand, as a `.zip` with `manifest.json`, `tracker.db` and `files/` (`core/db/archive.ts`). Importing one first saves the current data as `before-import.zip` in the data folder, replacing the previous one.

### SQLite driver (decided)
`node:sqlite` ships with Node 24 and with the Node inside Electron, so one code path in `packages/core` serves both the app and the MCP server, with nothing to compile. Drizzle talks to it through the `sqlite-proxy` driver. Migrations are generated by drizzle-kit and bundled into a TS module, so no migration files are read from disk at runtime.

---

## 3. Data model

All tables have `id` (uuid), `created_at`, `updated_at` and `deleted_at` (soft delete).

### Built-in, typed entities (true for every program)

**program**
- `university`, `department`, `program_name`, `country`, `city`
- `degree`: free text with suggestions taken from what I've entered before (PhD, MSc, MEng, MA, MRes, BSc, LLM, Diploma…)
- `program_type`: `degree | exchange | short_course | postdoc | fellowship | scholarship | other`
- `degree_level`: `bachelors | masters | doctoral | postdoctoral | diploma_certificate | none | other`
- `intake`: free text (e.g. "Fall 2027", "WS 2027/28", "April 2027", "Semester 1 2027"), plus an optional `intake_start` date
- `language_of_instruction`, `duration_months`, `program_url`, `portal_url`, `portal_username`
- `tuition`: amount + currency + period
- `funding_model`: `central | professor_grant | mixed | scholarship | self_funded | unknown`, plus `funding_notes`
- `priority` (1–5), `tags` (JSON), `notes` (markdown)
- `stage`: `researching | contacting | preparing | submitted | interview | offer | accepted | rejected | declined | withdrawn`

**ranking**: zero or more per program. Informational only (no tier is computed from it).
- `system` (QS, THE, ARWU, national, subject ranking, …), `year`
- `rank_text` (as published: "20", "=228", "701–710"), `rank_min` (int, parsed lower bound)

**contact** (`name`, `email`, `role`, `profile_url`, `lab_name`, `lab_url`, `research_fit`) and **program_contact** (many-to-many).

**outreach**
- `contact_id`, `program_id?`, `sent_at`, `subject`, `summary`
- `reply_status`: `waiting | positive | no_funding | negative | no_reply`, `replied_at`
- `follow_up_due`, `next_step`

**recommender** (`name`, `email`, `relation`) and **letter_request** (`recommender_id`, `program_id`, `requested_at`, `status: pending | invited | submitted | confirmed`, `reminder_due`).

**checklist_item**
- `program_id`, `title`, `status: todo | in_progress | done | not_needed`, `due_date?`, `link`
- `field_value_id?`: set when the item comes from a document-type requirement

**my_profile** (single row): home time zone, test scores (e.g. IELTS overall + 4 bands, GRE, TOEFL; each with a test date and expiry), GPA(s), degrees held. Used to check requirements automatically.

### Flexible requirements: custom fields

**field_definition**
- `key` (slug, unique), `label`, `group` (e.g. Tests, Documents, Eligibility, Funding, Other), `help_text`
- `type`, one of:
  - `text`, `long_text`, `number`, `boolean`, `date`, `url`
  - `select` / `multi_select` (with `options` JSON)
  - `count` (e.g. number of LORs), `money` (amount + currency)
  - `test_requirement`: `{test: "IELTS", overall: 6.5, min_band: 6.0, bands: {W: 6.0}}`. Compared against `my_profile`.
  - `document`: a requirement that is something to submit (SOP, CV, writing sample, portfolio). Produces a checklist item.
  - `policy`: `required | optional | not_required | not_accepted | unknown`, for things like the GRE, an interview or an application fee waiver
- `applies_to` (JSON filter: `degree_level[]`, `country[]`; empty = all)
- `show_in_table` (default visibility), `sort_order`
- `show_as_tag` (bool): the value is shown as a `key:value` chip in lists, the table and the calendar (e.g. `tier:high`). Mainly for `select` fields; a `multi_select` shows one chip per value.
- `scope`: `global` or `program:<id>`, for a one-off field that only one program has

**field_value**
- `program_id`, `field_id`, `value` (JSON, validated against the field type by zod in `core`)
- `source_url`, `unverified` (bool, set by hand, default off), `checked_at`, `is_estimated` (bool), `note`

**requirement_template**: a saved, reusable requirement setup. I make templates myself; none are built in for any country or degree.
- Contents (`items` JSON):
  - the fields to include, with optional default values (e.g. GRE = `not_required`, LORs = 3)
  - default checklist items
  - optional default date events, written as a month and day with a time zone (e.g. "final deadline ~Dec 15, America/New_York"). They are created with `is_estimated = true`.
- Also: `name`, `description`, `tags`, `version`.
- **Two ways to make one:**
  1. **Save as template** from any program's Requirements tab. It copies that program's current field set (and, optionally, its values, checklist and dates) into a new template, e.g. "US programs".
  2. Build one from scratch in the Fields and templates screen.
- **Applying** to a new or existing program:
  - Pick one or more templates; they stack, e.g. "US programs" + "PhD" + "Fulbright".
  - A preview shows what will be added. Where two templates set the same field, the later one wins, and the preview shows the conflict.
  - Existing values are never overwritten without a prompt.
- **Templates stay linked to the programs made from them.** When I edit a template, the app lists those programs and offers to push the new fields to them, showing a diff first. Programs made from the template are never changed silently.
- **Sharing:** export and import templates as JSON, so I can reuse them on another machine or share them with friends who apply too.
- **Seeds:** only one optional neutral starter, "Basic application" (CV, transcripts, English test, LORs, application fee). Everything else comes from me.

I can add fields at any time, add a one-off field to a single program, and turn any program's setup into a new template.

**program_template** (`program_id`, `template_id`, `template_version`, `applied_at`): records which template versions shaped each program, so template updates can be offered later.

### Dates: one table drives the calendar

**date_event**
- `program_id?`, `contact_id?`, `outreach_id?`, `letter_request_id?`
- `kind`: `application_opens | priority_deadline | funding_deadline | final_deadline | scholarship_deadline | lor_deadline | document_deadline | interview | test_date | decision_expected | offer_response | follow_up | custom`, plus `label`
- `date` (date), `time?` (default 23:59 for deadlines), `timezone` (IANA, e.g. `America/New_York`)
- `end_date?`: for windows such as "applications open Sep 1 – Dec 15", stored as one span
- `is_estimated` (bool; e.g. inferred from last year), `source_url`, `unverified` (bool, set by hand, default off), `note`
- `remind_days_before` (JSON, default `[14, 7, 2, 0]`)

Follow-ups and letter reminders are generated automatically as `date_event` rows when an outreach or letter request is saved. Editing the source record updates the event.

### Audit log (needed for MCP)
**change_log**
- `at`, `actor` (`ui | mcp | import`), `client_name` (the MCP client's name, when given), `session_id`
- `entity`, `entity_id`, `op` (`create | update | delete | purge`), `before` (JSON), `after` (JSON), `undone_at`, `purged_at` (set, with `before`/`after` cleared, when the row was removed for good from Recently Deleted; such changes cannot be undone)

Any `mcp` change can be undone from the UI: per change, or "undo everything from this MCP session".

### CVs and files (Phase 8)
- **cv**: a master (`base_id` null) owns its sections and entries; a program CV (`base_id` + `program_id`, one per master and program) owns only an `overlay` JSON: hidden sections and entries, section and entry order, and text overrides by path (`summary`, `section:<id>.title|body`, `entry:<id>.title|description`), each with a hash of the master text it replaced, so a later master change shows as "Master changed". Also `name`, `layout` (the design: `classic | compact | modern | sidebar | academic | scholar | minimal`), `paper` (`a4 | letter`), `theme` JSON (overrides of the design's defaults: `accent` #rrggbb, `font` `serif | book | sans | humanist`, `size` pt, `spacing`, `margins`, `dates` `right | left`; null or missing = the design's default), `header` JSON (name, headline, email, phone, location, links) and `summary` (Markdown). A program CV always prints with its master's design, paper and theme.
- **cv_section** (`cv_id`, `title`, `kind`: `entries | text | profile_degrees | profile_tests`, `body` Markdown, `side` (side column of the Sidebar design), `numbered` (numbered entries, e.g. publications), `sort_order`) and **cv_entry** (`section_id`, `title`, `org`, `location`, `start`, `end` as free text, `url`, `description` Markdown, `tags`, `sort_order`). Profile sections fill in live from `my_profile`. Nothing degree- or country-specific is built in; a new CV can start with neutral Education, Experience and Skills sections.
- **file**: a stored document (`name`, `original_name`, `ext`, `mime`, `size`, `sha256`, `kind` as free text, `note`, `source`: `upload | cv_export`, `cv_id`). The bytes live next to the database in `files/<sha[0..2]>/<sha>.<ext>`, shared by identical files and never removed by a soft delete; "Clean Up Unused Files" removes bytes no row refers to.
- **file_link** (`file_id`, `program_id`, `checklist_item_id?`) and **cv_export_job** (a PDF the app still has to render, with who asked for it).
- Markdown is a small safe subset (paragraphs, `-` bullets, bold, italic, http(s) links), parsed in `core/shared/markdown.ts`; HTML is never passed through.

### Saved views
**saved_view** (`name`, `filter` JSON: built-in filters plus custom-field filters `{key, op, value}`, `columns` JSON: column ids with custom fields as `field:<key>`, `sort` JSON, `sort_order`).

### Settings
Key/value rows: follow-up days (10), notifications on/off, MCP write access (off / ask in-app / on; default **ask**), `trash_days` (30: how long Recently Deleted keeps items). The home time zone lives on `my_profile`.

### Rules enforced in `packages/core` (unit-tested)
- **Tags**: a field with `show_as_tag` renders as `key:value` (one chip per value for `multi_select`); empty values render no chip.
- **Time**: all date math goes through `core/dates.ts`. A deadline's moment is `date + time` in its `timezone`, converted to the home time zone for display. Countdowns handle DST changes.
- **Next deadline** for a program: the earliest upcoming event whose kind ends in `_deadline`.
- **Unverified**: a field value or date event marked `unverified` by hand (UI or MCP), or with `is_estimated`. Nothing is marked by default. Shown as a badge everywhere.
- **Eligibility check**: a `test_requirement` is compared with `my_profile` (overall, minimum band, per-band minimums, and score expiry vs the deadline). The result is meets / doesn't meet / check manually.
- **Missing letters**: fewer letters in `submitted`/`confirmed` than the program's LOR-count field, 14 days before the earliest deadline, is a warning.

---

## 4. Screens

1. **Dashboard**
   - The next 30 days of events, colour-coded by urgency
   - Overdue follow-ups
   - Missing letters
   - Programs whose application window opens this month
   - Counts by stage, and by any tag field I pick (e.g. `tier`)
   - Unverified items
2. **Calendar** (FullCalendar)
   - Month, week and agenda/list views
   - Filters by country, degree level, stage, event kind and any select field; colours by kind or by a chosen select field (toggle)
   - Application windows appear as an "opens" marker and a "closes" marker, with a toggle to show the full span
   - Click an event to open the program; drag an event to change its date (asks for confirmation, written to the change log)
   - Export: `.ics` file of the visible events, or a live `.ics` file kept updated in the data folder that Calendar.app can subscribe to
3. **Programs table**
   - Built-in columns plus any custom fields (column picker), sorting and filtering on custom fields (SQLite `json_extract`), inline edit
   - Tag fields show as `key:value` chips
   - Saved views that I name myself (e.g. "No GRE", "Scholarships", "Needs verification")
4. **Program detail**, in tabs:
   - Overview (built-ins and rankings)
   - Requirements (custom fields grouped by `group`, each with source, verified and checked-on)
   - Dates
   - People (contacts and outreach timeline)
   - Letters
   - Checklist
   - Notes
   - History (change log)
5. **Fields and templates**
   - Create and edit field definitions (including `show_as_tag`).
   - Create, edit, duplicate, import and export templates, with "Save as template" also available from any program.
   - For each template: the programs using it, and "push changes to programs" with a diff.
6. **Outreach**: all emails, filterable by reply status, with a quick "Log email" form.
7. **Recommenders**: each recommender with every program they're writing for and its status.
8. **CV** (Phase 8): master editor (sections source list, entry cards with a Markdown description and an ⓘ hint, live page preview, layout and paper, Export PDF); each program has a **CV** tab to tailor it and a **Files** tab (one row per document requirement, missing ones flagged, attach sheet).
9. **Files** (Phase 8): every stored file as a gallery or list, grouped by kind or program, multi-select with bulk delete, with an inspector (rename, kind, note, attachments, Quick Look, Open, Show in Finder, Save a Copy, delete). Files can be dropped onto the window.
10. **Recently Deleted** (Phase 8): soft-deleted items with days left, Restore (with what was deleted alongside), Delete Now, Empty Now, and how many days to keep.
11. **Settings**: profile and test scores, time zone, notifications, MCP (status, write mode, config snippet, recent MCP activity with undo), import/export, backups.

Desktop notifications (Electron `Notification`) fire at each event's `remind_days_before`. Option to launch at login so reminders still arrive.

---

## 5. MCP server (`apps/mcp`)

A stdio MCP server that opens the same `tracker.db` through `packages/core`. Both processes use WAL mode. The desktop app picks up external changes by polling `PRAGMA data_version` every 2 s and refreshing the affected views.

### Tools
Each tool has a zod input schema, and each returns compact JSON plus a one-line summary.

**Read**
- `list_programs(filter?: {country?, degree_level?, stage?, tag?, text?, fields?: {key: value}}, fields?: string[])`
- `get_program(id | name_query)`: built-ins, requirements, dates, contacts, letters, checklist
- `search(text)`: across programs, contacts and notes
- `upcoming_events(days = 30, kinds?)`: dates already converted to my time zone
- `list_fields()`, `list_templates()`
- `missing_items()`: unverified values, missing letters, overdue follow-ups, eligibility failures
- `get_profile()`: my test scores and GPA, so an LLM can judge fit

**Write** (gated by the MCP write-access setting; every call goes to `change_log` with `actor = mcp`)
- `create_program({...built-ins, template?, field_values?, dates?})`
- `update_program(id, patch)`
- `set_field_value(program_id, field_key, value, source_url?, unverified?, note?)`
- `define_field({key, label, type, group, applies_to?, show_as_tag?})`
- `apply_templates(program_id, template_ids[])`: returns the preview first; a second call with `confirm: true` applies it
- `save_template_from_program(program_id, {name, include_values?, include_dates?})`
- `add_date_event(program_id, {kind, date, time?, timezone, source_url?, is_estimated?})`
- `update_date_event(id, patch)`
- `add_contact(program_id, {...})`
- `log_outreach(contact_id, {sent_at, subject, summary})`
- `update_outreach(id, {reply_status, replied_at, next_step})`
- `add_letter_request(...)`, `update_letter_request(id, {status})`
- `set_checklist_status(item_id, status)`
- `set_stage(program_id, stage)`

Delete tools (from Phase 8) only soft-delete: the item goes to Recently Deleted, where `restore_item` or the app brings it back until the startup cleanup removes it for good.

### Resources
- `tracker://programs/{id}` (markdown summary of one program)
- `tracker://calendar/upcoming` (next 30 days)
- `tracker://schema` (field definitions and templates, so the LLM knows what it can set)

### Prompts
- `draft_professor_email(program_id, contact_id)`: pulls the contact's research fit and my profile
- `compare_programs(ids[])`
- `weekly_review`: what's due, what's stale, and what needs verifying
- `extract_program_from_text(text)`: turns pasted page text into a `create_program` call, with source URLs

### Safety
- Write modes: **off** (read-only), **ask** (default; writes wait in a "pending changes" list in the app until I approve them), and **on**.
- Every MCP write is reversible from Settings → MCP activity.
- Values an LLM writes are not marked unverified unless the call passes `unverified: true`.
- The server never touches files outside the data folder. It has no network access.

### Client config (shown in Settings with a copy button)
```json
{
  "mcpServers": {
    "uni-logbook": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/apps/mcp/dist/index.js"],
      "env": { "TRACKER_DB": "/Users/<me>/Library/Application Support/Uni Logbook/tracker.db" }
    }
  }
}
```
This works for Claude Desktop (`claude_desktop_config.json`), and for Claude Code via `claude mcp add` or `.mcp.json`. It needs Node 24 on the machine. The installed app also runs the server through its own binary, for machines without Node: `command` is the app executable (`/Applications/Uni Logbook.app/Contents/MacOS/Uni Logbook`, or `Uni Logbook.exe` on Windows), `args` is the bundled `Resources/mcp/uni-logbook-mcp.mjs`, and `env` adds `ELECTRON_RUN_AS_NODE=1`. The MCP screen shows both, with paths and shell quoting for the current OS.

---

## 6. Import and export

- **Import `Application_Tracker_2027.xlsx`** (sheet "Applications"), with a dry-run preview and a column mapping screen. The mapping is saved, so other spreadsheets can be imported too. Current columns:
  `Tier, Country, Degree, University & department, QS 2027, Professor / supervisor (hyperlink), Topic fit, Lab (hyperlink), Funding route, GRE, No. of LORs, Summer 2027 deadline, Fall 2027 deadline, Deadline note, Status`
  (In the real file the funding header is "Funding route: central or professor grant", the Professor and Lab headers have no "(hyperlink)" suffix, "=228" is stored as a formula with no cached result, and the Fall deadlines are date cells. The suggested mapping handles all of these.)
  - "University & department": split on " — ".
  - QS 2027 → a `ranking` row (QS, 2027), with `rank_min` parsed and `=` stripped.
  - Professor and Lab hyperlinks → `contact.profile_url` and `contact.lab_url`.
  - Funding route: the leading keyword maps to `funding_model`; the full text goes to `funding_notes`.
  - GRE → custom field `gre` (policy). "confirm", "Not confirmed" or "?" → `unverified = true`; anything else is left unmarked.
  - No. of LORs → custom field `lor_count` (count), with the same verified logic.
  - Fall deadline → `date_event` `final_deadline`, with the time zone guessed from the university's state or country. Summer text and the deadline note → the event `note`.
  - Tier → custom `select` field `tier` with `show_as_tag = true` (created on import if missing), one option per distinct spreadsheet value. The column is marked "my own values", so tier values are never marked unverified.
  - Status → `stage` ("Not started" → researching). Degree → `degree`, with `degree_level` guessed from it (PhD → doctoral).
  - The program name is derived when no column holds it: "PhD" + "Civil Engineering" → "PhD in Civil Engineering".
  - Rows already in the tracker (same university, department and program name) are skipped by default.
- **Export**: `.xlsx`/CSV of any saved view (custom fields become columns); `.ics` of the calendar; a full JSON dump.
- **Backups**: export and import a `.zip` of the database and stored files, on demand only, in Database.

---

## 7. Security and Electron hygiene

- Renderer is sandboxed with `contextIsolation`. Only a typed `window.api` is exposed via `contextBridge`, and each IPC channel validates its input with zod in the main process.
- No remote content is loaded in the app window. External links open in the default browser (`shell.openExternal`, only for http/https URLs).
- Self-hosted server (phase 9): no login of its own, so it must sit behind a proxy that asks for one. API writes need the `X-Uni-Logbook` header and JSON (CSRF). Other origins are refused, and so are other hosts when `PUBLIC_URL` is set. The server reads only uploads and the data folder, never a path a client names. The UI is served with the renderer's CSP plus `frame-ancestors 'none'`.
- No telemetry. The only network use is opening links in the browser, and fetching exchange rates when I click Update Rates (Spending; main process, only the home currency code is sent).

---

## 8. Phases

Each phase is one or two Claude Code sessions. At the end of each phase: run the tests, run the app, commit. Starting with phase 5, each later phase also adds the MCP tools for its own entities.

**Phase 0 — Scaffold**
- npm workspaces; electron-vite app with a hello window.
- `packages/core` with Drizzle schema and migrations for all of section 3. DB in `userData`, WAL on, backup on launch.
- Typed IPC bridge; Vitest, ESLint/Prettier; `CLAUDE.md` (section 10).
- *Done when:* the app opens, the migrations create `tracker.db`, and `npm test` and `npm run lint` pass.

**Phase 1 — Programs and custom fields**
- Program CRUD and rankings (rank text parsing: "=228" → 228, "701–710" → 701).
- Field definitions and field values, with zod validation per type; `show_as_tag` chips.
- Templates: "Save as template", build from scratch, stacking several on one program with a conflict preview, version links and push-to-programs with a diff, JSON import/export. Seed only "Basic application".
- Programs table with dynamic custom-field columns, tag chips and saved views; program detail with the Overview and Requirements tabs.
- *Done when:*
  - I set up one program's requirements by hand, save them as "US programs", apply that plus a separate "PhD" template to a second program, and the preview shows any conflicts.
  - Editing "US programs" offers to update both programs.
  - A one-off field on a third program (e.g. a bachelor's or a scholarship) works, and the table filters on a custom field.
  - A `tier` select field with `show_as_tag` shows `tier:high` in the table.

**Phase 2 — Import and export**
- Mapping screen, dry run, and importing my real xlsx (copy it to `fixtures/` for tests); xlsx/CSV export; JSON dump; backup and restore.
- *Done when:* all 20 rows import with working links, GRE/LOR fields carry the right verified flags, and the spreadsheet's Tier values land in the `tier` tag field.
- *Status (28 Nov 2026):* done. Importer tests run against `fixtures/Application_Tracker_2027.synthetic.xlsx` (regenerate with `npm run fixture:synthetic -w @uni/core`). The real `fixtures/Application_Tracker_2027.xlsx` is gitignored; when present, its test imports all 20 rows (20 programs, contacts with profile and lab links, 19 final deadlines with assumed time zones, 6 verified LOR counts, every GRE value unverified, tier options Reach / Reasonable / Safety). US universities whose name gives no state or city (e.g. Duke, Vanderbilt) fall back to America/New_York and are flagged as assumed; check those in Phase 3.

**Phase 3 — Dates, calendar and notifications**
- `date_event` CRUD and the Dates tab.
- Calendar screen (month/week/list, filters, colour toggle, window spans, drag to reschedule with confirmation).
- Dashboard; desktop notifications; `.ics` export and the live `.ics` file.
- *Done when:* unit tests pass for time zone conversion (e.g. Dec 1 23:59 America/Denver = Dec 2 12:59 Asia/Dhaka) and for DST; "Applications open" markers show in the calendar; a reminder fires (tested with a fake clock).
- *Status (28 Nov 2026):* done. Date math in `core/dates.ts` (zoned moments, DST-safe countdowns, next deadline, reminder moments, unverified rule); `date_event` service in `core/services/events.ts`; Dates tab, Calendar (FullCalendar 6, UTC mode showing home-zone wall times), Dashboard (follow-ups and letters are Phase 4 placeholders). Reminders: 09:00 home time N days before; only the latest passed reminder per event fires, while the event is still ahead; fired keys live in `reminders-fired.json` next to the DB. The live `.ics` is `calendar.ics` next to the DB, rewritten after every IPC write. MCP writes (Phase 5) do not yet refresh the live `.ics`.

**Phase 4 — Outreach, letters and checklist**
- Contacts, outreach log with auto follow-up events, recommenders, letter requests with reminders.
- Checklist generated from `document` fields; eligibility check against `my_profile`.
- *Done when:* the missing-letters warning and an overdue follow-up both show on the dashboard and in the calendar, and an IELTS requirement of "no band below 7.0" is flagged against my 6.0 writing band.
- *Status (28 Nov 2026):* done. No schema change. Core: `services/outreach.ts` (contacts, `program_contact`, outreach; one `follow_up` date_event per waiting email, due after the `follow_up_days` setting, moved with the email, removed on a reply), `services/letters.ts` (recommenders, letter requests with a reminder event until the letter is in, missing-letters rule using the count field named by the `letter_count_field` setting, default `lor_count`), `services/checklist.ts` (one item per document value via `field_value_id`; "not required" marks it not needed, an empty or removed value drops it; items for older values are created at launch), `shared/eligibility.ts` (tests and bands matched by name, e.g. `W` ~ `Writing`; expiry against the earliest upcoming deadline). UI: Outreach and Recommenders screens, People / Letters / Checklist tabs, eligibility on Requirements rows and test-requirement cells, Profile editor on the Database screen, real dashboard panels, ⚠ markers in the calendar.

**Phase 5 — MCP server**
- `apps/mcp` with the read tools first, then the write tools behind the write modes.
- Resources and prompts; change log with undo; pending-changes approval screen.
- The app refreshes when MCP writes; Settings → MCP shows the config snippet.
- *Done when:*
  - The MCP Inspector (`npx @modelcontextprotocol/inspector`) lists all tools and they pass their tests.
  - In Claude Desktop, "what's due in the next 14 days?" answers from my data.
  - "add Prof. X at Y as a contact and log that I emailed him today" lands in the app, and I can undo it.
- *Status (28 Nov 2026):* built; the Claude Desktop check is still to do by hand. Core: `mcp/reads.ts` and `mcp/writes.ts` (24 tools: the read and write tools above plus `get_change_status`; inputs are camelCase core fields), `mcp/gate.ts` (write modes; every request is a `pending_change` row whose id is the `change_log.batch_id` of the rows it wrote), `services/history.ts` (undo puts each row back to its `before`, newest first, and refuses if the row changed again later; undo is itself logged). `write()` is re-entrant, so composite tools commit as one. Chained writes in `ask` mode create inline: `log_outreach` takes `contact`, `add_letter_request` takes `recommender`, `create_program` takes `templates`, `fieldValues` and `dates`. Values are not marked unverified unless the call passes `unverified: true` (changed 29 Nov 2026; before, LLM values were unverified unless they came with a `sourceUrl`). Server: `apps/mcp` (bundled by esbuild to `dist/index.js`; `npm run mcp:build`, `npm run mcp:inspect`). App: MCP screen (write access, approvals, activity by session with undo, config snippets), History tab on programs, `PRAGMA data_version` polled every 2 s, and a notification when a change waits for approval. Each UI IPC call is one undo batch.

**Phase 6 — Packaging, polish and Windows**
- `electron-builder` `.dmg`; optional `ELECTRON_RUN_AS_NODE` MCP config; launch at login.
- Dark mode, keyboard shortcuts (⌘K command palette: search programs, add event), empty states.
- Windows: DB in `%APPDATA%\Uni Logbook`; `titleBarOverlay` window chrome (toolbar drags, caption buttons don't cover content), Ctrl instead of ⌘; `setAppUserModelId` for notifications; Windows-quoted MCP config and `claude mcp add` command; committed `.ico`; LF line endings everywhere (`.gitattributes`, Prettier `endOfLine`); NSIS installer target.
- GitHub Actions: CI (macOS + Windows: test, lint, MCP build, desktop build) and a release workflow on `v*` tags.
- *Done when:* the installed app works after a reboot with reminders on, and the MCP still works against the installed app's database.
- *Status (29 Nov 2026):* built. `npm run package` builds the MCP server and the app, then runs electron-builder (`apps/desktop/electron-builder.yml`) for the current OS: `Uni-Logbook-<version>-mac-arm64.dmg` (Apple silicon only; plus a `.zip` for in-app updates), or `Uni-Logbook-<version>-win-x64-setup.exe`, in `apps/desktop/release`. The bundled MCP server ships as `Resources/mcp/uni-logbook-mcp.mjs`; the MCP screen offers two configs, "This App" (the app binary with `ELECTRON_RUN_AS_NODE=1`, no Node needed; default in the installed app) and "Node 24". Checked locally: the packaged macOS app (`release/mac-arm64`, not installed from the dmg) starts, reads the existing database, and its "This App" snippet starts the server with no Node on `PATH` and answers the read tools. Size: electron-vite bundles every runtime package into `out/` (the desktop package has no `dependencies`), only English Chromium locales ship, and on macOS `build/compress-dmg.mts` re-compresses the dmg with LZMA (electron-builder offers bzip2 at best): arm64 dmg 91.5 MB (from 130 MB in v0.1.0); Electron itself is most of what is left. Not yet checked by hand: a reboot with reminders on. Windows is checked only by CI and the release build. Dark mode follows the system appearance (colour tokens in `index.css`). Launch at login is the Database screen's toggle (`app.setLoginItemSettings`, macOS and Windows). On Windows, closing the last window quits the app, so reminders arrive only while it runs.

**Phase 7 — Spending and daily digest**
- Spending: expenses (planned or paid) in their own currency, optionally tied to a program; a planned expense with a due date keeps one `payment_due` date (calendar, reminders). Totals convert to a home currency with rates I type in, or fetch on request (an Update Rates button; never automatic); one optional budget; a category list I edit. A converter converts any amount with the saved rates.
- Daily digest: the Today screen (due today, next N days, overdue payments and follow-ups, missing letters, MCP changes waiting) with Copy as Markdown; one morning notification; MCP `get_digest` and the `daily_briefing` prompt.
- MCP: `list_expenses`, `spending_summary`, `convert_currency`, `get_digest`, `add_expense`, `update_expense` (no delete).
- *Done when:* a USD application fee (planned, due in 5 days) and a BDT test fee (paid) show converted totals against the budget; the fee is on the calendar and dashboard; marking it paid removes its date and undo brings it back; the morning notification fires once (fake clock) and opens Today; Claude can read the digest and add an expense (pending under `ask`).
- *Status (29 Nov 2026):* built. Schema: `expense` table and `date_event.expense_id` (migration 0003). Core: `services/spending.ts` (CRUD, `markExpensePaid`, `syncPaymentDue` with reminders 7/2/0 days, `spendingSummary`; settings under `spending_settings`: home currency, rates `{currency, rate, asOf}` = home units per unit, budget, categories; renaming a category renames it on expenses), `shared/spending.ts` (conversion and totals; amounts with no rate are totalled per currency and listed in `missingRates`), `services/digest.ts` + `shared/digest.ts` (digest data, markdown, notification line, `digestMoment`). App: Spending screen and program Spending tab, Currencies & Budget sheet, Spending panel on the dashboard, Today screen, "Morning digest" toggle (setting `digest_notification`) under Reminders. The morning notification is skipped on quiet days and is marked sent in `reminders-fired.json`; it needs desktop notifications on.
- *Online rates and converter (29 Nov 2026):* `services/rates.ts` `fetchExchangeRates` asks currency-api (fawazahmed0, free, no key, daily, 200+ currencies; jsDelivr then `currency-api.pages.dev` as fallback) for the home currency, inverts to home units per unit and saves nothing; the Currencies & Budget sheet merges the result into its draft and Save stores it (rates carry `source: online | manual`). Typed rates sit behind an "Edit rates manually" disclosure. `shared/spending.ts` `convertAmount` (cross rates through the home currency) backs the Convert sheet, the ≈ line in the expense sheet and the MCP read tool `convert_currency`.

**Phase 8 — CVs, files and Recently Deleted**
- CV: one or more master CVs written in the app (sections, entries with Markdown descriptions, profile sections); a program CV per program tailored as an overlay on its master; a live preview and PDF export from the same HTML.
- Files: stored copies of my documents, attached to programs and checklist items; a gallery page; drop to add; Quick Look, open, reveal, save a copy.
- Recently Deleted: every soft delete is restorable for `trash_days`; the app's startup cleanup removes older items for good, with what depends on them.
- MCP can do everything the app can with these, deletes included (soft, behind the write mode): `list_cvs`, `get_cv`, `get_export_status`, `list_files`, `get_file`, `list_deleted`, `create_cv`, `update_cv`, `duplicate_cv`, `delete_cv`, `add_cv_section`, `update_cv_section`, `reorder_cv_sections`, `delete_cv_section`, `add_cv_entry`, `update_cv_entry`, `reorder_cv_entries`, `delete_cv_entry`, `create_cv_variant`, `tailor_cv`, `export_cv_pdf`, `add_file`, `update_file`, `link_file`, `unlink_file`, `delete_file`, `delete_files`, `restore_item`.
- *Done when:* a master CV is tailored for one program (an entry hidden, a description rewritten), its PDF is exported and attached to the program's CV checklist item; a master change under an override shows as "Master changed"; a transcript dropped on the program's Files tab clears its "missing" flag; a deleted file is restored from Recently Deleted; a program deleted more than `trash_days` ago is gone after a launch, and undoing its delete is refused.
- *Status (29 Nov 2026):* built. Schema: `cv`, `cv_section`, `cv_entry`, `file`, `file_link`, `cv_export_job`, `change_log.purged_at` (migration 0004). Core: `shared/markdown.ts`, `shared/cv.ts` (`resolveCv`, `renderCvHtml`, `cvToMarkdown`, `textHash`), `services/cv.ts`, `services/files.ts` (content-addressed store, `storeCvExport` replaces an older export on the same checklist item), `services/trash.ts` (`listTrash`, `restoreItem`, `purgeDeleted`, `runTrashCleanup`; a removed row takes the rows that reference it, except `outreach.program_id`, `expense.program_id` and `file.cv_id`, which are cleared), `mcp/cvOps.ts`. App: `main/pdf.ts` (a hidden sandboxed window with JavaScript off prints the HTML; queued exports, including MCP ones, are rendered while the app runs), `main/files.ts` (open a temporary copy, Quick Look on macOS, system thumbnails cached in `files/.thumbs`), CV, Files and Recently Deleted screens, program CV and Files tabs. The Files gallery selects several files (⌘/Ctrl-click, Shift-click, ⌘A) and moves them to Recently Deleted together (Delete key or the inspector); each is its own change batch, so they restore one by one. Checked by driving the built app: CV editor and preview, tailoring with a stale override, PDF export and attach, Files gallery with thumbnails, multi-select and bulk delete, program Files tab, delete and restore.
- *CV designs (29 Nov 2026):* seven designs (`CV_DESIGNS` in `core/shared/cv.ts`: Classic, Compact, Modern, Sidebar, Academic, Scholar, Minimal), each with defaults for the theme knobs; the CV screen's Design menu and Style inspector change them on the master (migration 0003: `cv.theme`, `cv_section.side`, `cv_section.numbered`). Fonts are system stacks only (nothing downloaded or bundled). The Sidebar design paints its tinted column with a fixed strip so it repeats on every printed page. User-made themes are not built yet.

**Phase 9 — Self-hosted web app and remote MCP (Docker)**
- The desktop renderer in a browser, the same channel handlers over HTTP, and the MCP server over Streamable HTTP, in one Docker image for a VPS. The app keeps no accounts: a reverse proxy in front asks for the login (`deploy/`: Caddy with HTTPS and `basic_auth`).
- *Done when:* `docker compose up` behind Caddy serves the app; a program created in the browser, a spreadsheet import, a dropped file, a backup export and restore, and a CV PDF all work; an MCP client connected to `/mcp` with the proxy's credentials creates a program in `ask` mode and an open tab shows it waiting for approval without a reload; the desktop builds are unchanged.
- *Status (2 Dec 2026):* built. The handlers moved from `main/ipc.ts` to `apps/desktop/src/backend/handlers.ts` (`createBackend(ctx, host)`, no Electron import), along with `exports.ts` (CV export queue with an injected PDF renderer), `liveCalendar.ts` and `externalChanges.ts`. `main/ipc.ts` is the Electron `Host` (dialogs, Finder, clipboard, `printToPDF`). `apps/server` (plain `node:http`) is the web `Host`. Open dialogs become a browser file picker plus `PUT /api/upload`. Dropped files become `upload://<id>/<name>` paths, and the server reads no other path. Save dialogs become one-time `/api/download/<token>` links. Files open in a tab (`/api/files/:id`; types other than PDF, images and text download). `/api/events` (SSE) replaces `DATA_CHANGED_EVENT`. `/calendar.ics` replaces the `file://` subscription. CV PDFs use headless Chromium through `puppeteer-core`, with JavaScript off and every request refused. `/mcp` runs one `McpServer` per session on the app's own connection, so it follows a backup restore. `add_file` is left out there because it reads a server path. Reminders, launch at login, updates and the data-folder picker are off in the browser (`window.api.host === 'web'` hides them). CSRF: every API write needs `X-Uni-Logbook: 1` and JSON, and requests from another `Origin` are refused. With `PUBLIC_URL` set, other `Host` names are refused (DNS rebinding). The image is `node:24-bookworm-slim` plus Debian `chromium` and fonts, runs as `node` with a `/data` volume and `tini`. `release.yml` pushes it to GHCR for amd64 and arm64 on each `v*` tag, and CI builds it on every PR.

### Releases and signing
Push a `v*` tag (e.g. `git tag v0.2.0 && git push origin v0.2.0`): `.github/workflows/release.yml` builds the dmg files on macOS and the installer on Windows and attaches them to a GitHub Release. Builds are unsigned unless these repository secrets are set:

| Secret | Used for |
|---|---|
| `CSC_LINK`, `CSC_KEY_PASSWORD` | macOS Developer ID Application certificate (.p12, base64 or URL) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarization (all three needed) |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code-signing certificate (.pfx) and its password |

Without a Developer ID certificate the macOS app is ad-hoc signed (`apps/desktop/electron-builder.config.cjs`); a fully unsigned bundle has only Electron's linker signature, which Gatekeeper reports as "damaged" with no way to open it. Ad-hoc builds are blocked once after download ("Apple could not verify…"): System Settings → Privacy & Security → Open Anyway, or `xattr -dr com.apple.quarantine "/Applications/Uni Logbook.app"`. Unsigned Windows installers show a SmartScreen warning ("More info" → "Run anyway").

---

## 9. Testing focus

**`packages/core` (Vitest), where bugs would quietly cost me a deadline:**
- time zone conversion and DST
- next-deadline selection
- auto-generated follow-up and letter reminder events
- zod validation for each custom field type, and tag rendering
- the eligibility check
- ranking text parsing
- the xlsx parser, against the fixture copy of my file

**MCP:** call each tool against a temporary DB; check the write modes and that every write produces a `change_log` row and can be undone.

**End-to-end (Playwright for Electron):**
1. import → table
2. create a program from a template → add a deadline → see it in the calendar
3. log an email → see it as an overdue follow-up

---

## 10. `CLAUDE.md`

Created in phase 0; see the repo root.

---

## 11. How to run it with Claude Code

1. In this folder, add `fixtures/Application_Tracker_2027.xlsx` (a copy of the sheet) before phase 2.
2. Each session: "Read PLAN.md and CLAUDE.md. Phases 0–N are done. Do Phase N+1."
3. Once phase 5 is done, add the MCP server to Claude Code itself (`claude mcp add …`). Later sessions can then test against real data.

---

## 12. Decisions

- [x] MCP default write mode: **ask**.
- [x] Ranking systems / tier rules: **no tiers**. Tiers are a user-defined select field shown as a tag; rankings stay as informational rows.
- [x] SQLite driver: **`node:sqlite`**, no native modules.
- [x] Notifications: desktop reminders plus a **daily digest** (Today screen, Copy as Markdown, morning notification, MCP). No email, no file.
- [x] Spending: **its own feature** (Phase 7), with rates I enter or fetch on request and one optional budget.
- [x] CVs: **written in the app** as structured sections and entries (Markdown descriptions), tailored per program as an overlay on a master; PDFs printed by the app (Phase 8).
- [x] Files: **copied into the data folder** next to the database, by content hash (Phase 8).
- [x] Deletes: soft everywhere; **Recently Deleted keeps them `trash_days` (30)**, then the startup cleanup removes them for good. MCP may soft-delete too (Phase 8).
- [ ] Should the app itself call an LLM (e.g. "extract requirements from this page")? Or leave all LLM work to external clients through MCP? (This plan assumes the second.)
