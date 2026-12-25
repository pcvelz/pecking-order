// Gathers what the rules need about one call or one typed message.
import type { EngineInterface } from 'claude-code'
import { findDefinition } from './definitions'
import { changeConfig, loadConfig } from './files'
import { notice, sessionNotice, statusText } from './messages'
import { parsePhrase, planAll } from './phrases'
import { activeSwitch, decide, effortOf, familyOf, isLocalSession, type Call, type SessionSwitch, type Typed } from './rules'
import { listOffered } from './server'
import type { Check } from './start'
import { cleanTyped, readTyped } from './typed'
import type { Family } from './types'

export type SessionRecord = { typed: Typed; sw: SessionSwitch; seenAt: number }

const KEPT_MS = 30 * 86_400_000
const NOTHING_TYPED: Typed = { fork: false, families: [], effort: null }

async function sessionRecord($: EngineInterface): Promise<SessionRecord | null> {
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
  const call: Call = {
    via: ask.via,
    isMain: !ask.agentId,
    caller,
    callerIsLocal: isLocalSession(sessionModel, await $.env.get('ANTHROPIC_BASE_URL')),
    family: model ? (familyOf(model) ?? caller) : (found?.model ?? caller),
    effort: effortOf(ask.effort) ?? found?.effort ?? effortOf(loop?.effort),
    type: ask.type,
    name: ask.name,
  }
  const record = await sessionRecord($)
  const decision = decide(call, config, record?.sw ?? null, record?.typed ?? NOTHING_TYPED)
  const family: Family = call.family ?? call.caller ?? 'fable'
  // What the second judgement needs; a fork that passed skips the rules there too.
  const check: Check =
    decision.verdict !== 'allow' || ['fork', 'proactiveFork', 'localSession'].includes(decision.rule)
      ? null
      : { call, typed: record?.typed ?? NOTHING_TYPED, sw: record?.sw ?? null, rule: decision.rule }
  return { config, cwd, decision, family, effort: call.effort, check }
}

export async function showStatus($: EngineInterface): Promise<void> {
  const config = await loadConfig($)
  const record = await sessionRecord($)
  $.ui.status(statusText(config, activeSwitch(record?.sw ?? null, config)))
}

async function dropOld($: EngineInterface, now: number): Promise<void> {
  for (const key of await $.store.keys()) {
    if (!key.startsWith('session.')) continue
    const entry = (await $.store.get(key)) as SessionRecord | undefined
    if (entry === undefined || now - entry.seenAt > KEPT_MS) await $.store.delete(key)
  }
}

// A message the person typed: its words, and the phrase in it.
export async function typedMessage($: EngineInterface, raw: string, origin: string): Promise<void> {
  const config = await loadConfig($)
  const text = cleanTyped(raw)
  const phrase = parsePhrase(text, config.localModels, config.extraPhrases)
  const now = await $.clock.now()
  await dropOld($, now)

  let sw = (await sessionRecord($))?.sw ?? null
  let target: string | null = null
  let refused = false // a local model asked for while there is no local provider
  if (phrase !== null && 'scope' in phrase && phrase.scope === 'session') {
    refused = config.server.kind === 'none' && typeof phrase.target !== 'string'
    if (!refused) {
      target = typeof phrase.target === 'string' ? phrase.target : phrase.target.model
      sw = { target, at: now }
    }
  }
  const record: SessionRecord = { typed: readTyped(text), sw, seenAt: now }
  await $.store.set(`session.${await $.session.id()}`, record)

  if (target !== null) $.ui.toast(sessionNotice(config, target))
  if (refused) $.ui.toast(notice('noProvider'))
  if (phrase !== null && 'ambiguous' in phrase) $.ui.toast(notice('ambiguous', { models: phrase.ambiguous.join(', ') }))
  if (phrase !== null && 'unclear' in phrase) $.ui.toast(notice('unclear'))
  if (phrase !== null && 'scope' in phrase && phrase.scope === 'all') {
    // A claude -p run can be started by an agent, so it may not change every session.
    if (origin === 'sdk') {
      $.ui.toast(notice('allNotTyped'))
    } else {
      const offered =
        phrase.target === 'save' && config.server.kind !== 'none' ? await listOffered($, config) : []
      $.ui.toast(await changeConfig($, base => planAll(base, phrase.target, offered, now)))
    }
  }
  await showStatus($)
}
