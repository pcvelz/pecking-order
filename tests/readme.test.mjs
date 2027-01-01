import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Ajv from 'ajv'
import { LABELS, fill } from '../scripts/readme-help.mjs'

const root = new URL('../', import.meta.url)
const text = (path) => readFileSync(new URL(path, root), 'utf8')
const help = JSON.parse(text('shared/help.json'))
const messages = JSON.parse(text('shared/messages.json'))
const readme = () => text('README.md')

const unescape = (cell) => cell.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('\\|', '|')

// The anchor GitHub makes for a heading.
const slug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')

test('controls table equals help.json', () => {
  const block = readme().match(/<!-- controls:start -->\n([\s\S]*?)\n<!-- controls:end -->/)
  assert.ok(block, 'controls markers not found')
  const rows = block[1].split('\n').slice(2).map((line) => line.match(/^\| (.*?) \| (.*) \|$/))
  assert.deepEqual(
    rows.map((row) => [unescape(row[1]), unescape(row[2])]),
    Object.entries(help).map(([key, line]) => [LABELS[key], line]),
  )
})

test('a changed help text is a difference', () => {
  const changed = { ...help, reset: 'Something else.' }
  assert.notEqual(fill(readme(), changed), readme())
  assert.equal(fill(readme(), help), readme())
})

test('a help key without a label fails', () => {
  assert.throws(() => fill(readme(), { ...help, unknownControl: 'Text.' }), /unknownControl/)
})

test('every link in the link row has a heading', () => {
  const row = readme().split('\n').find((line) => line.startsWith('**['))
  assert.ok(row, 'link row not found')
  const links = [...row.matchAll(/\]\(#([^)]*)\)/g)].map((match) => match[1])
  assert.ok(links.length > 0)
  const headings = [...readme().matchAll(/^#{2,4} (.*)$/gm)].map((match) => slug(match[1]))
  for (const link of links) assert.ok(headings.includes(link), `no heading for #${link}`)
})

test('every quoted block message is a real one, and every message is quoted', () => {
  const pattern = (line) => new RegExp(`^${line.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[a-z]+\}/g, '.+?')}$`)
  const patterns = Object.values(messages).map((lines) => pattern(lines[0]))
  const quoted = [...readme().matchAll(/`([^`]*)`/g)].map((match) => match[1])
  // a quoted refusal is a real message, not an invented one
  for (const line of quoted) {
    if (line.startsWith('Blocked: ')) assert.ok(patterns.some((p) => p.test(line)), `not a message: ${line}`)
  }
  // every message's first line stands quoted in the README
  for (const [index, p] of patterns.entries()) {
    const key = Object.keys(messages)[index]
    assert.ok(quoted.some((line) => p.test(line)), `message not in the README: ${key}`)
  }
})

// The "What to do" column was written against these lines: reconsider it when one changes.
const RUN =
  'Run this command once, unchanged, with the {tool} tool in the background (timeout 7200000), and go on with ' +
  "other work. Its output is the subagent's answer; you are woken when it is there."

const SECOND_LINES = {
  localRoute: RUN,
  externalRoute: RUN,
  externalNotReady: 'Only the user can fix this, in the menu under Providers, External. Do not use another model instead.',
  sessionSwitch: RUN,
  serverDown: 'Start the server, or pick another box for {family} in Pecking Order. Do not use another model instead.',
  serverBusy: 'Try again shortly. Do not use another model instead.',
  modelMissing: 'Load the model, or pick another box for {family} in Pecking Order. Do not use another model instead.',
  notLower: 'Use a cheaper model, or do the work yourself.',
  effortNone: 'Use another model. Only the user can allow it, by typing "{family}".',
  effortTooHigh: 'Send it again with effort {max} or lower.',
  typedEffort: 'Send it again with effort {max}.',
  sessionEffort: 'Send it again with effort {max}.',
  fork: 'Use a normal subagent. Only the user can allow it, by typing "fork".',
  workflowLocal: 'Use the Agent tool instead. Only the user can lift this, by typing "agents on claude".',
  localNoWorktree: 'Send it again without isolation, or do the work yourself.',
  routeBlocked: 'They run on {next} now. Send this task again with the Agent tool; the old command and --resume no longer work.',
  callerClaude: 'Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use.',
  callerModel: 'Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use.',
  callerFolder: 'Start the task in one of its folders, or send it on a model this caller may use here.',
  gateFailed: 'Try once more. If it keeps failing, tell the user.',
}

test('the second lines of the messages are the ones the README was written for', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(messages).map(([key, lines]) => [key, lines[1]])), SECOND_LINES)
})

const defaults = JSON.parse(text('shared/default-config.json'))

test('the out of the box limits are the defaults', () => {
  const { onlyLowerModels, blockForks, rows } = defaults.profiles[defaults.profile]
  assert.ok(onlyLowerModels && blockForks && rows.fable.effort === 'none')
  assert.equal(rows.sonnet.effort, rows.haiku.effort)
  const list = [
    '- A model can only start cheaper models, never itself or a more expensive one like Fable.',
    `- Opus at ${rows.opus.effort} effort at most, Sonnet and Haiku at ${rows.sonnet.effort}.`,
    '- No forks.',
  ].join('\n')
  assert.ok(readme().includes(list), list)
})

test('the Profiles table is the defaults', () => {
  const onOff = (value) => (value ? 'on' : 'off')
  for (const [name, title] of [['normal', 'Normal'], ['save', 'Save']]) {
    const { onlyLowerModels, blockForks, rows } = defaults.profiles[name]
    const efforts = ['fable', 'opus', 'sonnet', 'haiku'].map((family) => rows[family].effort)
    // The default file holds no local model; in use, Save puts one on these two rows.
    if (name === 'save') efforts.splice(2, 2, 'local model', 'local model')
    const line = `| **${title}** | ${[...efforts, onOff(onlyLowerModels), onOff(blockForks)].join(' | ')} |`
    assert.ok(readme().includes(line), line)
  }
})

test('the example config is valid and changes only the local parts', () => {
  const block = readme().match(/```json\n([\s\S]*?)\n```/)
  assert.ok(block, 'no json block')
  const example = JSON.parse(block[1])
  const validate = new Ajv().compile(JSON.parse(text('shared/config.schema.json')))
  assert.ok(validate(example), JSON.stringify(validate.errors))
  const [key, ...others] = Object.keys(example.localModels)
  assert.equal(others.length, 0)
  const expected = structuredClone(defaults)
  expected.server = example.server
  expected.localModels = example.localModels
  Object.assign(expected.profiles.normal.rows.haiku, { local: key, lastLocal: key })
  assert.deepEqual(example, expected)
})

test('no dash but the ASCII one', () => {
  assert.doesNotMatch(readme(), /[\u2010-\u2015\u2212]/)
})
