import React from 'react'
import ReactDOM from 'react-dom/client'

import { tauriBackend } from './api.ts'
import { App } from './App.tsx'
import './index.css'
import { initializeInputModality } from './lib/inputModality'

initializeInputModality()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App backend={tauriBackend} />
  </React.StrictMode>,
)
