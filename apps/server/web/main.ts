// Web entry: install the HTTP-backed window.api first, then start the
// desktop app's renderer unchanged (imports run in order).
import './api.ts'
import '../../desktop/src/renderer/src/main.tsx'
