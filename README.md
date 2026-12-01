# Uni Logbook

A desktop app for macOS and Windows that tracks your applications to university programs: requirements, deadlines, professor outreach, recommendation letters, checklists, spending, CVs and documents. It includes an MCP server, so Claude and other MCP clients can read and update your tracker.

Everything stays in one SQLite file on your computer. There is no account and no telemetry.

- [Install](#install)
- [Use](#use)
- [Connect Claude (MCP)](#connect-claude-mcp)
- [Your data](#your-data)
- [License](#license)

## Install

Download the installer from the [latest release](https://github.com/iamtouha/uni-logbook/releases/latest).

| OS                     | File                                      |
| ---------------------- | ----------------------------------------- |
| macOS (Apple silicon)  | `Uni-Logbook-<version>-mac-arm64.dmg`     |
| Windows 10/11 (64-bit) | `Uni-Logbook-<version>-win-x64-setup.exe` |

There is no build for Intel Macs.

### macOS

1. Open the `.dmg` and drag **Uni Logbook** into **Applications**.
2. Open it from Applications.

Release builds are not notarized by Apple, so the first launch is blocked with "Apple could not verify…". Choose **Done**, open **System Settings → Privacy & Security**, and click **Open Anyway** next to Uni Logbook. Or run:

```bash
xattr -dr com.apple.quarantine "/Applications/Uni Logbook.app"
```

### Windows

Run the `-setup.exe`. If SmartScreen warns, choose **More info**, then **Run anyway**. The installer installs for your user only and lets you pick the folder.

### Updates

The app checks GitHub Releases shortly after launch and every few hours. Turn this off under **Database → Updates → Check automatically**.

- Windows downloads and installs updates in the app.
- macOS installs updates in the app only for signed builds. Unsigned builds show that a new version exists and open its release page; download the new `.dmg` and replace the app.

## Use

Navigate with the sidebar, or press ⌘K (Ctrl+K on Windows) to open the command palette.

### Set up

1. **Database → Profile**: set your home time zone and add your test scores and GPAs. Deadlines are shown in your time zone; test requirements are checked against your scores.
2. **Spending**: set your home currency, so totals show in one currency.
3. **Fields & Templates**: define the requirements you care about as custom fields (text, number, date, money, select, policy, document and more). Group fields into templates, for example one per country or degree type, and apply a template to new programs.
4. To tag programs, create a `select` field (for example `tier`) and turn on **Show as tag**. It then shows as a chip like `tier:high`.

Nothing is built in for a country or degree: requirements come only from your fields and templates.

### Track programs

- **Programs**: a table of every program, with a column picker, sorting, filters on any field, inline edit, and saved views. Add one with **New Program**, or import a spreadsheet.
- **Program detail**: tabs for overview, requirements, dates, people, letters, checklist, spending, CV, files and history. Each requirement value and date can carry a source link and a "not verified" mark you set by hand (off by default).
- **Dates**: deadlines, application windows, interviews and other dates, each stored in the university's time zone.
- **Calendar**: month, week and list views, with filters. Drag an event to move it. Export an `.ics` file, or turn on the live calendar file (**Database → Reminders**) and subscribe to it from your calendar app.
- **Dashboard** and **Today**: what is due soon, overdue follow-ups, missing letters and unverified values.

### People and letters

- **Outreach**: emails to professors and staff, with reply status and next steps. Log them by hand, from saved emails (below), or with Claude ([Sync email with Claude](#sync-email-with-claude)).

#### Log emails from saved files

Instead of typing an email in, save it from your mail app and drop the file on **Outreach** or on a program's **People** tab. **Import Email…** opens the same files from a dialog.

To save an email:

| Mail app              | How                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------ |
| Gmail (web)           | Open the email, click ⋮ (top right), then **Download message**. You get an `.eml`.   |
| Apple Mail            | Drag the email to Finder, or **File → Save As…** with format **Raw Message Source**. |
| Outlook (web and new) | Open the email, click ⋯, then **Save as** or **Download**. You get an `.eml`.        |
| Outlook (classic)     | Drag the email to a folder. You get an `.msg`, which also works.                     |
| Thunderbird           | Drag the email to a folder, or **File → Save As → File**.                            |

What happens with each file:

- **An email you sent** opens **Log Email** already filled in: the contact (or a new contact from the recipient), date, subject and the start of the body. Check it and click **Log Email**. The first time, the app cannot tell whether you sent the email, so check the sheet; after that it knows your address from the emails you logged.
- **A reply** opens the email it answers, with the reply date set. Choose the reply status and save.
- **An email already logged** is skipped, and the app tells you so. Dropping the same file twice never logs it twice.
- **An email that matches nothing** (a sender who is not a contact, with no logged email it answers) is listed in a notice and not logged.

The app reads the file and keeps only what is in the log. It does not store the file or connect to your mailbox.

- **Recommenders**: each recommender and every program they are writing for, with status.

### Money, CVs and files

- **Spending**: application fees, test fees and other expenses, paid or planned. **Update Rates** fetches exchange rates to total everything in your home currency.
- **CV**: a master CV with sections and entries, tailored variants per program, and PDF export.
- **Files**: every stored document (transcripts, statements, CVs). Drop files onto the window, link them to programs, and see which document requirements are still missing.

### Reminders

**Database → Reminders** turns on desktop notifications before each date, a morning digest, and opening at login so reminders still arrive.

### Import, export and backups

All under **Database**:

- **Import a spreadsheet** (`.xlsx`): map columns to fields, preview, then import. Rows already in the tracker are skipped.
- **Export programs** to `.xlsx` or CSV from any saved view in **Programs**, or **Export all data as JSON**.
- **Backups**: **Export Backup…** saves one `.zip` with the database and every stored file. **Import Backup…** replaces all data with a backup zip. The data it replaces is first saved as `before-import.zip` in the data folder, which replaces the previous one. Backups are only made when you ask.

### Undo and Recently Deleted

Every change is recorded in the program's **History**. Deleted items go to **Recently Deleted**, where you can restore them until they are removed after the number of days you set there.

## Connect Claude (MCP)

Uni Logbook ships an MCP server. With it, Claude Desktop, Claude Code or any other MCP client can read your tracker and, if you allow it, change it. The server runs on your computer and opens the same database file as the app. It has no network access.

### 1. Copy the config

Open **MCP** in the sidebar. Under **Connect a Client**, choose how to run the server:

- **This App** (default for the installed app): uses the app's own runtime, so you do not need Node. Keep the app where you installed it; moving it breaks the path.
- **Node 24**: needs Node 24 or later on the client's `PATH`.

The screen shows the exact config for your computer, with a **Copy** button.

### 2. Add it to your client

**Claude Desktop**: paste the JSON into `claude_desktop_config.json`, then restart Claude Desktop. Open the file from Claude Desktop's **Settings → Developer → Edit Config**, or find it at:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

If the file already has an `mcpServers` object, add the `uni-logbook` entry to it.

On macOS, with the app in Applications, the config looks like this:

```json
{
  "mcpServers": {
    "uni-logbook": {
      "command": "/Applications/Uni Logbook.app/Contents/MacOS/Uni Logbook",
      "args": ["/Applications/Uni Logbook.app/Contents/Resources/mcp/uni-logbook-mcp.mjs"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "TRACKER_DB": "/Users/<you>/Documents/Uni Logbook/tracker.db"
      }
    }
  }
}
```

**Claude Code**: run the `claude mcp add uni-logbook …` command from the MCP screen in a terminal. To share the server with a project instead, paste the JSON into the project's `.mcp.json`.

**Other clients**: any client that runs stdio MCP servers works. Use the same command, arguments and environment variables.

### 3. Choose write access

The **Write access** switch at the top of the MCP screen controls what clients may change:

| Mode          | What happens                                                                     |
| ------------- | -------------------------------------------------------------------------------- |
| Off           | Read only. Clients can look but not change anything.                             |
| Ask (default) | Each change waits under **Waiting for Approval** until you approve or reject it. |
| On            | Clients change data directly.                                                    |

Every MCP change is listed under **Recent Activity**, grouped by session. Undo one change, or every change in a session. A client can mark values and dates as not verified; they are not marked by default. Delete tools only move items to Recently Deleted.

### Sync email with Claude

Claude can bring your outreach log up to date from your mailbox. Uni Logbook never reads your mail itself: Claude reads it through a mail connector, then gives each email to Uni Logbook's `log_email` tool. The same matching as for saved files runs: sent emails are logged, replies mark the email they answer, and emails already logged are skipped.

1. Connect Uni Logbook to Claude (steps 1–3 above). Set **Write access** to **Ask** (to approve each email) or **On**.
2. Connect a mail connector to the same client. In Claude Desktop, add one under **Settings → Connectors** (for example Gmail). In Claude Code, add a mail MCP server with `claude mcp add`. Any connector that can search your mail and read its headers works.
3. Ask Claude to sync. Either run the `log_emails_from_mailbox` prompt (in Claude Desktop, from the **+** menu; it takes an optional start date), or just ask, for example: "Log my emails to professors since 1 November, and record any replies."
4. Claude calls `list_contacts`, searches your mail for those addresses, and calls `log_email` for each email. For each reply it chooses a reply status (positive, no funding, negative) from what the reply says. It asks you before adding someone who is not a contact yet.
5. With **Ask**, approve or reject each change under **Waiting for Approval** on the MCP screen. Every change is listed under **Recent Activity**, where you can undo one change or the whole session.

Run it again whenever you like: an email is matched by its Message-ID, so it is never logged twice. If your connector does not give Message-IDs, Claude matches by contact address only, and running it twice may log the same email twice. Check **Recent Activity** and undo any extras.

### What Claude can do

- **Read**: list, search and open programs; upcoming dates in your time zone; missing items (overdue follow-ups, missing letters, eligibility failures, unverified values); your profile; fields and templates; expenses and spending totals; currency conversion; today's digest; contacts and the emails logged to them; CVs, files and Recently Deleted.
- **Write**: create and update programs, set requirement values, define fields, apply and save templates, add and update dates, contacts, outreach (including emails from your mailbox through `log_email`), letter requests, checklist items, expenses and stages; edit, tailor and export CVs; add and link files; delete and restore items.
- **Resources**: `tracker://programs/{id}` (one program as markdown), `tracker://calendar/upcoming` (the next 30 days) and `tracker://schema` (fields and templates).
- **Prompts**: `weekly_review`, `daily_briefing`, `compare_programs`, `draft_professor_email`, `extract_program_from_text` and `log_emails_from_mailbox`.

Things to ask:

- "What deadlines do I have in the next two weeks?"
- "Here is the program page: <paste>. Add it to my tracker."
- "Compare my three top-tier programs and tell me which to prioritise."
- "Draft a first email to the professor I added for the MIT program."
- "Which programs still need a letter from Dr. Rahman?"
- "Check my inbox for replies from professors and update their status."

## Self-host on a server (Docker)

You can also run Uni Logbook on your own server (a VPS) and use it in a browser. The image serves the same app as the desktop version, plus the MCP server over HTTP, so Claude can reach your tracker from any computer. The data lives on the server, in the `/data` volume. It is a separate database from any desktop install; to move your data across, export a backup in one and import it in the other.

The image is `ghcr.io/iamtouha/uni-logbook` (amd64 and arm64), tagged with each release (`0.4.0`, `0.4`, `latest`).

**The app has no login of its own.** Put it behind something that asks for one. [deploy/](deploy) has a ready setup with Caddy (automatic HTTPS and a password):

```bash
cd deploy
cp .env.example .env    # set DOMAIN, LOGIN_USER and LOGIN_HASH
docker compose up -d
```

Point `DOMAIN` at the server in DNS first, so Caddy can get a certificate. Instead of Caddy's password you can use Cloudflare Access, a VPN such as Tailscale, or your own single sign-on proxy.

To run the container on its own:

```bash
docker run -d --name uni-logbook -p 127.0.0.1:8080:8080 -v uni-logbook-data:/data ghcr.io/iamtouha/uni-logbook:latest
```

| Variable        | Default            | Meaning                                                                                                                 |
| --------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`    | (none)             | The address you open, e.g. `https://logbook.example.com`. Shown in MCP configs; when set, other host names are refused. |
| `TRACKER_DB`    | `/data/tracker.db` | The database. Stored files go in `files/` next to it.                                                                   |
| `PORT`          | `8080`             | Port inside the container.                                                                                              |
| `MAX_UPLOAD_MB` | `512`              | Largest upload (backups included). Stored files are capped at 50 MB.                                                    |

Differences from the desktop app:

- Opening a file shows it in a new tab. Exports, backups and "Save a Copy" download through the browser.
- There are no desktop notifications. To get dates into a calendar, subscribe to the URL under **Database → Calendar** (`/calendar.ics`).
- Updates come from a newer image: `docker compose pull && docker compose up -d`.
- Back up with **Export Backup**, or by copying the `/data` volume.

**Connect Claude to the server.** The MCP screen shows the config. With Claude Code:

```bash
claude mcp add --transport http uni-logbook https://logbook.example.com/mcp --header "Authorization: Basic $(printf 'me:password' | base64)"
```

Any MCP client that supports Streamable HTTP and custom headers works. Claude.ai's custom connectors expect OAuth, which this setup does not provide. On the server, the `add_file` tool is not offered: it reads a file path on the machine running the server. Add files by upload in the browser instead.

## Your data

On first launch, the app asks you to choose a data folder. It holds the database (`tracker.db`), stored files (`files/`) and the live calendar file. **Database → Data folder** shows the folder and can switch to another one. A folder with no data starts empty, so export a backup first and import it after switching. Then copy the new MCP config from the MCP screen.

The app keeps only the folder's location in `~/Library/Application Support/Uni Logbook/data-location.json` (Windows: `%APPDATA%\Uni Logbook\data-location.json`).

The app uses the network only to:

- check GitHub Releases for updates (you can turn this off);
- fetch exchange rates when you click **Update Rates** (only your home currency code is sent);
- open links you click, in your browser.

The app never stores passwords. The self-hosted server uses the network the same way, and serves the app only to the browsers and MCP clients that reach it through your login.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to build from source, run the tests and package installers.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, copy, change and share Uni Logbook for any noncommercial purpose: personal use, study, research, and use by charities, schools and public bodies. Commercial use (selling it, bundling it in a paid product or service, or using it inside a business) needs a separate commercial licence with a royalty; open an issue on this repository to ask for one.
