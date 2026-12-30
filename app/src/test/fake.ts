// An in-memory backend: the files of the settings folder and a local server.
import { DEFAULT_CONFIG } from '../../../mod/hooks/generated/contracts.ts'
import type { Config, LocalModel } from '../../../mod/hooks/lib/types.ts'
import { Conflict, type Backend, type Records } from '../api.ts'

export const model = (title: string, id: string): LocalModel => ({
  id,
  title,
  context: 0,
  loadsOnDemand: false,
  nicknames: [],
  runCommand: null,
})

export const QWEN4 = model('Qwen4', 'Kvark-Sparkle-2.1-35B-A3B-IQ4_XS')
export const QWEN38 = model('Qwen3.8', 'Qwen3.8-Flash-Next-Q4_K_M')

export function sample(change: Partial<Config> = {}): Config {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    server: { kind: 'splash', url: 'http://127.0.0.1:8000' },
    localModels: { qwen4: QWEN4, 'qwen3.8': QWEN38 },
    ...change,
  }
}

export class FakeBackend implements Backend {
  file: string
  writes = 0
  asked: string[] = []
  records: Records = { activity: [], usage: null, gate: null }
  /** ids the server lists; null: it does not respond */
  serves: string[] | null = [QWEN4.id, QWEN38.id]
  /** runs once, just before the next write: someone else changes the file */
  meanwhile: ((config: Config) => Config) | null = null
  private listeners = new Set<() => void>()

  constructor(config: Config | string = '') {
    this.file = typeof config === 'string' ? config : JSON.stringify(config)
  }

  get config(): Config {
    return JSON.parse(this.file) as Config
  }

  change(plan: (config: Config) => Config) {
    this.file = JSON.stringify(plan(this.config))
    this.touch()
  }

  /** The panel hears that the file changed. */
  touch() {
    for (const listener of this.listeners) listener()
  }

  async readConfig() {
    return this.file
  }

  async writeConfig(expected: string, next: string) {
    if (this.meanwhile) {
      const other = this.meanwhile
      this.meanwhile = null
      this.file = JSON.stringify(other(this.config))
    }
    if (this.file !== expected) throw new Conflict()
    this.file = next
    this.writes++
  }

  /** the server is loading a model */
  busy = false

  /** how long each question may take */
  waits: number[] = []

  async getJson(url: string, timeoutMs: number) {
    this.asked.push(url)
    this.waits.push(timeoutMs)
    // as the shell words a 503
    if (this.busy) throw 'the server answered 503 Service Unavailable: {"error":"Loading model"}'
    if (this.serves === null) throw new Error('refused')
    return { data: this.serves.map((id) => ({ id })) }
  }

  async readRecords() {
    return this.records
  }

  async onConfigChanged(listener: () => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** what was asked of the panel itself */
  did: string[] = []

  fits: [number, number][] = []

  fit(width: number, height: number) {
    this.fits.push([width, height])
  }

  hide() {
    this.did.push('hide')
  }

  quit() {
    this.did.push('quit')
  }

  /** The key the shell holds, as the page never reads it back. */
  externalKey: string | null = null
  externalKeyWrites: string[] = []
  /** The external provider's list; null: it does not respond */
  externalListed: { id: string; context_length?: number }[] | null = [{ id: 'vendor/model-name', context_length: 131072 }]
  externalAsked: string[] = []

  async setExternalKey(key: string) {
    this.externalKeyWrites.push(key)
    this.externalKey = key
  }

  async forgetExternalKey() {
    this.did.push('forgetExternalKey')
    this.externalKey = null
  }

  async externalKeyState(): Promise<'missing' | 'empty' | 'present'> {
    return this.externalKey === null ? 'missing' : this.externalKey === '' ? 'empty' : 'present'
  }

  async externalModels(url: string) {
    this.externalAsked.push(url)
    if (this.externalKey === null || this.externalListed === null) throw new Error('refused')
    return { data: this.externalListed }
  }
}
