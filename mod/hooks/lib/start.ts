// The second judgement: a subagent's first request shows the model and effort it really
// gets, which can differ from what was asked (an agent file changed during the session,
// two files with one name, a setting that forces a model).
import type { EngineInterface } from 'claude-code'
import { note } from './activity'
import type { Here } from './config'
import { loadConfig } from './files'
import { notice, render } from './messages'
import { claudeOnly, decide, effortOf, familyOf, type Call, type SessionSwitch, type Typed } from './rules'

// What the first judgement knew; null when there is nothing to check. offline: the local
// server was down and the call fell back to Claude, so the Claude rules judge it again.
export type Check = { call: Call; typed: Typed; sw: SessionSwitch; rule: string; here: Here | null; offline?: boolean } | null

// Spawns that have not recorded their check yet: a first request can come before.
const starting = new Set<Promise<void>>()

// Call before a spawn goes on; call the result once its check is recorded.
export function spawnStarting(): () => void {
  let finish = () => {}
  const pending = new Promise<void>(resolve => (finish = resolve))
  starting.add(pending)
  // A settled spawn leaves by itself; one whose next() never returns is cleared
  // when a first request's wait runs out (checkStart).
  void pending.then(() => starting.delete(pending))
  return () => {
    starting.delete(pending)
    finish()
  }
}

// A record that is there stays: a subagent that was stopped stays stopped.
export async function recordStart($: EngineInterface, agentId: string, check: Check): Promise<void> {
  const held = await $.state.get({ plugin: 'pecking-order', key: 'start', id: agentId })
  if (held.value === undefined) {
    await $.state.set({ plugin: 'pecking-order', key: 'start', id: agentId }, { check })
  }
}

// The block text to answer a subagent's request with, or null to send it.
export async function checkStart(
  $: EngineInterface,
  request: { agentId: string; index: number; model: string; effort: unknown },
): Promise<string | null> {
  try {
    // Before the first read: every read of one hook call sees one moment.
    if (request.index === 0 && starting.size > 0) {
      const inFlight = [...starting]
      await Promise.race([Promise.all(inFlight), $.clock.sleep(2000)])
      for (const pending of inFlight) starting.delete(pending)
    }
    const record = (await $.state.get({ plugin: 'pecking-order', key: 'start', id: request.agentId })).value
    if (record?.stopped !== undefined) return record.stopped
    if (record !== undefined && record.check === null) return null

    const family = familyOf(request.model)
    const effort = effortOf(request.effort)
    let stopped: string | undefined
    if (record === undefined) {
      // After a reload of the mod, say: it passed the first gate.
      await note($, { family, effort, verdict: 'allow', text: notice('unchecked') })
    } else {
      const first = record.check as NonNullable<Check>
      const real = family ?? first.call.family
      // Allowed because the person named that effort: not judged again. Naming a
      // family lifts only the family rules; decide() applies that lift itself.
      const lifted = real === first.call.family && first.rule === 'typedEffort'
      let decision = null
      if (!lifted) {
        const config = await loadConfig($)
        // Without this the row would send a fallback to the local model again, and no
        // Claude rule would look at what it really runs on.
        const rules = first.offline ? claudeOnly(config) : config
        decision = decide({ ...first.call, family: real, effort }, rules, first.sw, first.typed, first.here)
      }
      // "local" now means the switch changed in between: it was allowed when it started.
      if (decision?.verdict === 'block') {
        stopped = render(decision.message, decision.vars)
        await note($, { family: real, effort, verdict: 'block', text: stopped.split('\n')[0]! })
      }
    }
    await $.state.set({ plugin: 'pecking-order', key: 'start', id: request.agentId }, { check: null, stopped })
    return stopped ?? null
  } catch {
    return render('gateFailed')
  }
}
