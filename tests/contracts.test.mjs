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
    const routed = key === 'localRoute' || key === 'externalRoute' || key === 'sessionSwitch'
    assert.equal(lines.length, routed ? 5 : 2, key)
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

test('external, row.external and onlyIn follow the schema', () => {
  const validate = new Ajv().compile(json('shared/config.schema.json'))
  const base = json('shared/default-config.json')
  const model = {
    id: 'vendor/model-name',
    title: 'Model',
    context: 0,
    loadsOnDemand: true,
    nicknames: [],
    runCommand: null,
    external: true,
    onlyIn: ['~/harmless'],
  }
  assert.ok(validate(base), JSON.stringify(validate.errors))
  const full = {
    ...base,
    external: { url: 'https://provider.test/api', keyFile: '~/keys/provider' },
    localModels: { model: model },
    profiles: {
      normal: { ...base.profiles.normal, rows: { ...base.profiles.normal.rows, haiku: { ...base.profiles.normal.rows.haiku, external: 'model' } } },
      save: base.profiles.save,
    },
  }
  assert.ok(validate(full), JSON.stringify(validate.errors))
  // the key file may be null: the file beside the config is used then
  assert.ok(validate({ ...full, external: { url: '', keyFile: null } }), JSON.stringify(validate.errors))
  for (const bad of [
    { ...full, external: { url: 'https://x.test', keyFile: 3 } },
    { ...full, external: { url: 'https://x.test' } },
    { ...full, localModels: { model: { ...model, external: 'yes' } } },
    { ...full, localModels: { model: { ...model, onlyIn: 'here' } } },
    { ...full, profiles: { ...full.profiles, normal: { ...full.profiles.normal, rows: { ...full.profiles.normal.rows, haiku: { ...full.profiles.normal.rows.haiku, external: 3 } } } } },
  ]) {
    assert.equal(validate(bad), false)
  }
})

test('row.blocked follows the schema', () => {
  const validate = new Ajv().compile(json('shared/config.schema.json'))
  const base = json('shared/default-config.json')
  const row = { ...base.profiles.normal.rows.haiku, blocked: ['qwen4'] }
  const full = {
    ...base,
    profiles: {
      normal: { ...base.profiles.normal, rows: { ...base.profiles.normal.rows, haiku: row } },
      save: base.profiles.save,
    },
  }
  assert.ok(validate(full), JSON.stringify(validate.errors))
  for (const blocked of ['qwen4', [3], { qwen4: true }]) {
    assert.equal(
      validate({
        ...full,
        profiles: {
          ...full.profiles,
          normal: { ...full.profiles.normal, rows: { ...full.profiles.normal.rows, haiku: { ...row, blocked } } },
        },
      }),
      false,
    )
  }
})

test('callers follows the schema, like the callerRow validator', () => {
  const validate = new Ajv().compile(json('shared/config.schema.json'))
  const base = json('shared/default-config.json')
  const ok = {
    ...base,
    callers: {
      qwen4: { claude: ['haiku', 'sonnet'] },
      modelx: { claude: [], models: ['modelx', 'qwen4'] },
    },
  }
  assert.ok(validate(ok), JSON.stringify(validate.errors))
  for (const callers of [
    { qwen4: { models: ['qwen4'] } }, // claude is required
    { qwen4: { claude: ['gpt'] } }, // not a family
    { qwen4: { claude: 'haiku' } },
    { qwen4: { claude: [], models: 'qwen4' } },
    { qwen4: { claude: [], surprise: true } },
  ]) {
    assert.equal(validate({ ...base, callers }), false, JSON.stringify(callers))
  }
})

// The texts are a contract of their own: changing one means changing it here too.
const RUN =
  'Run this command once, unchanged, with the {tool} tool in the background (timeout 7200000), and go on with ' +
  "other work. Its output is the subagent's answer; you are woken when it is there."
const MEANWHILE =
  'Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. ' +
  'If it ends with an error, tell the user what it said and use no other model.'
const FOLLOW_UP =
  'To follow up: the same command with --resume {resume} instead of --session-id {resume}. ' +
  'If that finds no conversation, run it again unchanged.'
