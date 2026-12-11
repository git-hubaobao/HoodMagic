import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from './App'
import { desktopWindowFrame } from './app/DesktopWindowFrame'
import { DiagnosticsErrorBoundary, installRendererCrashReporting } from './DiagnosticsErrorBoundary'
import '@xyflow/react/dist/style.css'
import './styles/renderer.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Root element not found.')
}

installRendererCrashReporting()
document.documentElement.dataset.theme = desktopWindowFrame()?.initialTheme ?? 'dark'

createRoot(root).render(
  <StrictMode>
    <DiagnosticsErrorBoundary>
      <App />
    </DiagnosticsErrorBoundary>
  </StrictMode>,
)
