// Wiring only: the decisions are in lib/.
import type { Register } from 'claude-code'
import { FAMILY_LABEL } from './generated/contracts'
import { dropOldActivity, note, noteGate, noteUsage } from './lib/activity'
import { judge, showStatus, typedMessage } from './lib/gate'
import { prepareLocal } from './lib/local-run'
import { installMenu } from './lib/menu'
import { localDeny, notice, render, titleOf } from './lib/messages'
import { oldRunBlocked } from './lib/route'
import { effortOf } from './lib/rules'
import { look } from './lib/server'
import { checkStart, recordStart, spawnStarting, type Check } from './lib/start'
import type { LocalResult } from './lib/types'

const TYPED = ['composer', 'bridge', 'sdk']

// Agent calls that passed tool.call, by tool_use_id: how they were judged.
const passed = new Map<string, { asFork: boolean; check: Check }>()

const firstLine = (text: string) => text.split('\n')[0]!

// The old command or --resume of a run whose model is red-boxed now is denied,
// with where the work goes; reading a run's file is left alone.
async function shellRoute($: any, e: { command?: string }, next: (e: unknown) => unknown) {
  const deny = await oldRunBlocked($, e.command ?? '')
  return deny === null ? next(e) : { deny }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await noteGate($)
    await showStatus($)
    await dropOldActivity($)
    await installMenu($, e.isInteractive)
    return result
  })

  on('session.measure', async ($, e, next) => {
    await noteUsage($, e.rateLimits)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const { agentId, index, model, effort } = e
    const stopped = agentId === undefined ? null : await checkStart($, { agentId, index, model, effort })
    const loop = { model, effort: effortOf(effort) }
    await $.state.set({ plugin: 'pecking-order', key: 'loop', id: agentId ?? 'main' }, loop)
    if (stopped === null) return yield* next(e)

    // Answered without next: no request is sent, and this is the subagent's answer.
    yield { kind: 'text' as const, index: 0, text: stopped }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: null }
    return { turnId: e.turnId, index, answer: stopped, toolUses: [], stopReason: 'end_turn' as const, usage: null }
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
    const judged = await judge($, {
      via: 'agent',
      agentId: e.agentId,
      model: e.model,
      effort: e.effort,
      type: e.subagent_type ?? null,
      name: e.name ?? null,
    })
    const { config, cwd, family, effort, onClaude } = judged
    let { decision, check } = judged

    // The server is asked here, once. When it is down and Claude may stand in,
    // the Claude rules give the verdict.
    let result: LocalResult | undefined
    let offline = '' // the title of the model whose server was down
    if (decision.verdict === 'local') {
      const model = Object.hasOwn(config.localModels, decision.model) ? config.localModels[decision.model] : undefined
      let down = false
      // A local run works in the folder of the session, so it cannot get its own worktree.
      if (e.isolation === 'worktree') {
        down = onClaude !== null && (await look($, config.server, model!)).state === 'down'
      } else {
        result = model
          ? await prepareLocal($, {
              config,
              family,
              model: decision.model,
              prompt: e.prompt,
              agentType: e.subagent_type ?? null,
              mode: (await $.state.get({ plugin: 'engine', key: 'mode' })).value ?? 'default',
              cwd,
            })
          : { kind: 'missing' }
        down = result.kind === 'down'
      }
      if (down && onClaude !== null) {
        offline = titleOf(config, decision.model)
        ;({ decision, check } = onClaude())
      }
    }

    if (decision.verdict === 'allow') {
      if (decision.rule === 'effortUnknown' || decision.rule === 'proactiveFork') {
        await note($, { family, effort, verdict: 'allow', text: notice(decision.rule) })
      }
      if (offline) await note($, { family, effort, verdict: 'allow', text: notice('offlineClaude', { model: offline }) })
      const id = e.tool_use_id ?? ''
      if (id) passed.set(id, { asFork: e.subagent_type === 'fork', check })
      try {
        return await next(e)
      } finally {
        passed.delete(id)
      }
    }

    let deny: string
    let verdict: 'block' | 'local' = 'block'
    let sent: string | null = null
    if (decision.verdict === 'block') {
      deny = render(decision.message, decision.vars)
    } else if (result === undefined) {
      deny = render('localNoWorktree', { family: FAMILY_LABEL[family], model: titleOf(config, decision.model) })
    } else {
      deny = localDeny(decision, result, config, family)
      if (result.kind === 'command') {
        verdict = 'local'
        sent = titleOf(config, decision.model)
      }
    }
    // A run handed to a model is noted as sent to it; a block keeps its first line.
    // The row skipped a red box or the folder rule kept its first choice out: the
    // greyed box says why.
    const text =
      sent === null
        ? firstLine(deny)
        : decision.verdict === 'local' && decision.skipped !== undefined
          ? decision.skipped.why === 'blocked'
            ? `${titleOf(config, decision.skipped.model)} is blocked for ${FAMILY_LABEL[family]}. Sent to ${sent}.`
            : `${titleOf(config, decision.skipped.model)} does not run in this folder. Sent to ${sent}.`
          : `Sent to ${sent}.`
    await note($, { family, effort, verdict, text })
    return { deny }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: render('gateFailed') }))

  // The old command or --resume of a run whose model is red-boxed now is denied,
  // with where the work goes; reading a run's file is left alone.
  on('tool.call', { tool: 'Bash' }, shellRoute)
  on('tool.call', { tool: 'PowerShell' }, shellRoute)

  // Every other way a subagent starts, another mod's included: judged on model only.
  // Left alone: a resumed run, and a fork the person starts (no tool call).
  on('agent.spawn', async ($, e, next) => {
    const unjudged = Boolean(e.resume) || (e.fork && !e.tool_use_id)
    const earlier = passed.get(e.tool_use_id)
    let check: Check = null

    if (!unjudged && earlier !== undefined && (earlier.asFork || !e.fork)) {
      check = earlier.check
    } else if (!unjudged) {
      const judged = await judge($, {
        via: 'spawn',
        agentId: e.parentAgentId,
        model: e.model,
        effort: undefined,
        type: e.fork ? 'fork' : e.subagentType,
        name: e.name ?? null,
        parentModel: e.parentModel,
      })
      const { config, family, onClaude } = judged
      let { decision } = judged
      check = judged.check
      let offline = ''
      if (decision.verdict === 'local' && onClaude !== null) {
        if ((await look($, config.server, config.localModels[decision.model]!)).state === 'down') {
          offline = titleOf(config, decision.model)
          ;({ decision, check } = onClaude())
        }
      }
      if (decision.verdict !== 'allow') {
        const deny =
          decision.verdict === 'block'
            ? render(decision.message, decision.vars)
            : render('workflowLocal', { family: FAMILY_LABEL[family], model: titleOf(config, decision.model) })
        await note($, { family, effort: null, verdict: 'block', text: firstLine(deny) })
        return { deny }
      }
      if (decision.rule === 'proactiveFork') {
        await note($, { family, effort: null, verdict: 'allow', text: notice(decision.rule) })
      }
      if (offline) await note($, { family, effort: null, verdict: 'allow', text: notice('offlineClaude', { model: offline }) })
    }

    const recorded = spawnStarting()
    try {
      const started = await next(e)
      if (started.deny === undefined && started.agentId) await recordStart($, started.agentId, check)
      return started
    } finally {
      recorded()
    }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: render('gateFailed') }))
}
