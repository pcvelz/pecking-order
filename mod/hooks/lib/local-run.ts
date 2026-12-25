// Prepares a subagent run on the local server: its task, its settings and the one command for it.
// Only the local session gets the server's address; nothing of the paid session is changed.
import { check } from './server'
import type { LocalInput, LocalResult } from './types'

type Tool = 'Bash' | 'PowerShell'

const REFUSED = 'If an action was refused because nobody could approve it, list it at the end of your answer.'

// `text` as the inside of a double-quoted string. PowerShell also ends one at a curly quote.
const inDouble = (text: string, tool: Tool) =>
  tool === 'PowerShell' ? text.replace(/[`$"“”„]/g, '`$&') : text.replace(/[\\$`"]/g, '\\$&')

// Fills {task} and {model} into the person's own command (run by Bash), each
// quoted to fit the quotes it stands in.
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

export async function prepareLocal($: any, input: LocalInput): Promise<LocalResult> {
  const { server, localModels } = input.config
  const model = Object.hasOwn(localModels, input.model) ? localModels[input.model] : undefined
  if (!model) return { kind: 'missing' }
  const state = await check($, server, model)
  if (state !== 'ok') return { kind: state }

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
  const task = `${run}/task.md`
  await $.fs.write(task, `${input.prompt}\n\n${REFUSED}\n`)

  if (model.runCommand) {
    const command = fill(model.runCommand, { task, model: model.id })
    return { kind: 'command', command, resume: '', tool: 'Bash' }
  }

  const settings = `${run}/settings.json`
  const env = {
    ANTHROPIC_BASE_URL: server.url.replace(/\/+$/, ''),
    ANTHROPIC_AUTH_TOKEN: 'local',
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model.id,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model.id,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model.id,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    API_TIMEOUT_MS: '86400000',
    CLAUDE_STREAM_IDLE_TIMEOUT_MS: '86400000',
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1',
    ...(model.context > 0 ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(model.context) } : {}),
  }
  await $.fs.write(settings, `${JSON.stringify({ env }, null, 2)}\n`)

  // PowerShell only where Claude Code has no Bash tool: Windows without Git Bash.
  const hasBash = !windows || (await $.tool.list()).some((one: { name: string }) => one.name === 'Bash')
  const tool: Tool = hasBash ? 'Bash' : 'PowerShell'
  const quoted = (text: string) => `"${inDouble(text, tool)}"`

  const program = await $.env.get('CLAUDE_CODE_EXECPATH')
  // The local session never gets more rights than this one. The safety check of
  // `auto` needs a Claude model.
  const mode = input.mode === 'auto' ? 'acceptEdits' : /^[A-Za-z]+$/.test(input.mode) ? input.mode : 'default'

  const command = [
    ...(tool === 'PowerShell' ? ['&'] : []),
    program ? quoted(slashes(program)) : 'claude',
    '-p',
    quoted(`Read ${task} and do what it says.`),
    ...(input.agentType ? ['--agent', quoted(input.agentType)] : []),
    '--model',
    quoted(model.id),
    '--settings',
    quoted(settings),
    // The task lies outside the folder the session works in; without this a
    // session with no permission rules of its own is refused the read.
    '--add-dir',
    quoted(run),
    '--session-id',
    session,
    '--strict-mcp-config',
    '--permission-mode',
    mode,
  ].join(' ')
  return { kind: 'command', command, resume: session, tool }
}
