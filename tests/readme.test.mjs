import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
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

test('every quoted block message is a real one', () => {
  const pattern = (line) => new RegExp(`^${line.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[a-z]+\}/g, '.+?')}$`)
  const patterns = Object.values(messages).map((lines) => pattern(lines[0]))
  const quoted = [...readme().matchAll(/`(Blocked: [^`]*)`/g)].map((match) => match[1])
  for (const line of quoted) assert.ok(patterns.some((p) => p.test(line)), `not a message: ${line}`)
  for (const [index, p] of patterns.entries()) {
    const key = Object.keys(messages)[index]
    assert.ok(quoted.some((line) => p.test(line)), `message not in the README: ${key}`)
  }
})

test('no em-dash', () => {
  assert.doesNotMatch(readme(), /[\u2012-\u2015\u2212]/)
})
