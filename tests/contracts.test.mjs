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

test('local model keys that are session switch words are rejected', () => {
  const validate = new Ajv().compile(json('shared/config.schema.json'))
  const model = { id: 'm', title: 'M', context: 0, loadsOnDemand: false, nicknames: [], runCommand: null }
  const withKey = (key) => ({ ...json('shared/default-config.json'), localModels: { [key]: model } })
  assert.ok(validate(withKey('qwen')), JSON.stringify(validate.errors))
  for (const key of ['claude', 'save', 'normal']) assert.equal(validate(withKey(key)), false, key)
})

// The texts are a contract of their own: changing one means changing it here too.
const RUN =
  'Run this with the {tool} tool in the background, unchanged, with timeout 7200000: it can wait long for its turn. ' +
  "Its output is the subagent's answer:"
const FOLLOW_UP =
  'To follow up, or to go on after it was stopped, run it again with --resume {resume} instead of --session-id {resume}. ' +
  'If that finds no conversation, run it again unchanged.'
const PICK = 'pick another box for {family} in Pecking Order.'
const MESSAGES = {
  localRoute: ['Blocked: {family} is routed to {model}.', RUN, '{command}', FOLLOW_UP],
  sessionSwitch: ['Blocked: this session sends all subagents to {model}.', RUN, '{command}', FOLLOW_UP],
  serverDown: [
    'Blocked: {family} is routed to {model}, but the {server} server at {url} is not responding.',
    `Start the server, or ${PICK} Do not use another model instead.`,
  ],
  modelMissing: [
    'Blocked: {family} is routed to {model}. {server} is running but does not offer that model.',
    `Load the model, or ${PICK} Do not use another model instead.`,
  ],
  notLower: [
    'Blocked: a {caller} session may only start a lower model, not {family}.',
    'Use a lower model, or do the work yourself.',
  ],
  effortNone: [
    'Blocked: {family} subagents are off.',
    'Use another model. Only the user can allow it, by typing "{family}".',
  ],
  effortTooHigh: [
    'Blocked: {family} may run at {max} at most, this call asks for {asked}.',
    'Send it again with effort {max} or lower.',
  ],
  typedEffort: ['Blocked: the user asked for effort {max}, this call uses {asked}.', 'Send it again with effort {max}.'],
  fork: ['Blocked: forks are off.', 'Use a normal subagent. Only the user can allow it, by typing "fork".'],
  workflowLocal: [
    'Blocked: {family} is routed to {model}, and Workflow agents cannot run locally yet.',
    'Use the Agent tool instead. Only the user can lift this, by typing "agents on claude".',
  ],
  localNoWorktree: [
    'Blocked: {family} is routed to {model}, and a local run cannot get its own worktree yet.',
    'Send it again without isolation, or do the work yourself.',
  ],
  gateFailed: ['Blocked: Pecking Order could not check this call.', 'Try once more. If it keeps failing, tell the user.'],
}

const PLACEHOLDERS = {
  localRoute: ['command', 'family', 'model', 'resume', 'tool'],
  sessionSwitch: ['command', 'model', 'resume', 'tool'],
  serverDown: ['family', 'model', 'server', 'url'],
  modelMissing: ['family', 'model', 'server'],
  notLower: ['caller', 'family'],
  effortNone: ['family'],
  effortTooHigh: ['asked', 'family', 'max'],
  typedEffort: ['asked', 'max'],
  fork: [],
  workflowLocal: ['family', 'model'],
  localNoWorktree: ['family', 'model'],
  gateFailed: [],
}

test('messages read exactly as agreed', () => {
  assert.deepEqual(json('shared/messages.json'), MESSAGES)
})

test('every message has its placeholders', () => {
  for (const [key, lines] of Object.entries(json('shared/messages.json'))) {
    const used = new Set([...lines.join('\n').matchAll(/\{([^}]*)\}/g)].map((match) => match[1]))
    assert.deepEqual([...used].sort(), PLACEHOLDERS[key], key)
  }
})

test('labels are the display names', () => {
  assert.deepEqual(json('shared/labels.json'), {
    family: { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' },
    server: { splash: 'Splash', llamacpp: 'llama.cpp' },
  })
  assert.deepEqual(Object.keys(json('shared/labels.json').family), union('Family'))
})

test('generated contracts are in sync', async () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('scripts/sync-contracts.mjs', root)), '--check'], {
    stdio: 'pipe',
  })
  const generated = await import('../mod/hooks/generated/contracts.ts')
  assert.deepEqual(generated.DEFAULT_CONFIG, json('shared/default-config.json'))
  assert.deepEqual(generated.MESSAGES, json('shared/messages.json'))
  assert.deepEqual(generated.HELP, json('shared/help.json'))
  assert.deepEqual(generated.FAMILY_LABEL, json('shared/labels.json').family)
  assert.deepEqual(generated.SERVER_LABEL, json('shared/labels.json').server)
})
