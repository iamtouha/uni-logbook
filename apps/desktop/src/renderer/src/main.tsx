import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './index.css'

// Platform-specific chrome (caption-button space on Windows) and shortcut labels.
document.documentElement.dataset.platform = window.api.platform
// Window chrome applies only to the desktop app, not to the self-hosted web app.
document.documentElement.dataset.host = window.api.host

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
