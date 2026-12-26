import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from './generated/contracts'
import { prepareLocal } from './lib/local-run'
import type { Config, LocalInput, LocalModel } from './lib/types'

const ID = 'Qwen3.8-Flash-Next-UD-IQ4_XS'
const URL_ = 'http://server.test:1'
const PROGRAM = '/opt/c c/claude'

type Rule = { behavior: 'allow' | 'deny' | 'ask'; rule: string; source: string }

type World = {
  env?: Record<string, string>
  platform?: string
  tools?: string[]
  listed?: string[] | 'refused'
  listedContext?: number
  rules?: Rule[] | null // null: Claude Code does not hand them out
}

// A fake `$`: env, server, session, rules and tools answer from `world`, writes are recorded.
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
        const data = (world.listed ?? [ID]).map((id) => ({ id, max_model_len: world.listedContext }))
        return { status: 200, ok: true, headers: {}, text: JSON.stringify({ data }) }
      },
    },
    fs: {
      write: async (path: string, text: string) => void (files[path] = text),
    },
    session: { info: async () => ({ platform: world.platform ?? 'linux' }) },
    state: {
      get: async (ref: { plugin: string; key: string }) => {
        if (ref.plugin !== 'engine' || ref.key !== 'rules') throw new Error('unexpected state read')
        return { value: world.rules === null ? undefined : { rules: world.rules ?? [], directories: [] }, version: 1 }
      },
    },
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
const file = (f: ReturnType<typeof fake>, name: string) => paths(f).find((path) => path.endsWith(`/${name}`))!
const settings = (f: ReturnType<typeof fake>) => JSON.parse(f.files[file(f, 'settings.json')]!)

