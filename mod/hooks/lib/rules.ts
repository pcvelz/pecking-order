import { FAMILY_LABEL } from '../generated/contracts'
import type { Config, Effort, Family, MessageKey } from './types'
import { EFFORTS, FAMILIES, anyProvider, callerRowFor, externalOn, mayRunHere, modelRoutable, type Here } from './config'

export type SessionSwitch = { target: string; at: number; lift?: boolean } | null // target: a localModels key, or 'claude'
// efforts: the level typed right behind a model's name, for that model only. Absent in a
// record an older version left.
export type Typed = { fork: boolean; families: Family[]; efforts?: Partial<Record<Family, Effort>> }
export type Call = {
  via: 'agent' | 'spawn'
  isMain: boolean
  caller: Family | null
  callerIsLocal: boolean
  // Which localModels key the local caller runs as; null/undefined when it
  // could not be matched (then the localSession exemption holds).
  callerKey?: string | null
  // The model the call asks for, as it stands: a bare family name, a model id
  // or key, or null when the call names none. Distinguishes "a subagent on the
  // caller's own model" from "an explicit Claude model".
  target?: string | null
  family: Family | null
  effort: Effort | null
  // The effort of the session's main agent, also when a subagent makes the call;
  // null/undefined when it is not known.
  mainEffort?: Effort | null
  type: string | null
  name: string | null
}
export type Decision =
  | { verdict: 'allow'; rule: string }
  | { verdict: 'block'; message: MessageKey; vars: Record<string, string> }
  | { verdict: 'local'; via: 'switch' | 'row'; model: string; skipped?: { model: string; why: 'folder' | 'blocked' } }

export function familyOf(model: string | null | undefined): Family | null {
  const name = (model ?? '').toLowerCase()
  return FAMILIES.find(family => name.includes(family)) ?? null
}

// A level as it is named; a number counts as the highest.
export function effortOf(value: unknown): Effort | null {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) return 'max'
  const level = typeof value === 'string' ? (value.toLowerCase() as Effort) : undefined
  return level !== undefined && level !== 'none' && EFFORTS.includes(level) ? level : null
}

// Local only when both say so: a paid session behind a company gateway
// points at the company's own host and must not slip through here. A session
// one of our own runs started says so with PECKING_ORDER_RUN in its env.
export function isLocalSession(model: string, baseUrl: string | undefined): boolean {
  if (familyOf(model) !== null || !baseUrl) return false
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return host !== '' && host !== 'anthropic.com' && !host.endsWith('.anthropic.com')
  } catch {
    return false
  }
}

// One of our own runs: it marked itself, so a Claude-named model at a
// foreign host (an external provider) is not limited and not routed again.
export function isOurRun($: { env: { get(name: string): Promise<string | undefined> } }): Promise<boolean> {
  return $.env.get('PECKING_ORDER_RUN').then((value) => value === '1')
}

// A run names the localModels key it runs as; older runs are recognised by
// their model. Read by the gate (judge, old commands) and set by local-run.ts.
export const CALLER_KEY_ENV = 'PECKING_ORDER_CALLER_KEY'

// Which localModels key a local session runs as. The run's own mark wins; a
// run started before it existed is matched by the model it reports (its own
// model id is in ANTHROPIC_DEFAULT_HAIKU_MODEL there) or by its caller or
// session model, against keys, ids and nicknames. null: not one of them.
export async function callerKeyOf(
  $: { env: { get(name: string): Promise<string | undefined> } },
  config: Config,
  ...models: (string | undefined)[]
): Promise<string | null> {
  const marked = await $.env.get('PECKING_ORDER_CALLER_KEY')
  if (marked !== undefined && Object.hasOwn(config.localModels, marked)) return marked
  const own = await $.env.get('ANTHROPIC_DEFAULT_HAIKU_MODEL')
  for (const name of [own, ...models]) {
    if (!name) continue
    for (const [key, model] of Object.entries(config.localModels)) {
      if (name === key || name === model.id || model.nicknames.includes(name)) return key
    }
  }
  return null
}

// The localModels key a name stands for: the key itself, a model id or a nickname.
function modelKeyFor(config: Config, name: string): string | null {
  for (const [key, model] of Object.entries(config.localModels)) {
    if (name === key || name === model.id || model.nicknames.includes(name)) return key
  }
  return null
}

// The switch counts unless an "all agents on" phrase came after it, or the
// target's provider is not there. A typed switch also lifts a folder rule:
// it is the person deciding, for this session.
export function activeSwitch(sw: SessionSwitch, config: Config): string | null {
  if (sw === null) return null
  if (config.allAgentsAt !== null && sw.at < config.allAgentsAt) return null
  const target = sw.target
  if (target === 'claude') return anyProvider(config) ? target : null
  return modelRoutable(config, target) ? target : null
}

