// Everything the window does outside its own page: the files, the local server,
// and the one way a setting is written. The rules come from the gate's own files.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import { DEFAULT_CONFIG } from '../../mod/hooks/generated/contracts.ts'
import { externalOn, parseConfig } from '../../mod/hooks/lib/config.ts'
import { externalBase } from '../../mod/hooks/lib/local-run.ts'
import { isOffered, mergeExternalListing, mergeListing, type Offered } from '../../mod/hooks/lib/models.ts'
import { isBusy, listOffered } from '../../mod/hooks/lib/server.ts'
import type { Config } from '../../mod/hooks/lib/types.ts'

/** The file was no longer what the writer expected. */
export class Conflict extends Error {}

export type Records = { activity: unknown[]; usage: unknown; gate: unknown }

/** Whether the external provider's key file is there; the page never reads the key. */
export type KeyState = 'missing' | 'empty' | 'present'

export interface Backend {
  /** '' when there is no config file. */
  readConfig(): Promise<string>
  /** Writes only when the file still is `expected`, else throws Conflict. */
  writeConfig(expected: string, next: string): Promise<void>
  getJson(url: string, timeoutMs: number): Promise<unknown>
  readRecords(): Promise<Records>
  /** Resolves to the function that stops listening. */
  onConfigChanged(listener: () => void): Promise<() => void>
  /** Makes the panel fit its content: width first, then height. */
  fit(width: number, height: number): void
  /** Puts the panel away; the icon stays. */
  hide(): void
  quit(): void
  /** Writes the provider's key to external.key in the data folder; the page never reads it. */
  setExternalKey(key: string): Promise<void>
  /** Deletes external.key in the data folder: another host got the address. */
  forgetExternalKey(): Promise<void>
  /** Whether the key file (the given one, or external.key) is there and not empty. */
  externalKeyState(keyFile: string | null): Promise<KeyState>
  /** Asks the provider for its model list, the key in both headers; never follows a redirect. */
  externalModels(url: string, keyFile: string | null): Promise<unknown>
}

export const tauriBackend: Backend = {
  readConfig: () => invoke<string>('read_config'),
  async writeConfig(expected, next) {
    try {
      await invoke('write_config', { expected, next })
    } catch (error) {
      if (error === 'changed') throw new Conflict()
      throw error
    }
  },
  getJson: (url, timeoutMs) => invoke('get_json', { url, timeoutMs }),
  readRecords: () => invoke<Records>('read_records'),
  onConfigChanged: (listener) => listen('config-changed', listener),
  fit: (width, height) => void invoke('fit', { width, height }),
  hide: () => void invoke('hide'),
  quit: () => void invoke('quit'),
  setExternalKey: (key) => invoke('set_external_key', { key }),
  forgetExternalKey: () => invoke('forget_external_key'),
  externalKeyState: (keyFile) => invoke<KeyState>('external_key_state', { keyFile }),
  externalModels: (url, keyFile) => invoke('external_models', { url, keyFile }),
}

/** The config a text stands for; null when it is broken. */
export const toConfig = (text: string): Config | null => (text === '' ? DEFAULT_CONFIG : parseConfig(text))

/** True when the file is a config of a higher version than this window knows. */
export function isNewerConfig(text: string): boolean {
  try {
    const version = (JSON.parse(text) as { version?: unknown } | null)?.version
    return typeof version === 'number' && version > 1
  } catch {
    return false
  }
}

/** A change to the config; null: do not write. It may run more than once. */
export type Plan = (base: Config) => Config | null

export type Outcome = 'saved' | 'refused' | 'broken' | 'newer' | 'conflict' | { error: string }

const WRITES = 4 // the first and three more

// The reason a write failed, as the one line the person reads.
const oneLine = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error)
  return text.split('\n')[0]!.trim() || 'the reason is not known'
}

/**
 * The gate writes this file too and neither side can lock it. So: read it again,
 * change only our part, write, read back, and apply the change once more when it
 * is not in there. Changes of this window run one after the other.
 */
export function createWriter(backend: Backend) {
  let queue: Promise<unknown> = Promise.resolve()

  const apply = async (plan: Plan): Promise<Outcome> => {
    try {
      for (let writes = 0; ; writes++) {
        const before = await backend.readConfig()
        const base = toConfig(before)
        if (!base) return isNewerConfig(before) ? 'newer' : 'broken'
        const next = plan(base)
        if (!next) return 'refused'
        if (JSON.stringify(next) === JSON.stringify(base)) return 'saved'
        if (writes === WRITES) return 'conflict'
        try {
          await backend.writeConfig(before, `${JSON.stringify(next, null, 2)}\n`)
        } catch (error) {
          if (!(error instanceof Conflict)) throw error
        }
      }
    } catch (error) {
      return { error: oneLine(error) }
    }
  }

  return (plan: Plan): Promise<Outcome> => {
    const result = queue.then(() => apply(plan))
    queue = result
    return result
  }
}

/** How the shell words a 503, with what the server said after it. */
const UNAVAILABLE = /the server answered 503[^:]*: ([\s\S]*)$/

/** What the server lists, asked the way the gate asks; 'busy' while it loads a model, null when it does not respond. */
export async function askServer(backend: Backend, config: Config): Promise<Offered[] | 'busy' | null> {
  const { kind } = config.server
  if (kind === 'none') return null
  const answers: unknown[] = []
  let busy = false
  const engine = {
    http: {
      fetch: async (url: string, { timeoutMs }: { timeoutMs: number }) => {
        let body: unknown
        try {
          body = await backend.getJson(url, timeoutMs)
        } catch (error) {
          const text = UNAVAILABLE.exec(String(error))?.[1]
          if (text === undefined) throw error
          busy ||= isBusy(503, text)
          return { status: 503, text }
        }
        answers.push(body)
        return { status: 200, text: JSON.stringify(body) }
      },
    },
  }
  const offered = await listOffered(engine, config)
  if (busy) return 'busy'
  if (offered === null) return null
  return answers.flatMap((body) => mergeListing(kind, body))
}

/** The keys of config.localModels that can be asked for. */
export function offeredKeys(config: Config, listed: Offered[] | 'busy' | null, externalUsable = externalOn(config)): string[] {
  return Object.entries(config.localModels)
    .filter(([, model]) =>
      model.external === true
        ? externalUsable
        : listed === 'busy' || (listed !== null && (model.loadsOnDemand || isOffered(model, listed))),
    )
    .map(([key]) => key)
}

/** The address the way the gate sends it, for the shell's question for the list. */
export const externalListUrl = (config: Config): string | null => {
  const url = config.external?.url ?? ''
  if (!externalOn(config)) return null
  return `${externalBase(url)}/v1/models`
}
