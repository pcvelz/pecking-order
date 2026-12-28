// The server's model list. Shared by the gate and the settings window: no imports from 'claude-code' here.
import type { CallerRow, Config, LocalModel } from './types'

export type Offered = { id: string; names: string[]; context: number | null }

type Entry = {
  id?: unknown
  root?: unknown
  aliases?: unknown
  max_model_len?: unknown
  context_length?: unknown
  meta?: { n_ctx?: unknown } | null
  status?: { value?: unknown; failed?: unknown } | null
}

// llama.cpp router states in which the model cannot be asked for.
const UNUSABLE = ['downloading', 'incomplete']
export const RESERVED = ['claude', 'save', 'normal']

/** True for a name the typed phrases use themselves, in any case and with spaces around it. */
export const isReserved = (name: string) => RESERVED.includes(name.trim().toLowerCase())

const isFilePath = (id: string) => /^(\.{0,2}[\\/]|[a-z]:[\\/])|\.gguf$/i.test(id)
const baseName = (path: string) => path.split(/[\\/]/).pop() || path

// Names sharing a `root` are one model.
export function mergeListing(kind: 'splash' | 'llamacpp', body: unknown): Offered[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []

  const groups = new Map<string, { names: Set<string>; context: number | null }>()
  for (const entry of data as (Entry | null)[]) {
    if (!entry || typeof entry.id !== 'string' || !entry.id) continue
    const status = kind === 'llamacpp' ? entry.status : null
    if (status?.failed === true || UNUSABLE.includes(String(status?.value))) continue

    const key = typeof entry.root === 'string' && entry.root ? entry.root : entry.id
    const group = groups.get(key) ?? { names: new Set<string>(), context: null }
    groups.set(key, group)
    group.names.add(key).add(entry.id)
    if (Array.isArray(entry.aliases)) {
      for (const alias of entry.aliases) if (typeof alias === 'string' && alias) group.names.add(alias)
    }
    const sizes = kind === 'splash' ? [entry.max_model_len, entry.context_length] : [entry.context_length, entry.meta?.n_ctx]
    group.context ??= sizes.find((size): size is number => typeof size === 'number' && size > 0) ?? null
  }

  return [...groups].map(([key, { names, context }]) => {
    // The id is sent to the server: the file name only where the server knows it,
    // or for a file path (llama.cpp with one model ignores the name it is sent).
    const file = baseName(key)
    const id = names.has(file) || isFilePath(key) ? file : key
    return { id, names: [...names], context }
  })
}

// The external provider's list is the common format: one id and a context
// length per model, nothing to merge or skip. It is never trusted for more
// than suggestions: the run is what counts.
export function mergeExternalListing(body: unknown): Offered[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  return (data as (Entry | null)[])
    .filter((entry): entry is Entry => Boolean(entry) && typeof entry?.id === 'string' && entry.id !== '')
    .map((entry) => ({
      id: entry.id as string,
      names: [entry.id as string],
      context: typeof entry.context_length === 'number' && entry.context_length > 0 ? entry.context_length : null,
    }))
}

export function isOffered(model: LocalModel, offered: Offered[]): boolean {
  return offered.some((one) => one.id === model.id || one.names.includes(model.id))
}

// As the session switch compares names.
const plain = (name: string) => name.toLowerCase().replace(/[\s._-]/g, '')

export function shortName(id: string, taken: string[]): string {
  const words = baseName(id)
    .replace(/\.gguf$/i, '')
    .replace(/:.*$/, '')
    .split(/[\s_-]+/)
    .filter(Boolean)
  while (words.length > 0 && RESERVED.includes(words[0]!.toLowerCase())) words.shift()

  let name = words[0] ?? 'local'
  if (!/\d/.test(name)) name += words.slice(1).find((word) => /^v?\d+(\.\d+)*$/i.test(word)) ?? ''

  const used = new Set(taken.map(plain))
  let candidate = name
  for (let n = 2; used.has(plain(candidate)); n++) candidate = `${name}-${n}`
  return candidate
}

// Adds the models not in the config yet and takes over a context size the server
// now reports; never removes one.
export function remember(c: Config, offered: Offered[]): Config {
  const localModels = { ...c.localModels }
  for (const one of offered) {
    const known = Object.entries(localModels).filter(([, model]) => isOffered(model, [one]))
    if (known.length > 0) {
      const context = one.context ?? 0
      if (context > 0) for (const [key, model] of known) localModels[key] = { ...model, context }
      continue
    }
    const taken = [
      ...Object.keys(localModels),
      ...Object.values(localModels).flatMap((model) => [model.title, ...model.nicknames]),
    ]
    const title = shortName(one.id, taken)
    localModels[title.toLowerCase()] = {
      id: one.id,
      title,
      context: one.context ?? 0,
      loadsOnDemand: false,
      nicknames: [],
      runCommand: null,
    }
  }
  return { ...c, localModels }
}

// One model typed or picked from the external provider's suggestions. The id
// is sent as it stands; the provider is asked nothing before a run.
export function addExternalModel(c: Config, id: string, context: number): Config {
  const taken = [
    ...Object.keys(c.localModels),
    ...Object.values(c.localModels).flatMap((model) => [model.title, ...model.nicknames]),
  ]
  const title = shortName(id, taken)
  let key = title.toLowerCase()
  for (let n = 2; Object.hasOwn(c.localModels, key); n++) key = `${title.toLowerCase()}-${n}`
  return {
    ...c,
    localModels: {
      ...c.localModels,
      [key]: { id, title, context, loadsOnDemand: true, nicknames: [], runCommand: null, external: true },
    },
  }
}

// A removed model lets every row that held it fall back: the greyed box, or Claude.
export function removeModel(c: Config, key: string): Config {
  const localModels = { ...c.localModels }
  delete localModels[key]
  const profiles = structuredClone(c.profiles)
  for (const profile of Object.values(profiles)) {
    for (const row of Object.values(profile.rows)) {
      if (row.local === key) row.local = null
      if (row.lastLocal === key) row.lastLocal = null
      if (row.external === key) row.external = null
      const blocked = (row.blocked ?? []).filter((one) => one !== key)
      if (blocked.length > 0) row.blocked = blocked
      else delete row.blocked
    }
  }
  // The caller rows hold it too: its own row goes, the key leaves every models
  // list. With no caller rows left the whole map goes, so the file stays clean.
  let callers: Config['callers'] = undefined
  if (c.callers !== undefined) {
    const kept: Record<string, CallerRow> = {}
    for (const [caller, row] of Object.entries(c.callers)) {
      if (caller === key) continue
      kept[caller] = row.models === undefined ? row : { ...row, models: row.models.filter((one) => one !== key) }
    }
    if (Object.keys(kept).length > 0) callers = kept
  }
  const next: Config = { ...c, localModels, profiles }
  if (callers !== undefined) next.callers = callers
  else delete next.callers
  return next
}
