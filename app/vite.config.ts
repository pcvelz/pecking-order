/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The window imports the gate's pure functions from ../mod.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  build: { target: 'safari15', outDir: 'dist' },
  test: { environment: 'jsdom', setupFiles: ['src/test/setup.ts'] },
})
