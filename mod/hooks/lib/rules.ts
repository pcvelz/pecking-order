import { FAMILY_LABEL } from '../generated/contracts'
import type { Config, Effort, Family, MessageKey } from './types'
import { EFFORTS, FAMILIES, anyProvider, externalOn, mayRunHere, modelRoutable, type Here } from './config'

export type SessionSwitch = { target: string; at: number; lift?: boolean } | null // target: a localModels key, or 'claude'
export type Typed = { fork: boolean; families: Family[]; effort: Effort | null }
export type Call = {
  via: 'agent' | 'spawn'
  isMain: boolean
  caller: Family | null
  callerIsLocal: boolean
  family: Family | null
  effort: Effort | null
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

// The model that picks up this family's subagents now, or null for Claude:
// what the message of a stopped old run names as the way on.
export function nextRoute(config: Config, family: Family, sw: SessionSwitch, here: Here | null): string | null {
  return pickRoute(config, family, activeSwitch(sw, config), sw, false, false, here)?.model ?? null
}

// The rules in the order of the design: the first that matches decides.
// `here` is where the session runs: the folder rule is checked against it.
export function decide(call: Call, config: Config, sw: SessionSwitch, typed: Typed, here: Here | null = null): Decision {
  // 1. The session itself runs a local model.
  if (call.callerIsLocal) return allow('localSession')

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

  // 6. Effort "none": naming the family allows it, up to low.
  let max = row.effort
  if (max === 'none') {
    if (!named) return block('effortNone', { family: FAMILY_LABEL[family] })
    max = 'low'
  }

  // Agents that do not come from the Agent tool are judged on model only.
  if (call.via === 'spawn') return allow('model')

  // 7. A typed effort level, also above the row's maximum. "max" never counts.
  const forced = typed.effort === 'max' || wrapper ? null : typed.effort
  if (call.effort === null) return allow('effortUnknown')
  if (forced !== null) {
    return call.effort === forced ? allow('typedEffort') : block('typedEffort', { max: forced, asked: call.effort })
  }

  // 8. The row's maximum.
  if (EFFORTS.indexOf(call.effort) > EFFORTS.indexOf(max)) {
    return block('effortTooHigh', { family: FAMILY_LABEL[family], max, asked: call.effort })
  }
  return allow('ok')
}
