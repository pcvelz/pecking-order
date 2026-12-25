import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from './generated/contracts'
import { check, listOffered } from './lib/server'
import type { Config, LocalModel, Server } from './lib/types'

type Answer = { status?: number; body?: unknown; text?: string } | 'refused' | 'silent'

// A fake `$.http`: one answer per URL. A silent server rejects only after the
// timeout the caller gave (30 s when none), which is added up in `waited`.
function fake(answers: Record<string, Answer>) {
  const seen: string[] = []
  const state = { waited: 0 }
  const $ = {
    http: {
      fetch: async (url: string, init?: { timeoutMs?: number }) => {
        seen.push(url)
        const answer = answers[url] ?? { status: 404, text: 'not found' }
        if (answer === 'refused') throw new Error('connect ECONNREFUSED')
        if (answer === 'silent') {
          state.waited += init?.timeoutMs ?? 30000
          throw new Error('timeout')
        }
        const status = answer.status ?? 200
        return { status, ok: status < 300, headers: {}, text: answer.text ?? JSON.stringify(answer.body) }
      },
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

  test('a server that never answers is down within 5 seconds', async () => {
    const f = fake({ [V1]: 'silent' })
    expect(await check(f.$, splash, model('wanted'))).toBe('down')
    expect(f.state.waited).toBe(3000)
  })

  test('llama.cpp that stops answering on its second list is still down within 5 seconds', async () => {
    const f = fake({ [V1]: listing('other'), [ROUTER]: 'silent' })
    expect(await check(f.$, llama, model('wanted'))).toBe('down')
    // The first answer may have used up to 3000 ms of the 5000.
    expect(f.state.waited).toBeLessThan(2000)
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

  test('null when the server cannot be reached', async () => {
    expect(await listOffered(fake({ [V1]: 'refused' }).$, config(splash))).toBeNull()
    expect(await listOffered(fake({ [V1]: 'silent' }).$, config(splash))).toBeNull()
    expect(await listOffered(fake({}).$, config({ kind: 'none', url: '' }))).toBeNull()
  })
})
