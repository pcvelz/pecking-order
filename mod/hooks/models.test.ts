import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from './generated/contracts'
import { addExternalModel, isOffered, mergeExternalListing, mergeListing, remember, removeModel, shortName } from './lib/models'
import type { Config, LocalModel } from './lib/types'

const FILE = 'Kvark-Sparkle-2.1-35B-A3B-IQ4_XS'
const ROOT = `local/${FILE}`

// A recorded Splash answer to GET /v1/models, private aliases replaced.
const splashEntry = (id: string, root?: string) => ({
  id,
  object: 'model',
  owned_by: 'splash',
  max_model_len: 524288,
  context_length: 524288,
  ...(root ? { root } : {}),
})
const SPLASH = {
  object: 'list',
  data: [
    splashEntry(ROOT),
    splashEntry(FILE, ROOT),
    splashEntry('alias-a', ROOT),
    splashEntry('alias-b', ROOT),
    splashEntry('alias-c', ROOT),
    splashEntry('alias-d', ROOT),
    splashEntry('Qwen4-35B-A3B-UD-IQ4_XS', ROOT),
  ],
}

// llama.cpp, one model: the id is a file path or an --alias.
const SINGLE = {
  object: 'list',
  data: [
    {
      id: '../models/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf',
      aliases: [],
      object: 'model',
      owned_by: 'llamacpp',
      meta: { n_ctx: 8192, n_ctx_train: 131072 },
    },
  ],
}

const routed = (id: string, status: object) => ({ id, aliases: [], object: 'model', owned_by: 'llamacpp', status })
const ROUTER = {
  data: [
    routed('ggml-org/gemma-3-4b-it-GGUF:Q4_K_M', { value: 'loaded', args: ['llama-server', '-ctx', '4096'] }),
    routed('ggml-org/Qwen3-8B-GGUF:Q4_K_M', { value: 'unloaded' }),
  ],
}

const model = (id: string): LocalModel => ({
  id,
  title: 'T',
  context: 0,
  loadsOnDemand: false,
  nicknames: [],
  runCommand: null,
})

describe('mergeListing', () => {
  test('names sharing a root are one model with seven names', () => {
    const offered = mergeListing('splash', SPLASH)
    expect(offered).toHaveLength(1)
    expect(offered[0]!.id).toBe(FILE)
    expect(offered[0]!.names).toHaveLength(7)
    expect(offered[0]!.context).toBe(524288)
  })

  test('llama.cpp single model: the file name is the id, the path stays a name', () => {
    const [only] = mergeListing('llamacpp', SINGLE)
    expect(only!.id).toBe('Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf')
    expect(only!.names).toContain('../models/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf')
    expect(only!.context).toBe(8192)
  })

  test('llama.cpp single model: an alias is kept, a model still loading has no context', () => {
    const [only] = mergeListing('llamacpp', { data: [{ id: 'gpt-4o-mini', meta: null }] })
    expect(only).toEqual({ id: 'gpt-4o-mini', names: ['gpt-4o-mini'], context: null })
  })

  test('llama.cpp router: a listed but unloaded model counts, its id stays whole', () => {
    expect(mergeListing('llamacpp', ROUTER).map((m) => m.id)).toEqual([
      'ggml-org/gemma-3-4b-it-GGUF:Q4_K_M',
      'ggml-org/Qwen3-8B-GGUF:Q4_K_M',
    ])
  })

  test('llama.cpp router: sleeping and loading count; failed, downloading and incomplete do not', () => {
    const offered = mergeListing('llamacpp', {
      data: [
        routed('sleeping', { value: 'sleeping' }),
        routed('loading', { value: 'loading' }),
        routed('failed', { value: 'unloaded', failed: true, exit_code: 1 }),
        routed('downloading', { value: 'downloading' }),
        routed('incomplete', { value: 'incomplete' }),
      ],
    })
    expect(offered.map((m) => m.id)).toEqual(['sleeping', 'loading'])
  })

  test('a body without a list, or odd entries, give nothing', () => {
    expect(mergeListing('splash', null)).toEqual([])
    expect(mergeListing('splash', { error: 'x' })).toEqual([])
    expect(mergeListing('splash', { data: [null, 3, {}, { id: '' }] })).toEqual([])
  })
})

