import { describe, expect, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import { parsePhrase, planAll } from './lib/phrases'
import type { Config, LocalModel } from './lib/types'

const model = (title: string, id: string, nicknames: string[] = []): LocalModel => ({
  id,
  title,
  context: 0,
  loadsOnDemand: false,
  nicknames,
  runCommand: null,
})

const MODELS = {
  qwen4: model('Qwen4', 'Kvark-Sparkle-2.1-35B-A3B-IQ4_XS'),
  qwen38: model('Qwen3.8', 'qwen3.8-flash-next', ['big one']),
}

const NONE = { on: {}, off: [] }
const parse = (text: string, extra: Config['extraPhrases'] = NONE) => parsePhrase(text, MODELS, extra)
const session = (target: unknown) => ({ scope: 'session', target })
const all = (target: unknown) => ({ scope: 'all', target })
const qwen4 = { model: 'qwen4' }

describe('parsePhrase', () => {
  const table: [string, unknown][] = [
    ['agents on qwen4', session(qwen4)],
    ['run the subagents on Qwen 4 please', session(qwen4)],
    ['agents on kvark', session(qwen4)],
    ['agents on qwen 3.8', session({ model: 'qwen38' })],
    ['agents on big one', session({ model: 'qwen38' })],
    ['agents on qwen', { ambiguous: ['Qwen4', 'Qwen3.8'] }],
    ['agents on claude', session('claude')],
    ['all agents on qwen4', all(qwen4)],
    ['all the subagents on qwen4', all(qwen4)],
    ['All Agents on claude.', all('claude')],
    ['all my agents on qwen4', session(qwen4)],
    ['install agents on qwen4', session(qwen4)],
    ['all agents on save', all('save')],
    ['all agents on normal', all('normal')],
    ['agents on save', null],
    ['agents on default', null],
    ['all agents on default', null],
    ["don't put agents on qwen4", null],
    ['don’t put agents on qwen4', null],
    ['do not run the agents on qwen4', null],
    ['never put agents on qwen4', null],
    ['not now. agents on qwen4', session(qwen4)],
    ['run agents on the staging server', null],
    ['we could run agents on Claude Code later', null],
    ['agents on Claude-Code', null],
    ['agents on qwen4. later: agents on claude', session('claude')],
    ['agents on qwen4, not agents on claude', session(qwen4)],
    ['agents on "qwen4"', session(qwen4)],
    ['agents on qw', null],
    ['agents on qwen. 4 things to do', { ambiguous: ['Qwen4', 'Qwen3.8'] }],
    ['agents onqwen4', null],
    ['reagents on qwen4', null],
    ['nothing here', null],
  ]

  for (const [text, expected] of table) {
    test(JSON.stringify(text), () => expect(parse(text)).toEqual(expected))
  }

  test('extra phrases switch a session', () => {
    const extra = { on: { 'go local': 'qwen4', 'go nowhere': 'gone' }, off: ['ignore cq'] }
    expect(parse('go local', extra)).toEqual(session(qwen4))
    expect(parse('please GO  LOCAL now', extra)).toEqual(session(qwen4))
    expect(parse('cargo locally', extra)).toBeNull()
    expect(parse('go nowhere', extra)).toBeNull()
    expect(parse("don't go local", extra)).toBeNull()
    expect(parse('go local, then ignore cq', extra)).toEqual(session('claude'))
  })
})

describe('planAll', () => {
  const config = (): Config => {
    const c = { ...structuredClone(DEFAULT_CONFIG), localModels: structuredClone(MODELS) as Config['localModels'] }
    c.profiles.save.rows.sonnet.lastLocal = 'qwen4'
    c.profiles.save.rows.haiku.lastLocal = 'qwen4'
    return c
  }

  test('a model: saved for all four rows', () => {
    const plan = planAll(config(), qwen4, [], 9)
    expect(plan.config!.allAgentsAt).toBe(9)
    expect(plan.notice).toBe('Saved for every session: all subagents go to Qwen4.')
  })

  test('claude', () => {
    expect(planAll(config(), 'claude', [], 9).notice).toBe('Saved for every session: local subagents are off.')
  })

  test('save with the model offered', () => {
    const plan = planAll(config(), 'save', ['qwen4'], 9)
    expect(plan.config!.profile).toBe('save')
    expect(plan.notice).toBe('Saved for every session: the Save profile is on.')
  })

  test('save with the server not responding changes nothing', () => {
    expect(planAll(config(), 'save', null, 9)).toEqual({
      config: null,
      notice: 'The local server is not responding. Nothing changed.',
    })
  })

  test('save with the model not offered changes nothing', () => {
    expect(planAll(config(), 'save', [], 9)).toEqual({
      config: null,
      notice: 'No local model that is offered now for Sonnet and Haiku. Pick one in Pecking Order. Nothing changed.',
    })
  })

  test('normal needs no server', () => {
    expect(planAll(config(), 'normal', null, 9).config!.profile).toBe('normal')
  })

  test('an unknown model changes nothing', () => {
    expect(planAll(config(), { model: 'nope' }, [], 9).config).toBeNull()
  })
})
