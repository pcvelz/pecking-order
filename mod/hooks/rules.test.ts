import { describe, expect, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import { callerKeyOf, decide, effortOf, isLocalSession, isOurRun,type Call, type Decision, type SessionSwitch, type Typed } from './lib/rules'
import type { Config, Effort, Family, LocalModel } from './lib/types'

const FAMILIES: Family[] = ['haiku', 'sonnet', 'opus', 'fable']
const NOTHING: Typed = { fork: false, families: [], efforts: {} }

const config = (change: (c: Config) => void = () => {}): Config => {
  const c = structuredClone(DEFAULT_CONFIG)
  c.server = { kind: 'splash', url: 'http://127.0.0.1:18170' }
  c.localModels = {
    qwen4: { id: 'q4', title: 'Qwen4', context: 0, loadsOnDemand: false, nicknames: [], runCommand: null },
  }
  change(c)
  return c
}

const call = (change: Partial<Call> = {}): Call => ({
  via: 'agent',
  isMain: true,
  caller: 'fable',
  callerIsLocal: false,
  family: 'haiku',
  effort: 'low',
  type: 'general-purpose',
  name: null,
  ...change,
})

const typed = (change: Partial<Typed>): Typed => ({ ...NOTHING, ...change })

const run = (c: Partial<Call>, t: Partial<Typed> = {}, sw: SessionSwitch = null, cfg: Config = config()): Decision =>
  decide(call(c), cfg, sw, typed(t))

const verdict = (d: Decision) => (d.verdict === 'block' ? d.message : d.verdict === 'local' ? `local:${d.via}:${d.model}` : 'allow')

const haikuLocal = config(c => (c.profiles.normal.rows.haiku.local = 'qwen4'))

describe('rule 1: a session on a local model', () => {
  test('allows everything', () => {
    const d = run({ callerIsLocal: true, caller: null, family: 'fable', effort: 'max', type: 'fork' }, {}, { target: 'qwen4', at: 1 }, haikuLocal)
    expect(d).toEqual({ verdict: 'allow', rule: 'localSession' })
  })

  test('needs both a model without a Claude family and a foreign address', () => {
    expect(isLocalSession('qwen-35b', 'http://127.0.0.1:18170')).toBe(true)
    expect(isLocalSession('qwen-35b', undefined)).toBe(false)
    expect(isLocalSession('qwen-35b', '')).toBe(false)
    expect(isLocalSession('qwen-35b', 'https://api.anthropic.com')).toBe(false)
    expect(isLocalSession('qwen-35b', 'https://anthropic.com/v1')).toBe(false)
    expect(isLocalSession('qwen-35b', 'https://notanthropic.com')).toBe(true)
    expect(isLocalSession('qwen-35b', 'not a url')).toBe(false)
    // a Claude-named model is never a local session: a paid session behind a
    // company gateway points at the company's own host
    expect(isLocalSession('claude-sonnet-5-6', 'http://127.0.0.1:18170')).toBe(false)
    expect(isLocalSession('claude-sonnet-5-6', 'https://gateway.company.test')).toBe(false)
  })

  test('a run marks itself in its env: a Claude-named model there is exempt too', async () => {
    const withEnv = (value: string | undefined) => ({ env: { get: async () => value } })
    expect(await isOurRun(withEnv('1'))).toBe(true)
    expect(await isOurRun(withEnv('0'))).toBe(false)
    expect(await isOurRun(withEnv(undefined))).toBe(false)
  })

  test('callerKeyOf: the env mark wins, else the model is matched by key, id or nickname', async () => {
    const c = config(c => {
      c.localModels.qwen38 = { ...c.localModels.qwen4!, id: 'q38', title: 'Qwen3.8', nicknames: ['qwen'] }
    })
    const env = (values: Record<string, string>) => ({ env: { get: async (name: string) => values[name] } })
    expect(await callerKeyOf(env({ PECKING_ORDER_CALLER_KEY: 'qwen4' }), c)).toBe('qwen4')
    expect(await callerKeyOf(env({ PECKING_ORDER_CALLER_KEY: 'nope' }), c, 'q38')).toBe('qwen38') // unknown mark falls back
    expect(await callerKeyOf(env({}), c, 'q38')).toBe('qwen38') // by id
    expect(await callerKeyOf(env({}), c, 'qwen4')).toBe('qwen4') // by key
    expect(await callerKeyOf(env({}), c, 'qwen')).toBe('qwen38') // by nickname
    expect(await callerKeyOf(env({ ANTHROPIC_DEFAULT_HAIKU_MODEL: 'q4' }), c)).toBe('qwen4') // a run names its own id there
    expect(await callerKeyOf(env({}), c, 'claude-sonnet-5-6')).toBeNull()
    expect(await callerKeyOf(env({}), c)).toBeNull()
  })
})

test('effortOf: levels as they are, a number is max', () => {
  expect(['low', 'HIGH', 'max'].map(effortOf)).toEqual(['low', 'high', 'max'])
  expect([1, 9000, '5000'].map(effortOf)).toEqual(['max', 'max', 'max'])
  expect(['none', 'huge', '', null, undefined].map(effortOf)).toEqual([null, null, null, null, null])
})

describe('rule 2: forks', () => {
  const fork = { type: 'fork', family: 'fable' as const, effort: 'max' as const }

  test('is blocked', () => expect(verdict(run(fork))).toBe('fork'))
  test('passes when typed, and skips the other rules', () => expect(verdict(run(fork, { fork: true }))).toBe('allow'))
  test('passes for a main-session proactive- name', () =>
    expect(verdict(run({ ...fork, name: 'proactive-x' }))).toBe('allow'))
  test('is blocked for that name from a subagent', () =>
    expect(verdict(run({ ...fork, name: 'proactive-x', isMain: false }))).toBe('fork'))
  test('passes when blockForks is off', () =>
    expect(verdict(run(fork, {}, null, config(c => (c.profiles.normal.blockForks = false))))).toBe('allow'))
})

describe('rule 3: the session switch', () => {
  const sw = { target: 'qwen4', at: 5 }

  test('sends to its model whatever the row says', () => {
    expect(verdict(run({ family: 'fable', effort: 'max' }, {}, sw))).toBe('local:switch:qwen4')
    expect(verdict(run({ family: 'haiku' }, {}, sw, haikuLocal))).toBe('local:switch:qwen4')
  })

  test('is ignored when an all phrase came later', () => {
    expect(verdict(run({}, {}, sw, config(c => (c.allAgentsAt = 9))))).toBe('allow')
  })

  test('holds when it is not older than the all phrase', () => {
    expect(verdict(run({}, {}, { target: 'qwen4', at: 10 }, config(c => (c.allAgentsAt = 9))))).toBe('local:switch:qwen4')
  })

  test('a typed family passes it and is judged as Claude', () => {
    expect(verdict(run({ family: 'haiku' }, { families: ['haiku'] }, sw))).toBe('allow')
  })

  test('does not count without a provider', () => {
    expect(verdict(run({}, {}, sw, config(c => (c.server = { kind: 'none', url: '' }))))).toBe('allow')
  })

  test('a typed family passes the row as well', () => {
    expect(verdict(run({ family: 'haiku' }, { families: ['haiku'] }, sw, haikuLocal))).toBe('allow')
  })
})

describe('rule 4: the row', () => {
  test('sends to the local model, before the Claude rules', () => {
    expect(verdict(run({ caller: 'haiku', effort: 'max' }, {}, null, haikuLocal))).toBe('local:row:qwen4')
  })

  test('a typed family runs on Claude for that message, within the effort of the row', () => {
    const typed = { families: ['haiku' as const] }
    expect(verdict(run({ effort: 'medium' }, typed, null, haikuLocal))).toBe('allow')
    expect(verdict(run({ effort: 'high' }, typed, null, haikuLocal))).toBe('effortTooHigh')
    expect(verdict(run({ effort: 'medium' }, { families: ['opus'] }, null, haikuLocal))).toBe('local:row:qwen4')
  })

  test('is off while the switch says claude: judged by the effort of the row', () => {
    const sw = { target: 'claude', at: 1 }
    expect(verdict(run({ effort: 'medium' }, {}, sw, haikuLocal))).toBe('allow')
    expect(verdict(run({ effort: 'high' }, {}, sw, haikuLocal))).toBe('effortTooHigh')
  })

  test('is ignored without a server', () => {
    const c = config(c => {
      c.server = { kind: 'none', url: '' }
      c.profiles.normal.rows.haiku.local = 'qwen4'
    })
    expect(verdict(run({ effort: 'medium' }, {}, null, c))).toBe('allow')
    expect(verdict(run({ effort: 'high' }, {}, null, c))).toBe('effortTooHigh')
  })

  test('uses the profile in use', () => {
    const c = config(c => {
      c.profile = 'save'
      c.profiles.save.rows.haiku.local = 'qwen4'
    })
    expect(verdict(run({}, {}, null, c))).toBe('local:row:qwen4')
  })
})

describe('keepOnClaude: agent types that stay on Claude', () => {
  const kept = config(c => {
    c.keepOnClaude = ['browser-driver']
    c.profiles.normal.rows.haiku.local = 'qwen4'
  })

  test('a kept type skips the row and is judged as Claude', () => {
    expect(verdict(run({ type: 'browser-driver', effort: 'medium' }, {}, null, kept))).toBe('allow')
    expect(verdict(run({ type: 'browser-driver', effort: 'high' }, {}, null, kept))).toBe('effortTooHigh')
  })

  test('a kept type skips the session switch', () => {
    expect(verdict(run({ type: 'browser-driver', effort: 'low' }, {}, { target: 'qwen4', at: 5 }, kept))).toBe('allow')
  })

  test('a type that is not in the list still goes to the local model', () => {
    expect(verdict(run({ type: 'other', effort: 'low' }, {}, null, kept))).toBe('local:row:qwen4')
    expect(verdict(run({ type: 'other', effort: 'low' }, {}, { target: 'qwen4', at: 5 }, kept))).toBe('local:switch:qwen4')
  })

  test('workflow-subagent in the list is allowed at spawn', () => {
    const c = config(c => {
      c.keepOnClaude = ['workflow-subagent']
      c.profiles.normal.rows.haiku.local = 'qwen4'
    })
    expect(verdict(run({ via: 'spawn', type: 'workflow-subagent', effort: null }, {}, null, c))).toBe('allow')
  })
})

describe('wrapperAgents: agent types that hand the work to another program', () => {
  const c = config(c => {
    c.wrapperAgents = ['other-provider']
    c.profiles.normal.rows.haiku.local = 'qwen4'
  })
  const wrapper = { type: 'other-provider', caller: 'haiku' as const, effort: 'medium' as const }

  test('stays on Claude, and starts from a Haiku session, not from a Haiku subagent', () => {
    expect(verdict(run(wrapper, {}, null, c))).toBe('allow')
    expect(verdict(run({ ...wrapper, isMain: false }, {}, null, c))).toBe('notLower')
    expect(verdict(run({ ...wrapper, isMain: false, caller: 'sonnet' }, {}, null, c))).toBe('allow')
    expect(verdict(run(wrapper, {}, { target: 'qwen4', at: 5 }, c))).toBe('allow')
    expect(verdict(run({ ...wrapper, type: 'another' }, {}, { target: 'claude', at: 5 }, c))).toBe('notLower')
  })

  test('a typed effort is meant for the other program', () => {
    expect(verdict(run(wrapper, { efforts: { haiku: 'high' } }, null, c))).toBe('allow')
  })

  test("Haiku's own limits still hold", () => {
    expect(verdict(run({ ...wrapper, effort: 'high' }, {}, null, c))).toBe('effortTooHigh')
    expect(verdict(run({ ...wrapper, effort: 'high' }, { efforts: { haiku: 'high' } }, null, c))).toBe('effortTooHigh')
  })

  test('on another model than Haiku it is an ordinary subagent', () => {
    expect(verdict(run({ ...wrapper, caller: 'opus', family: 'opus', effort: 'low' }, {}, null, c))).toBe('notLower')
    expect(verdict(run({ ...wrapper, caller: 'opus', family: 'sonnet' }, { efforts: { sonnet: 'high' } }, null, c))).toBe('typedEffort')
  })
})

describe('rule 5: lower models only', () => {
  test('allows only a strictly lower family, and never Fable', () => {
    for (const caller of FAMILIES) {
      for (const family of FAMILIES) {
        const d = run({ caller, family })
        const lower = FAMILIES.indexOf(family) < FAMILIES.indexOf(caller)
        expect(verdict(d), `${caller} starts ${family}`).toBe(lower ? 'allow' : 'notLower')
      }
    }
  })

  test('names both', () => {
    expect(run({ caller: 'sonnet', family: 'sonnet' })).toEqual({
      verdict: 'block',
      message: 'notLower',
      vars: { caller: 'Sonnet', family: 'Sonnet' },
    })
  })

  test('can be switched off', () => {
    const c = config(c => (c.profiles.normal.onlyLowerModels = false))
    expect(verdict(run({ caller: 'sonnet', family: 'sonnet' }, {}, null, c))).toBe('allow')
  })

  test('an unknown caller blocks everything, without naming a model for it', () => {
    for (const family of [...FAMILIES, null]) {
      expect(run({ caller: null, family }), String(family)).toEqual({ verdict: 'block', message: 'gateFailed', vars: {} })
    }
  })

  test('a call of unknown family is judged as the caller', () => {
    expect(verdict(run({ caller: 'sonnet', family: null }))).toBe('notLower')
  })
})

describe('rule 6: effort none', () => {
  test('blocks', () => {
    const c = config(c => (c.profiles.normal.onlyLowerModels = false))
    expect(run({ family: 'fable' }, {}, null, c)).toEqual({ verdict: 'block', message: 'effortNone', vars: { family: 'Fable' } })
  })

  test('typed fable from an Opus session: allowed at low, too high at medium', () => {
    const t = { families: ['fable' as const] }
    expect(verdict(run({ caller: 'opus', family: 'fable', effort: 'low' }, t))).toBe('allow')
    expect(run({ caller: 'opus', family: 'fable', effort: 'medium' }, t)).toEqual({
      verdict: 'block',
      message: 'effortTooHigh',
      vars: { family: 'Fable', max: 'low', asked: 'medium' },
    })
  })

  test('typed without a level: exactly the effort of the main agent', () => {
    const t = { families: ['fable' as const] }
    const fable = { caller: 'opus' as const, family: 'fable' as const, mainEffort: 'high' as const }
    expect(run({ ...fable, effort: 'high' }, t)).toEqual({ verdict: 'allow', rule: 'sessionEffort' })
    for (const effort of ['low', 'medium', 'xhigh'] as Effort[]) {
      expect(run({ ...fable, effort }, t)).toEqual({
        verdict: 'block',
        message: 'sessionEffort',
        vars: { family: 'Fable', max: 'high', asked: effort },
      })
    }
  })

  test('a typed level goes before the effort of the main agent', () => {
    const t = { families: ['fable' as const], efforts: { fable: 'medium' as const } }
    const fable = { caller: 'opus' as const, family: 'fable' as const, mainEffort: 'high' as const }
    expect(verdict(run({ ...fable, effort: 'medium' }, t))).toBe('allow')
    expect(verdict(run({ ...fable, effort: 'high' }, t))).toBe('typedEffort')
  })

  test('a row with a maximum keeps it, whatever the main agent runs at', () => {
    const t = { families: ['opus' as const] }
    const opus = { caller: 'opus' as const, family: 'opus' as const, mainEffort: 'high' as const }
    expect(verdict(run({ ...opus, effort: 'low' }, t))).toBe('allow')
    expect(verdict(run({ ...opus, effort: 'high' }, t))).toBe('effortTooHigh')
  })

  test('holds at spawn, where effort does not', () => {
    expect(verdict(run({ via: 'spawn', caller: 'opus', family: 'fable' }, {}, null, config(c => (c.profiles.normal.onlyLowerModels = false))))).toBe('effortNone')
    expect(verdict(run({ via: 'spawn', family: 'haiku', effort: 'max' }))).toBe('allow')
    expect(verdict(run({ via: 'spawn', family: 'haiku', effort: null }, { efforts: { haiku: 'high' } }))).toBe('allow')
  })
})

describe('rule 7: typed effort', () => {
  const t = { families: ['opus' as const], efforts: { opus: 'high' as const } }

  test('the typed level is allowed above the row', () => {
    expect(verdict(run({ family: 'opus', effort: 'high' }, t))).toBe('allow')
  })

  test('another level is blocked, lower too', () => {
    expect(run({ family: 'opus', effort: 'low' }, t)).toEqual({
      verdict: 'block',
      message: 'typedEffort',
      vars: { max: 'high', asked: 'low' },
    })
  })

  test('from a session on that model itself: that level only', () => {
    expect(verdict(run({ caller: 'opus', family: 'opus', effort: 'high' }, t))).toBe('allow')
    expect(verdict(run({ caller: 'opus', family: 'opus', effort: 'xhigh' }, t))).toBe('typedEffort')
  })

  test('the name alone keeps the maximum of the row', () => {
    const named = { families: ['opus' as const] }
    expect(verdict(run({ caller: 'opus', family: 'opus', effort: 'low' }, named))).toBe('allow')
    expect(verdict(run({ caller: 'opus', family: 'opus', effort: 'medium' }, named))).toBe('effortTooHigh')
  })

  test('holds for its own model only', () => {
    expect(verdict(run({ family: 'haiku', effort: 'low' }, t))).toBe('allow')
    expect(verdict(run({ family: 'haiku', effort: 'high' }, t))).toBe('effortTooHigh')
  })
})

describe('rule 8: the row maximum', () => {
  test('allows up to it', () => {
    for (const effort of ['low', 'medium'] as Effort[]) expect(verdict(run({ effort }))).toBe('allow')
  })

  test('blocks above it', () => {
    expect(run({ effort: 'high' })).toEqual({
      verdict: 'block',
      message: 'effortTooHigh',
      vars: { family: 'Haiku', max: 'medium', asked: 'high' },
    })
  })

  test('an unknown effort is allowed and marked', () => {
    expect(run({ effort: null })).toEqual({ verdict: 'allow', rule: 'effortUnknown' })
    expect(run({ effort: null }, { efforts: { haiku: 'high' } })).toEqual({ verdict: 'allow', rule: 'effortUnknown' })
  })
})

describe('an external model on the row', () => {
  const MODELX: LocalModel = {
    id: 'vendor/model-name',
    title: 'Model X',
    context: 0,
    loadsOnDemand: true,
    nicknames: [],
    runCommand: null,
    external: true,
  }

  const externalOnly = config(c => {
    c.server = { kind: 'none', url: '' }
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = MODELX
    c.profiles.normal.rows.haiku.external = 'modelx'
  })

  test('applies with the local server off', () => {
    expect(verdict(run({ caller: 'haiku', effort: 'max' }, {}, null, externalOnly))).toBe('local:row:modelx')
  })

  test('a typed family runs on Claude for that message, within the effort of the row', () => {
    const typed = { families: ['haiku' as const] }
    expect(verdict(run({ caller: 'haiku', effort: 'medium' }, typed, null, externalOnly))).toBe('allow')
    expect(verdict(run({ caller: 'haiku', effort: 'high' }, typed, null, externalOnly))).toBe('effortTooHigh')
    expect(verdict(run({ effort: 'low' }, { families: ['opus'] }, null, externalOnly))).toBe('local:row:modelx')
  })

  test('does not apply for a model that is not flagged external', () => {
    const c = config(c => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.qwen4 = { ...c.localModels.qwen4!, external: undefined }
      c.profiles.normal.rows.haiku.external = 'qwen4' // by hand: not an external model
    })
    expect(verdict(run({ effort: 'high' }, {}, null, c))).toBe('effortTooHigh')
  })

  const both = config(c => {
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = MODELX
    c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx' }
  })

  test('external first; switched off the greyed local box applies; without one, Claude', () => {
    expect(verdict(run({ effort: 'max' }, {}, null, both))).toBe('local:row:modelx')
    const off = config(c => {
      c.external = { url: '', keyFile: null }
      c.localModels.modelx = MODELX
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx' }
    })
    expect(verdict(run({ effort: 'max' }, {}, null, off))).toBe('local:row:qwen4')
    const nothingLeft = config(c => {
      c.server = { kind: 'none', url: '' }
      c.external = { url: '', keyFile: null }
      c.localModels.modelx = MODELX
      c.profiles.normal.rows.haiku = { effort: 'medium', local: null, lastLocal: null, external: 'modelx' }
    })
    expect(verdict(run({ effort: 'high' }, {}, null, nothingLeft))).toBe('effortTooHigh')
    expect(verdict(run({ effort: 'low' }, {}, null, nothingLeft))).toBe('allow')
  })

  test('the session switch reaches an external model while the server is off', () => {
    const c = config(c => {
      c.server = { kind: 'none', url: '' }
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = MODELX
    })
    expect(verdict(run({ family: 'fable', effort: 'max' }, {}, { target: 'modelx', at: 5 }, c))).toBe('local:switch:modelx')
    // "agents on claude" counts while any provider is set up
    expect(verdict(run({ effort: 'medium' }, {}, { target: 'claude', at: 5 }, c))).toBe('allow')
  })

  test('a kept type skips the external row too', () => {
    const c = config(c => {
      c.keepOnClaude = ['browser-driver']
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = MODELX
      c.profiles.normal.rows.haiku.external = 'modelx'
    })
    expect(verdict(run({ type: 'browser-driver', effort: 'medium' }, {}, null, c))).toBe('allow')
    expect(verdict(run({ effort: 'low' }, {}, null, c))).toBe('local:row:modelx')
  })
})

