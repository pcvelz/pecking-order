import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

import { initializeInputModality } from '../lib/inputModality'

// jsdom has no layout; the tooltip only needs the class to exist.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (typeof window !== 'undefined') {
  initializeInputModality()
  afterEach(() => {
    cleanup()
    delete document.documentElement.dataset.keyboard
  })
}
