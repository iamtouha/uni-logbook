# Contributing to Uni Logbook

Uni Logbook is an Electron app (macOS and Windows) with an MCP server. Everything stays in one SQLite file on the user's machine. For installing and using the app, see [README.md](README.md).

See [PLAN.md](PLAN.md) for the design and [CLAUDE.md](CLAUDE.md) for development rules.

## Layout

npm workspaces:

- `packages/core`: all business logic, the database schema and zod validation.
- `apps/desktop`: the Electron + React app. IPC handlers call core.
- `apps/mcp`: the MCP stdio server. Tools call core.

## Develop

Needs Node 24.

```bash
npm ci
npm run dev
```

`npm test` runs the tests; `npm run lint` runs ESLint, Prettier and TypeScript. Run both before opening a pull request.

`TRACKER_DB=/path/x.db npm run dev` uses another database, so your real data stays untouched.

After changing `packages/core/src/db/schema.ts`, run `npm run db:generate` to regenerate the migrations. Never edit generated migrations by hand.

## MCP server

```bash
npm run mcp:build
npm run mcp:inspect
```

`mcp:build` bundles the server into `apps/mcp/dist/index.js`; `mcp:inspect` opens it in the MCP Inspector. In a development run, the app's MCP screen shows a config that runs this bundle with Node 24 (`node apps/mcp/dist/index.js`).

## Package

```bash
npm run package
```

Builds the MCP server, the desktop app and the installer for the current OS into `apps/desktop/release`: a `.dmg` for Apple silicon (arm64) on macOS, an NSIS `-setup.exe` on Windows. Without a Developer ID certificate (`CSC_LINK` or `CSC_NAME`) the macOS app is ad-hoc signed (`apps/desktop/electron-builder.config.cjs`); locally, `CSC_IDENTITY_AUTO_DISCOVERY=false` stops electron-builder searching the keychain.

## Data

- macOS: `~/Library/Application Support/Uni Logbook/tracker.db`
- Windows: `%APPDATA%\Uni Logbook\tracker.db`

Set `TRACKER_DB` to use another file. Backups are kept in `backups/` and stored files in `files/`, next to the database.

## Releases

Push a `v*` tag to build the installers on GitHub Actions and attach them to a GitHub Release. The installed app checks that feed for in-app updates. Signing and notarization are optional, through these repository secrets:

| Secret                                                     | Used for                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `CSC_LINK`, `CSC_KEY_PASSWORD`                             | macOS Developer ID Application certificate (.p12) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarization (all three needed)                              |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                     | Windows code-signing certificate (.pfx) and its password           |

Without them the Windows build is unsigned and the macOS build is ad-hoc signed. Ad-hoc macOS builds cannot install updates in the app; they only link to the release page.

## License

Uni Logbook is licensed under [PolyForm Noncommercial 1.0.0](LICENSE.md).
