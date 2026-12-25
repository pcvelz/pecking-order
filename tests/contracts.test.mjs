import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import Ajv from 'ajv'

const root = new URL('../', import.meta.url)
const text = (path) => readFileSync(new URL(path, root), 'utf8')
const json = (path) => JSON.parse(text(path))

// The keys of a string union in types.ts, so the lists are not typed twice.
function union(name) {
  const source = text('mod/hooks/lib/types.ts')
  const body = source.match(new RegExp(`export type ${name} =((?:\\s*\\|?\\s*'[^']*')+)`))
  assert.ok(body, `type ${name} not found`)
  return [...body[1].matchAll(/'([^']*)'/g)].map((match) => match[1])
}

test('default config validates', () => {
  const validate = new Ajv().compile(json('shared/config.schema.json'))
  assert.ok(validate(json('shared/default-config.json')), JSON.stringify(validate.errors))
})

test('profiles match the design', () => {
  const config = json('shared/default-config.json')
  const efforts = { fable: 'none', opus: 'low', sonnet: 'medium', haiku: 'medium' }
  assert.equal(config.profile, 'normal')
  for (const name of ['normal', 'save']) {
    const profile = config.profiles[name]
    assert.equal(profile.onlyLowerModels, true)
    assert.equal(profile.blockForks, true)
    for (const [family, effort] of Object.entries(efforts)) {
      assert.deepEqual(profile.rows[family], { effort, local: null, lastLocal: null }, `${name} ${family}`)
    }
  }
  assert.equal(config.server.kind, 'none')
})

test('every MessageKey and HelpKey has a text', () => {
  const messages = json('shared/messages.json')
  const help = json('shared/help.json')
  assert.deepEqual(Object.keys(messages).sort(), union('MessageKey').sort())
  assert.deepEqual(Object.keys(help).sort(), union('HelpKey').sort())
  for (const [key, lines] of Object.entries(messages)) {
    const routed = key === 'localRoute' || key === 'sessionSwitch'
    assert.equal(lines.length, routed ? 4 : 2, key)
    assert.ok(lines.every((line) => typeof line === 'string' && line !== ''), key)
  }
  for (const [key, line] of Object.entries(help)) {
    assert.ok(line !== '' && line.length <= 160, `${key}: ${line.length} characters`)
  }
})

test('placeholders are known', () => {
  const known = ['family', 'model', 'server', 'url', 'caller', 'max', 'asked', 'command', 'resume', 'tool']
  const lines = Object.values(json('shared/messages.json')).flat()
  for (const [, name] of lines.join('\n').matchAll(/\{([^}]*)\}/g)) {
    assert.ok(known.includes(name), `unknown placeholder {${name}}`)
  }
})

test('generated contracts are in sync', async () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('scripts/sync-contracts.mjs', root)), '--check'], {
    stdio: 'pipe',
  })
  const generated = await import('../mod/hooks/generated/contracts.ts')
  assert.deepEqual(generated.DEFAULT_CONFIG, json('shared/default-config.json'))
  assert.deepEqual(generated.MESSAGES, json('shared/messages.json'))
  assert.deepEqual(generated.HELP, json('shared/help.json'))
})