describe('a model that may run only in some folders', () => {
  const ALLOWED = { folders: ['/work/allowed'], home: '/home/u', windows: false }
  const ELSEWHERE = { folders: ['/elsewhere'], home: '/home/u', windows: false }

  const MODELX_ONLY: LocalModel = {
    id: 'vendor/model-name',
    title: 'Model X',
    context: 0,
    loadsOnDemand: true,
    nicknames: [],
    runCommand: null,
    external: true,
    onlyIn: ['/work/allowed'],
  }

  const foldered = config(c => {
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = { ...MODELX_ONLY }
    c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx' }
  })

  const decideHere = (c: Config, here: typeof ALLOWED | { folders: string[]; home: string; windows: boolean; doubt: boolean } | null) =>
    decide(call({}), c, null, typed({}), here)

  test('allowed here the external model applies; elsewhere the greyed box, and the decision says why', () => {
    expect(decideHere(foldered, ALLOWED)).toEqual({ verdict: 'local', via: 'row', model: 'modelx' })
    expect(decideHere(foldered, ELSEWHERE)).toEqual({ verdict: 'local', via: 'row', model: 'qwen4', skipped: { model: 'modelx', why: 'folder' } })
  })

  test('elsewhere without a local box the Claude limits apply', () => {
    const c = config(c => {
      c.server = { kind: 'none', url: '' }
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = { ...MODELX_ONLY }
      c.profiles.normal.rows.haiku = { effort: 'medium', local: null, lastLocal: null, external: 'modelx' }
    })
    expect(verdict(decideHere(c, ELSEWHERE))).toBe('allow')
    expect(verdict(decide(call({ effort: 'high' }), c, null, typed({}), ELSEWHERE))).toBe('effortTooHigh')
  })

  test('the folder rule holds the local greyed box too', () => {
    const c = config(c => {
      c.localModels.qwen4 = { ...c.localModels.qwen4!, onlyIn: ['/work/allowed'] }
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4' }
    })
    expect(verdict(decide(call({}), c, null, typed({}), ALLOWED))).toBe('local:row:qwen4')
    expect(verdict(decide(call({ effort: 'high' }), c, null, typed({}), ELSEWHERE))).toBe('effortTooHigh')
  })

  test('a typed session switch lifts the folder rule for that session', () => {
    const lifted = decide(call({}), foldered, { target: 'modelx', at: 5 }, typed({}), ELSEWHERE)
    expect(verdict(lifted)).toBe('local:switch:modelx')
  })

  test('every folder given must be allowed: now and start', () => {
    const both = { folders: ['/work/allowed', '/elsewhere'], home: '/home/u', windows: false }
    expect(decideHere(foldered, both)).toEqual({ verdict: 'local', via: 'row', model: 'qwen4', skipped: { model: 'modelx', why: 'folder' } })
    const doubt = { folders: ['/work/allowed'], home: '/home/u', windows: false, doubt: true }
    expect(decideHere(foldered, doubt)).toEqual({ verdict: 'local', via: 'row', model: 'qwen4', skipped: { model: 'modelx', why: 'folder' } })
  })
})