describe('mergeListing, a root that is not listed as an id', () => {
  test('stays a name of the model', () => {
    const offered = mergeListing('splash', { data: [splashEntry('alias-a', ROOT), splashEntry('alias-b', ROOT)] })
    expect(offered).toEqual([{ id: ROOT, names: [ROOT, 'alias-a', 'alias-b'], context: 524288 }])
    expect(isOffered(model(ROOT), offered)).toBe(true)
  })
})

describe('isOffered', () => {
  test('the id equals the id or any name', () => {
    const offered = mergeListing('splash', SPLASH)
    expect(isOffered(model(FILE), offered)).toBe(true)
    expect(isOffered(model('alias-c'), offered)).toBe(true)
    expect(isOffered(model(ROOT), offered)).toBe(true)
    expect(isOffered(model('Kvark'), offered)).toBe(false)
  })
})

describe('shortName', () => {
  test('keeps the first word plus version', () => {
    expect(shortName('Qwen3.8-Flash-Next-UD-IQ4_XS', [])).toBe('Qwen3.8')
    expect(shortName(FILE, [])).toBe('Kvark2.1')
    expect(shortName('gemma-3-4b-it', [])).toBe('gemma3')
    expect(shortName('ggml-org/gemma-3-4b-it-GGUF:Q4_K_M', [])).toBe('gemma3')
    expect(shortName('/srv/models/mistral.gguf', [])).toBe('mistral')
  })

  test('adds a number when taken, however it is written', () => {
    expect(shortName('Qwen3.8-Flash', ['qwen3.8'])).toBe('Qwen3.8-2')
    expect(shortName('Qwen3.8-Flash', ['Qwen 38', 'qwen3.8-2'])).toBe('Qwen3.8-3')
  })

  test('never returns claude, save or normal', () => {
    for (const id of ['claude', 'Save', 'normal', 'claude-save-normal', 'save.gguf', '']) {
      expect(['claude', 'save', 'normal', '']).not.toContain(shortName(id, []).toLowerCase())
    }
    expect(shortName('claude-qwen4-35b', [])).toBe('qwen4')
  })
})

describe('remember', () => {
  const config: Config = { ...DEFAULT_CONFIG, localModels: { mine: { ...model('alias-a'), title: 'Mine' } } }

  const sized = (context: number | null) => [{ id: 'alias-a', names: ['alias-a'], context }]

  test('a model known by one of its names is not added again, its context size is updated', () => {
    const next = remember(config, mergeListing('splash', SPLASH))
    expect(next.localModels).toEqual({ mine: { ...config.localModels.mine!, context: 524288 } })
    expect(config.localModels.mine!.context).toBe(0)
  })

  test('a smaller size replaces a larger one; an unknown size keeps the old one', () => {
    const large = remember(config, sized(100000))
    expect(remember(large, sized(8000)).localModels.mine!.context).toBe(8000)
    expect(remember(large, sized(null)).localModels.mine!.context).toBe(100000)
    expect(remember(large, sized(0)).localModels.mine!.context).toBe(100000)
  })

  test('a new short name avoids the nicknames in use', () => {
    const nicknamed = { ...config, localModels: { mine: { ...config.localModels.mine!, nicknames: ['Gemma 3'] } } }
    const next = remember(nicknamed, mergeListing('llamacpp', ROUTER))
    expect(Object.keys(next.localModels)).toEqual(['mine', 'gemma3-2', 'qwen3'])
  })

  test('adds new models and never removes one', () => {
    const next = remember(config, mergeListing('llamacpp', ROUTER))
    expect(Object.keys(next.localModels)).toEqual(['mine', 'gemma3', 'qwen3'])
    expect(next.localModels.gemma3).toEqual({
      id: 'ggml-org/gemma-3-4b-it-GGUF:Q4_K_M',
      title: 'gemma3',
      context: 0,
      loadsOnDemand: false,
      nicknames: [],
      runCommand: null,
    })
    expect(Object.keys(config.localModels)).toEqual(['mine'])
    expect(remember(next, [])).toEqual(next)
  })
})

