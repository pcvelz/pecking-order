import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from './generated/contracts'
import { prepareLocal } from './lib/local-run'
import type { Config, LocalInput, LocalModel } from './lib/types'

const ID = 'Qwen3.8-Flash-Next-UD-IQ4_XS'
const URL_ = 'http://server.test:1'
const PROGRAM = '/opt/c c/claude'

type World = {
  env?: Record<string, string>
  platform?: string
  tools?: string[]
  listed?: string[] | 'refused'
}

// A fake `$`: env, server, session and tools answer from `world`, writes are recorded.
function fake(world: World = {}) {
  const files: Record<string, string> = {}
  const envWrites: unknown[] = []
  const env: Record<string, string> = world.env ?? { HOME: '/home/a b', CLAUDE_CODE_EXECPATH: PROGRAM }
  const $ = {
    env: {
      get: async (name: string) => env[name],
      set: async (...args: unknown[]) => void envWrites.push(args),
    },
    http: {
      fetch: async () => {
        if (world.listed === 'refused') throw new Error('refused')
        const data = (world.listed ?? [ID]).map((id) => ({ id }))
        return { status: 200, ok: true, headers: {}, text: JSON.stringify({ data }) }
      },
    },
    fs: {
      write: async (path: string, text: string) => void (files[path] = text),
    },
    session: { info: async () => ({ platform: world.platform ?? 'linux' }) },
    tool: { list: async () => (world.tools ?? ['Bash', 'Read']).map((name) => ({ name })) },
  }
  return { $: $ as any, files, envWrites }
}

const model = (over: Partial<LocalModel> = {}): LocalModel => ({
  id: ID,
  title: 'Qwen3.8',
  context: 131072,
  loadsOnDemand: false,
  nicknames: [],
  runCommand: null,
  ...over,
})

const config = (over: Partial<LocalModel> = {}): Config => ({
  ...DEFAULT_CONFIG,
  server: { kind: 'splash', url: URL_ },
  localModels: { qwen: model(over) },
})

const input = (over: Partial<LocalInput> = {}): LocalInput => ({
  config: config(),
  model: 'qwen',
  prompt: 'Count the files.',
  agentType: 'Explore',
  mode: 'default',
  cwd: '/work',
  ...over,
})

async function command(f: ReturnType<typeof fake>, over: Partial<LocalInput> = {}) {
  const result = await prepareLocal(f.$, input(over))
  if (result.kind !== 'command') throw new Error(`no command: ${result.kind}`)
  return result
}

const paths = (f: ReturnType<typeof fake>) => Object.keys(f.files).sort()

describe('the built-in command', () => {
  // The task file lies outside the folder the local session works in: without
  // --add-dir a session with no permission rules of its own cannot read it.
  test('carries type, model, settings file, run folder, session id and mode', async () => {
    const f = fake()
    const result = await command(f)
    const run = `/home/a b/.claude/pecking-order/runs/${result.resume}`
    expect(result.resume).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/)
    expect(result.tool).toBe('Bash')
    expect(result.command).toBe(
      `"${PROGRAM}" -p "Read ${run}/task.md and do what it says." --agent "Explore" --model "${ID}"` +
        ` --settings "${run}/settings.json" --add-dir "${run}" --session-id ${result.resume} --strict-mcp-config --permission-mode default`,
    )
    expect(paths(f)).toEqual([`${run}/settings.json`, `${run}/task.md`])
  })

  test('two runs never share a folder or a session', async () => {
    const f = fake()
    expect((await command(f)).resume).not.toBe((await command(f)).resume)
    expect(paths(f)).toHaveLength(4)
  })

  test('CLAUDE_CONFIG_DIR wins over the home folder', async () => {
    const f = fake({ env: { HOME: '/home/a', CLAUDE_CONFIG_DIR: '/cfg' } })
    const result = await command(f)
    expect(paths(f)[0]).toBe(`/cfg/pecking-order/runs/${result.resume}/settings.json`)
  })

  test('without CLAUDE_CODE_EXECPATH it starts with claude; no type, no --agent', async () => {
    const f = fake({ env: { HOME: '/home/a' } })
    const result = await command(f, { agentType: null })
    expect(result.command.startsWith('claude -p "Read /home/a/')).toBe(true)
    expect(result.command).not.toContain('--agent')
  })

  test('auto becomes acceptEdits, every other mode is passed as is', async () => {
    const f = fake()
    for (const [mode, passed] of [
      ['auto', 'acceptEdits'],
      ['default', 'default'],
      ['plan', 'plan'],
      ['dontAsk', 'dontAsk'],
      ['acceptEdits', 'acceptEdits'],
      ['bypassPermissions', 'bypassPermissions'],
      ['', 'default'],
    ] as const) {
      expect((await command(f, { mode })).command).toEndWith(` --permission-mode ${passed}`)
    }
  })

  test('the task file is the prompt and the line about refusals', async () => {
    const f = fake()
    await command(f)
    expect(f.files[paths(f)[1]!]).toBe(
      'Count the files.\n\nIf an action was refused because nobody could approve it, list it at the end of your answer.\n',
    )
  })

  test('settings.json holds the local environment and nothing else', async () => {
    const f = fake()
    await command(f)
    expect(JSON.parse(f.files[paths(f)[0]!]!)).toEqual({
      env: {
        ANTHROPIC_BASE_URL: URL_,
        ANTHROPIC_AUTH_TOKEN: 'local',
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: ID,
        ANTHROPIC_DEFAULT_SONNET_MODEL: ID,
        ANTHROPIC_DEFAULT_OPUS_MODEL: ID,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        API_TIMEOUT_MS: '86400000',
        CLAUDE_STREAM_IDLE_TIMEOUT_MS: '86400000',
        CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1',
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072',
      },
    })
  })

  test('an unknown context size is left out', async () => {
    const f = fake()
    await command(f, { config: config({ context: 0 }) })
    expect(f.files[paths(f)[0]!]).not.toContain('CLAUDE_CODE_MAX_CONTEXT_TOKENS')
  })

  test('the paid session is never touched', async () => {
    const f = fake()
    await command(f)
    await command(f, { config: config({ runCommand: 'x {task}' }) })
    expect(f.envWrites).toEqual([])
  })
})

