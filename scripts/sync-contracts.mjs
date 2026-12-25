// Writes mod/hooks/generated/contracts.ts from shared/; a hooks module cannot read files outside the mod.
// --check: exit 1 when the file differs, write nothing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const target = new URL('mod/hooks/generated/contracts.ts', root)

const shared = (file) => JSON.parse(readFileSync(new URL(`shared/${file}`, root), 'utf8'))
const constant = (name, type, value) => `export const ${name}: ${type} = ${JSON.stringify(value, null, 2)}\n`
const labels = shared('labels.json')

const output = [
  '// Written by scripts/sync-contracts.mjs from shared/. Do not edit; run `npm run sync`.\n' +
    "import type { Config, Family, HelpKey, MessageKey } from '../lib/types'\n",
  constant('DEFAULT_CONFIG', 'Config', shared('default-config.json')),
  constant('MESSAGES', 'Record<MessageKey, string[]>', shared('messages.json')),
  constant('HELP', 'Record<HelpKey, string>', shared('help.json')),
  constant('FAMILY_LABEL', 'Record<Family, string>', labels.family),
  constant('SERVER_LABEL', "Record<'splash' | 'llamacpp', string>", labels.server),
].join('\n')

if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== output) {
    console.error('mod/hooks/generated/contracts.ts differs from shared/: run npm run sync')
    process.exit(1)
  }
} else {
  mkdirSync(new URL('./', target), { recursive: true })
  writeFileSync(target, output)
}
