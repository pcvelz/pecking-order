import { describe, expect, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import {
  applyAll,
  callerRowFor,
  defaultCallerModels,
  nextBox,
  externalAddressOk,
  mayRunHere,
  parseConfig,
  pickEffort,
  pickExternal,
  pickLocal,
  pickProfile,
  setBox,
  setCallerClaude,
  setCallerModel,
} from './lib/config'
import type { Config, Family, LocalModel } from './lib/types'

const model = (title: string, id: string): LocalModel => ({
  id,
  title,
  context: 0,
  loadsOnDemand: false,
  nicknames: [],
  runCommand: null,
})

const withModels = (): Config => ({
  ...structuredClone(DEFAULT_CONFIG),
  server: { kind: 'splash', url: 'http://127.0.0.1:18170' },
  localModels: { qwen4: model('Qwen4', 'q4'), qwen38: model('Qwen3.8', 'q38') },
})

const saveWithLast = (): Config => {
  const c = withModels()
  c.profiles.save.rows.sonnet.lastLocal = 'qwen4'
  c.profiles.save.rows.haiku.lastLocal = 'qwen4'
  return c
}

const click = (c: Config, family: Family, model: string) => setBox(c, family, model, nextBox(c, family, model))

describe('parseConfig', () => {
  test('accepts the default config and one with models', () => {
    expect(parseConfig(JSON.stringify(DEFAULT_CONFIG))).toEqual(DEFAULT_CONFIG)
    expect(parseConfig(JSON.stringify(withModels()))).toEqual(withModels())
  })

  test('keepOnClaude and wrapperAgents: absent is fine, a list of strings is fine', () => {
    const c = withModels()
    expect(parseConfig(JSON.stringify(c))).toEqual(c)
    for (const extra of [{ keepOnClaude: ['a'] }, { wrapperAgents: ['b'] }, { keepOnClaude: [], wrapperAgents: ['b'] }]) {
      const withKey = { ...c, ...extra }
      expect(parseConfig(JSON.stringify(withKey))).toEqual(withKey)
      // a click in the menu keeps them
      expect(pickEffort(withKey, 'haiku', 'low')).toMatchObject(extra)
    }
  })

  test('broken JSON gives null', () => {
    expect(parseConfig('{"version": 1,')).toBeNull()
    expect(parseConfig('')).toBeNull()
    expect(parseConfig('null')).toBeNull()
  })

  test('invalid shapes give null', () => {
    const bad = (change: (c: any) => void) => {
      const c: any = withModels()
      change(c)
      return parseConfig(JSON.stringify(c))
    }
    expect(bad(c => (c.version = 2))).toBeNull()
    expect(bad(c => (c.profile = 'spend'))).toBeNull()
    expect(bad(c => delete c.profiles.save)).toBeNull()
    expect(bad(c => delete c.profiles.normal.rows.fable)).toBeNull()
    expect(bad(c => (c.profiles.normal.rows.haiku.effort = 'huge'))).toBeNull()
    expect(bad(c => (c.profiles.normal.rows.haiku.local = 3))).toBeNull()
    expect(bad(c => (c.profiles.normal.blockForks = 'yes'))).toBeNull()
    expect(bad(c => (c.profiles.normal.claudeWhenOffline = 'yes'))).toBeNull()
    // a file from before the setting has no key and stays valid
    expect(bad(c => delete c.profiles.normal.claudeWhenOffline)).not.toBeNull()
    expect(bad(c => (c.allAgentsAt = 'now'))).toBeNull()
    expect(bad(c => (c.server.kind = 'other'))).toBeNull()
    expect(bad(c => (c.localModels.claude = c.localModels.qwen4))).toBeNull()
    expect(bad(c => delete c.localModels.qwen4.id)).toBeNull()
    expect(bad(c => (c.extraPhrases.off = [1]))).toBeNull()
    expect(bad(c => (c.keepOnClaude = 'a'))).toBeNull()
    expect(bad(c => (c.keepOnClaude = [1]))).toBeNull()
    expect(bad(c => (c.wrapperAgents = 'a'))).toBeNull()
    expect(bad(c => (c.external = { url: 1, keyFile: null }))).toBeNull()
    expect(bad(c => (c.external = { url: 'https://x.test' }))).toBeNull()
    expect(bad(c => (c.external = { url: '', keyFile: null, extra: 1 }))).toBeNull()
    expect(bad(c => (c.localModels.qwen4.external = 'yes'))).toBeNull()
    expect(bad(c => (c.localModels.qwen4.onlyIn = 'here'))).toBeNull()
    expect(bad(c => (c.profiles.normal.rows.haiku.external = 3))).toBeNull()
    expect(bad(c => (c.surprise = true))).toBeNull()
  })

  test('external, row.external and onlyIn: absent is fine, the shapes are checked', () => {
    const c = withModels()
    expect(parseConfig(JSON.stringify(c))).toEqual(c) // all of them absent
    c.external = { url: 'https://provider.test/api', keyFile: '~/keys/provider' }
    c.localModels.qwen4.external = true
    c.localModels.qwen4.onlyIn = ['~/harmless', '/work/ok']
    c.profiles.normal.rows.haiku.external = 'qwen4'
    expect(parseConfig(JSON.stringify(c))).toEqual(c)
    expect(parseConfig(JSON.stringify({ ...c, external: { url: '', keyFile: null } }))).not.toBeNull()
  })

  test('row.blocked: absent is fine, a list of keys is fine, other shapes are not', () => {
    const c = withModels()
    expect(parseConfig(JSON.stringify(c))).toEqual(c) // absent
    c.profiles.normal.rows.haiku.blocked = ['qwen4', 'modelx']
    expect(parseConfig(JSON.stringify(c))).toEqual(c)
    const bad = (change: (c: any) => void) => {
      const broken: any = structuredClone(c)
      change(broken)
      return parseConfig(JSON.stringify(broken))
    }
    expect(bad(c => (c.profiles.normal.rows.haiku.blocked = 'qwen4'))).toBeNull()
    expect(bad(c => (c.profiles.normal.rows.haiku.blocked = [3]))).toBeNull()
  })

  test('callers: absent is fine, a map of caller rows round-trips, other shapes are not', () => {
    const c = withModels()
    expect(parseConfig(JSON.stringify(c))).toEqual(c) // absent
    c.callers = { qwen4: { claude: ['haiku'] }, qwen38: { claude: [], models: ['qwen4', 'qwen38'] } }
    expect(parseConfig(JSON.stringify(c))).toEqual(c)
    const bad = (change: (c: any) => void) => {
      const broken: any = structuredClone(c)
      change(broken)
      return parseConfig(JSON.stringify(broken))
    }
    expect(bad(c => (c.callers = { qwen4: { models: ['qwen4'] } }))).toBeNull() // claude is required
    expect(bad(c => (c.callers = { qwen4: { claude: ['gpt'] } }))).toBeNull() // not a family
    expect(bad(c => (c.callers = { qwen4: { claude: 'haiku' } }))).toBeNull()
    expect(bad(c => (c.callers = { qwen4: { claude: [], models: 'qwen4' } }))).toBeNull()
    expect(bad(c => (c.callers = { qwen4: { claude: [], surprise: true } }))).toBeNull()
    expect(bad(c => (c.callers = []))).toBeNull()
  })
})

describe('changes', () => {
  test('pickLocal then pickEffort returns to the old effort and keeps lastLocal', () => {
    const picked = pickLocal(withModels(), 'sonnet', 'qwen4')
    expect(picked.profiles.normal.rows.sonnet).toEqual({ effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: null })
    const back = pickEffort(picked, 'sonnet', picked.profiles.normal.rows.sonnet.effort)
    expect(back.profiles.normal.rows.sonnet).toEqual({ effort: 'medium', local: null, lastLocal: 'qwen4', external: null })
  })

  test('an external choice keeps the local one greyed, a local or Claude choice drops it', () => {
    const withLocal = pickLocal(withModels(), 'sonnet', 'qwen4')
    const withExternal = pickExternal(withLocal, 'sonnet', 'modelx')
    expect(withExternal.profiles.normal.rows.sonnet).toEqual({
      effort: 'medium',
      local: 'qwen4',
      lastLocal: 'qwen4',
      external: 'modelx',
    })
    expect(pickLocal(withExternal, 'sonnet', 'qwen38').profiles.normal.rows.sonnet).toEqual({
      effort: 'medium',
      local: 'qwen38',
      lastLocal: 'qwen38',
      external: null,
    })
    expect(pickEffort(withExternal, 'sonnet', 'high').profiles.normal.rows.sonnet).toEqual({
      effort: 'high',
      local: null,
      lastLocal: 'qwen4',
      external: null,
    })
  })

  test('nothing is changed in place', () => {
    const c = withModels()
    pickLocal(c, 'haiku', 'qwen4')
    applyAll(c, { model: 'qwen4' }, ['qwen4'], 5)
    expect(c).toEqual(withModels())
  })

  test('pickProfile to save restores an offered lastLocal', () => {
    const { config, missing } = pickProfile(saveWithLast(), 'save', ['qwen4'])
    expect(missing).toEqual([])
    expect(config.profile).toBe('save')
    expect(config.profiles.save.rows.sonnet.local).toBe('qwen4')
    expect(config.profiles.save.rows.haiku.local).toBe('qwen4')
    expect(config.profiles.save.rows.opus.local).toBeNull()
  })

  test('pickProfile to save with a model no longer offered changes nothing', () => {
    const { config, missing } = pickProfile(saveWithLast(), 'save', ['qwen38'])
    expect(missing).toEqual(['sonnet', 'haiku'])
    expect(config.profile).toBe('normal')
    expect(config).toEqual(saveWithLast())
  })

  test('pickProfile to save with nothing ever picked reports the rows', () => {
    expect(pickProfile(withModels(), 'save', ['qwen4']).missing).toEqual(['sonnet', 'haiku'])
  })

  test('a model that loads on demand counts as offered', () => {
    const c = saveWithLast()
    c.localModels.qwen4!.loadsOnDemand = true
    expect(pickProfile(c, 'save', []).missing).toEqual([])
  })

  test('pickProfile to normal needs no model', () => {
    const c = { ...saveWithLast(), profile: 'save' as const }
    expect(pickProfile(c, 'normal', [])).toEqual({ config: { ...c, profile: 'normal' }, missing: [] })
  })

  test('applyAll with a model sets all four rows of the active profile and allAgentsAt', () => {
    const { config, missing } = applyAll(withModels(), { model: 'qwen4' }, [], 42)
    expect(missing).toEqual([])
    expect(config.allAgentsAt).toBe(42)
    for (const row of Object.values(config.profiles.normal.rows)) {
      expect(row.local).toBe('qwen4')
      expect(row.lastLocal).toBe('qwen4')
    }
    expect(config.profiles.save).toEqual(DEFAULT_CONFIG.profiles.save)
  })

  test('applyAll with an unknown model changes nothing', () => {
    const { config, missing } = applyAll(withModels(), { model: 'nope' }, [], 42)
    expect(missing).toEqual(['haiku', 'sonnet', 'opus', 'fable'])
    expect(config).toEqual(withModels())
  })

  test('applyAll claude clears local on all four rows', () => {
    const on = applyAll(withModels(), { model: 'qwen4' }, [], 1).config
    const { config } = applyAll(on, 'claude', [], 2)
    expect(config.allAgentsAt).toBe(2)
    for (const row of Object.values(config.profiles.normal.rows)) {
      expect(row.local).toBeNull()
      expect(row.lastLocal).toBe('qwen4')
    }
  })

  test('applyAll with a profile switches it, or changes nothing', () => {
    const ok = applyAll(saveWithLast(), 'save', ['qwen4'], 7)
    expect(ok.config.profile).toBe('save')
    expect(ok.config.allAgentsAt).toBe(7)
    const no = applyAll(saveWithLast(), 'save', [], 7)
    expect(no.missing).toEqual(['sonnet', 'haiku'])
    expect(no.config).toEqual(saveWithLast())
  })

  test('applyAll with an external model sets external on all four rows and keeps local', () => {
    const c = withModels()
    c.localModels.modelx = { ...model('Model X', 'vendor/model-name'), external: true }
    c.profiles.normal.rows.sonnet.local = 'qwen4'
    const { config, missing } = applyAll(c, { model: 'modelx' }, [], 9)
    expect(missing).toEqual([])
    for (const family of ['fable', 'opus', 'sonnet', 'haiku'] as const) {
      expect(config.profiles.normal.rows[family].external).toBe('modelx')
    }
    expect(config.profiles.normal.rows.sonnet.local).toBe('qwen4')
    expect(config.profiles.normal.rows.haiku.local).toBeNull()
  })

  test('applyAll claude clears the external choice too', () => {
    const c = withModels()
    c.profiles.normal.rows.haiku.external = 'modelx'
    const { config } = applyAll(c, 'claude', [], 3)
    expect(config.profiles.normal.rows.haiku.external).toBeNull()
  })
})

describe('the click round: empty, ticked, red, empty', () => {
  const externalized = (): Config => {
    const c = withModels()
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = { ...model('Model X', 'vendor/model-name'), external: true, loadsOnDemand: true }
    return c
  }

  test('a local box goes round: empty to ticked, ticked to red, red to empty', () => {
    let c = withModels()
    c = click(c, 'haiku', 'qwen4')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: 'qwen4', lastLocal: 'qwen4' })
    expect(c.profiles.normal.rows.haiku.blocked).toBeUndefined()
    c = click(c, 'haiku', 'qwen4')
    // blocking steps back like an untick: local is null, lastLocal stays
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: null, lastLocal: 'qwen4', blocked: ['qwen4'] })
    c = click(c, 'haiku', 'qwen4')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: null, lastLocal: 'qwen4', blocked: undefined })
  })

  test('an external box goes round, and blocking it brings the greyed local box back', () => {
    let c = externalized()
    c = click(c, 'haiku', 'modelx')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ external: 'modelx' })
    c = click(c, 'haiku', 'qwen4')
    c = click(c, 'haiku', 'modelx')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: 'qwen4', external: 'modelx', blocked: undefined })
    c = click(c, 'haiku', 'modelx')
    // the row steps back: external off, the greyed local box is active again
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: 'qwen4', external: null, blocked: ['modelx'] })
    c = click(c, 'haiku', 'modelx')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ external: null, blocked: undefined })
  })

  test('the greyed local box under an external one goes back to ticked, the external one off', () => {
    let c = externalized()
    c = click(c, 'haiku', 'qwen4')
    c = click(c, 'haiku', 'modelx')
    c = click(c, 'haiku', 'qwen4')
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: 'qwen4', lastLocal: 'qwen4', external: null })
  })

  test('several boxes of a row can be red at once', () => {
    let c = externalized()
    c = click(c, 'haiku', 'qwen4')
    c = click(c, 'haiku', 'qwen4') // qwen4 red
    c = click(c, 'haiku', 'modelx')
    c = click(c, 'haiku', 'modelx') // modelx red
    expect(c.profiles.normal.rows.haiku.blocked).toEqual(['qwen4', 'modelx'])
    expect(c.profiles.normal.rows.haiku).toMatchObject({ local: null, external: null })
    // unblocking one leaves the other red
    c = click(c, 'haiku', 'qwen4')
    expect(c.profiles.normal.rows.haiku.blocked).toEqual(['modelx'])
  })

  test('picking a box removes it from blocked; another red box stays red', () => {
    const c = externalized()
    c.profiles.normal.rows.haiku = { ...c.profiles.normal.rows.haiku, blocked: ['qwen4', 'modelx'] }
    // a red box answers the click by emptying; the picks of the save dialog and
    // the phrases tick and unblock in one go
    const picked = pickLocal(c, 'haiku', 'qwen4')
    expect(picked.profiles.normal.rows.haiku).toMatchObject({ local: 'qwen4', blocked: ['modelx'] })
  })

  test('blocking works per profile', () => {
    let c = withModels()
    c = click(c, 'haiku', 'qwen4')
    c = click(c, 'haiku', 'qwen4')
    expect(c.profiles.normal.rows.haiku.blocked).toEqual(['qwen4'])
    expect(c.profiles.save.rows.haiku.blocked).toBeUndefined()
  })
})