describe('a red box: a blocked model is skipped, on the row and on the switch', () => {
  const MODELX: LocalModel = {
    id: 'vendor/model-name',
    title: 'Model X',
    context: 0,
    loadsOnDemand: true,
    nicknames: [],
    runCommand: null,
    external: true,
  }

  const both = config(c => {
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = MODELX
    c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx', blocked: ['modelx'] }
  })

  test('external red: the local box picks it up, and the decision says why', () => {
    expect(run({ effort: 'max' }, {}, null, both)).toEqual({
      verdict: 'local',
      via: 'row',
      model: 'qwen4',
      skipped: { model: 'modelx', why: 'blocked' },
    })
  })

  test('external and local red: the Claude limits apply', () => {
    const c = config(c => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = MODELX
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx', blocked: ['modelx', 'qwen4'] }
    })
    expect(verdict(run({ effort: 'high' }, {}, null, c))).toBe('effortTooHigh')
    expect(verdict(run({ effort: 'low' }, {}, null, c))).toBe('allow')
  })

  test('local red on a row without an external one: the Claude limits apply', () => {
    const c = config(c => {
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', blocked: ['qwen4'] }
    })
    expect(verdict(run({ effort: 'high' }, {}, null, c))).toBe('effortTooHigh')
    expect(verdict(run({ effort: 'low' }, {}, null, c))).toBe('allow')
  })

  test('the session switch skips a model that is red for this family', () => {
    // modelx is red for haiku: the switch to it counts for nothing, the row's local box picks up
    expect(verdict(run({ family: 'haiku' }, {}, { target: 'modelx', at: 5 }, both))).toBe('local:row:qwen4')
    // qwen4 is not red: the switch applies, whatever the row says
    expect(verdict(run({ family: 'fable', effort: 'max' }, {}, { target: 'qwen4', at: 5 }, both))).toBe('local:switch:qwen4')
    // a row whose switch is skipped and that holds no other model: the Claude limits apply
    const bare = config(c => {
      c.profiles.normal.rows.haiku = { effort: 'medium', local: null, lastLocal: null, blocked: ['qwen4'] }
    })
    expect(verdict(run({ effort: 'low' }, {}, { target: 'qwen4', at: 5 }, bare))).toBe('allow')
    expect(verdict(run({ effort: 'high' }, {}, { target: 'qwen4', at: 5 }, bare))).toBe('effortTooHigh')
  })

  test('a typed family still runs on Claude for that message', () => {
    expect(verdict(run({ effort: 'medium' }, { families: ['haiku'] }, null, both))).toBe('allow')
  })

  test('a blocked model in the other profile does not count', () => {
    const c = config(c => {
      c.profile = 'save'
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', blocked: ['qwen4'] }
      c.profiles.save.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4' }
    })
    expect(verdict(run({ effort: 'max' }, {}, null, c))).toBe('local:row:qwen4')
  })
})

