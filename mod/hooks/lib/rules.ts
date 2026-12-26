import { FAMILY_LABEL } from '../generated/contracts'
import type { Config, Effort, Family, MessageKey } from './types'
import { EFFORTS, FAMILIES } from './config'

export type SessionSwitch = { target: string; at: number } | null // target: a localModels key, or 'claude'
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
  | { verdict: 'local'; via: 'switch' | 'row'; model: string }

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

// Local only when both say so: a paid session must not slip through here.
export function isLocalSession(model: string, baseUrl: string | undefined): boolean {
  if (familyOf(model) !== null || !baseUrl) return false
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return host !== '' && host !== 'anthropic.com' && !host.endsWith('.anthropic.com')
  } catch {
    return false
  }
}

// The switch counts unless an "all agents on" phrase came after it, or there is no local provider.
export function activeSwitch(sw: SessionSwitch, config: Config): string | null {
  if (config.server.kind === 'none') return null
  return sw !== null && (config.allAgentsAt === null || sw.at >= config.allAgentsAt) ? sw.target : null
}

const rank = (family: Family) => FAMILIES.indexOf(family)
const block = (message: MessageKey, vars: Record<string, string> = {}): Decision => ({ verdict: 'block', message, vars })
const allow = (rule: string): Decision => ({ verdict: 'allow', rule })

// The rules in the order of the design: the first that matches decides.
export function decide(call: Call, config: Config, sw: SessionSwitch, typed: Typed): Decision {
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

  // 3. The session switch.
  if (!kept && target !== null && target !== 'claude' && !named) return { verdict: 'local', via: 'switch', model: target }

  // 4. The row's local model, unless the person asked for this Claude model by name.
  const row = profile.rows[family]
  if (!kept && !named && row.local !== null && target !== 'claude' && config.server.kind !== 'none') {
    return { verdict: 'local', via: 'row', model: row.local }
  }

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
