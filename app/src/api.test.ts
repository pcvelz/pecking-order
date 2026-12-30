import { describe, expect, it } from 'vitest'

import { pickEffort } from '../../mod/hooks/lib/config.ts'
import { askServer, createWriter, offeredKeys } from './api.ts'
import { FakeBackend, model, QWEN4, sample } from './test/fake.ts'

describe('asking the server', () => {
  it('waits as long as the gate does, so both call the same server down', async () => {
    const backend = new FakeBackend()
    await askServer(backend, sample({ server: { kind: 'llamacpp', url: 'http://127.0.0.1:9931' } }))
    expect(backend.asked).toEqual(['http://127.0.0.1:9931/v1/models', 'http://127.0.0.1:9931/models'])
    expect(backend.waits).toEqual([3000, 1500])
  })

  it('tells a server that loads a model from one that is down', async () => {
    const backend = new FakeBackend()
    backend.busy = true
    expect(await askServer(backend, sample())).toBe('busy')
    // a 503 for another reason is down
    backend.getJson = async () => {
      throw 'the server answered 503 Service Unavailable: overloaded'
    }
    expect(await askServer(backend, sample())).toBeNull()
  })

  it('asks a slow server once more, and lists each model once', async () => {
    const backend = new FakeBackend()
    const quick = backend.getJson.bind(backend)
    let asked = 0
    backend.getJson = async (url, timeoutMs) => {
      if (asked++ === 0) throw 'timeout: global'
      return quick(url, timeoutMs)
    }
    const listed = await askServer(backend, sample())
    expect(Array.isArray(listed) && listed.length).toBe(backend.serves!.length)
  })
})

describe('offeredKeys', () => {
  const config = sample({
    server: { kind: 'none', url: '' },
    localModels: { qwen4: QWEN4, modelx: { ...model('Model X', 'vendor/model-name'), external: true } },
  })

  it('a model counts as offered when its own provider is usable', () => {
    // local models need the server's list; this window has no server
    expect(offeredKeys(config, null)).toEqual([])
    expect(offeredKeys(config, null, true)).toEqual(['modelx'])
    // the flag on the model is what decides, not the parameter alone
    const listed = [{ id: QWEN4.id, names: [QWEN4.id], context: null }]
    expect(offeredKeys(config, listed, true)).toEqual(['qwen4', 'modelx'])
  })
})

describe('writer', () => {
  it('runs clicks one after the other, so none is lost', async () => {
    const backend = new FakeBackend(sample())
    const write = createWriter(backend)
    await Promise.all([
      write((c) => pickEffort(c, 'haiku', 'low')),
      write((c) => pickEffort(c, 'sonnet', 'high')),
      write((c) => pickEffort(c, 'opus', 'max')),
    ])
    const { rows } = backend.config.profiles.normal
    expect([rows.haiku.effort, rows.sonnet.effort, rows.opus.effort]).toEqual(['low', 'high', 'max'])
  })

  it('applies the change again when another writer replaced the file after it', async () => {
    const backend = new FakeBackend(sample())
    const original = backend.writeConfig.bind(backend)
    let stale = true
    backend.writeConfig = async (expected, next) => {
      await original(expected, next)
      if (stale) {
        // the other writer had read before ours and writes after it
        stale = false
        backend.file = JSON.stringify({ ...sample(), allAgentsAt: 7 })
      }
    }
    expect(await createWriter(backend)((c) => pickEffort(c, 'haiku', 'low'))).toBe('saved')
    expect(backend.config.allAgentsAt).toBe(7)
    expect(backend.config.profiles.normal.rows.haiku.effort).toBe('low')
  })

  it('gives up after 3 more tries and says so', async () => {
    const backend = new FakeBackend(sample())
    const original = backend.writeConfig.bind(backend)
    let tries = 0
    backend.writeConfig = async (expected, next) => {
      tries++
      backend.file = JSON.stringify({ ...sample(), allAgentsAt: tries })
      await original(expected, next)
    }
    expect(await createWriter(backend)((c) => pickEffort(c, 'haiku', 'low'))).toBe('conflict')
    expect(tries).toBe(4)
  })

  it('does not write when nothing changes', async () => {
    const backend = new FakeBackend(sample())
    expect(await createWriter(backend)((c) => c)).toBe('saved')
    expect(backend.writes).toBe(0)
  })

  it('carries the reason of a failed write, in one line', async () => {
    const backend = new FakeBackend(sample())
    backend.writeConfig = async () => {
      throw new Error('no rights to write\nsecond line')
    }
    expect(await createWriter(backend)((c) => pickEffort(c, 'haiku', 'low'))).toEqual({ error: 'no rights to write' })
  })

  it('says a newer version wrote the file and writes nothing', async () => {
    const backend = new FakeBackend(JSON.stringify({ ...sample(), version: 2 }))
    expect(await createWriter(backend)((c) => pickEffort(c, 'haiku', 'low'))).toBe('newer')
    expect(backend.writes).toBe(0)
  })
})
