// Shared by the gate and the settings window: no imports from 'claude-code' here.
import type { Config, Effort, Family, ProfileName, Row } from './types'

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

const row = shape({ effort: oneOf(...EFFORTS), local: orNull(isString), lastLocal: orNull(isString) })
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
})
const config = shape({
  version: oneOf(1),
  profile: oneOf('normal', 'save'),
  profiles: shape({ normal: profile, save: profile }),
  allAgentsAt: orNull(value => typeof value === 'number'),
  server: shape({ kind: oneOf('none', 'splash', 'llamacpp'), url: isString }),
  localModels: value =>
    mapOf(localModel)(value) && !['claude', 'save', 'normal'].some(key => Object.hasOwn(value as object, key)),
  extraPhrases: shape({ on: mapOf(isString), off: listOf(isString) }),
}, { keepOnClaude: listOf(isString), wrapperAgents: listOf(isString) })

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
  return withRow(c, c.profile, f, { effort: e, local: null })
}

export function pickLocal(c: Config, f: Family, model: string): Config {
  return withRow(c, c.profile, f, { local: model, lastLocal: model })
}

// `offered` holds keys of localModels.
export function pickProfile(c: Config, p: ProfileName, offered: string[]): { config: Config; missing: Family[] } {
  if (p === 'normal') return { config: { ...c, profile: p }, missing: [] }
  let next: Config = { ...c, profile: p }
  const missing: Family[] = []
  for (const family of ['sonnet', 'haiku'] as const) {
    const last = c.profiles[p].rows[family].lastLocal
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
    next = target === 'claude' ? withRow(next, next.profile, family, { local: null }) : pickLocal(next, family, target.model)
  }
  return { config: next, missing: [] }
}