describe('blocked and the wider changes', () => {
  const withExternal = (): Config => {
    const c = withModels()
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = { ...model('Model X', 'vendor/model-name'), external: true, loadsOnDemand: true }
    return c
  }

  test('"all agents on X" unblocks X on all rows of the profile', () => {
    const c = withExternal()
    c.profiles.normal.rows.haiku = { ...c.profiles.normal.rows.haiku, blocked: ['qwen4', 'modelx'] }
    c.profiles.normal.rows.sonnet = { ...c.profiles.normal.rows.sonnet, blocked: ['qwen4'] }
    const { config } = applyAll(c, { model: 'qwen4' }, [], 9)
    // the picked model is unblocked everywhere; other red boxes stay red
    expect(config.profiles.normal.rows.haiku.blocked).toEqual(['modelx'])
    expect(config.profiles.normal.rows.sonnet.blocked).toBeUndefined()
    expect(config.profiles.normal.rows.opus.blocked).toBeUndefined()
  })

  test('"all agents on claude" leaves the red boxes red', () => {
    const c = withExternal()
    c.profiles.normal.rows.haiku = { ...c.profiles.normal.rows.haiku, local: 'qwen4', lastLocal: 'qwen4', blocked: ['modelx'] }
    const { config } = applyAll(c, 'claude', [], 9)
    expect(config.profiles.normal.rows.haiku).toMatchObject({ local: null, blocked: ['modelx'] })
  })

  test('pickProfile to save with a red remembered model stays on Claude and asks nothing', () => {
    const c = withModels()
    c.profiles.save.rows.sonnet = { ...c.profiles.save.rows.sonnet, lastLocal: 'qwen4', blocked: ['qwen4'] }
    c.profiles.save.rows.haiku = { ...c.profiles.save.rows.haiku, lastLocal: 'qwen4' }
    const { config, missing } = pickProfile(c, 'save', ['qwen4'])
    expect(missing).toEqual([])
    expect(config.profile).toBe('save')
    // the red box stays red, the row stays on Claude
    expect(config.profiles.save.rows.sonnet).toMatchObject({ local: null, blocked: ['qwen4'] })
    expect(config.profiles.save.rows.haiku).toMatchObject({ local: 'qwen4' })
  })

  test('a red external in the save profile is not asked for either', () => {
    const c = withExternal()
    c.profiles.save.rows.sonnet = { ...c.profiles.save.rows.sonnet, external: 'modelx', blocked: ['modelx'] }
    c.profiles.save.rows.haiku = { ...c.profiles.save.rows.haiku, lastLocal: 'qwen4' }
    const { config, missing } = pickProfile(c, 'save', ['qwen4'])
    expect(missing).toEqual([])
    expect(config.profiles.save.rows.sonnet).toMatchObject({ external: 'modelx', blocked: ['modelx'] })
  })
})

