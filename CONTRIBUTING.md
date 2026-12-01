# Contributing to Uni Logbook

Uni Logbook is an Electron app (macOS and Windows) with an MCP server. Everything stays in one SQLite file on the user's machine. The same app can also be self-hosted in Docker (`apps/server`). For installing and using the app, see [README.md](README.md).

See [PLAN.md](PLAN.md) for the design and [CLAUDE.md](CLAUDE.md) for development rules.

## Layout

npm workspaces:

- `packages/core`: all business logic, the database schema and zod validation.
- `apps/desktop`: the Electron + React app. IPC handlers call core.
- `apps/mcp`: the MCP stdio server. Tools call core.
- `apps/server`: the self-hosted server. It serves the desktop renderer in a browser, runs the same handlers over HTTP, and serves MCP over Streamable HTTP. It also builds the Docker image.

The channel handlers live in `apps/desktop/src/backend/handlers.ts` and do not import Electron. Electron (`main/ipc.ts`) and the server (`apps/server/src/webHost.ts`) each provide a `Host`: dialogs or uploads, Finder or downloads, `printToPDF` or headless Chromium. Add a channel there once and it works in both.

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

## Self-hosted server

```bash
npm run server:build
TRACKER_DB=/tmp/web.db PORT=8080 npm run server:start
```

`server:build` builds the web UI into `apps/server/dist/web` (Vite, with `apps/server/web/api.ts` in place of the Electron preload) and bundles the server into `apps/server/dist/server.js`. Open http://localhost:8080. For UI work with hot reload, run `npx vite --config apps/server/vite.config.ts` while the server runs; it proxies `/api` and `/mcp` to port 8080. CV PDFs need Chromium; set `CHROMIUM_PATH` if it is not at `/usr/bin/chromium`.

```bash
npm run docker:build
docker run --rm -p 127.0.0.1:8080:8080 -v uni-logbook-data:/data uni-logbook
```

The server has no login. Run it behind a reverse proxy that asks for one (see `deploy/`). It never reads a path the browser sends: opened and dropped files arrive as uploads (`upload://<id>`), and files the user saves are offered as one-time downloads.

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

The same tag pushes the server image to `ghcr.io/<owner>/uni-logbook` (amd64 and arm64) with the workflow's `GITHUB_TOKEN`; no secret is needed. GHCR makes a new package private. To pull it without logging in, set its visibility to public once under the repository's **Packages**.

## License

Uni Logbook is licensed under [PolyForm Noncommercial 1.0.0](LICENSE.md).
