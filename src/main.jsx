import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyLargeText, getLargeText } from './lib/prefs'
import './index.css'

// Apply before the first paint so the text never jumps size.
applyLargeText(getLargeText())

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Service worker only in the production build: caching Vite's dev modules
// would freeze hot reload and break `npm run dev`.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline shell is a nice-to-have, never block the app */
    })
  })
}
