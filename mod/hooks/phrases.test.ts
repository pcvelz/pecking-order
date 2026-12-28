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
    ['run all the subagents on qwen4', all(qwen4)],
    ['All Agents on claude.', all('claude')],
    ['all my agents on qwen4', session(qwen4)],
    ['all the agents on qwen4', all(qwen4)],
    ['all my agents on qwen4 yesterday', { unclear: true }],
    ['all the agents on qwen4 kept crashing', { unclear: true }],
    ['put all my agents on qwen4', session(qwen4)],
    ['install agents on qwen4', { unclear: true }],
    ['ok, run all the subagents on qwen4 please', all(qwen4)],
    ['now put my agents on claude for this task', session('claude')],
    ['can you run the agents on qwen4', session(qwen4)],
    ['could you please switch the agents on qwen4 now', session(qwen4)],
    ['Okay so just keep our subagents on qwen4', session(qwen4)],
    ['- agents on qwen4', session(qwen4)],
    ['all agents on claude this morning hit the rate limit', { unclear: true }],
    ['the agents on qwen4 for the last hour kept crashing', { unclear: true }],
    ['I had all agents on qwen4 yesterday', { unclear: true }],
    ['why are the agents on qwen4 so slow', null],
    ['the phrase `agents on claude` is broken', null],
    ["you shouldn't put agents on qwen4", null],
    ['no agents on qwen4 please', null],
    ['agents on qwen4?!', null],
    ['agents on qwen4!?', null],
    ['it says "agents on qwen4" there', null],
    ['\u2018agents on qwen4\u2019 is the phrase', null],
    ["'run agents on qwen4' is the phrase", null],
    ['he wrote "go on, agents on qwen4"', null],
    ...['can’t', 'cannot', 'won’t', "mustn't", "doesn't", "didn't", 'without', 'stop', 'shouldnt'].map(
      (word): [string, unknown] => [`${word} put agents on qwen4`, null],
    ),
    ...['why', 'how', 'what', 'when', 'which', 'is', 'are', 'do', 'does', 'did', 'can', 'could', 'should', 'would'].map(
      (word): [string, unknown] => [`${word} we, then agents on qwen4`, session(qwen4)],
    ),
    ['can you agents on qwen4', null],
    ['we saw that the whole team had their agents on qwen4 for most of the week', null],
    ['looking at the log, the thing that failed was agents on qwen4 again and again today', null],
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
    ['we could run agents on Claude Code later', { unclear: true }],
    ['agents on claude desktop', { unclear: true }],
    ['the agents on qwen4 are slow', { unclear: true }],
    ['all agents on save money', { unclear: true }],
    ['agents on save money', null],
    ['all agents on qwen4 are idle', { unclear: true }],
    ['agents on qwen are slow', { unclear: true }],
    ['agents on qwen4. the agents on claude are slow', session(qwen4)],
    ['agents on qwen4?', null],
    ['when you are done, agents on qwen4', session(qwen4)],
    ['if that fails: agents on claude', session('claude')],
    ['can you put agents on qwen4?', session(qwen4)],
    ['can you put agents on qwen4 for this? thanks', session(qwen4)],
    ['agents on qwen4? no. agents on claude', session('claude')],
    ['agents on qwen4 (the fast one)', session(qwen4)],
    ['**agents on qwen4**', session(qwen4)],
    ["we don't need opus here, agents on qwen4", session(qwen4)],
    ['not today but agents on qwen4', session(qwen4)],
    ["don't use opus; agents on qwen4", session(qwen4)],
    ['not opus: agents on qwen4', session(qwen4)],
    ["please don't, agents on qwen4", session(qwen4)],
    ...['please', 'now', 'again', 'instead', 'and', 'then', 'until', 'only', 'because', 'while', 'for now', 'for this', 'for the rest', 'from now on', 'from here', 'this session', 'this time'].map(
      (words): [string, unknown] => [`agents on qwen4 ${words} x`, session(qwen4)],
    ),
    ...['for', 'so', 'this', 'today', 'from', 'for the', 'this morning'].map(
      (words): [string, unknown] => [`agents on qwen4 ${words} x`, { unclear: true }],
    ),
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

  test('a title or nickname that is a reserved word is never matched', () => {
    const models = {
      qwen4: model('Claude', 'q4'),
      qwen38: model('Qwen3.8', 'q38', ['save']),
    }
    expect(parsePhrase('agents on claud', models, NONE)).toBeNull()
    expect(parsePhrase('agents on sav', models, NONE)).toBeNull()
    expect(parsePhrase('agents on claude', models, NONE)).toEqual(session('claude'))
    expect(parsePhrase('all agents on save', models, NONE)).toEqual(all('save'))
  })

  test('a word that starts with a digit is never dropped from a name', () => {
    const one = { qwen4: MODELS.qwen4 }
    expect(parsePhrase('agents on qwen 3.8', one, NONE)).toEqual({ unclear: true })
    expect(parsePhrase('agents on qwen 3.8 please', one, NONE)).toEqual({ unclear: true })
    expect(parsePhrase('agents on qwen 4 please', one, NONE)).toEqual(session(qwen4))
  })

  test('extra phrases follow the same rules', () => {
    const extra = { on: { 'go local': 'qwen4' }, off: ['go plain'] }
    expect(parse('go local is what they said', extra)).toEqual({ unclear: true })
    expect(parse('can we go local?', extra)).toBeNull()
    expect(parse('no, not opus, go local', extra)).toEqual(session(qwen4))
    expect(parse('go plain, please', extra)).toEqual(session('claude'))
  })

  test('extra phrases switch a session', () => {
    const extra = { on: { 'go local': 'qwen4', 'go nowhere': 'gone' }, off: ['go plain'] }
    expect(parse('go local', extra)).toEqual(session(qwen4))
    expect(parse('please GO  LOCAL now', extra)).toEqual(session(qwen4))
    expect(parse('cargo locally', extra)).toBeNull()
    expect(parse('go nowhere', extra)).toBeNull()
    expect(parse("don't go local", extra)).toBeNull()
    expect(parse('go local, then go plain', extra)).toEqual(session('claude'))
  })

  test('built-in phrases back to claude and ignore <model> switch the session to claude', () => {
    expect(parse('back to claude')).toEqual(session('claude'))
    expect(parse('use only claude')).toEqual(session('claude'))
    expect(parse('plain claude')).toEqual(session('claude'))
    expect(parse('local off')).toEqual(session('claude'))
    expect(parse('please local off now')).toEqual(session('claude'))
    expect(parse('Use only Claude, please')).toEqual(session('claude'))
    expect(parse('Back to Claude, please.')).toEqual(session('claude'))
    expect(parse("don't back to claude")).toBeNull()
    expect(parse('can we back to claude?')).toBeNull()
    expect(parse('back to claude is what they said')).toEqual({ unclear: true })

    expect(parse('ignore qwen4')).toEqual(session('claude'))
    expect(parse('ignore qwen 4 please')).toEqual(session('claude'))
    expect(parse('ignore big one')).toEqual(session('claude'))
    expect(parse('ignore q')).toBeNull()
    expect(parse('ignore notamodel')).toBeNull()
    expect(parse('ignore qwen')).toEqual({ ambiguous: ['Qwen4', 'Qwen3.8'] })
    expect(parse("don't ignore qwen4")).toBeNull()
  })

  test('stop and resume blocking phrases are session-scoped and ignore negations and questions', () => {
    for (const text of ['stop blocking subagents', 'stop blocking agents', 'stop blocking subagents please']) {
      expect(parse(text)).toEqual({ scope: 'session', unblock: true })
    }
    for (const text of ['resume blocking subagents', 'start blocking agents', 'block subagents again', 'block agents again']) {
      expect(parse(text)).toEqual({ scope: 'session', unblock: false })
    }
    expect(parse("don't stop blocking subagents")).toBeNull()
    expect(parse('can you stop blocking agents?')).toBeNull()
    expect(parse('stop blocking subagents so we test')).toEqual({ unclear: true })
  })
})

describe('planAll', () => {
  const config = (): Config => {
    const c = { ...structuredClone(DEFAULT_CONFIG), localModels: structuredClone(MODELS) as Config['localModels'] }
    c.server = { kind: 'splash', url: 'http://127.0.0.1:18170' }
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

  test('without a provider nothing local is saved', () => {
    const c = { ...config(), server: { kind: 'none' as const, url: '' } }
    for (const target of [qwen4, 'save' as const]) {
      expect(planAll(c, target, [], 9)).toEqual({ config: null, notice: 'No AI provider is set for that model. Pick one in Pecking Order.' })
    }
    expect(planAll(c, 'claude', [], 9).config).not.toBeNull()
  })

  test('an unknown model changes nothing', () => {
    expect(planAll(config(), { model: 'nope' }, [], 9).config).toBeNull()
  })
})
