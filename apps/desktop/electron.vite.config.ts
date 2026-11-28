import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    // Bundle everything (the workspace core package ships TypeScript source;
    // exceljs, zod… would otherwise ship as ~50 MB of loose node_modules).
    build: { externalizeDeps: false },
  },
  preload: {
    // Sandboxed preloads cannot require node_modules: bundle everything.
    build: { externalizeDeps: false },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
  },
})
