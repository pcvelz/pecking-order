import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from './generated/contracts'
import { check, listOffered } from './lib/server'
import type { Config, LocalModel, Server } from './lib/types'

type Answer = { status?: number; body?: unknown; text?: string } | 'refused' | 'silent'

// A fake `$.http`: one answer per URL. A silent server rejects only after the
// timeout the caller gave (30 s when none), which is added up in `waited`.
// A list of answers is given one by one; its last one stays.
function fake(answers: Record<string, Answer | Answer[]>, world: { key?: string | null } = {}) {
  const seen: string[] = []
  const state = { waited: 0 }
  const files: Record<string, string> = {}
  if (world.key != null) files['/home/u/.claude/pecking-order/external.key'] = world.key
  const $ = {
    http: {
      fetch: async (url: string, init?: { timeoutMs?: number }) => {
        const turn = seen.filter((one) => one === url).length
        seen.push(url)
        const planned = answers[url] ?? { status: 404, text: 'not found' }
        const answer = Array.isArray(planned) ? planned[Math.min(turn, planned.length - 1)]! : planned
        if (answer === 'refused') throw new Error('connect ECONNREFUSED')
        if (answer === 'silent') {
          state.waited += init?.timeoutMs ?? 30000
          throw new Error('timeout')
        }
        const status = answer.status ?? 200
        return { status, ok: status < 300, headers: {}, text: answer.text ?? JSON.stringify(answer.body) }
      },
    },
    fs: {
      read: async (path: string) => {
        if (!(path in files)) throw new Error(`ENOENT ${path}`)
        return files[path]
      },
    },
    env: {
      get: async (name: string) => ({ HOME: '/home/u' })[name],
    },
  }
  return { $: $ as any, seen, state }
}

const BASE = 'http://server.test:1'
const splash: Server = { kind: 'splash', url: BASE }
const llama: Server = { kind: 'llamacpp', url: `${BASE}/` }
const V1 = `${BASE}/v1/models`
const ROUTER = `${BASE}/models`
const model = (id: string, loadsOnDemand = false): LocalModel => ({
  id,
  title: id,
  context: 0,
  loadsOnDemand,
  nicknames: [],
  runCommand: null,
})
const listing = (...ids: string[]) => ({ body: { data: ids.map((id) => ({ id })) } })

describe('check', () => {
  test('Splash: offered is ok, not listed is missing, one request each', async () => {
    const f = fake({ [V1]: listing('wanted') })
    expect(await check(f.$, splash, model('wanted'))).toBe('ok')
    expect(await check(f.$, splash, model('absent'))).toBe('missing')
    expect(f.seen).toEqual([V1, V1])
  })

  test('refused, non-200 and unreadable bodies are down', async () => {
    for (const answer of ['refused', { status: 500, body: {} }, { text: '<html>' }, { body: { error: 'x' } }] as Answer[]) {
      expect(await check(fake({ [V1]: answer }).$, splash, model('wanted'))).toBe('down')
    }
  })

  test('a server that never answers is asked twice, and is down within 11 seconds', async () => {
    const f = fake({ [V1]: 'silent' })
    expect(await check(f.$, splash, model('wanted'))).toBe('down')
    expect(f.seen).toEqual([V1, V1])
    expect(f.state.waited).toBe(11000)
  })

  test('a server that is only slow, on a busy machine, is not down', async () => {
    const f = fake({ [V1]: ['silent', listing('wanted')] })
    expect(await check(f.$, splash, model('wanted'))).toBe('ok')
    const router = fake({ [V1]: listing('other'), [ROUTER]: ['silent', listing('wanted')] })
    expect(await check(router.$, llama, model('wanted'))).toBe('ok')
  })

  test('llama.cpp that stops answering on its second list is still down within 20 seconds', async () => {
    const f = fake({ [V1]: listing('other'), [ROUTER]: 'silent' })
    expect(await check(f.$, llama, model('wanted'))).toBe('down')
    // The first list may have used up to 11 of the 20 seconds.
    expect(f.state.waited).toBeLessThan(9000)
  })

  test('an answer, also an error, is not asked for again', async () => {
    const f = fake({ [V1]: { status: 503, text: 'overloaded' } })
    expect(await check(f.$, splash, model('wanted'))).toBe('down')
    expect(f.seen).toEqual([V1])
  })

  test('llama.cpp: a model only the router list has is ok', async () => {
    const f = fake({
      [V1]: listing('other'),
      [ROUTER]: { body: { data: [{ id: 'wanted', status: { value: 'unloaded' } }] } },
    })
    expect(await check(f.$, llama, model('wanted'))).toBe('ok')
    expect(f.seen).toEqual([V1, ROUTER])
  })

  test('llama.cpp: a failed load is missing', async () => {
    const failed = { body: { data: [{ id: 'wanted', status: { value: 'unloaded', failed: true } }] } }
    expect(await check(fake({ [V1]: failed, [ROUTER]: failed }).$, llama, model('wanted'))).toBe('missing')
  })

  test('loadsOnDemand turns missing into ok, never down', async () => {
    const wanted = model('wanted', true)
    expect(await check(fake({ [V1]: listing('other') }).$, splash, wanted)).toBe('ok')
    expect(await check(fake({ [V1]: 'refused' }).$, splash, wanted)).toBe('down')
    expect(await check(fake({ [V1]: 'silent' }).$, splash, wanted)).toBe('down')
  })

  test('a 503 that names a swap or a load is busy; every other 503 is down', async () => {
    for (const text of ['a swap is running', '{"error":{"message":"LOADING MODEL"}}']) {
      const answers = { [V1]: { status: 503, text } }
      expect(await check(fake(answers).$, splash, model('wanted'))).toBe('busy')
      expect(await check(fake(answers).$, splash, model('wanted', true))).toBe('ok')
    }
    expect(await check(fake({ [V1]: { status: 503, text: 'overloaded' } }).$, splash, model('wanted'))).toBe('down')
    expect(await check(fake({ [V1]: { status: 500, text: 'Loading model' } }).$, splash, model('wanted'))).toBe('down')
    const router = fake({ [V1]: listing('other'), [ROUTER]: { status: 503, text: 'Loading model' } })
    expect(await check(router.$, llama, model('wanted'))).toBe('busy')
  })

  test('a busy server hides no model in listOffered', async () => {
    const busy = { status: 503, text: 'Loading model' }
    const config: Config = { ...DEFAULT_CONFIG, server: llama, localModels: { a: model('one'), b: model('two') } }
    expect(await listOffered(fake({ [V1]: busy }).$, config)).toEqual(['a', 'b'])
    expect(await listOffered(fake({ [V1]: listing('one'), [ROUTER]: busy }).$, config)).toEqual(['a', 'b'])
  })

  test('without a server nothing is asked and nothing is ok', async () => {
    const f = fake({})
    expect(await check(f.$, { kind: 'none', url: BASE }, model('wanted', true))).toBe('down')
    expect(f.seen).toEqual([])
  })
})

