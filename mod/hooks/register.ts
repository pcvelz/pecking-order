// Wiring only: the decisions are in lib/.
import type { Register } from 'claude-code'
import { FAMILY_LABEL } from './generated/contracts'
import { note, noteGate, noteUsage } from './lib/activity'
import { judge, showStatus, typedMessage } from './lib/gate'
import { prepareLocal } from './lib/local-run'
import { localDeny, notice, render, titleOf } from './lib/messages'
import { effortOf } from './lib/rules'

const TYPED = ['composer', 'bridge', 'sdk']

// Agent calls that passed tool.call, by tool_use_id: whether they were judged as a fork.
const passed = new Map<string, boolean>()

const firstLine = (text: string) => text.split('\n')[0]!

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await noteGate($)
    await showStatus($)
    return result
  })

  on('session.measure', async ($, e, next) => {
    await noteUsage($, e.rateLimits)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const loop = { model: e.model, effort: effortOf(e.effort) }
    await $.state.set({ plugin: 'pecking-order', key: 'loop', id: e.agentId ?? 'main' }, loop)
    return yield* next(e)
  })

  // Where each agent type comes from, as Claude Code offers it.
  on('agent.offer', async ($, e, next) => {
    await $.state.set({ plugin: 'pecking-order', key: 'source', id: e.agent }, e.source)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const origin = e.origin?.kind ?? ''
    if (TYPED.includes(origin)) await typedMessage($, e.text, origin)
    return next(e)
  }).catch(($, e, next) => {
    $.ui.toast(notice('failed'))
    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const { config, cwd, decision, family, effort } = await judge($, {
      via: 'agent',
      agentId: e.agentId,
      model: e.model,
      effort: e.effort,
      type: e.subagent_type ?? null,
      name: e.name ?? null,
    })

    if (decision.verdict === 'allow') {
      if (decision.rule === 'effortUnknown') {
        await note($, { family, effort, verdict: 'allow', text: 'Allowed: the effort is not known.' })
      }
      const id = e.tool_use_id ?? ''
      if (id) passed.set(id, e.subagent_type === 'fork')
      try {
        return await next(e)
      } finally {
        passed.delete(id)
      }
    }

    let deny: string
    let verdict: 'block' | 'local' = 'block'
    if (decision.verdict === 'block') {
      deny = render(decision.message, decision.vars)
    } else {
      const result = Object.hasOwn(config.localModels, decision.model)
        ? await prepareLocal($, {
            config,
            model: decision.model,
            prompt: e.prompt,
            agentType: e.subagent_type ?? null,
            mode: (await $.state.get({ plugin: 'engine', key: 'mode' })).value ?? 'default',
            cwd,
          })
        : ({ kind: 'missing' } as const)
      deny = localDeny(decision, result, config, family)
      if (result.kind === 'command') verdict = 'local'
    }
    await note($, { family, effort, verdict, text: firstLine(deny) })
    return { deny }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: render('gateFailed') }))

  // Every other way a subagent starts, another mod's included: judged on model only.
  // Left alone: a resumed run, and a fork the person starts (no tool call).
  on('agent.spawn', async ($, e, next) => {
    if (e.resume || (e.fork && !e.tool_use_id)) return next(e)
    const asFork = passed.get(e.tool_use_id)
    if (asFork !== undefined && (asFork || !e.fork)) return next(e)

    const { config, decision, family } = await judge($, {
      via: 'spawn',
      agentId: e.parentAgentId,
      model: e.model,
      effort: undefined,
      type: e.fork ? 'fork' : e.subagentType,
      name: e.name ?? null,
      parentModel: e.parentModel,
    })
    if (decision.verdict === 'allow') return next(e)

    const deny =
      decision.verdict === 'block'
        ? render(decision.message, decision.vars)
        : render('workflowLocal', { family: FAMILY_LABEL[family], model: titleOf(config, decision.model) })
    await note($, { family, effort: null, verdict: 'block', text: firstLine(deny) })
    return { deny }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: render('gateFailed') }))
}
