import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    // Bundle the workspace core package (it ships TypeScript source).
    build: { externalizeDeps: { exclude: ['@uni/core'] } },
  },
  preload: {
    // Sandboxed preloads cannot require node_modules: bundle everything.
    build: { externalizeDeps: false },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
  },
})