describe('rule 1: a caller that is one of the configured models', () => {
  const MODELX: LocalModel = {
    id: 'vendor/model-name',
    title: 'Model X',
    context: 0,
    loadsOnDemand: true,
    nicknames: [],
    runCommand: null,
    external: true,
  }

  // qwen4 and qwen38 are local, modelx is external.
  const both = config(c => {
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.qwen38 = { ...c.localModels.qwen4!, id: 'q38', title: 'Qwen3.8' }
    c.localModels.modelx = MODELX
  })
  const local = { callerIsLocal: true, caller: null, callerKey: 'qwen4' }
  const external = { callerIsLocal: true, caller: null, callerKey: 'modelx' }

  test('a local caller reaches every local model, itself included', () => {
    expect(verdict(run({ ...local, target: 'qwen4' }, {}, null, both))).toBe('allow')
    expect(verdict(run({ ...local, target: 'q4' }, {}, null, both))).toBe('allow') // its own id
    expect(verdict(run({ ...local, target: 'qwen38' }, {}, null, both))).toBe('allow')
    expect(verdict(run({ ...local, target: 'q38' }, {}, null, both))).toBe('allow') // another local model by id
  })

  test('for a local caller a bare family name and no name are its own model', () => {
    // inside a run ANTHROPIC_DEFAULT_*_MODEL is the run's own model id, so a
    // family name resolves to the caller itself
    for (const target of ['haiku', 'sonnet', 'opus', 'fable', null, '']) {
      expect(verdict(run({ ...local, target }, {}, null, both)), String(target)).toBe('allow')
    }
  })

  test('a local caller is refused external models, Claude and unknown models', () => {
    expect(run({ ...local, target: 'modelx' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Model X' },
    })
    expect(run({ ...local, target: 'vendor/model-name' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Model X' },
    })
    expect(run({ ...local, target: 'claude-sonnet-5-6' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerClaude',
      vars: { caller: 'Qwen4', family: 'Sonnet' },
    })
    expect(run({ ...local, target: 'anthropic/claude-sonnet-4.5' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerClaude',
      vars: { caller: 'Qwen4', family: 'Sonnet' },
    })
    expect(run({ ...local, target: 'mystery-model' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'mystery-model' },
    })
  })

  test('an external caller reaches external models and its own model for a family name; local and Claude are refused', () => {
    expect(verdict(run({ ...external, target: 'modelx' }, {}, null, both))).toBe('allow')
    expect(verdict(run({ ...external, target: 'vendor/model-name' }, {}, null, both))).toBe('allow')
    expect(verdict(run({ ...external, target: 'haiku' }, {}, null, both))).toBe('allow')
    expect(verdict(run({ ...external, target: null }, {}, null, both))).toBe('allow')
    expect(run({ ...external, target: 'qwen4' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Model X', model: 'Qwen4' },
    })
    expect(run({ ...external, target: 'claude-opus-5-5' }, {}, null, both)).toEqual({
      verdict: 'block',
      message: 'callerClaude',
      vars: { caller: 'Model X', family: 'Opus' },
    })
  })

  test('a stored caller row overrides the defaults, both ways', () => {
    const c = config(c => {
      c.localModels.modelx = MODELX
      c.callers = { qwen4: { claude: ['sonnet'], models: ['modelx'] } }
    })
    expect(verdict(run({ ...local, target: 'claude-sonnet-5-6' }, {}, null, c))).toBe('allow')
    expect(run({ ...local, target: 'claude-haiku-5-5' }, {}, null, c)).toEqual({
      verdict: 'block',
      message: 'callerClaude',
      vars: { caller: 'Qwen4', family: 'Haiku' },
    })
    expect(verdict(run({ ...local, target: 'modelx' }, {}, null, c))).toBe('allow') // cross-kind, listed
    expect(run({ ...local, target: 'qwen4' }, {}, null, c)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Qwen4' },
    })
    expect(run({ ...local, target: 'haiku' }, {}, null, c)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Qwen4' },
    })
  })

  test('unblock=true lifts every block, including caller rows and Claude limits', () => {
    expect(decide(call({ family: 'fable', effort: 'high' }), config(), null, NOTHING, null, true)).toEqual({
      verdict: 'allow',
      rule: 'unblockSession',
    })
    expect(decide(call({ ...local, target: 'claude-sonnet-5-6' }), config(), null, NOTHING, null, true)).toEqual({
      verdict: 'allow',
      rule: 'unblockSession',
    })
  })

  test('Block forks also holds for a local or external caller, and typing fork lifts it once', () => {
    const forkCall = call({ ...local, type: 'fork', target: null })
    expect(decide(forkCall, both, null, NOTHING)).toEqual({ verdict: 'block', message: 'fork', vars: {} })
    expect(decide(forkCall, both, null, { ...NOTHING, fork: true })).toEqual({ verdict: 'allow', rule: 'callerSelf' })
    const openForks = config(c => {
      c.localModels = both.localModels
      c.external = both.external
      c.profiles.normal.blockForks = false
    })
    expect(decide(forkCall, openForks, null, NOTHING)).toEqual({ verdict: 'allow', rule: 'callerSelf' })
  })

  test('models: [] means no targets at all, not the defaults', () => {
    const c = config(c => {
      c.callers = { qwen4: { claude: [], models: [] } }
    })
    expect(run({ ...local, target: 'qwen4' }, {}, null, c)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Qwen4' },
    })
    expect(run({ ...local, target: 'haiku' }, {}, null, c)).toEqual({
      verdict: 'block',
      message: 'callerModel',
      vars: { caller: 'Qwen4', model: 'Qwen4' },
    })
  })

  test('a target that only runs in other folders is refused, in its folder it is allowed', () => {
    const c = config(c => {
      c.localModels.qwen38 = { ...c.localModels.qwen4!, id: 'q38', title: 'Qwen3.8', onlyIn: ['/work/allowed'] }
    })
    const elsewhere = { folders: ['/elsewhere'], home: '/home/u', windows: false }
    const allowed = { folders: ['/work/allowed'], home: '/home/u', windows: false }
    const ask = (here: typeof elsewhere) => decide(call({ ...local, target: 'qwen38' }), c, null, typed({}), here)
    expect(ask(elsewhere)).toEqual({ verdict: 'block', message: 'callerFolder', vars: { model: 'Qwen3.8' } })
    expect(verdict(ask(allowed))).toBe('allow')
  })

  test('the caller rows apply on top of the localSession exemption; the session switch and typed words do not reroute a caller', () => {
    // a switch set inside the run does not lift its caller row
    expect(verdict(run({ ...local, target: 'modelx' }, {}, { target: 'modelx', at: 5 }, both))).toBe('callerModel')
    expect(verdict(run({ ...local, target: 'qwen38' }, { families: ['sonnet'] }, null, both))).toBe('allow')
  })

  test('an unmatched caller keeps the localSession exemption, whatever it asks for', () => {
    for (const callerKey of [undefined, null, 'nope'] as const) {
      expect(run({ callerIsLocal: true, caller: null, callerKey, target: 'claude-sonnet-5-6', family: 'sonnet' }), String(callerKey)).toEqual({
        verdict: 'allow',
        rule: 'localSession',
      })
    }
  })
})