describe('the built-in command', () => {
  // The task file lies outside the folder the local session works in: without
  // --add-dir a session with no permission rules of its own cannot read it.
  // Only the task's own folder is added: a follow-up reuses settings.json.
  test('carries type, model, settings file, task folder, session id and mode', async () => {
    const f = fake()
    const result = await command(f)
    const run = `/home/a b/.claude/pecking-order/runs/${result.resume}`
    expect(result.resume).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/)
    expect(result.tool).toBe('Bash')
    expect(result.command).toBe(
      `"${PROGRAM}" -p "Read ${run}/task/task.md and do what it says." --agent "Explore" --model "${ID}"` +
        ` --settings "${run}/settings.json" --add-dir "${run}/task" --session-id ${result.resume} --strict-mcp-config --permission-mode default`,
    )
    expect(paths(f)).toEqual([`${run}/settings.json`, `${run}/task/task.md`])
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

  test('without CLAUDE_CODE_EXECPATH the shell of the tool looks it up; no type, no --agent', async () => {
    const f = fake({ env: { HOME: '/home/a' } })
    const result = await command(f, { agentType: null })
    expect(result.command.startsWith('"${CLAUDE_CODE_EXECPATH:-claude}" -p "Read /home/a/')).toBe(true)
    expect(result.command).not.toContain('--agent')

    const windows = await command(fake({ env: { USERPROFILE: 'C:\\h' }, platform: 'windows', tools: ['PowerShell'] }))
    expect(
      windows.command.startsWith(
        "& $(if ($env:CLAUDE_CODE_EXECPATH) { $env:CLAUDE_CODE_EXECPATH } else { 'claude' }) -p \"Read C:/h/",
      ),
    ).toBe(true)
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
    expect(f.files[file(f, 'task.md')]).toBe(
      'Count the files.\n\nIf an action was refused because nobody could approve it, list it at the end of your answer.\n',
    )
  })

  test('settings.json holds the local environment, the other providers off, and nothing else', async () => {
    const f = fake()
    await command(f)
    expect(settings(f)).toEqual({
      env: {
        ANTHROPIC_BASE_URL: URL_,
        ANTHROPIC_AUTH_TOKEN: 'local',
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: ID,
        ANTHROPIC_DEFAULT_SONNET_MODEL: ID,
        ANTHROPIC_DEFAULT_OPUS_MODEL: ID,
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
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072',
      },
    })
  })

  test('the context size the server reports now wins over the saved one', async () => {
    const f = fake({ listedContext: 8192 })
    await command(f)
    expect(settings(f).env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('8192')
  })

  test('an unknown context size is left out', async () => {
    const f = fake()
    await command(f, { config: config({ context: 0 }) })
    expect(f.files[file(f, 'settings.json')]).not.toContain('CLAUDE_CODE_MAX_CONTEXT_TOKENS')
  })

  test('the paid session is never touched', async () => {
    const f = fake()
    await command(f)
    await command(f, { config: config({ runCommand: 'x {task}' }) })
    expect(f.envWrites).toEqual([])
  })
})

describe("the session's own limits", () => {
  const rule = (behavior: Rule['behavior'], text: string, source: string): Rule => ({ behavior, rule: text, source })

  test('deny and ask rules the local session would not load go into its settings', async () => {
    const rules = [
      rule('deny', 'Bash(rm *)', 'cli'),
      rule('deny', 'WebFetch', 'command'),
      rule('ask', 'Bash(git push *)', 'session'),
      rule('deny', 'Write', 'flag'),
      rule('deny', 'Write', 'session'),
      rule('allow', 'Bash', 'cli'),
      rule('deny', 'Read(a)', 'user'),
      rule('deny', 'Read(b)', 'project'),
      rule('ask', 'Read(c)', 'local'),
      rule('deny', 'Read(d)', 'policy'),
      rule('deny', 'Read(e)', 'engine'),
    ]
    const f = fake({ rules })
    await command(f)
    expect(settings(f).permissions).toEqual({
      deny: ['Bash(rm *)', 'WebFetch', 'Write'],
      ask: ['Bash(git push *)'],
    })
  })

  test('no such rules: no permissions entry', async () => {
    for (const rules of [[], [rule('allow', 'Bash', 'session'), rule('deny', 'Edit', 'user')]]) {
      const f = fake({ rules })
      await command(f)
      expect(Object.keys(settings(f))).toEqual(['env'])
    }
  })

  test('rules that cannot be read: no local run, since one of them could be a "no"', async () => {
    const f = fake({ rules: null })
    await expect(prepareLocal(f.$, input())).rejects.toThrow('rules')
    // a command of the person's own takes no rules along
    expect((await prepareLocal(fake({ rules: null }).$, input({ config: config({ runCommand: 'run {task}' }) }))).kind).toBe('command')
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

describe('unsafe names are refused', () => {
  const powershell = (env: Record<string, string> = { USERPROFILE: 'C:\\h' }): World => ({
    env,
    platform: 'windows',
    tools: ['PowerShell'],
  })

  async function refused(world: World, over: Partial<LocalInput> = {}) {
    const f = fake(world)
    await expect(prepareLocal(f.$, input(over))).rejects.toThrow('refused')
    expect(paths(f)).toEqual([])
  }

  test('an agent type that could add arguments, for both tools', async () => {
    const injection = 'Explore" --dangerously-skip-permissions "x'
    for (const agentType of [injection, 'a"b', 'a“b', 'a”b', 'a„b', 'a\nb', 'a\u0007b', 'a$b', 'a`b', 'a;b', "a'b", '-p', '--x']) {
      await refused({}, { agentType })
      await refused(powershell(), { agentType })
    }
  })

  test('letters, digits, space and _ . : @ / - make an agent type', async () => {
    for (const agentType of ['general-purpose', 'my-plugin:code reviewer_2.1@x/y', 'Zoë']) {
      expect((await command(fake(), { agentType })).command).toContain(`--agent "${agentType}" `)
    }
  })

  test('a model id with a quote or control character, or that starts like a flag', async () => {
    for (const id of ['a"b', 'a”b', 'a\tb', 'a\nb', '-m', '--x', 'a\\']) {
      const over = { config: config({ id }) }
      await refused({ listed: [id] }, over)
      await refused({ ...powershell(), listed: [id] }, over)
      await refused({ listed: [id] }, { config: config({ id, runCommand: 'x {model}' }) })
    }
  })

  test('a folder or program path with a quote or control character', async () => {
    await refused({ env: { HOME: '/h/"x' } })
    await refused({ env: { HOME: '/h/a\nb' } })
    await refused({ env: { HOME: '/h', CLAUDE_CONFIG_DIR: '/c/„x' } })
    await refused({ env: { HOME: '/h', CLAUDE_CODE_EXECPATH: '/opt/”/claude' } })
    await refused(powershell({ USERPROFILE: 'C:\\h\\“x' }))
    await refused({ env: { HOME: '/h/"x' } }, { config: config({ runCommand: 'x {task}' }) })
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

  test('$, backtick and backslash cannot break out in Bash', async () => {
    const f = fake({ env: { HOME: '/h/$(x)`y`z\\' } })
    const result = await command(f)
    expect(result.command).toContain('--settings "/h/\\$(x)\\`y\\`z\\\\/.claude/')
  })

  test('$ and backtick cannot break out in PowerShell', async () => {
    const f = fake({ env: { USERPROFILE: 'C:\\h\\$x`y' }, platform: 'windows', tools: ['PowerShell'] })
    const result = await command(f)
    expect(result.command).toContain('--settings "C:/h/`$x``y/.claude/')
  })
})

describe('runCommand', () => {
  const run = (template: string, over: Partial<LocalModel> = {}) => ({
    config: config({ runCommand: template, ...over }),
  })

  test('replaces the built-in command, with no resume and the Bash tool', async () => {
    const f = fake({ platform: 'windows', tools: ['PowerShell'], env: { HOME: '/home/a b' } })
    const result = await command(f, run('mytool --task "{task}" --model {model}'))
    expect(result).toEqual({
      kind: 'command',
      command: `mytool --task "${file(f, 'task.md')}" --model ${ID}`,
      resume: '',
      tool: 'Bash',
    })
  })

  test('fills every place, quoted to fit where it stands', async () => {
    const f = fake({ env: { HOME: "/h/a b'$c" } })
    const result = await command(f, run(`t {task} "{task}" '{model}' {model}`, { id: 'm $(x)', loadsOnDemand: true }))
    const tail = file(f, 'task.md').slice("/h/a b'$c".length)
    expect(result.command).toBe(
      `t "/h/a b'\\$c${tail}" "/h/a b'\\$c${tail}" 'm $(x)' "m \\$(x)"`,
    )
  })

  // The documented limit: the quotes of the outer shell are the only ones seen.
  test('inside sh -c the inner quotes are not escaped for', async () => {
    const f = fake({ env: { HOME: "/h/a'b" } })
    const result = await command(f, run(`sh -c "cat '{task}'"`))
    expect(result.command).toContain(`cat '/h/a'b/`)
  })
})
