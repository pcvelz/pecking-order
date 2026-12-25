import { describe, expect, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import { applyAll, parseConfig, pickEffort, pickLocal, pickProfile } from './lib/config'
import type { Config, LocalModel } from './lib/types'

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
    expect(bad(c => (c.allAgentsAt = 'now'))).toBeNull()
    expect(bad(c => (c.server.kind = 'other'))).toBeNull()
    expect(bad(c => (c.localModels.claude = c.localModels.qwen4))).toBeNull()
    expect(bad(c => delete c.localModels.qwen4.id)).toBeNull()
    expect(bad(c => (c.extraPhrases.off = [1]))).toBeNull()
    expect(bad(c => (c.keepOnClaude = 'a'))).toBeNull()
    expect(bad(c => (c.keepOnClaude = [1]))).toBeNull()
    expect(bad(c => (c.wrapperAgents = 'a'))).toBeNull()
    expect(bad(c => (c.surprise = true))).toBeNull()
  })
})

describe('changes', () => {
  test('pickLocal then pickEffort returns to the old effort and keeps lastLocal', () => {
    const picked = pickLocal(withModels(), 'sonnet', 'qwen4')
    expect(picked.profiles.normal.rows.sonnet).toEqual({ effort: 'medium', local: 'qwen4', lastLocal: 'qwen4' })
    const back = pickEffort(picked, 'sonnet', picked.profiles.normal.rows.sonnet.effort)
    expect(back.profiles.normal.rows.sonnet).toEqual({ effort: 'medium', local: null, lastLocal: 'qwen4' })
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
})