describe('pickProfile with an external model', () => {  const saveWithExternal = (): Config => {
    const c = withModels()
    c.localModels.modelx = { ...model('Model X', 'vendor/model-name'), external: true, loadsOnDemand: true }
    c.localModels.qwen4.loadsOnDemand = true
    c.profiles.save.rows.sonnet.external = 'modelx'
    c.profiles.save.rows.haiku.lastLocal = 'qwen4'
    return c
  }

  test('a row with an external model counts as filled and keeps it; lastLocal stays', () => {
    const { config, missing } = pickProfile(saveWithExternal(), 'save', [])
    expect(missing).toEqual([])
    expect(config.profile).toBe('save')
    expect(config.profiles.save.rows.sonnet.external).toBe('modelx')
    expect(config.profiles.save.rows.sonnet.local).toBeNull()
    expect(config.profiles.save.rows.haiku).toEqual({ effort: 'medium', local: 'qwen4', lastLocal: 'qwen4' })
  })

  test('an external model that is gone asks for that row', () => {
    const c = saveWithExternal()
    delete c.localModels.modelx
    const { config, missing } = pickProfile(c, 'save', [])
    expect(missing).toEqual(['sonnet'])
    expect(config).toEqual(c)
  })
})

describe('externalAddressOk', () => {
  test('https passes, localhost http passes, other http does not', () => {
    expect(externalAddressOk('https://openrouter.ai/api')).toBe(true)
    expect(externalAddressOk('https://provider.test:8443/x/')).toBe(true)
    expect(externalAddressOk('http://localhost:8080')).toBe(true)
    expect(externalAddressOk('http://127.0.0.1:9931')).toBe(true)
    expect(externalAddressOk('http://192.168.1.1')).toBe(false)
    expect(externalAddressOk('http://provider.test')).toBe(false)
    expect(externalAddressOk('ftp://provider.test')).toBe(false)
    expect(externalAddressOk('not a url')).toBe(false)
    expect(externalAddressOk('')).toBe(false)
  })

  test('a trailing slash or /v1 is ignored', () => {
    expect(externalAddressOk('https://openrouter.ai/api/')).toBe(true)
    expect(externalAddressOk('https://openrouter.ai/api/v1')).toBe(true)
    expect(externalAddressOk('https://openrouter.ai/api/v1/')).toBe(true)
  })

  test('near misses of localhost are not this machine', () => {
    // a host that merely starts like localhost or 127.0.0.1, and user info in
    // the authority, must not count: the key would go somewhere else
    for (const url of ['http://localhost.example.com', 'http://127.0.0.1.example.com', 'http://127.0.0.1@example.com']) {
      expect(externalAddressOk(url), url).toBe(false)
    }
    expect(externalAddressOk('http://localhost:8080/x')).toBe(true)
    expect(externalAddressOk('http://127.0.0.1:9931')).toBe(true)
  })
})

