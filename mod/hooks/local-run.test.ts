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
  there?: string[] // files that exist
}

// A fake `$`: env, server, session, rules and tools answer from `world`, writes are recorded.
function fake(world: World = {}) {
  const files: Record<string, string> = {}
  const envWrites: unknown[] = []
  const asked: string[] = []
  const env: Record<string, string> = world.env ?? { HOME: '/home/a b', CLAUDE_CODE_EXECPATH: PROGRAM }
  const $ = {
    env: {
      get: async (name: string) => env[name],
      set: async (...args: unknown[]) => void envWrites.push(args),
    },
    http: {
      fetch: async (url: string) => {
        asked.push(url)
        if (world.listed === 'refused') throw new Error('refused')
        const data = (world.listed ?? [ID]).map((id) => ({ id, max_model_len: world.listedContext }))
        return { status: 200, ok: true, headers: {}, text: JSON.stringify({ data }) }
      },
    },
    fs: {
      write: async (path: string, text: string) => void (files[path] = text),
      exists: async (path: string) => (world.there ?? []).includes(path),
      read: async (path: string) => {
        if (!(path in files)) throw new Error(`ENOENT ${path}`)
        return files[path]
      },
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
  return { $: $ as any, files, envWrites, asked }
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
  family: 'haiku',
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
    expect(paths(f)).toEqual([`${run}/route.json`, `${run}/settings.json`, `${run}/task/task.md`])
  })

  test('route.json holds the family and the model key: the gate reads it to stop an old command', async () => {
    const f = fake()
    await command(f, { family: 'sonnet' })
    expect(f.files[file(f, 'route.json')]).toBe('{"family":"sonnet","model":"qwen"}\n')
  })

  test('two runs never share a folder or a session', async () => {
    const f = fake()
    expect((await command(f)).resume).not.toBe((await command(f)).resume)
    expect(paths(f)).toHaveLength(6)
  })

  test('CLAUDE_CONFIG_DIR wins over the home folder', async () => {
    const f = fake({ env: { HOME: '/home/a', CLAUDE_CONFIG_DIR: '/cfg' } })
    const result = await command(f)
    expect(paths(f)).toEqual([
      `/cfg/pecking-order/runs/${result.resume}/route.json`,
      `/cfg/pecking-order/runs/${result.resume}/settings.json`,
      `/cfg/pecking-order/runs/${result.resume}/task/task.md`,
    ])
  })

  test('without CLAUDE_CODE_EXECPATH it takes the usual place, as a real path', async () => {
    const mac = await command(fake({ env: { HOME: '/home/a' }, there: ['/home/a/.local/bin/claude'] }))
    expect(mac.command.startsWith('"/home/a/.local/bin/claude" -p "Read ')).toBe(true)
    const env = { USERPROFILE: 'C:\\h' }
    const windows = await command(fake({ env, platform: 'windows', there: ['C:\\h/.local/bin/claude.exe'] }))
    expect(windows.command.startsWith('"C:/h/.local/bin/claude.exe" -p "Read ')).toBe(true)
  })

  test('in neither place, the shell of the tool looks it up; no type, no --agent', async () => {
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
        PECKING_ORDER_RUN: '1',
        // the key of the model this run is: the gate judges its subagent calls
        PECKING_ORDER_CALLER_KEY: 'qwen',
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
        ANTHROPIC_CUSTOM_HEADERS: 'X-Claude-Code-Root-Provider: anthropic',
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072',
      },
    })
  })

  // Without the mark a queue in front of the server takes the work of a paid
  // session for local work and lets every other paid session go first.
  test("a local run says a paid session waits for it, and never carries that session's own headers", async () => {
    const f = fake({ env: { HOME: '/home/a b', CLAUDE_CODE_EXECPATH: PROGRAM, ANTHROPIC_CUSTOM_HEADERS: 'X-Gateway-Key: secret' } })
    await command(f)
    expect(settings(f).env.ANTHROPIC_CUSTOM_HEADERS).toBe('X-Claude-Code-Root-Provider: anthropic')
    expect(f.files[file(f, 'settings.json')]).not.toContain('secret')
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

describe('an external model', () => {
  const EXT_URL = 'https://provider.test/api/v1'
  const KEY = '/home/a b/.claude/pecking-order/external.key'
  const EXT_ID = 'vendor/model-name'

  const extModel = (over: Partial<LocalModel> = {}): LocalModel => ({
    ...model({ id: EXT_ID, title: 'Model X', context: 131072 }),
    external: true,
    ...over,
  })

  const extConfig = (modelOver: Partial<LocalModel> = {}, external: { url?: string; keyFile?: string | null } = {}): Config => ({
    ...DEFAULT_CONFIG,
    external: { url: EXT_URL, keyFile: null, ...external },
    localModels: { modelx: extModel(modelOver) },
  })

  const extInput = (over: Partial<LocalInput> = {}): LocalInput => ({
    config: extConfig(),
    family: 'haiku',
    model: 'modelx',
    prompt: 'Count the files.',
    agentType: null,
    mode: 'default',
    cwd: '/work',
    ...over,
  })

  const withKey = (f: ReturnType<typeof fake>, content = 'secret-key') => void (f.files[KEY] = content)

  async function extCommand(f: ReturnType<typeof fake>, over: Partial<LocalInput> = {}) {
    const result = await prepareLocal(f.$, extInput(over))
    if (result.kind !== 'command') throw new Error(`no command: ${result.kind}`)
    return result
  }

  test('settings.json holds the helper and no key; the address without /v1; no Claude key', async () => {
    const f = fake()
    withKey(f)
    const result = await extCommand(f)
    const text = f.files[file(f, 'settings.json')]!
    const parsed = settings(f)
    expect(parsed.apiKeyHelper).toBe(`cat "${KEY}"`)
    expect(parsed.env.PECKING_ORDER_RUN).toBe('1')
    // the key of the model this run is: the gate judges its subagent calls
    expect(parsed.env.PECKING_ORDER_CALLER_KEY).toBe('modelx')
    expect(parsed.env.ANTHROPIC_BASE_URL).toBe('https://provider.test/api')
    expect(parsed.env.ANTHROPIC_AUTH_TOKEN).toBe('')
    expect(parsed.env.ANTHROPIC_API_KEY).toBe('')
    expect(parsed.env.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe(EXT_ID)
    expect(parsed.env.ANTHROPIC_CUSTOM_HEADERS).toBe('')
    expect(parsed.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS).toBe('1')
    expect(parsed.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('131072')
    // the long waits are the local run's own; a provider answers or the run fails
    expect(parsed.env).not.toHaveProperty('API_TIMEOUT_MS')
    expect(parsed.env).not.toHaveProperty('CLAUDE_STREAM_IDLE_TIMEOUT_MS')
    // the key never reaches a file, the command or the paid session
    expect(text).not.toContain('secret-key')
    expect(result.command).not.toContain('secret-key')
    expect(f.envWrites).toEqual([])
    expect(result.command).toContain(`--model "${EXT_ID}"`)
  })

  test('the provider is never asked anything; without an exec path the shell looks claude up', async () => {
    const f = fake({ env: { HOME: '/home/a' } })
    f.files['/home/a/.claude/pecking-order/external.key'] = 'secret-key'
    const result = await extCommand(f)
    expect(result.command.startsWith('"${CLAUDE_CODE_EXECPATH:-claude}" -p "Read /home/a/')).toBe(true)
    expect(f.asked).toEqual([])
  })

  test('blocked without a key file, with an empty or white-space-only one, with a plain http address', async () => {
    // no key file: nothing is written
    const none = fake()
    expect(await prepareLocal(none.$, extInput())).toEqual({ kind: 'notReady', address: true, key: false })
    expect(paths(none)).toEqual([])
    // an empty key file counts as missing
    const empty = fake()
    withKey(empty, '')
    expect(await prepareLocal(empty.$, extInput())).toEqual({ kind: 'notReady', address: true, key: false })
    // and so does one with only white space
    const blank = fake()
    withKey(blank, '\n  \n')
    expect(await prepareLocal(blank.$, extInput())).toEqual({ kind: 'notReady', address: true, key: false })
    // a key with a line break is fine: the shell command trims nothing away
    const lined = fake()
    withKey(lined, 'test-key\n')
    expect((await extCommand(lined)).command).toContain('--model')
    // http somewhere off this machine is refused, and says the address is the problem
    const http = fake()
    withKey(http)
    expect(await prepareLocal(http.$, extInput({ config: extConfig({}, { url: 'http://provider.test' }) }))).toEqual({
      kind: 'notReady',
      address: false,
      key: true,
    })
    // both wrong: both are named
    const both = fake()
    expect(await prepareLocal(both.$, extInput({ config: extConfig({}, { url: 'http://provider.test' }) }))).toEqual({
      kind: 'notReady',
      address: false,
      key: false,
    })
  })

  test('http on this machine is allowed', async () => {
    const f = fake()
    withKey(f)
    await extCommand(f, { config: extConfig({}, { url: 'http://localhost:8080/v1' }) })
    expect(settings(f).env.ANTHROPIC_BASE_URL).toBe('http://localhost:8080')
  })

  test('a key file set by hand is used; ~/ is the home folder', async () => {
    const f = fake({ env: { HOME: '/home/a', CLAUDE_CODE_EXECPATH: PROGRAM } })
    f.files['/home/a/keys/provider'] = 'secret-key'
    await extCommand(f, { config: extConfig({}, { keyFile: '~/keys/provider' }) })
    expect(settings(f).apiKeyHelper).toBe('cat "/home/a/keys/provider"')
  })

  test('on Windows the helper is type with backslashes, whatever the shell', async () => {
    for (const tools of [['PowerShell'], ['Bash', 'PowerShell']]) {
      const f = fake({ env: { USERPROFILE: 'C:\\h', CLAUDE_CODE_EXECPATH: 'C:\\c\\claude.exe' }, platform: 'windows', tools })
      f.files['C:/h/.claude/pecking-order/external.key'] = 'secret-key'
      await extCommand(f)
      expect(settings(f).apiKeyHelper).toBe('type "C:\\h\\.claude\\pecking-order\\external.key"')
    }
  })

  test('a key path with a quote or control character is refused', async () => {
    const f = fake()
    await expect(prepareLocal(f.$, extInput({ config: extConfig({}, { keyFile: '/k/ey" file' }) }))).rejects.toThrow('refused')
    await expect(prepareLocal(f.$, extInput({ config: extConfig({}, { keyFile: '/k/ey\nfile' }) }))).rejects.toThrow('refused')
    expect(paths(f)).toEqual([])
  })

  test('a model with a runCommand keeps using it, and the address and key still count', async () => {
    const f = fake()
    const own = extInput({ config: extConfig({ runCommand: 'mytool --task "{task}" --model {model}' }) })
    // the provider is not ready: blocked, like a local server that is down
    expect(await prepareLocal(f.$, own)).toEqual({ kind: 'notReady', address: true, key: false })
    withKey(f)
    const result = await command(f, own)
    expect(result.resume).toBe('')
    expect(result.command).toBe(`mytool --task "${file(f, 'task.md')}" --model ${EXT_ID}`)
  })
})