describe('never Claude', () => {
  test('server down, model missing and unknown key give no command and write nothing', async () => {
    for (const [world, over, kind] of [
      [{ listed: 'refused' }, {}, 'down'],
      [{ listed: ['other'] }, {}, 'missing'],
      [{}, { model: 'nope' }, 'missing'],
      [{ listed: 'refused' }, { config: config({ runCommand: 'x {task}' }) }, 'down'],
    ] as [World, Partial<LocalInput>, string][]) {
      const f = fake(world)
      expect(await prepareLocal(f.$, input(over))).toEqual({ kind })
      expect(paths(f)).toEqual([])
    }
  })

  test('with nowhere to write it fails instead of guessing', async () => {
    await expect(prepareLocal(fake({ env: {} }).$, input())).rejects.toThrow('home')
  })
})

describe('shells and unusual folders', () => {
  test('PowerShell only on Windows without a Bash tool; forward slashes', async () => {
    const env = { USERPROFILE: 'C:\\home\\pö user', CLAUDE_CODE_EXECPATH: 'C:\\npm x\\claude.exe' }
    const f = fake({ env, platform: 'windows', tools: ['PowerShell', 'Read'] })
    const result = await command(f)
    expect(result.tool).toBe('PowerShell')
    expect(result.command.startsWith('& "C:/npm x/claude.exe" -p "Read C:/home/pö user/.claude/')).toBe(true)
    expect(result.command).not.toContain('\\')
    expect(paths(f)[0]).toStartWith('C:/home/pö user/.claude/pecking-order/runs/')

    const withBash = await command(fake({ env, platform: 'windows', tools: ['Bash', 'PowerShell'] }))
    expect(withBash.tool).toBe('Bash')
    expect(withBash.command.startsWith('"C:/npm x/claude.exe" -p')).toBe(true)

    expect((await command(fake({ tools: ['Read'] }))).tool).toBe('Bash')
  })

  test('a space, ö and an apostrophe need no escaping inside the quotes', async () => {
    const f = fake({ env: { HOME: "/home/Zoë O'Neil pö" } })
    const result = await command(f)
    expect(result.command).toContain(`--settings "/home/Zoë O'Neil pö/.claude/pecking-order/runs/`)
  })

  test('$, backtick, quote and backslash cannot break out in Bash', async () => {
    const f = fake({ env: { HOME: '/h/$(x)`y`"z\\' } })
    const result = await command(f, { agentType: 'a"$b' })
    expect(result.command).toContain('--settings "/h/\\$(x)\\`y\\`\\"z\\\\/.claude/')
    expect(result.command).toContain('--agent "a\\"\\$b"')
  })

  test('the same in PowerShell, curly quotes included', async () => {
    const f = fake({ env: { USERPROFILE: 'C:\\h\\$x`y”z' }, platform: 'windows', tools: ['PowerShell'] })
    const result = await command(f)
    expect(result.command).toContain('--settings "C:/h/`$x``y`”z/.claude/')
  })
})

describe('runCommand', () => {
  const run = (template: string, over: Partial<LocalModel> = {}) => ({
    config: config({ runCommand: template, ...over }),
  })

  test('replaces the built-in command, with no resume and the Bash tool', async () => {
    const f = fake({ platform: 'windows', tools: ['PowerShell'], env: { HOME: '/home/a b' } })
    const result = await command(f, run('mytool --task "{task}" --model {model}'))
    const task = paths(f).find((path) => path.endsWith('/task.md'))!
    expect(result).toEqual({
      kind: 'command',
      command: `mytool --task "${task}" --model ${ID}`,
      resume: '',
      tool: 'Bash',
    })
  })

  test('fills every place, quoted to fit where it stands', async () => {
    const f = fake({ env: { HOME: "/h/a b'$c" } })
    const result = await command(f, run(`t {task} "{task}" '{model}' {model}`, { id: 'm $(x)', loadsOnDemand: true }))
    const task = paths(f).find((path) => path.endsWith('/task.md'))!
    const tail = task.slice("/h/a b'$c".length)
    expect(result.command).toBe(
      `t "/h/a b'\\$c${tail}" "/h/a b'\\$c${tail}" 'm $(x)' "m \\$(x)"`,
    )
  })
})
