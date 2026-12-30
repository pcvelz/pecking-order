import { FAMILY_LABEL, MESSAGES, SERVER_LABEL } from '../generated/contracts'
import type { Config, Family, LocalResult, MessageKey } from './types'

// The toasts and status lines. Kept together, so a pasted copy can be recognised.
export const NOTICES = {
  sessionLocal: 'This session: all subagents go to {model}.',
  sessionClaude: 'This session: local subagents are off.',
  sessionUnblock: 'This session: Pecking Order blocks are off.',
  sessionBlockRestored: 'This session: Pecking Order blocks are on again.',
  statusUnblock: 'Subagents: blocking off (this session). Type "block subagents again" to undo.',
  statusLocal: 'Subagents: {model} (this session). Type "agents on claude" to undo.',
  statusClaude: 'Subagents: Claude only (this session). Type "agents on <model>" to switch.',
  ambiguous: 'That name matches more than one model: {models}. Nothing changed.',
  unclear: 'Not switched. To switch, write it as: agents on <name>',
  noProvider: 'No AI provider is set for that model. Pick one in Pecking Order.',
  switchBlocked: '{model} is blocked for {family} in the menu.',
  folderLift: '{model} normally does not run in this folder. Allowed for this session, because you typed it.',
  allNotTyped: '"all agents on ..." only counts when you type it yourself. Nothing changed.',
  savedLocal: 'Saved for every session: all subagents go to {model}.',
  savedClaude: 'Saved for every session: local subagents are off.',
  savedProfile: 'Saved for every session: the {profile} profile is on.',
  serverSilent: 'The local server is not responding. Nothing changed.',
  notOffered: 'No local model that is offered now for {rows}. Pick one in Pecking Order. Nothing changed.',
  unreadable: 'config.json cannot be read. Nothing changed.',
  changing: 'config.json kept changing while it was being saved. Nothing changed.',
  overwritten: 'config.json kept changing while it was being saved. Check the setting in Pecking Order.',
  later: 'A later "all agents on ..." came from another session. Yours changed nothing.',
  defaults: 'Pecking Order cannot read config.json. The default limits apply.',
  failed: 'Pecking Order could not handle this message.',
  unchecked: 'Allowed: this subagent was not checked at its start.',
  effortUnknown: 'Allowed: the effort is not known.',
  proactiveFork: 'Allowed: a fork, because its name starts with proactive-.',
  offlineClaude: '{model} is offline. Ran on Claude.',
}

const fill = (line: string, vars: Record<string, string>) =>
  line.replace(/\{(\w+)\}/g, (all, name: string) => vars[name] ?? all)

export const notice = (key: keyof typeof NOTICES, vars: Record<string, string> = {}): string => fill(NOTICES[key], vars)

// The block text of a key. With an empty {resume} the follow-up line is left out.
export function render(key: MessageKey, vars: Record<string, string> = {}): string {
  return MESSAGES[key]
    .filter(line => !(line.includes('{resume}') && vars.resume === ''))
    .map(line => fill(line, vars))
    .join('\n')
}

export const titleOf = (config: Config, model: string): string =>
  Object.hasOwn(config.localModels, model) ? config.localModels[model]!.title : model

// The block text for a call that goes to a local model. Never an allow.
export function localDeny(route: { via: 'switch' | 'row'; model: string }, result: LocalResult, config: Config, family: Family): string {
  const vars = {
    family: FAMILY_LABEL[family],
    model: titleOf(config, route.model),
    server: config.server.kind === 'none' ? '' : SERVER_LABEL[config.server.kind], // no local call is routed without a provider
    url: config.server.url,
  }
  if (config.localModels[route.model]?.external === true) {
    switch (result.kind) {
      case 'command':
        return render(route.via === 'switch' ? 'sessionSwitch' : 'externalRoute', {
          ...vars,
          host: hostOf(config.external?.url ?? ''),
          tool: result.tool,
          command: result.command,
          resume: result.resume,
        })
      case 'notReady': {
        const reason = [
          !result.address && 'the address must be https, or http on this machine',
          !result.key && 'the key file is missing or empty',
        ]
          .filter(Boolean)
          .join(' and ')
        return render('externalNotReady', { ...vars, reason })
      }
      default:
        return render('gateFailed')
    }
  }
  switch (result.kind) {
    case 'command':
      return render(route.via === 'switch' ? 'sessionSwitch' : 'localRoute', {
        ...vars,
        tool: result.tool,
        command: result.command,
        resume: result.resume,
      })
    case 'down':
      return render('serverDown', vars)
    case 'busy':
      return render('serverBusy', vars)
    case 'missing':
      return render('modelMissing', vars)
    default:
      return render('gateFailed')
  }
}

// The provider named by its host: what the run is told, and what a failure is about.
export function hostOf(url: string): string {
  try {
    return new URL(url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')).host
  } catch {
    return url
  }
}

export function statusText(config: Config, target: string | null, unblock = false): string | undefined {
  if (unblock) return notice('statusUnblock')
  if (target === null) return undefined
  return target === 'claude' ? notice('statusClaude') : notice('statusLocal', { model: titleOf(config, target) })
}

export function sessionNotice(config: Config, target: string): string {
  return target === 'claude' ? notice('sessionClaude') : notice('sessionLocal', { model: titleOf(config, target) })
}
