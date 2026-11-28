# Uni Tracker

A local-only desktop app (Electron, macOS and Windows) for tracking applications to academic programs: custom requirement fields and templates, a deadline calendar with reminders, outreach and recommendation letters, and an MCP server so Claude and other MCP clients can read and update the tracker. Everything stays in one SQLite file on your machine; the only network call is fetching exchange rates when you click Update Rates in Spending.

See [PLAN.md](PLAN.md) for the design and [CLAUDE.md](CLAUDE.md) for development rules.

## Develop

Needs Node 24.

```bash
npm ci
npm run dev
```

`npm test` runs the tests; `npm run lint` runs ESLint, Prettier and TypeScript.

## Package

```bash
npm run package
```

Builds the installer for the current OS into `apps/desktop/release`: `.dmg` files (arm64 and x64) on macOS, an NSIS `-setup.exe` on Windows.

## Data

- macOS: `~/Library/Application Support/Uni Tracker/tracker.db`
- Windows: `%APPDATA%\Uni Tracker\tracker.db`

Set `TRACKER_DB` to use another file. Backups are kept in `backups/` next to the database.

## MCP

The app's MCP screen shows the config for Claude Desktop (`claude_desktop_config.json`) and the `claude mcp add` command for Claude Code. The installed app can run the server with its own binary, so no Node is needed.

## Releases

Push a `v*` tag to build the installers on GitHub Actions and attach them to a GitHub Release. Signing and notarization are optional, through these repository secrets:

| Secret                                                     | Used for                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `CSC_LINK`, `CSC_KEY_PASSWORD`                             | macOS Developer ID Application certificate (.p12) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarization (all three needed)                              |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                     | Windows code-signing certificate (.pfx) and its password           |

Without them the builds are unsigned. macOS then blocks the downloaded app: right-click it and choose Open, or run `xattr -dr com.apple.quarantine "/Applications/Uni Tracker.app"`. Windows SmartScreen warns: choose "More info", then "Run anyway".

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, copy, change and share Uni Tracker for any noncommercial purpose: personal use, study, research, and use by charities, schools and public bodies. Commercial use (selling it, bundling it in a paid product or service, or using it inside a business) needs a separate commercial licence with a royalty; open an issue on this repository to ask for one.