const PICK = 'pick another box for {family} in Pecking Order.'
const MESSAGES = {
  localRoute: ['{family} subagents run on {model} here. This task is ready to start there.', RUN, '{command}', MEANWHILE, FOLLOW_UP],
  externalRoute: ['{family} subagents run on {model} at {host}. This task is ready to start there.', RUN, '{command}', MEANWHILE, FOLLOW_UP],
  externalNotReady: [
    'Blocked: {family} is routed to {model}, but the external provider is not ready: {reason}.',
    'Only the user can fix this, in the menu under Providers, External. Do not use another model instead.',
  ],
  sessionSwitch: ['All subagents of this session run on {model}. This task is ready to start there.', RUN, '{command}', MEANWHILE, FOLLOW_UP],
  serverDown: [
    'Blocked: {family} is routed to {model}, but the {server} server at {url} is not responding.',
    `Start the server, or ${PICK} Do not use another model instead.`,
  ],
  serverBusy: [
    'Blocked: {family} is routed to {model}. {server} is loading a model.',
    'Try again shortly. Do not use another model instead.',
  ],
  modelMissing: [
    'Blocked: {family} is routed to {model}. {server} is running but does not offer that model.',
    `Load the model, or ${PICK} Do not use another model instead.`,
  ],
  notLower: [
    'Blocked: a {caller} session may only start a cheaper model, not {family}.',
    'Use a cheaper model, or do the work yourself.',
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
  sessionEffort: [
    'Blocked: {family} has no maximum here, so it runs at the effort of this session, {max}. This call uses {asked}.',
    'Send it again with effort {max}.',
  ],
  fork: ['Blocked: forks are off.', 'Use a normal subagent. Only the user can allow it, by typing "fork".'],
  workflowLocal: [
    'Blocked: {family} is routed to {model}, and Workflow agents cannot run locally yet.',
    'Use the Agent tool instead. Only the user can lift this, by typing "agents on claude".',
  ],
  localNoWorktree: [
    'Blocked: {family} is routed to {model}, and a local run cannot get its own worktree yet.',
    'Send it again without isolation, or do the work yourself.',
  ],
  routeBlocked: [
    'Blocked: {model} is no longer used for {family} subagents.',
    'They run on {next} now. Send this task again with the Agent tool; the old command and --resume no longer work.',
  ],
  callerClaude: [
    'Blocked: a session running on {caller} may not call Claude {family}.',
    'Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use.',
  ],
  callerModel: [
    'Blocked: a session running on {caller} may not use {model}.',
    'Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use.',
  ],
  callerFolder: [
    'Blocked: {model} does not run in this folder.',
    'Start the task in one of its folders, or send it on a model this caller may use here.',
  ],
  gateFailed: ['Blocked: Pecking Order could not check this call.', 'Try once more. If it keeps failing, tell the user.'],
}

const PLACEHOLDERS = {
  localRoute: ['command', 'family', 'model', 'resume', 'tool'],
  externalRoute: ['command', 'family', 'host', 'model', 'resume', 'tool'],
  externalNotReady: ['family', 'model', 'reason'],
  sessionSwitch: ['command', 'model', 'resume', 'tool'],
  serverDown: ['family', 'model', 'server', 'url'],
  serverBusy: ['family', 'model', 'server'],
  modelMissing: ['family', 'model', 'server'],
  notLower: ['caller', 'family'],
  effortNone: ['family'],
  effortTooHigh: ['asked', 'family', 'max'],
  typedEffort: ['asked', 'max'],
  sessionEffort: ['asked', 'family', 'max'],
  fork: [],
  workflowLocal: ['family', 'model'],
  localNoWorktree: ['family', 'model'],
  routeBlocked: ['family', 'model', 'next'],
  callerClaude: ['caller', 'family'],
  callerModel: ['caller', 'model'],
  callerFolder: ['model'],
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

// Claude Code updates an installed plugin only when its version changes, and the release is named after it.
test('one version everywhere', () => {
  const version = json('mod/.claude-plugin/plugin.json').version
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(json('.claude-plugin/marketplace.json').plugins[0].version, version)
  for (const path of ['package.json', 'app/package.json', 'app/src-tauri/tauri.conf.json']) {
    assert.equal(json(path).version, version, path)
  }
  for (const path of ['package-lock.json', 'app/package-lock.json']) {
    assert.equal(json(path).version, version, path)
    assert.equal(json(path).packages[''].version, version, path)
  }
  for (const path of ['app/src-tauri/Cargo.toml', 'app/src-tauri/Cargo.lock']) {
    assert.equal(text(path).match(/name = "pecking-order"\nversion = "([^"]*)"/)?.[1], version, path)
  }
})

// The menu installs itself from the plugin, so an old one in there would never be replaced.
test('the menu in the plugin is of the same version', () => {
  const plist = text('mod/menu/macos/Pecking Order.app/Contents/Info.plist')
  const version = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/)?.[1]
  assert.equal(version, json('mod/.claude-plugin/plugin.json').version)
})

// Without a signature over the whole app, macOS calls a downloaded one damaged.
test('the macOS app is signed as a whole', () => {
  assert.equal(json('app/src-tauri/tauri.conf.json').bundle.macOS.signingIdentity, '-')
})
