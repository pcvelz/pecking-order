// Gathers what the rules need about one call or one typed message.
import type { EngineInterface } from 'claude-code'
import { FAMILY_LABEL } from '../generated/contracts'
import { findDefinition } from './definitions'
import { mayRunHere, modelExternal, modelRoutable, externalOn, type Here } from './config'
import { changeConfig, loadConfig } from './files'
import { notice, sessionNotice, statusText, titleOf } from './messages'
import { parsePhrase, planAll } from './phrases'
import { activeSwitch, callerKeyOf, claudeOnly, decide, effortOf, familyOf, isLocalSession, isOurRun, type Call, type Decision, type SessionSwitch, type Typed } from './rules'
import { listOffered } from './server'
import type { Check } from './start'
import { automatic, cleanTyped, readTyped } from './typed'
import type { Config, Family } from './types'

export type SessionRecord = { typed: Typed; sw: SessionSwitch; seenAt: number; unblock?: boolean }

const KEPT_MS = 30 * 86_400_000
const NOTHING_TYPED: Typed = { fork: false, families: [], efforts: {} }

// The real path, so a link cannot smuggle a folder in. Absent when the path
// leads nowhere; a missing path is doubt, and doubt answers "not allowed".
async function realOf($: EngineInterface, path: string): Promise<string | null> {
  try {
    const info = (await ($.fs as { stat: (path: string, opts: { resolve: boolean }) => Promise<unknown> }).stat(path, {
      resolve: true,
    })) as { realPath?: unknown } | null
    return typeof info?.realPath === 'string' && info.realPath !== '' ? info.realPath : null
  } catch {
    return null
  }
}

// Where the folder rule judges: the folder the session works in now and the one
// it started in, each as a real path. A path that cannot be resolved is doubt.
export async function collectHere($: EngineInterface): Promise<Here> {
  const windows = (await $.session.info()).platform === 'windows'
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  const root = await $.session.root().catch(() => null)
  const folders: string[] = []
  let doubt = false
  for (const folder of [...new Set([await $.session.cwd(), root])]) {
    if (typeof folder !== 'string' || folder === '') continue
    const real = await realOf($, folder)
    if (real === null) doubt = true
    else folders.push(real)
  }
  return { folders, home, windows, doubt }
}

// A copy of the config in which every onlyIn entry is a real path; an entry
// that does not resolve matches nothing. Models without onlyIn are untouched.
export async function resolvedConfig($: EngineInterface, config: Config): Promise<Config> {
  if (!Object.values(config.localModels).some((model) => model.onlyIn !== undefined)) return config
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  const localModels = { ...config.localModels }
  for (const [key, model] of Object.entries(localModels)) {
    if (model.onlyIn === undefined) continue
    const onlyIn: string[] = []
    for (const entry of model.onlyIn) {
      const expanded = entry === '~' || entry.startsWith('~/') ? `${home}${entry.slice(1)}` : entry
      const real = await realOf($, expanded)
      if (real !== null) onlyIn.push(real)
    }
    localModels[key] = { ...model, onlyIn }
  }
  return { ...config, localModels }
}

export async function sessionRecord($: EngineInterface): Promise<SessionRecord | null> {
  return ((await $.store.get(`session.${await $.session.id()}`)) as SessionRecord | undefined) ?? null
}

export async function judge(
  $: EngineInterface,
  ask: {
    via: Call['via']
    agentId: string | undefined
    model: string | undefined
    effort: unknown
    type: string | null
    name: string | null
    parentModel?: string
  },
) {
  const config = await loadConfig($)
  const cwd = await $.session.cwd()
  // A type Claude Code offers as built-in runs as built-in, whatever a file says: one
  // written during the session may not have been loaded.
  const source = ask.type === null ? undefined : (await $.state.get({ plugin: 'pecking-order', key: 'source', id: ask.type })).value
  const found =
    ask.type !== null && ask.type !== 'fork' && source !== 'built-in' ? await findDefinition($, ask.type, cwd) : null
  // Set, this is the model every subagent really gets.
  const forced = await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL')
  const model = forced && forced !== 'inherit' ? forced : ask.model

  // The caller's model and effort come from its latest turn.step.
  const loop = (await $.state.get({ plugin: 'pecking-order', key: 'loop', id: ask.agentId ?? 'main' })).value
  const callerModel = ask.parentModel ?? loop?.model ?? (ask.agentId ? '' : await $.session.model())
  const main = (await $.state.get({ plugin: 'pecking-order', key: 'loop', id: 'main' })).value
  const sessionModel = main?.model ?? (await $.session.model())

  const caller = familyOf(callerModel)
  const callerIsLocal = (await isLocalSession(sessionModel, await $.env.get('ANTHROPIC_BASE_URL'))) || (await isOurRun($))
  // Which of the configured models the local caller runs as: its own mark, else
  // its reported model. Not one of them: the localSession exemption holds.
  const callerKey = callerIsLocal ? await callerKeyOf($, config, callerModel, sessionModel) : null
  const call: Call = {
    via: ask.via,
    isMain: !ask.agentId,
    caller,
    callerIsLocal,
    callerKey,
    target: model ?? found?.model ?? null,
    family: model ? (familyOf(model) ?? caller) : (found?.model ?? caller),
    effort: effortOf(ask.effort) ?? found?.effort ?? effortOf(loop?.effort),
    mainEffort: effortOf(main?.effort),
    type: ask.type,
    name: ask.name,
  }
  const record = await sessionRecord($)
  const here = await collectHere($)
  const judged = await resolvedConfig($, config)
  const typed = record?.typed ?? NOTHING_TYPED
  const unblock = record?.unblock ?? false
  const decision = decide(call, judged, record?.sw ?? null, typed, here, unblock)
  const family: Family = call.family ?? call.caller ?? 'fable'
  // What the second judgement needs; a fork that passed skips the rules there too.
  const checkOf = (passed: Decision, sw: SessionSwitch, offline = false): Check =>
    passed.verdict !== 'allow' || ['fork', 'proactiveFork', 'localSession', 'unblockSession'].includes(passed.rule)
      ? null
      : { call, typed, sw, rule: passed.rule, here, ...(offline ? { offline } : {}) }
  // Set when a row sent this call to a local model and the profile lets Claude stand in
  // for a server that is down: the same call, judged by the Claude rules. The caller of
  // judge asks the server. Never for a session switch or an external model.
  const onClaude =
    decision.verdict === 'local' &&
    decision.via === 'row' &&
    judged.profiles[judged.profile].claudeWhenOffline === true &&
    Object.hasOwn(judged.localModels, decision.model) &&
    !modelExternal(judged, decision.model)
      ? () => {
          const again = decide(call, claudeOnly(judged), null, typed, here, unblock)
          return { decision: again, check: checkOf(again, null, true) }
        }
      : null
  return { config: judged, cwd, decision, family, effort: call.effort, check: checkOf(decision, record?.sw ?? null), onClaude }
}