describe('mayRunHere', () => {
  const HERE = { folders: ['/work/allowed'], home: '/home/u', windows: false }
  const m = (onlyIn?: string[]): LocalModel => ({ ...model('M', 'm'), onlyIn })

  test('absent onlyIn: everywhere, also without folder info', () => {
    expect(mayRunHere(m(), HERE)).toBe(true)
    expect(mayRunHere(m(), null)).toBe(true)
  })

  test('a folder counts with everything below it, and the near miss does not', () => {
    const model_ = m(['/work/allowed'])
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/allowed'] })).toBe(true)
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/allowed/deep/down'] })).toBe(true)
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/allowed-two'] })).toBe(false)
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/other'] })).toBe(false)
  })

  test('each given folder must be allowed: now and start', () => {
    const model_ = m(['/work/allowed'])
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/allowed', '/work/allowed'] })).toBe(true)
    expect(mayRunHere(model_, { ...HERE, folders: ['/work/allowed', '/elsewhere'] })).toBe(false)
  })

  test('~/ is the home folder', () => {
    const model_ = m(['~/harmless'])
    expect(mayRunHere(model_, { ...HERE, folders: ['/home/u/harmless/p'] })).toBe(true)
    expect(mayRunHere(model_, { ...HERE, folders: ['/home/u/other'] })).toBe(false)
    expect(mayRunHere(m(['~']), { ...HERE, folders: ['/home/u'] })).toBe(true)
  })

  test('an empty list means nowhere', () => {
    expect(mayRunHere(m([]), HERE)).toBe(false)
    expect(mayRunHere(m(['']), HERE)).toBe(false)
  })

  test('in doubt it is not allowed', () => {
    expect(mayRunHere(m(['/work/allowed']), { ...HERE, folders: [] })).toBe(false)
    expect(mayRunHere(m(['/work/allowed']), { ...HERE, doubt: true })).toBe(false)
    expect(mayRunHere(m(['/work/allowed']), { ...HERE, home: '' })).toBe(false)
  })

  test('on Windows slashes and capitals do not matter', () => {
    const win = { folders: ['C:\\Work\\Allowed'], home: 'C:\\Home', windows: true }
    expect(mayRunHere(m(['c:/work/allowed']), win)).toBe(true)
    expect(mayRunHere(m(['C:\\Work\\Other']), win)).toBe(false)
    expect(mayRunHere(m(['c:\\work\\allowed']), { folders: ['c:/work/allowed/x'], home: 'c:\\home', windows: true })).toBe(true)
  })
})

