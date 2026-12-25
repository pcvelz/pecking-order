// Writes a sample settings folder to start the window on, for the pictures.
// Usage: node sample.mjs <CLAUDE_CONFIG_DIR> [port] [count 0..2]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [folder, port = '8000', count = '2'] = process.argv.slice(2)
if (!folder) throw new Error('usage: node sample.mjs <CLAUDE_CONFIG_DIR> [port] [count]')

const config = JSON.parse(readFileSync(new URL('../../shared/default-config.json', import.meta.url), 'utf8'))
config.server = { kind: 'splash', url: `http://127.0.0.1:${port}` }
const models = [
  ['qwen4', 'Qwen4', 'Qwen4-35B-A3B-IQ4_XS'],
  ['qwen3.8', 'Qwen3.8', 'Qwen3.8-Flash-Next-Q4_K_M'],
].slice(0, Number(count))
for (const [key, title, id] of models) {
  config.localModels[key] = { id, title, context: 0, loadsOnDemand: false, nicknames: [], runCommand: null }
}
if (models.length > 0) Object.assign(config.profiles.normal.rows.haiku, { local: 'qwen4', lastLocal: 'qwen4' })

const dir = join(folder, 'pecking-order')
mkdirSync(join(dir, 'activity'), { recursive: true })
const write = (name, value) => writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`)
const now = Date.now()
const minutes = (n) => now - n * 60_000

write('config.json', config)
write('usage.json', { fiveHour: 42, sevenDay: 18, at: minutes(3) })
write('gate.json', { version: '0.1.0', seenAt: minutes(5) })
write(join('activity', 'sample.json'), [
  { at: minutes(50), project: 'website', family: 'sonnet', effort: 'high', verdict: 'block', text: 'Blocked: Sonnet may run at medium at most, this call asks for high.' },
  { at: minutes(20), project: 'website', family: 'haiku', effort: 'medium', verdict: 'local', text: 'Blocked: Haiku is routed to Qwen4.' },
  { at: minutes(4), project: 'api', family: 'fable', effort: 'low', verdict: 'block', text: 'Blocked: Fable subagents are off.' },
])
