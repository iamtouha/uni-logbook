// Builds the desktop app's renderer (apps/desktop/src/renderer) for the
// browser, with web/api.ts standing in for the Electron preload.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: here('./web'),
  publicDir: here('./web/public'),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: here('./dist/web'),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    fs: { allow: [here('../..')] },
    // `npm run server:dev`: the UI with hot reload against a running server.
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/mcp': 'http://127.0.0.1:8080',
      '/calendar.ics': 'http://127.0.0.1:8080',
    },
  },
})
