import { FAMILY_LABEL, MESSAGES, SERVER_LABEL } from '../generated/contracts'
import type { Config, Family, LocalResult, MessageKey } from './types'

// The block text of a key. With an empty {resume} the follow-up line is left out.
export function render(key: MessageKey, vars: Record<string, string> = {}): string {
  return MESSAGES[key]
    .filter(line => !(line.includes('{resume}') && vars.resume === ''))
    .map(line => line.replace(/\{(\w+)\}/g, (all, name: string) => vars[name] ?? all))
    .join('\n')
}

export const titleOf = (config: Config, model: string): string =>
  Object.hasOwn(config.localModels, model) ? config.localModels[model]!.title : model

// The block text for a call that goes to a local model. Never an allow.
export function localDeny(route: { via: 'switch' | 'row'; model: string }, result: LocalResult, config: Config, family: Family): string {
  const { kind, url } = config.server
  const vars = {
    family: FAMILY_LABEL[family],
    model: titleOf(config, route.model),
    server: kind === 'none' ? 'local' : SERVER_LABEL[kind],
    url,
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
    case 'missing':
      return render('modelMissing', vars)
    default:
      return render('gateFailed')
  }
}

export function statusText(config: Config, target: string | null): string | undefined {
  if (target === null) return undefined
  return target === 'claude'
    ? 'Subagents: Claude only (this session). Type "agents on <model>" to switch.'
    : `Subagents: ${titleOf(config, target)} (this session). Type "agents on claude" to undo.`
}

export function sessionNotice(config: Config, target: string): string {
  return target === 'claude'
    ? 'This session: local subagents are off.'
    : `This session: all subagents go to ${titleOf(config, target)}.`
}

export const ambiguousNotice = (titles: string[]): string =>
  `That name matches more than one model: ${titles.join(', ')}. Nothing changed.`
