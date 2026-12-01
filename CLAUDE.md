# Uni Application Tracker (Electron, local-only)

Read PLAN.md first; implement one phase at a time and stop at the phase's "Done when".

- Monorepo (npm workspaces): `packages/core` (all business logic, schema, zod), `apps/desktop` (Electron + React), `apps/mcp` (MCP stdio server, phase 5), `apps/server` (self-hosted web app + MCP over HTTP in Docker, phase 9).
- Business rules live ONLY in `packages/core`; desktop IPC handlers and MCP tools call core functions.
- Channel handlers live in `apps/desktop/src/backend/handlers.ts` (no Electron import). OS and browser work goes through `Host`: Electron in `main/ipc.ts`, web in `apps/server/src/webHost.ts`. Renderer UI that only works in one of them checks `isWeb` (`renderer/src/lib/host.ts`).
- The web server never reads a path a client sends. It reads only uploads (`upload://<id>`) and the data folder. It has no login of its own, so it must run behind a proxy that asks for one.
- SQLite is `node:sqlite` (Node 24 / Electron 45's Node). No native modules: never add better-sqlite3 or anything needing `@electron/rebuild`. Drizzle runs on it through the `sqlite-proxy` driver (`packages/core/src/db/open.ts`).
- Schema changes: edit `packages/core/src/db/schema.ts`, then `npm run db:generate` (drizzle-kit SQL + bundled `migrations.generated.ts`). Never edit generated migrations by hand.
- Dates: store date + time + IANA timezone; all math through `packages/core/src/dates.ts`; never use bare JS Date arithmetic elsewhere.
- Custom field values are JSON validated by the field type's zod schema in core.
- Nothing country-, region- or degree-specific is hard-coded: requirements come from user-defined fields and user-saved templates. There are no built-in tiers; a tier is a user `select` field with `show_as_tag` (rendered `tier:high`).
- Every write records a change_log row (actor ui | mcp | import). MCP write mode defaults to `ask`.
- Electron: contextIsolation on, sandboxed renderer, zod-validated IPC (`apps/desktop/src/shared/ipc.ts` + `channels.ts` + `main/ipc.ts`), no remote content, external links only http(s).
- UI is a native macOS-style app (sidebar source list, compact toolbars, tables, inspectors, sheets), not a web page. It also runs on Windows: no macOS-only paths or chrome outside a platform check; ⌘ shortcuts are Ctrl there.
- Colours come from theme tokens in `apps/desktop/src/renderer/src/index.css` (light + dark); don't add hard-coded hex colours to class names.
- Never store passwords. Soft delete everywhere; MCP delete tools only soft-delete (into Recently Deleted). Rows are removed for good only by the startup cleanup or "Delete Now" (`core/services/trash.ts`).
- Stored files live in `files/` next to the database, named by SHA-256; never edit or delete them outside `core/services/files.ts`.
- Run `npm test && npm run lint` before saying a task is done (lint = ESLint + Prettier check + typecheck); commit after each phase.

## Commands

- `npm run dev` — run the desktop app (electron-vite, hot reload). `TRACKER_DB=/path/x.db npm run dev` uses another database.
- `npm test` — Vitest for all workspaces.
- `npm run lint` — ESLint, Prettier check, TypeScript.
- `npm run format` — Prettier write.
- `npm run db:generate` — regenerate migrations after a schema change.
- `npm run build` — production build of the desktop app into `apps/desktop/out`.
- `npm run package` — MCP build + desktop build + electron-builder for the current OS (`.dmg` on macOS, NSIS `.exe` on Windows) into `apps/desktop/release`. Without a Developer ID cert the mac app is ad-hoc signed (`apps/desktop/electron-builder.config.cjs`); `CSC_IDENTITY_AUTO_DISCOVERY=false` skips the keychain search.
- `npm run mcp:build` — bundle the MCP server into `apps/mcp/dist/index.js`; `npm run mcp:inspect` opens it in the MCP Inspector.
- `npm run server:build` — web UI + server bundle into `apps/server/dist`; `TRACKER_DB=/tmp/web.db npm run server:start` serves it on :8080.
- `npm run docker:build` — the self-hosted image (`apps/server/Dockerfile`, context = repo root). Release tags push it to GHCR; `deploy/` has compose + Caddy.
