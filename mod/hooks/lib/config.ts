// Shared by the gate and the settings window: no imports from 'claude-code' here.
import type { Config, Effort, Family, LocalModel, ProfileName, Row } from './types'

export const FAMILIES: readonly Family[] = ['haiku', 'sonnet', 'opus', 'fable'] // lowest to highest
export const EFFORTS: readonly Effort[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max']

export type AllTarget = { model: string } | 'claude' | ProfileName

type Check = (value: unknown) => boolean

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString: Check = value => typeof value === 'string'
const isBoolean: Check = value => typeof value === 'boolean'
const oneOf = (...allowed: unknown[]): Check => value => allowed.includes(value)
const orNull = (check: Check): Check => value => value === null || check(value)
const listOf = (check: Check): Check => value => Array.isArray(value) && value.every(check)
const mapOf = (check: Check): Check => value => isObject(value) && Object.values(value).every(check)

// Exactly these keys, each passing its check; the optional ones may be absent.
const shape = (checks: Record<string, Check>, optional: Record<string, Check> = {}): Check => value =>
  isObject(value) &&
  Object.keys(value).every(key => Object.hasOwn(checks, key) || Object.hasOwn(optional, key)) &&
  Object.entries(checks).every(([key, check]) => Object.hasOwn(value, key) && check(value[key])) &&
  Object.entries(optional).every(([key, check]) => !Object.hasOwn(value, key) || check(value[key]))

const row = shape({ effort: oneOf(...EFFORTS), local: orNull(isString), lastLocal: orNull(isString) }, { external: orNull(isString) })
const profile = shape({
  onlyLowerModels: isBoolean,
  blockForks: isBoolean,
  rows: shape({ haiku: row, sonnet: row, opus: row, fable: row }),
})
const localModel = shape({
  id: isString,
  title: isString,
  context: value => Number.isInteger(value) && (value as number) >= 0,
  loadsOnDemand: isBoolean,
  nicknames: listOf(isString),
  runCommand: orNull(isString),
}, { external: isBoolean, onlyIn: listOf(isString) })
const external = shape({ url: isString, keyFile: orNull(isString) })
const config = shape({
  version: oneOf(1),
  profile: oneOf('normal', 'save'),
  profiles: shape({ normal: profile, save: profile }),
  allAgentsAt: orNull(value => typeof value === 'number'),
  server: shape({ kind: oneOf('none', 'splash', 'llamacpp'), url: isString }),
  localModels: value =>
    mapOf(localModel)(value) && !['claude', 'save', 'normal'].some(key => Object.hasOwn(value as object, key)),
  extraPhrases: shape({ on: mapOf(isString), off: listOf(isString) }),
}, { keepOnClaude: listOf(isString), wrapperAgents: listOf(isString), external })

/** null when the text is broken or does not follow shared/config.schema.json. */
export function parseConfig(text: string): Config | null {
  try {
    const value: unknown = JSON.parse(text)
    return config(value) ? (value as Config) : null
  } catch {
    return null
  }
}

function withRow(c: Config, p: ProfileName, f: Family, change: Partial<Row>): Config {
  const rows = c.profiles[p].rows
  return {
    ...c,
    profiles: { ...c.profiles, [p]: { ...c.profiles[p], rows: { ...rows, [f]: { ...rows[f], ...change } } } },
  }
}

export function pickEffort(c: Config, f: Family, e: Effort): Config {
  return withRow(c, c.profile, f, { effort: e, local: null, external: null })
}

export function pickLocal(c: Config, f: Family, model: string): Config {
  return withRow(c, c.profile, f, { local: model, lastLocal: model, external: null })
}

// An external model is kept one step further: the local choice and the Claude effort stay.
export function pickExternal(c: Config, f: Family, model: string): Config {
  return withRow(c, c.profile, f, { external: model })
}

// `offered` holds keys of localModels.
export function pickProfile(c: Config, p: ProfileName, offered: string[]): { config: Config; missing: Family[] } {
  if (p === 'normal') return { config: { ...c, profile: p }, missing: [] }
  let next: Config = { ...c, profile: p }
  const missing: Family[] = []
  for (const family of ['sonnet', 'haiku'] as const) {
    const row = c.profiles[p].rows[family]
    const kept = row.external !== undefined && row.external !== null ? c.localModels[row.external] : undefined
    if (kept !== undefined && (kept.loadsOnDemand || offered.includes(row.external!))) {
      continue // a row with an external model counts as filled and keeps it
    }
    const last = row.lastLocal
    const model = last !== null && Object.hasOwn(c.localModels, last) ? c.localModels[last] : undefined
    if (last !== null && model !== undefined && (model.loadsOnDemand || offered.includes(last))) {
      next = withRow(next, p, family, { local: last })
    } else {
      missing.push(family)
    }
  }
  return missing.length === 0 ? { config: next, missing } : { config: c, missing }
}

export function applyAll(c: Config, target: AllTarget, offered: string[], now: number): { config: Config; missing: Family[] } {
  if (target === 'normal' || target === 'save') {
    const picked = pickProfile(c, target, offered)
    return picked.missing.length === 0 ? { config: { ...picked.config, allAgentsAt: now }, missing: [] } : picked
  }
  // Like a click on every row: the model has to be known, not offered at this moment.
  if (target !== 'claude' && !Object.hasOwn(c.localModels, target.model)) {
    return { config: c, missing: [...FAMILIES] }
  }
  let next: Config = { ...c, allAgentsAt: now }
  for (const family of FAMILIES) {
    if (target === 'claude') next = withRow(next, next.profile, family, { local: null, external: null })
    else if (c.localModels[target.model]!.external === true) next = pickExternal(next, family, target.model)
    else next = pickLocal(next, family, target.model)
  }
  return { config: next, missing: [] }
}

// The external provider's address as Claude Code gets it: a trailing slash or
// /v1 would double the path, and only https is safe off this machine.
export function externalAddressOk(url: string): boolean {
  const base = url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')
  if (base === '') return false
  try {
    const parsed = new URL(base)
    if (parsed.protocol === 'https:') return true
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

// External is set up: an address is there. An address that is not allowed or a
// key file that is missing blocks the run with externalNotReady; only an empty
// address greys the choice, like provider None for a local model.
export function externalOn(c: Config): boolean {
  return (c.external?.url ?? '').trim() !== ''
}

export function modelExternal(c: Config, key: string): boolean {
  return Object.hasOwn(c.localModels, key) && c.localModels[key]!.external === true
}

// Whether a model can be routed now depends on its own provider.
export function modelRoutable(c: Config, key: string): boolean {
  return modelExternal(c, key) ? externalOn(c) : c.server.kind !== 'none'
}

export function anyProvider(c: Config): boolean {
  return c.server.kind !== 'none' || externalOn(c)
}

// Where a model may run. `folders` are real paths: the session's now and its
// start folder. In any doubt the model is not allowed.
export type Here = { folders: string[]; home: string; windows: boolean; doubt?: boolean }

const normSlashes = (path: string, windows: boolean) => {
  let out = path.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  if (windows) out = out.toLowerCase()
  return out.replace(/\/+$/, '')
}

const expandHome = (path: string, home: string) =>
  path === '~' ? home : path.startsWith('~/') ? `${home}${path.slice(1)}` : path

export function mayRunHere(model: LocalModel, here: Here | null): boolean {
  const only = model.onlyIn
  if (only === undefined) return true
  if (here === null || here.doubt === true || here.folders.length === 0 || here.home === '') return false
  const allowed = only.map(folder => normSlashes(expandHome(folder, here.home), here.windows)).filter(folder => folder !== '')
  if (allowed.length === 0) return false // an empty list means nowhere
  return here.folders.every(folder => {
    const one = normSlashes(folder, here.windows)
    return allowed.some(base => one === base || one.startsWith(`${base}/`))
  })
}