const rank = (family: Family) => FAMILIES.indexOf(family)
const block = (message: MessageKey, vars: Record<string, string> = {}): Decision => ({ verdict: 'block', message, vars })
const allow = (rule: string): Decision => ({ verdict: 'allow', rule })

// Where a call of this family is routed: the session switch first, then the row
// (external, local, Claude). A model that is red on the row is skipped in every
// way it could be reached; `skipped` says which choice the row passed over, and
// why. null: no local or external model applies, the Claude rules decide.
export function pickRoute(
  config: Config,
  family: Family,
  target: string | null, // the active session switch, if there is one
  sw: SessionSwitch,
  named: boolean,
  kept: boolean,
  here: Here | null,
): { via: 'switch' | 'row'; model: string; skipped?: { model: string; why: 'folder' | 'blocked' } } | null {
  const row = config.profiles[config.profile].rows[family]
  const blocked = row.blocked ?? []

  // 3. The session switch. The person's own typing lifts the folder rule; a
  //    switch from a claude -p run (an agent can start one) does not.
  if (!kept && target !== null && target !== 'claude' && !named && !blocked.includes(target)) {
    const lift = sw?.lift !== false
    if (lift || mayRunHere(config.localModels[target]!, here)) {
      return { via: 'switch', model: target }
    }
  }

  // 4. The row. A choice that is switched off, red, or not allowed in this folder
  //    is greyed, not fallen back on after a failure: it was the person's own rule.
  if (kept || named || target === 'claude') return null
  const extKey =
    row.external !== undefined && row.external !== null && Object.hasOwn(config.localModels, row.external)
      ? row.external
      : null
  const ext = extKey !== null ? config.localModels[extKey]! : null
  const extRed = extKey !== null && blocked.includes(extKey)
  const extApplies = ext !== null && ext.external === true && externalOn(config) && !extRed
  if (extApplies && mayRunHere(ext, here)) {
    return { via: 'row', model: extKey! }
  }
  if (row.local !== null && modelRoutable(config, row.local) && !blocked.includes(row.local)) {
    const local = Object.hasOwn(config.localModels, row.local) ? config.localModels[row.local]! : null
    if (local === null || mayRunHere(local, here)) {
      // The folder rule kept the external model out: the greyed box says why in
      // the activity; a red one says it is blocked.
      const skipped =
        extApplies && local !== null && !mayRunHere(ext!, here)
          ? { model: extKey!, why: 'folder' as const }
          : extRed && ext !== null && ext.external === true && externalOn(config) && mayRunHere(ext, here)
            ? { model: extKey!, why: 'blocked' as const }
            : undefined
      return { via: 'row', model: row.local, ...(skipped !== undefined ? { skipped } : {}) }
    }
  }
  return null
}

// Every row on Claude: what holds for a call that falls back while the local
// server is down. With no session switch beside it, nothing routes any more.
export function claudeOnly(config: Config): Config {
  const profile = config.profiles[config.profile]
  const rows = { ...profile.rows }
  for (const family of FAMILIES) rows[family] = { ...rows[family], local: null, external: null }
  return { ...config, profiles: { ...config.profiles, [config.profile]: { ...profile, rows } } }
}

// The model that picks up this family's subagents now, or null for Claude:
// what the message of a stopped old run names as the way on.
export function nextRoute(config: Config, family: Family, sw: SessionSwitch, here: Here | null): string | null {
  return pickRoute(config, family, activeSwitch(sw, config), sw, false, false, here)?.model ?? null
}

