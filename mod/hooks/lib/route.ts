// Stops the old command of a run whose model is red-boxed meanwhile. Only the
// command text is read: a command that holds no run path costs nothing, one that
// only reads a run's file passes, and any doubt lets the command through.
import type { EngineInterface } from 'claude-code'
import { FAMILY_LABEL } from '../generated/contracts'
import { callerRowFor } from './config'
import { note } from './activity'
import { collectHere, sessionRecord } from './gate'
import { loadConfig, dataDir } from './files'
import { render, titleOf } from './messages'
import { callerKeyOf, isOurRun, nextRoute, type SessionSwitch } from './rules'
import type { Config, Family } from './types'

const RUN_ID = /pecking-order\/runs\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/g
// Only a command that starts a run counts; reading its files does not.
const startsRun = (command: string, id: string) => new RegExp(`--(?:session-id|resume)\\s+${id}(?=[\\s"']|$)`).test(command)

const familyOf = (config: Config, value: unknown): Family | null =>
  typeof value === 'string' && Object.hasOwn(config.profiles[config.profile].rows, value) ? (value as Family) : null

// The deny text, or null to let the command through. Never throws: this hook
// must never break a shell command.
export async function oldRunBlocked($: EngineInterface, command: string): Promise<string | null> {
  try {
    if (!command.includes('pecking-order/runs/')) return null
    const config = await loadConfig($)
    const dir = await dataDir($)
    const ids = [...new Set([...command.matchAll(RUN_ID)].map((match) => match[1]!))]
    let here: Awaited<ReturnType<typeof collectHere>> | null = null
    let sw: SessionSwitch = null
    for (const id of ids) {
      if (!startsRun(command, id)) continue
      let route: unknown
      try {
        route = JSON.parse(await $.fs.read(`${dir}/runs/${id}/route.json`))
      } catch {
        continue // no route file (an old run) or a broken one: the run passes
      }
      const family = familyOf(config, (route as { family?: unknown })?.family)
      const model = (route as { model?: unknown })?.model
      if (family === null || typeof model !== 'string') continue
      const row = config.profiles[config.profile].rows[family]
      const red = (row.blocked ?? []).includes(model) // the other family may still use it
      // A run of ours answers with its caller's row too: a model the caller may
      // no longer use is stopped like a red-boxed one, whatever the rows say.
      let callerKey: string | null = null
      if (!red && (await isOurRun($))) {
        callerKey = await callerKeyOf($, config)
        if (callerKey !== null && (!Object.hasOwn(config.localModels, model) || callerRowFor(config, callerKey).models.includes(model))) {
          callerKey = null
        }
      }
      if (!red && callerKey === null) continue
      if (callerKey !== null) {
        const text = render('callerModel', { caller: titleOf(config, callerKey), model: titleOf(config, model) })
        await note($, { family, effort: null, verdict: 'block', text: text.split('\n')[0]! })
        return text
      }
      here ??= await collectHere($)
      sw ??= (await sessionRecord($))?.sw ?? null
      const next = nextRoute(config, family, sw, here)
      const text = render('routeBlocked', {
        family: FAMILY_LABEL[family],
        model: titleOf(config, model),
        next: next === null ? 'Claude' : titleOf(config, next),
      })
      await note($, { family, effort: null, verdict: 'block', text: text.split('\n')[0]! })
      return text
    }
    return null
  } catch {
    return null
  }
}
