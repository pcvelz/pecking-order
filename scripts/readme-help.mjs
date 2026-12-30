// Fills the controls table of the README from shared/help.json, the texts the window shows on hover.
// --check changes nothing and exits 1 when the table differs.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const LABELS = {
  profile: 'Profile',
  save: 'Save',
  onlyLowerModels: 'Cheaper models only',
  blockForks: 'Block forks',
  claudeWhenOffline: 'Use Claude when local is offline',
  provider: 'Local AI provider',
  serverUrl: 'Server address',
  claudeBox: 'Claude box',
  claudeBoxGrey: 'Greyed-out Claude box',
  effortNone: 'None box',
  localBox: 'Local box',
  localBoxOn: 'Local box, on',
  localBoxBlocked: 'Local box, blocked',
  localMissing: 'Model not offered',
  localOffline: 'Local box, server offline',
  localOfflineClaude: 'Local box, offline, Claude stands in',
  externalProvider: 'External provider',
  externalAddress: 'External address',
  externalKey: 'External key',
  externalModels: 'External models',
  externalBox: 'External box',
  externalBoxOn: 'External box, on',
  externalBoxBlocked: 'External box, blocked',
  externalMissing: 'External model not ready',
  usage: 'Usage line',
  activity: 'Activity',
  gateStatus: 'Gate status',
  reset: 'Reset',
  phrases: 'Phrases',
}

const START = '<!-- controls:start -->'
const END = '<!-- controls:end -->'

// GitHub would read "<model>" as an HTML tag and hide it.
const cell = (text) => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '\\|')

export function fill(readme, help) {
  const start = readme.indexOf(START)
  const end = readme.indexOf(END)
  if (start < 0 || end < start) throw new Error('controls markers not found in README.md')
  const rows = Object.entries(help).map(([key, text]) => {
    if (!Object.hasOwn(LABELS, key)) throw new Error(`no label for help key ${key}`)
    return `| ${cell(LABELS[key])} | ${cell(text)} |`
  })
  const table = ['| Control | What it does |', '|---|---|', ...rows].join('\n')
  return `${readme.slice(0, start + START.length)}\n${table}\n${readme.slice(end)}`
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url)
  const path = new URL('README.md', root)
  const readme = readFileSync(path, 'utf8')
  const filled = fill(readme, JSON.parse(readFileSync(new URL('shared/help.json', root), 'utf8')))
  if (!process.argv.includes('--check')) {
    writeFileSync(path, filled)
    console.log('written')
  } else if (filled === readme) {
    console.log('in sync')
  } else {
    console.error('README.md controls table differs from shared/help.json: run node scripts/readme-help.mjs')
    process.exit(1)
  }
}