// The rules in the order of the design: the first that matches decides.
// `here` is where the session runs: the folder rule is checked against it.
export function decide(call: Call, config: Config, sw: SessionSwitch, typed: Typed, here: Here | null = null, unblock = false): Decision {
  // 0. The person typed a stop-blocking phrase in this session: nothing is refused here.
  if (unblock) return allow('unblockSession')

  // 1. The session itself runs a local model. A caller that is one of the
  //    configured models is judged against its caller row; one that cannot be
  //    matched keeps the exemption, whatever it runs.
  if (call.callerIsLocal) {
    const key = call.callerKey
    if (key === undefined || key === null || !Object.hasOwn(config.localModels, key)) return allow('localSession')
    return decideAsCaller(call, config, key, here, typed)
  }

  const profile = config.profiles[config.profile]

  // 2. Forks.
  if (call.type === 'fork') {
    if (!profile.blockForks || typed.fork) return allow('fork')
    // The caller picks this name itself, so the menu lists every fork that passes by it.
    return call.isMain && (call.name ?? '').startsWith('proactive-') ? allow('proactiveFork') : block('fork')
  }

  // A family that cannot be told is the caller's; with both unknown, the strictest row.
  const family = call.family ?? call.caller ?? 'fable'
  const named = typed.families.includes(family)
  const target = activeSwitch(sw, config)

  // A wrapper's Haiku only starts another program, which does the work: a Haiku session
  // may start it, and a typed effort is meant for that program. Haiku's own limits hold.
  const listed = (types: string[] | undefined) => call.type !== null && (types ?? []).includes(call.type)
  const wrapper = family === 'haiku' && listed(config.wrapperAgents)

  // Agent types that stay on Claude skip the switch and the row.
  const kept = wrapper || listed(config.keepOnClaude)

  // 3 and 4. The session switch, then the row; a red box on the row is skipped.
  //    A model the person named in the message runs on Claude for that message,
  //    within the effort of its greyed box.
  const routed = pickRoute(config, family, target, sw, named, kept, here)
  if (routed !== null) {
    return { verdict: 'local', via: routed.via, model: routed.model, ...(routed.skipped !== undefined ? { skipped: routed.skipped } : {}) }
  }
  const row = profile.rows[family]

  // 5. Lower models only. Nothing is known to be lower than an unknown caller.
  if (profile.onlyLowerModels && !named && !(wrapper && call.isMain)) {
    if (call.caller === null) return block('gateFailed')
    if (rank(family) >= rank(call.caller)) {
      return block('notLower', { caller: FAMILY_LABEL[call.caller], family: FAMILY_LABEL[family] })
    }
  }

  // 6. Effort "none": naming the family allows it. The row has no maximum to go by, so the
  //    call must run at the effort of the session's main agent; up to low when that is unknown.
  let max = row.effort
  let own: Effort | null = null
  if (max === 'none') {
    if (!named) return block('effortNone', { family: FAMILY_LABEL[family] })
    max = 'low'
    own = wrapper ? null : (call.mainEffort ?? null)
  }

  // Agents that do not come from the Agent tool are judged on model only.
  if (call.via === 'spawn') return allow('model')

  // 7. A model typed with a level ("opus medium"): that model, at exactly that level, also
  //    above the row's maximum. The name alone keeps the row's maximum.
  const forced = wrapper ? null : (typed.efforts?.[family] ?? null)
  if (call.effort === null) return allow('effortUnknown')
  if (forced !== null) {
    return call.effort === forced ? allow('typedEffort') : block('typedEffort', { max: forced, asked: call.effort })
  }
  // A typed level goes first: only the name alone brings in the main agent's effort.
  if (own !== null) {
    return call.effort === own
      ? allow('sessionEffort')
      : block('sessionEffort', { family: FAMILY_LABEL[family], max: own, asked: call.effort })
  }

  // 8. The row's maximum.
  if (EFFORTS.indexOf(call.effort) > EFFORTS.indexOf(max)) {
    return block('effortTooHigh', { family: FAMILY_LABEL[family], max, asked: call.effort })
  }
  return allow('ok')
}

// Rule 1 for a caller that is one of the configured models: what may it reach?
// A local run maps every ANTHROPIC_DEFAULT_*_MODEL to its own model id, so a
// bare family name (or no name at all) is the caller's own model — self work,
// governed by the models list. An explicit model id or key names its target;
// an explicit Claude model id is a real Claude call, governed by the claude
// list. Everything else is refused: it is neither known nor own-kind.
function decideAsCaller(call: Call, config: Config, key: string, here: Here | null, typed: Typed): Decision {
  // Block forks holds here too: a fork on the caller's own model is not exempt.
  const profile = config.profiles[config.profile]
  if (call.type === 'fork' && profile.blockForks && !typed.fork) {
    if (call.isMain && (call.name ?? '').startsWith('proactive-')) return allow('proactiveFork')
    return block('fork')
  }
  const row = callerRowFor(config, key)
  const title = config.localModels[key]!.title
  const targetTitle = (modelKey: string) => (Object.hasOwn(config.localModels, modelKey) ? config.localModels[modelKey]!.title : modelKey)
  const asked = (call.target ?? '').trim()

  // An explicit target that is one of the configured models.
  const named = asked === '' ? null : modelKeyFor(config, asked)
  if (named !== null) {
    if (!row.models.includes(named)) return block('callerModel', { caller: title, model: targetTitle(named) })
    // The caller's own model is running here already; another model must be
    // allowed in this folder.
    if (named !== key && !mayRunHere(config.localModels[named]!, here)) return block('callerFolder', { model: targetTitle(named) })
    return allow(named === key ? 'callerSelf' : 'callerModel')
  }

  // A bare family name resolves through ANTHROPIC_DEFAULT_*_MODEL to the run's
  // own model id; no name at all leaves the subagent on the caller's model.
  // Both are the caller itself.
  if (asked === '' || FAMILIES.includes(asked.toLowerCase() as Family)) {
    return row.models.includes(key) ? allow('callerSelf') : block('callerModel', { caller: title, model: title })
  }

  // An explicit Claude model id is a real Claude call.
  const family = familyOf(asked)
  if (family !== null) {
    return row.claude.includes(family)
      ? allow('callerClaude')
      : block('callerClaude', { caller: title, family: FAMILY_LABEL[family] })
  }

  // A model that is neither configured nor Claude-named: not reachable by default.
  return block('callerModel', { caller: title, model: asked })
}