describe('listOffered', () => {
  const config = (server: Server): Config => ({
    ...DEFAULT_CONFIG,
    server,
    localModels: { a: model('one'), b: model('two'), c: model('three', true) },
  })

  test('gives the keys the server offers, on-demand ones included', async () => {
    expect(await listOffered(fake({ [V1]: listing('one') }).$, config(splash))).toEqual(['a', 'c'])
  })

  test('llama.cpp: both lists count', async () => {
    const f = fake({ [V1]: listing('one'), [ROUTER]: listing('two') })
    expect(await listOffered(f.$, config(llama))).toEqual(['a', 'b', 'c'])
  })

  test('null when the server cannot be reached and no external model is ready', async () => {
    expect(await listOffered(fake({ [V1]: 'refused' }).$, config(splash))).toBeNull()
    expect(await listOffered(fake({ [V1]: 'silent' }).$, config(splash))).toBeNull()
    // no server configured: nothing is offered, but that is known, not silence
    expect(await listOffered(fake({}).$, config({ kind: 'none', url: '' }))).toEqual([])
  })
})

describe('listOffered with external models', () => {
  const EXTERNAL: Config['external'] = { url: 'https://provider.test/api', keyFile: null }
  const config = (external: Config['external'], server: Server = { kind: 'none', url: '' }): Config => ({
    ...DEFAULT_CONFIG,
    server,
    external,
    localModels: { a: model('one'), b: { ...model('two'), external: true }, c: { ...model('three'), external: true } },
  })

  test('a model counts as offered when its own provider is usable', async () => {
    // local by the server's list, external by address and key
    const f = fake({ [V1]: listing('one') }, { key: 'secret' })
    expect(await listOffered(f.$, config(EXTERNAL, splash))).toEqual(['a', 'b', 'c'])
    // no key file: only the local model
    expect(await listOffered(fake({ [V1]: listing('one') }).$, config(EXTERNAL, splash))).toEqual(['a'])
    // an empty key file counts as missing
    expect(await listOffered(fake({ [V1]: listing('one') }, { key: '' }).$, config(EXTERNAL, splash))).toEqual(['a'])
    // and so does one with only white space; a line break is a normal key
    expect(await listOffered(fake({ [V1]: listing('one') }, { key: '\n ' }).$, config(EXTERNAL, splash))).toEqual(['a'])
    expect(await listOffered(fake({ [V1]: listing('one') }, { key: 'test-key\n' }).$, config(EXTERNAL, splash))).toEqual(['a', 'b', 'c'])
    // an address that is not allowed: the same
    const http = { url: 'http://provider.test', keyFile: null }
    expect(await listOffered(fake({ [V1]: listing('one') }, { key: 'secret' }).$, config(http, splash))).toEqual(['a'])
  })

  test('a silent local server with a ready external provider is not silence', async () => {
    const f = fake({ [V1]: 'refused' }, { key: 'secret' })
    expect(await listOffered(f.$, config(EXTERNAL, splash))).toEqual(['b', 'c'])
    // without the external provider, a silent server is silence again
    expect(await listOffered(f.$, config({ url: '', keyFile: null }, splash))).toBeNull()
  })

  test('the provider itself is never asked', async () => {
    const f = fake({}, { key: 'secret' })
    expect(await listOffered(f.$, config(EXTERNAL))).toEqual(['b', 'c'])
    expect(f.seen).toEqual([])
  })
})
