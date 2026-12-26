// @vitest-environment node
// Every pair of text (or mark) and background the window draws, in light and dark.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
const [light, dark] = css.split('@media (prefers-color-scheme: dark)')

const variables = (text: string) =>
  Object.fromEntries([...text.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]))

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const PAIRS = [
  ...['bg', 'surface', 'claude-bg', 'local-bg', 'external-bg'].flatMap((back) =>
    ['fg-1', 'fg-2', 'fg-3'].map((text) => [text, back]),
  ),
  ['on-solid', 'claude-solid'],
  ['on-solid', 'local-solid'],
  ['on-solid', 'external-solid'],
  ['on-blocked', 'blocked-solid'],
  ['on-grey', 'grey'],
  ['inverse-fg', 'inverse'],
  ['warn', 'bg'],
  ['ok', 'bg'],
]

describe.each([
  ['light', variables(light!)],
  ['dark', variables(dark!)],
])('%s', (_name, colors) => {
  it.each(PAIRS)('%s on %s is at least 4.5:1', (text, back) => {
    expect(contrast(colors[text!]!, colors[back!]!)).toBeGreaterThanOrEqual(4.5)
  })
})

// Without its entry in tailwind.config.js a colour class draws nothing, and nothing complains.
it('every colour has a class name or is used in the style sheet itself', () => {
  const config = readFileSync(new URL('../tailwind.config.js', import.meta.url), 'utf8')
  const missing = Object.keys(variables(light!)).filter(
    (name) => !config.includes(`color('${name}')`) && !css.includes(`var(--${name})`),
  )
  expect(missing).toEqual([])
})
