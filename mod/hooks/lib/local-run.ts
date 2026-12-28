// Prepares a subagent run on the local server or the external provider: its
// task, its settings and the one command for it.
// Only the local session gets the server's address; nothing of the paid session is changed.
import { externalAddressOk } from './config'
import { externalKeyFile } from './files'
import { look } from './server'
import { CALLER_KEY_ENV } from './rules'
import type { LocalInput, LocalResult } from './types'

type Tool = 'Bash' | 'PowerShell'

const REFUSED = 'If an action was refused because nobody could approve it, list it at the end of your answer.'

// Windows PowerShell 5.1 does not escape a double quote again when it starts a
// program, so one inside an argument splits it into more arguments. No escaping
// helps: such a value is refused, for both tools. Curly quotes count as quotes.
const UNSAFE = /["“”„‟\p{Cc}]/u
// An agent type comes from the calling model. It may not start like a flag.
const AGENT_TYPE = /^(?!-)[\p{L}\p{M}\p{N} _.:@/-]+$/u

function refuse(what: string): never {
  throw new Error(`refused: the ${what} is not safe to put in a command`)
}

// Rules from these places end with the session. The local session reads the
// settings files (user, project, local, policy) by itself.
const SESSION_SOURCES = ['cli', 'command', 'session', 'flag']

type Rule = { behavior: string; rule: string; source: string }

// The deny and ask rules of this session only, for the local session's settings.
// Allow rules are never copied. Claude Code hands out no rules at all when there are
// too many: no local run then, since it could miss a "no" of this session.
async function sessionLimits($: any): Promise<{ deny?: string[]; ask?: string[] } | null> {
  const state = await $.state.get({ plugin: 'engine', key: 'rules' })
  if (state.value === undefined) throw new Error('the rules of this session cannot be read')
  const rules: Rule[] = state.value.rules
  const of = (behavior: string) => [
    ...new Set(rules.filter((r) => r.behavior === behavior && SESSION_SOURCES.includes(r.source)).map((r) => r.rule)),
  ]
  const deny = of('deny')
  const ask = of('ask')
  if (deny.length === 0 && ask.length === 0) return null
  return { ...(deny.length > 0 ? { deny } : {}), ...(ask.length > 0 ? { ask } : {}) }
}

// `text` as the inside of a double-quoted string; it holds no double quote.
const inDouble = (text: string, tool: Tool) =>
  tool === 'PowerShell' ? text.replace(/[`$]/g, '`$&') : text.replace(/[\\$`]/g, '\\$&')

// Fills {task} and {model} into the person's own command (run by Bash), each
// quoted to fit the quotes it stands in. Only those outer quotes are seen: a
// placeholder must not sit inside $(...) or a `sh -c` string, where an inner
// shell reads the value again.
function fill(template: string, values: Record<string, string>): string {
  let quote = ''
  return template.replace(/\\[\s\S]|["']|\{(task|model)\}/g, (found, name?: string) => {
    if (name) {
      const value = values[name]!
      if (quote === '"') return inDouble(value, 'Bash')
      if (quote === "'") return value.replace(/'/g, `'\\''`)
      return /^[\w./:@%+=,-]+$/.test(value) ? value : `"${inDouble(value, 'Bash')}"`
    }
    if (found === quote) quote = ''
    else if (!quote && (found === '"' || found === "'")) quote = found
    return found
  })
}

// The address as Claude Code gets it: no trailing slash and no trailing /v1,
// which would double the path on top of the one the client adds.
export function externalBase(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')
}

export async function prepareLocal($: any, input: LocalInput): Promise<LocalResult> {
  const { config } = input
  const { localModels } = config
  const model = Object.hasOwn(localModels, input.model) ? localModels[input.model] : undefined
  if (!model) return { kind: 'missing' }
  if (input.agentType && !AGENT_TYPE.test(input.agentType)) refuse('agent type')
  // A trailing backslash would escape the closing quote in PowerShell.
  if (UNSAFE.test(model.id) || model.id.startsWith('-') || model.id.endsWith('\\')) refuse('model name')

  // An external model is asked nothing before the run: a long list says nothing
  // about the key. Only the address and the key file are checked, and a run that
  // fails never falls back to Claude.
  let base = ''
  let keyFile: string | null = null
  let serverContext: number | null = null
  if (model.external === true) {
    base = externalBase(config.external?.url ?? '')
    const address = externalAddressOk(base)
    let key = false
    try {
      const path = await externalKeyFile($, config)
      if (UNSAFE.test(path)) refuse('path')
      keyFile = path
      key = (await $.fs.read(path)).trim().length > 0 // the key itself is never kept
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('refused:')) throw error
      key = false
    }
    if (!address || !key) return { kind: 'notReady', address, key }
  } else {
    const looked = await look($, config.server, model)
    if (looked.state !== 'ok') return { kind: looked.state }
    serverContext = looked.context
  }

  const windows = (await $.session.info()).platform === 'windows'
  const slashes = (path: string) => (windows ? path.replaceAll('\\', '/') : path)

  const home = await $.env.get('HOME')
  const profile = await $.env.get('USERPROFILE')
  const configDir =
    (await $.env.get('CLAUDE_CONFIG_DIR')) ||
    ((windows ? profile || home : home || profile) && `${windows ? profile || home : home || profile}/.claude`)
  if (!configDir) throw new Error('no home folder to write the local run to')

  const session = crypto.randomUUID()
  const run = `${slashes(configDir).replace(/\/+$/, '')}/pecking-order/runs/${session}`
  // The task has a folder of its own: the local session is given that one only,
  // so it cannot rewrite the settings a follow-up run reads again.
  const taskDir = `${run}/task`
  const task = `${taskDir}/task.md`
  // Claude Code gives its own path to the shells it starts, not always to the gate. A real path is
  // best: its safety check cannot judge a command that starts with a variable.
  const homeDir = windows ? profile || home : home || profile
  const installed = homeDir ? `${homeDir}/.local/bin/claude${windows ? '.exe' : ''}` : ''
  const isThere = installed !== '' && (await $.fs.exists(installed).catch(() => false))
  const program = (await $.env.get('CLAUDE_CODE_EXECPATH')) || (isThere ? installed : undefined)
  // The other paths are the run folder plus fixed names.
  if (UNSAFE.test(run) || (program && UNSAFE.test(program))) refuse('path')
  await $.fs.write(task, `${input.prompt}\n\n${REFUSED}\n`)
  // What this run is for: the gate reads it to stop the old command when the
  // model is red-boxed meanwhile.
  await $.fs.write(`${run}/route.json`, `${JSON.stringify({ family: input.family, model: input.model })}\n`)

  if (model.runCommand) {
    const command = fill(model.runCommand, { task, model: model.id })
    return { kind: 'command', command, resume: '', tool: 'Bash' }
  }

  // PowerShell only where Claude Code has no Bash tool: Windows without Git Bash.
  const hasBash = !windows || (await $.tool.list()).some((one: { name: string }) => one.name === 'Bash')
  const tool: Tool = hasBash ? 'Bash' : 'PowerShell'
  const quoted = (text: string) => `"${inDouble(text, tool)}"`
  // Installed somewhere else: the shell looks it up. A plain `claude` is the last resort, as it
  // may be missing from that shell's PATH.
  const lookedUp =
    tool === 'PowerShell'
      ? "$(if ($env:CLAUDE_CODE_EXECPATH) { $env:CLAUDE_CODE_EXECPATH } else { 'claude' })"
      : '"${CLAUDE_CODE_EXECPATH:-claude}"'

  const permissions = await sessionLimits($)
  let settings: Record<string, unknown>
  if (model.external === true) {
    // The provider's key is read by the command: it is never in this file.
    // Claude Code runs the helper in its own shell, not in our command line:
    // on Windows that is cmd or PowerShell, and there the path keeps its
    // backslashes, since cmd reads a forward slash as an option.
    const helperPath = windows ? keyFile!.replaceAll('/', '\\') : keyFile!
    const helper = `${windows ? 'type' : 'cat'} "${inDouble(helperPath, windows ? 'PowerShell' : tool)}"`
    const env = {
      PECKING_ORDER_RUN: '1',
      // The key of the model this run is: the gate judges its subagent calls
      // against the caller row of this model.
      [CALLER_KEY_ENV]: input.model,
      ANTHROPIC_BASE_URL: base,
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model.id,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model.id,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model.id,
      // Another provider set in this session would take the place of the address above.
      CLAUDE_CODE_USE_BEDROCK: '0',
      CLAUDE_CODE_USE_VERTEX: '0',
      CLAUDE_CODE_USE_FOUNDRY: '0',
      CLAUDE_CODE_USE_ANTHROPIC_AWS: '0',
      CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '0',
      CLAUDE_CODE_USE_MANTLE: '0',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1',
      // A proxy in between must not get headers of the paid session.
      ANTHROPIC_CUSTOM_HEADERS: '',
      CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
      ...(model.context > 0 ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(model.context) } : {}),
    }
    settings = { apiKeyHelper: helper, env, ...(permissions ? { permissions } : {}) }
  } else {
    const size = serverContext ?? model.context
    const env = {
      PECKING_ORDER_RUN: '1',
      // The key of the model this run is: the gate judges its subagent calls
      // against the caller row of this model.
      [CALLER_KEY_ENV]: input.model,
      ANTHROPIC_BASE_URL: config.server.url.replace(/\/+$/, ''),
      ANTHROPIC_AUTH_TOKEN: 'local',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model.id,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model.id,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model.id,
      // Another provider set in this session would take the place of the address above.
      CLAUDE_CODE_USE_BEDROCK: '0',
      CLAUDE_CODE_USE_VERTEX: '0',
      CLAUDE_CODE_USE_FOUNDRY: '0',
      CLAUDE_CODE_USE_ANTHROPIC_AWS: '0',
      CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '0',
      CLAUDE_CODE_USE_MANTLE: '0',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      API_TIMEOUT_MS: '86400000',
      CLAUDE_STREAM_IDLE_TIMEOUT_MS: '86400000',
      CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1',
      // Only a paid Claude session is ever routed here (a local one is left alone),
      // and it waits with its prompt cache running out: a queue in front of the
      // server can serve this run first. Without the mark it counts as local work.
      // It also takes the place of the paid session's own headers: those may hold
      // a login, and neither the server nor this file should get them.
      ANTHROPIC_CUSTOM_HEADERS: 'X-Claude-Code-Root-Provider: anthropic',
      ...(size > 0? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(size) } : {}),
    }
    settings = { env, ...(permissions ? { permissions } : {}) }
  }
  const settingsPath = `${run}/settings.json`
  await $.fs.write(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)

  // The local session never gets more rights than this one. The safety check of
  // `auto` needs a Claude model.
  const mode = input.mode === 'auto' ? 'acceptEdits' : /^[A-Za-z]+$/.test(input.mode) ? input.mode : 'default'

  const command = [
    ...(tool === 'PowerShell' ? ['&'] : []),
    program ? quoted(slashes(program)) : lookedUp,
    '-p',
    quoted(`Read ${task} and do what it says.`),
    ...(input.agentType ? ['--agent', quoted(input.agentType)] : []),
    '--model',
    quoted(model.id),
    '--settings',
    quoted(settingsPath),
    // The task lies outside the folder the session works in; without this a
    // session with no permission rules of its own is refused the read.
    '--add-dir',
    quoted(taskDir),
    '--session-id',
    session,
    '--strict-mcp-config',
    '--permission-mode',
    mode,
  ].join(' ')
  return { kind: 'command', command, resume: session, tool }
}
