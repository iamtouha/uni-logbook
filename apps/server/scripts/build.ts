// Bundles the server (with @uni/core, the shared desktop handlers and the MCP
// tools) into one ESM file, dist/server.js, run with plain `node` (Node 24).
// The web UI is built first by `vite build` into dist/web.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

await build({
  absWorkingDir: root,
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  logLevel: 'warning',
  // puppeteer-core stays a real dependency (installed in the image): it loads
  // parts of itself dynamically.
  external: ['puppeteer-core'],
  // Some bundled CommonJS dependencies call require(); give ESM output one.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
})
console.log('built apps/server/dist/server.js')
