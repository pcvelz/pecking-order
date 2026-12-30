// Shared by the gate and the settings window: no imports from 'claude-code' here.
import type { CallerRow, Config, Effort, Family, LocalModel, ProfileName, Row } from './types'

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

const row = shape({ effort: oneOf(...EFFORTS), local: orNull(isString), lastLocal: orNull(isString) }, {
  external: orNull(isString),
  blocked: listOf(isString),
})
const profile = shape({
  onlyLowerModels: isBoolean,
  blockForks: isBoolean,
  rows: shape({ haiku: row, sonnet: row, opus: row, fable: row }),
}, { claudeWhenOffline: isBoolean })
const localModel = shape({
  id: isString,
  title: isString,
  context: value => Number.isInteger(value) && (value as number) >= 0,
  loadsOnDemand: isBoolean,
  nicknames: listOf(isString),
  runCommand: orNull(isString),
}, { external: isBoolean, onlyIn: listOf(isString) })
const external = shape({ url: isString, keyFile: orNull(isString) })
const callerRow = shape({ claude: listOf(oneOf(...FAMILIES)) }, { models: listOf(isString) })
const config = shape({
  version: oneOf(1),
  profile: oneOf('normal', 'save'),
  profiles: shape({ normal: profile, save: profile }),
  allAgentsAt: orNull(value => typeof value === 'number'),
  server: shape({ kind: oneOf('none', 'splash', 'llamacpp'), url: isString }),
  localModels: value =>
    mapOf(localModel)(value) && !['claude', 'save', 'normal'].some(key => Object.hasOwn(value as object, key)),
  extraPhrases: shape({ on: mapOf(isString), off: listOf(isString) }),
}, { keepOnClaude: listOf(isString), wrapperAgents: listOf(isString), external, callers: mapOf(callerRow) })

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

// Without its entry the key is gone: an empty list means no red box.
const withoutBlocked = (row: Row, key: string): string[] | undefined => {
  const left = (row.blocked ?? []).filter((one) => one !== key)
  return left.length > 0 ? left : undefined
}

export function pickLocal(c: Config, f: Family, model: string): Config {
  return withRow(c, c.profile, f, { local: model, lastLocal: model, external: null, blocked: withoutBlocked(c.profiles[c.profile].rows[f], model) })
}

// An external model is kept one step further: the local choice and the Claude effort stay.
export function pickExternal(c: Config, f: Family, model: string): Config {
  return withRow(c, c.profile, f, { external: model, blocked: withoutBlocked(c.profiles[c.profile].rows[f], model) })
}

// Whether the row's external choice applies now: set, known, external, and its provider on.
const externalApplies = (c: Config, row: Row): boolean =>
  row.external !== undefined &&
  row.external !== null &&
  Object.hasOwn(c.localModels, row.external) &&
  c.localModels[row.external]!.external === true &&
  externalOn(c)

export type BoxTo = 'ticked' | 'blocked' | 'empty'

// The click round of a local or external box: empty to ticked, ticked to a red box that
// blocks the model for this row, red to empty. A greyed local box is ticked.
export function nextBox(c: Config, f: Family, model: string): BoxTo {
  const row = c.profiles[c.profile].rows[f]
  if ((row.blocked ?? []).includes(model)) return 'empty'
  const active = modelExternal(c, model)
    ? row.external === model && externalApplies(c, row)
    : row.local === model && !externalApplies(c, row)
  return active ? 'blocked' : 'ticked'
}

// Where a click ends, and not one step further: a change is applied again to see whether it was
// saved. Blocking steps back like an untick: the external choice first, then the local one.
// lastLocal stays.
export function setBox(c: Config, f: Family, model: string, to: BoxTo): Config {
  const row = c.profiles[c.profile].rows[f]
  if (to === 'ticked') return modelExternal(c, model) ? pickExternal(c, f, model) : pickLocal(c, f, model)
  if (to === 'empty') return withRow(c, c.profile, f, { blocked: withoutBlocked(row, model) })
  return withRow(c, c.profile, f, {
    ...(row.external === model ? { external: null } : {}),
    ...(row.local === model ? { local: null } : {}),
    blocked: [...(row.blocked ?? []).filter((one) => one !== model), model],
  })
}

// `offered` holds keys of localModels.
export function pickProfile(c: Config, p: ProfileName, offered: string[]): { config: Config; missing: Family[] } {
  if (p === 'normal') return { config: { ...c, profile: p }, missing: [] }
  let next: Config = { ...c, profile: p }
  const missing: Family[] = []
  for (const family of ['sonnet', 'haiku'] as const) {
    const row = c.profiles[p].rows[family]
    const blocked = row.blocked ?? []
    const kept = row.external !== undefined && row.external !== null ? c.localModels[row.external] : undefined
    // a red box is the person's own stop: the row stays on Claude and is not asked for
    if (kept !== undefined && blocked.includes(row.external!)) continue
    if (kept !== undefined && (kept.loadsOnDemand || offered.includes(row.external!))) {
      continue // a row with an external model counts as filled and keeps it
    }
    const last = row.lastLocal
    const model = last !== null && Object.hasOwn(c.localModels, last) ? c.localModels[last] : undefined
    if (last !== null && model !== undefined && blocked.includes(last)) continue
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

// --- Non-Claude caller permissions (rows below the separator in the menu) ---

export type ResolvedCallerRow = { claude: Family[]; models: string[] }

// Default targets for a caller: every model of its own kind (local -> all local, external -> all external).
export function defaultCallerModels(c: Config, key: string): string[] {
  const model = c.localModels[key]
  if (!model) return []
  const external = model.external === true
  return Object.entries(c.localModels)
    .filter(([, m]) => (m.external === true) === external)
    .map(([k]) => k)
}

// Effective row for a non-Claude caller key. Defaults: no Claude families, own-kind models only.
export function callerRowFor(c: Config, key: string): ResolvedCallerRow {
  const stored = c.callers?.[key]
  return {
    claude: stored ? stored.claude.filter((f, i, list) => list.indexOf(f) === i) : [],
    models:
      stored?.models !== undefined
        ? stored.models.filter((m, i, list) => Object.hasOwn(c.localModels, m) && list.indexOf(m) === i)
        : defaultCallerModels(c, key),
  }
}

function withCaller(c: Config, key: string, change: Partial<CallerRow>): Config {
  const current = c.callers?.[key]
  const next: CallerRow = { claude: current?.claude ?? [], ...change }
  return { ...c, callers: { ...(c.callers ?? {}), [key]: next } }
}

export function setCallerClaude(c: Config, key: string, family: Family, allowed: boolean): Config {
  const resolved = callerRowFor(c, key)
  const claude = allowed
    ? FAMILIES.filter((f) => f === family || resolved.claude.includes(f))
    : resolved.claude.filter((f) => f !== family)
  const storedModels = c.callers?.[key]?.models
  return withCaller(c, key, { claude, ...(storedModels !== undefined ? { models: storedModels } : {}) })
}

export function setCallerModel(c: Config, key: string, target: string, allowed: boolean): Config {
  const models = c.callers?.[key]?.models ?? defaultCallerModels(c, key)
  const next = allowed ? [...models.filter((m) => m !== target), target] : models.filter((m) => m !== target)
  return withCaller(c, key, { models: next })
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