describe('the external provider list', () => {
  const LIST = {
    data: [
      { id: 'vendor/model-name', context_length: 131072 },
      { id: 'other/no-size' },
      { id: '' },
      { context_length: 5 },
    ],
  }

  test('ids as they stand, the context size when there', () => {
    expect(mergeExternalListing(LIST)).toEqual([
      { id: 'vendor/model-name', names: ['vendor/model-name'], context: 131072 },
      { id: 'other/no-size', names: ['other/no-size'], context: null },
    ])
    expect(mergeExternalListing({ data: 'no' })).toEqual([])
    expect(mergeExternalListing(null)).toEqual([])
  })
})

describe('addExternalModel and removeModel', () => {
  const config = (): Config => ({
    ...structuredClone(DEFAULT_CONFIG),
    server: { kind: 'splash', url: 'http://127.0.0.1:18170' },
    localModels: { qwen4: model('q4') },
    profiles: {
      ...structuredClone(DEFAULT_CONFIG.profiles),
      normal: {
        ...DEFAULT_CONFIG.profiles.normal,
        rows: {
          ...DEFAULT_CONFIG.profiles.normal.rows,
          haiku: { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx' },
        },
      },
    },
  })

  test('adds one external model with a short name, on demand, and never overwrites', () => {
    const c = config()
    const one = addExternalModel(c, 'vendor/model-name', 131072)
    expect(one.localModels.model).toEqual({
      id: 'vendor/model-name',
      title: 'model',
      context: 131072,
      loadsOnDemand: true,
      nicknames: [],
      runCommand: null,
      external: true,
    })
    const two = addExternalModel(one, 'vendor/model-name', 0)
    expect(Object.keys(two.localModels)).toEqual(['qwen4', 'model', 'model-2'])
    expect(addExternalModel(c, 'other/model-name', 0).localModels.model).toBeTruthy()
  })

  test('removing a model clears every row that held it, in both profiles', () => {
    const c = config()
    c.localModels.modelx = { ...model('x'), external: true }
    c.profiles.save.rows.haiku = { effort: 'medium', local: 'modelx', lastLocal: 'modelx', external: 'modelx' }
    const next = removeModel(c, 'modelx')
    expect(Object.keys(next.localModels)).toEqual(['qwen4'])
    expect(next.profiles.normal.rows.haiku).toEqual({ effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: null })
    expect(next.profiles.save.rows.haiku).toEqual({ effort: 'medium', local: null, lastLocal: null, external: null })
    expect(c.profiles.save.rows.haiku.local).toBe('modelx') // nothing changed in place
  })

  test('removing a model takes its key out of every blocked list', () => {
    const c = config()
    c.localModels.modelx = { ...model('x'), external: true }
    c.profiles.normal.rows.haiku = { ...c.profiles.normal.rows.haiku, blocked: ['modelx', 'qwen4'] }
    c.profiles.save.rows.haiku = { ...c.profiles.save.rows.haiku, blocked: ['modelx'] }
    const next = removeModel(c, 'modelx')
    expect(next.profiles.normal.rows.haiku.blocked).toEqual(['qwen4'])
    expect(next.profiles.save.rows.haiku.blocked).toBeUndefined()
  })

  test('removing a model drops its caller row and takes its key out of the others', () => {
    const c = config()
    c.localModels.modelx = { ...model('x'), external: true }
    c.callers = {
      qwen4: { claude: ['haiku'], models: ['qwen4', 'modelx'] },
      modelx: { claude: [], models: ['modelx'] },
    }
    const next = removeModel(c, 'modelx')
    expect(next.callers).toEqual({ qwen4: { claude: ['haiku'], models: ['qwen4'] } })
    expect(c.callers).toEqual({
      qwen4: { claude: ['haiku'], models: ['qwen4', 'modelx'] },
      modelx: { claude: [], models: ['modelx'] },
    }) // nothing changed in place
    // with no caller rows left the whole map goes, so the file stays clean
    const gone = removeModel(next, 'qwen4')
    expect(gone.callers).toBeUndefined()
    const untouched = config()
    expect(removeModel(untouched, 'qwen4').callers).toBeUndefined()
  })
})
