import React from 'react'
import ReactDOM from 'react-dom/client'

import { tauriBackend } from './api.ts'
import { App } from './App.tsx'
import './index.css'
import { initializeInputModality } from './lib/inputModality'

initializeInputModality()
// macOS draws its own panel behind the page; elsewhere the page draws it.
if (/Macintosh/.test(navigator.userAgent)) document.documentElement.dataset.os = 'mac'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App backend={tauriBackend} />
  </React.StrictMode>,
)