export async function showStatus($: EngineInterface): Promise<void> {
  const config = await loadConfig($)
  const record = await sessionRecord($)
  $.ui.status(statusText(config, activeSwitch(record?.sw ?? null, config), record?.unblock ?? false))
}

async function dropOld($: EngineInterface, now: number): Promise<void> {
  for (const key of await $.store.keys()) {
    if (!key.startsWith('session.')) continue
    const entry = (await $.store.get(key)) as SessionRecord | undefined
    if (entry === undefined || now - entry.seenAt > KEPT_MS) await $.store.delete(key)
  }
}

// A message the person typed: its words, and the phrase in it. An automatic line changes
// nothing: what the person typed before it still holds.
export async function typedMessage($: EngineInterface, raw: string, origin: string): Promise<void> {
  if (automatic(raw)) return
  const config = await resolvedConfig($, await loadConfig($))
  const text = cleanTyped(raw)
  const phrase = parsePhrase(text, config.localModels, config.extraPhrases)
  const now = await $.clock.now()
  await dropOld($, now)

  const previous = await sessionRecord($)
  let sw = previous?.sw ?? null
  let unblock = previous?.unblock ?? false
  let target: string | null = null
  let lifted = '' // a folder rule lifted, by the person's own typing, for this model
  let refused = false // a model asked for while its provider is not there
  if (phrase !== null && 'unblock' in phrase) {
    unblock = phrase.unblock
  } else if (phrase !== null && 'scope' in phrase && phrase.scope === 'session' && 'target' in phrase && typeof phrase.target !== 'string') {
    const key = phrase.target.model
    const model = config.localModels[key]
    refused = !modelRoutable(config, key)
    if (!refused && model?.onlyIn !== undefined) {
      const here = await collectHere($)
      // a claude -p run can be started by an agent: there the folder rule holds
      if (!mayRunHere(model, here) && origin !== 'sdk') lifted = key
    }
    if (!refused) {
      target = key
      sw = { target, at: now, ...(origin === 'sdk' ? { lift: false } : {}) }
    }
  } else if (phrase !== null && 'scope' in phrase && phrase.scope === 'session' && 'target' in phrase) {
    target = typeof phrase.target === 'string' ? phrase.target : null
    if (target !== null) sw = { target, at: now, ...(origin === 'sdk' ? { lift: false } : {}) }
  }
  const record: SessionRecord = { typed: readTyped(text), sw, seenAt: now, ...(unblock ? { unblock: true } : {}) }
  await $.store.set(`session.${await $.session.id()}`, record)

  if (phrase !== null && 'unblock' in phrase) {
    $.ui.toast(notice(phrase.unblock ? 'sessionUnblock' : 'sessionBlockRestored'))
  }

  if (target !== null) $.ui.toast(sessionNotice(config, target))
  if (target !== null && target !== 'claude') {
    // A red box on the row of the session's own model: the switch is set, but the row skips it.
    const main = (await $.state.get({ plugin: 'pecking-order', key: 'loop', id: 'main' })).value
    const family = familyOf(main?.model ?? (await $.session.model()))
    if (family !== null && (config.profiles[config.profile].rows[family].blocked ?? []).includes(target)) {
      $.ui.toast(notice('switchBlocked', { model: titleOf(config, target), family: FAMILY_LABEL[family] }))
    }
  }
  if (lifted !== '') $.ui.toast(notice('folderLift', { model: titleOf(config, lifted) }))
  if (refused) $.ui.toast(notice('noProvider'))
  if (phrase !== null && 'ambiguous' in phrase) $.ui.toast(notice('ambiguous', { models: phrase.ambiguous.join(', ') }))
  if (phrase !== null && 'unclear' in phrase) $.ui.toast(notice('unclear'))
  if (phrase !== null && 'scope' in phrase && phrase.scope === 'all') {
    // A claude -p run can be started by an agent, so it may not change every session.
    if (origin === 'sdk') {
      $.ui.toast(notice('allNotTyped'))
    } else {
      const offered =
        phrase.target === 'save' && (config.server.kind !== 'none' || externalOn(config)) ? await listOffered($, config) : []
      $.ui.toast(await changeConfig($, base => planAll(base, phrase.target, offered, now)))
    }
  }
  await showStatus($)
}