test('where a click ends is the same when the change is applied twice', () => {
  // the menu applies a change again to see whether it was saved
  for (const to of ['ticked', 'blocked', 'empty'] as const) {
    const once = setBox(withModels(), 'haiku', 'qwen4', to)
    expect(JSON.stringify(setBox(once, 'haiku', 'qwen4', to))).toBe(JSON.stringify(once))
  }
})

describe('caller rows: what a non-Claude caller may reach', () => {
  const withExternal = (): Config => {
    const c = withModels()
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = { ...model('Model X', 'vendor/model-name'), external: true, loadsOnDemand: true }
    return c
  }

  test('defaultCallerModels: every model of the caller’s own kind', () => {
    const c = withExternal()
    expect(defaultCallerModels(c, 'qwen4')).toEqual(['qwen4', 'qwen38'])
    expect(defaultCallerModels(c, 'modelx')).toEqual(['modelx'])
    expect(defaultCallerModels(c, 'nope')).toEqual([])
  })

  test('callerRowFor: no entry means no Claude and own-kind models', () => {
    const c = withExternal()
    expect(callerRowFor(c, 'qwen4')).toEqual({ claude: [], models: ['qwen4', 'qwen38'] })
    expect(callerRowFor(c, 'modelx')).toEqual({ claude: [], models: ['modelx'] })
    expect(callerRowFor(c, 'nope')).toEqual({ claude: [], models: [] })
  })

  test('callerRowFor: a stored row is used as it stands; models: [] means no targets', () => {
    const c = withExternal()
    c.callers = { qwen4: { claude: ['haiku', 'haiku'], models: ['qwen4', 'qwen4', 'nope', 'modelx'] } }
    // duplicates and keys that are not localModels models do not survive
    expect(callerRowFor(c, 'qwen4')).toEqual({ claude: ['haiku'], models: ['qwen4', 'modelx'] })
    const empty = withExternal()
    empty.callers = { qwen4: { claude: [], models: [] } }
    expect(callerRowFor(empty, 'qwen4')).toEqual({ claude: [], models: [] })
  })

  test('setCallerClaude toggles one family and keeps a stored models list', () => {
    const c = withExternal()
    const allowed = setCallerClaude(c, 'qwen4', 'sonnet', true)
    expect(allowed.callers).toEqual({ qwen4: { claude: ['sonnet'] } })
    expect(callerRowFor(allowed, 'qwen4')).toEqual({ claude: ['sonnet'], models: ['qwen4', 'qwen38'] })
    const more = setCallerClaude(allowed, 'qwen4', 'haiku', true)
    expect(more.callers).toEqual({ qwen4: { claude: ['haiku', 'sonnet'] } })
    expect(setCallerClaude(more, 'qwen4', 'sonnet', false).callers).toEqual({ qwen4: { claude: ['haiku'] } })
    // a stored models list is not replaced by a default when claude changes
    const stored = setCallerClaude(setCallerModel(c, 'qwen4', 'modelx', true), 'qwen4', 'haiku', true)
    expect(stored.callers).toEqual({ qwen4: { claude: ['haiku'], models: ['qwen4', 'qwen38', 'modelx'] } })
    expect(c).toEqual(withExternal()) // nothing changed in place
  })

  test('setCallerModel starts from the defaults and toggles one target', () => {
    const c = withExternal()
    const blocked = setCallerModel(c, 'qwen4', 'qwen38', false)
    expect(blocked.callers).toEqual({ qwen4: { claude: [], models: ['qwen4'] } })
    const cross = setCallerModel(blocked, 'qwen4', 'modelx', true)
    expect(cross.callers).toEqual({ qwen4: { claude: [], models: ['qwen4', 'modelx'] } })
    expect(setCallerModel(cross, 'qwen4', 'modelx', false).callers).toEqual({ qwen4: { claude: [], models: ['qwen4'] } })
    // toggling a model that is stored does not fall back to defaults
    const stored = setCallerModel(setCallerModel(c, 'qwen4', 'qwen38', false), 'qwen4', 'qwen38', true)
    expect(callerRowFor(stored, 'qwen4')).toEqual({ claude: [], models: ['qwen4', 'qwen38'] })
  })
})
