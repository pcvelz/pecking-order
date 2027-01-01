import { describe, expect, mock, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import { render } from './lib/messages'
import type { Config } from './lib/types'

const DIR = '/home/u/.claude/pecking-order'
const CONFIG = `${DIR}/config.json`
const CWD = '/work/my project'
const SID = 'sid-12345678'
const NOW = 100_000_000_000
const person = { kind: 'composer' } as const
const UNREADABLE = '<listed but cannot be read>' // a dangling link, say

const config = (change: (c: Config) => void = () => {}): Config => {
  const c = structuredClone(DEFAULT_CONFIG)
  c.server = { kind: 'splash', url: 'http://127.0.0.1:18170' }
  c.localModels = {
    qwen4: { id: 'q4', title: 'Qwen4', context: 0, loadsOnDemand: false, nicknames: [], runCommand: null },
  }
  change(c)
  return c
}
const haikuLocal = config(c => (c.profiles.normal.rows.haiku.local = 'qwen4'))

type World = {
  files?: Record<string, string>
  env?: Record<string, string>
  store?: Record<string, unknown>
  model?: string
  plugins?: Record<string, boolean>
  onWrite?: (path: string, files: Map<string, string>) => void
  onRename?: (to: string, files: Map<string, string>) => void
  cwd?: () => string
  // the session asked about; SID by default
  sid?: () => string
  started?: (agentId: string) => void
  // Spawns the engine holds back until the test calls releaseHang:
  // next() inside the mod hangs.
  hang?: (agentId: string) => boolean
  storeFails?: () => boolean
  // What the engine does beneath an Agent call; its answer is the call's result.
  inside?: (e: any) => Promise<unknown>
  // ids the local server lists; without it, the server does not respond.
  serves?: string[]
  // deny and ask rules of this session, for a run's settings.
  rules?: { behavior: 'allow' | 'deny' | 'ask'; rule: string; source: string }[]
  // fs.stat answers: where a link leads, and which paths do not resolve.
  real?: Record<string, string>
  statMissing?: string[]
  // the folder the session started in; the cwd by default
  root?: string
  // Folders that are there but cannot be listed.
  locked?: string[]
  // When a file was last written; the others just now.
  written?: Record<string, number>
  // The local server answers 503: it is loading a model.
  busy?: boolean
}

// Everything beneath the mod: files in memory, and records of what was shown.
function world(on: any, w: World = {}) {
  const files = new Map(Object.entries(w.files ?? { [CONFIG]: JSON.stringify(config()) }))
  const toasts: string[] = []
  const statuses: (string | undefined)[] = []
  const ran: string[] = []
  const store = new Map(Object.entries(w.store ?? {}))
  on('store.get', (_: unknown, e: { key: string }) => {
    if (w.storeFails?.()) throw new Error('store down')
    return { value: store.get(e.key) }
  })
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: unknown, e: { key: string }) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  mock.env(on, { HOME: '/home/u', ...w.env })
  const clock = mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: w.sid?.() ?? SID }))
  on('session.cwd', () => ({ value: w.cwd ? w.cwd() : CWD }))
  on('session.root', () => ({ value: w.root ?? (w.cwd ? w.cwd() : CWD) }))
  on('session.model', () => ({ value: w.model ?? 'claude-fable-5-1' }))
  on('session.info', () => ({ value: { platform: 'linux' } }))
  on('settings.read', () => ({ value: { enabledPlugins: w.plugins ?? {} } }))
  on('state.get', { plugin: 'engine', key: 'mode' }, () => ({ value: { value: 'acceptEdits', version: 1 } }))
  // What a local or external run reads on its way to the command.
  on('state.get', { plugin: 'engine', key: 'rules' }, () => ({ value: { value: { rules: w.rules ?? [], directories: [] }, version: 1 } }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({
    value: files.has(e.path) || [...files.keys()].some(f => f.startsWith(`${e.path}/`)),
  }))
  // The engine resolves real paths through stat; a missing path is a rejection.
  on('fs.stat', (_: unknown, e: { path: string }) => {
    if (w.statMissing?.includes(e.path)) throw new Error(`ENOENT ${e.path}`)
    return { value: { realPath: (w.real ?? {})[e.path] ?? e.path } }
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    if (e.path.endsWith('/.claude-plugin/plugin.json')) return { value: '{"version":"0.1.0"}' }
    const text = files.get(e.path)
    if (text === undefined || text === UNREADABLE) throw new Error(`ENOENT ${e.path}`)
    return { value: text }
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files.set(e.path, e.text)
    w.onWrite?.(e.path, files)
    return { value: undefined }
  })
  on('fs.rename', (_: unknown, e: { from: string; to: string }) => {
    files.set(e.to, files.get(e.from)!)
    files.delete(e.from)
    w.onRename?.(e.to, files)
    return { value: undefined }
  })
  on('fs.list', (_: unknown, e: { path: string }) => {
    if (w.locked?.includes(e.path)) throw new Error(`EACCES ${e.path}`)
    const below = [...files.keys()].filter(f => f.startsWith(`${e.path}/`)).map(f => f.slice(e.path.length + 1).split('/'))
    const entries = new Map(below.map(parts => [parts[0]!, parts.length > 1 ? 'dir' : 'file']))
    const mtime = (name: string) => w.written?.[`${e.path}/${name}`] ?? NOW
    return { value: [...entries].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: mtime(name), isLink: false })) }
  })
  on('fs.remove', (_: unknown, e: { path: string }) => ({ value: files.delete(e.path) }))
  on('agent.offer', () => ({ isOffered: true }))
  const fetched: string[] = []
  on('http.fetch', (_: unknown, e: { url: string }) => {
    fetched.push(e.url)
    if (w.busy) return { value: { status: 503, text: 'Loading model' } }
    if (w.serves) return { value: { status: 200, text: JSON.stringify({ data: w.serves.map((id) => ({ id })) }) } }
    throw new Error('no server')
  })
  on('ui.toast', (_: unknown, e: { text?: string }) => {
    toasts.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.status', (_: unknown, e: { text?: string }) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('tool.call', { tool: 'Agent' }, async (_: unknown, e: { prompt: string }) => {
    ran.push(e.prompt)
    return { result: w.inside ? await w.inside(e) : 'ran' }
  })
  on('tool.call', { tool: 'Bash' }, (_: unknown, e: { command: string }) => {
    ran.push(e.command)
    return { result: 'ran' }
  })
  on('tool.call', { tool: 'PowerShell' }, (_: unknown, e: { command: string }) => {
    ran.push(e.command)
    return { result: 'ran' }
  })
  let agents = 0
  let releaseHang: (() => void) | undefined
  on('agent.spawn', (_: unknown, e: { prompt: string; resume?: { agentId: string } }) => {
    ran.push(e.prompt)
    const agentId = e.resume?.agentId ?? `a${++agents}`
    w.started?.(agentId)
    if (w.hang?.(agentId)) return new Promise(resolve => (releaseHang = () => resolve({ model: 'm', agentId })))
    return { model: 'm', agentId }
  })
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  const requests: string[] = [] // subagent requests that reached the model
  on('turn.step', async function* (_: unknown, e: { turnId: string; index: number; agentId?: string }) {
    if (e.agentId !== undefined) requests.push(e.agentId)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  const saved = () => JSON.parse(files.get(CONFIG)!) as Config
  const activity = () => JSON.parse(files.get(`${DIR}/activity/${SID}.json`) ?? '[]')
  return { files, store, toasts, statuses, ran, requests, fetched, saved, activity, clock, releaseHang: () => releaseHang?.() }
}

const agentFile = (name: string, fields: string) => `---\nname: ${name}\ndescription: d\n${fields}\n---\nx`
const withConfig = (files: Record<string, string>) => ({ [CONFIG]: JSON.stringify(config()), ...files })
const offer = ($: any, agent: string, source: string) =>
  $.agent.offer({ agent, description: 'd', source, provider: { plugin: 'engine', tier: 'core' } })

const step = async ($: any, model: string, effort: string | null = 'low', agentId?: string) => {
  const level = effort === null ? {} : { effort }
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model, messageCount: 1, agentId, ...level })) void _
}

let ids = 0
const agent = ($: any, input: Record<string, unknown> = {}) =>
  $.tool.call({ tool: 'Agent', tool_use_id: `tu${++ids}`, description: 'd', prompt: 'the task', model: 'haiku', effort: 'low', ...input })

const spawn = ($: any, input: Record<string, unknown> = {}) =>
  $.agent.spawn({
    tool_use_id: 'wf-call',
    prompt: 'the task',
    description: 'd',
    subagentType: 'workflow-subagent',
    provider: { plugin: 'engine', tier: 'core' },
    model: 'haiku',
    parentModel: 'claude-sonnet-5-6',
    background: true,
    fork: false,
    ...input,
  })

const type = ($: any, text: string, origin: unknown = person) => $.prompt.submit({ text, origin })

describe('the Agent tool', () => {
  test('an allowed call runs', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
    expect(w.activity()).toEqual([])
  })

  test('stop blocking subagents lifts blocks for this session until turned back on', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { model: 'fable' })).deny).toBeDefined()

    await type($, 'stop blocking subagents')
    expect(w.statuses.at(-1)).toContain('blocking off')
    expect((await agent($, { model: 'fable' })).deny).toBeUndefined()
    // a later ordinary message keeps the session unblocked
    await type($, 'go on with the next part')
    expect((await agent($, { model: 'fable' })).deny).toBeUndefined()

    await type($, 'block subagents again')
    expect((await agent($, { model: 'fable' })).deny).toBeDefined()
  })

  test('stop blocking agents also lifts a known local caller row block', async ($, on) => {
    const w = world(on, { env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'qwen4' } })
    await step($, 'q4')
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBeDefined()

    await type($, 'stop blocking agents')
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBeUndefined()

    await type($, 'resume blocking subagents')
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBeDefined()
  })

  test('a blocked call gets the message and is noted', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    const r = await agent($, { effort: 'high' })
    expect(r.deny).toBe(render('effortTooHigh', { family: 'Haiku', max: 'medium', asked: 'high' }))
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'high', verdict: 'block', text: 'Blocked: Haiku may run at medium at most, this call asks for high.' },
    ])
  })

  test('a subagent is judged by its own model', async ($, on) => {
    world(on)
    await step($, 'claude-sonnet-5-6')
    await step($, 'claude-haiku-5-5', null, 'sub1')
    const r = await agent($, { model: undefined, agentId: 'sub1' })
    expect(r.deny).toBe(render('notLower', { caller: 'Haiku', family: 'Haiku' }))
  })

  test('a subagent the gate never saw is blocked', async ($, on) => {
    world(on)
    await step($, 'claude-fable-5-1')
    expect((await agent($, { agentId: 'unknown' })).deny).toMatch('Blocked:')
  })

  test('without a step the session model is the caller', async ($, on) => {
    world(on, { model: 'claude-haiku-5-5' })
    expect((await agent($)).deny).toMatch('a Haiku session')
  })

  test('the effort of the caller counts when the call names none', async ($, on) => {
    world(on)
    await step($, 'claude-opus-5-5', 'high')
    const r = await agent($, { effort: undefined })
    expect(r.deny).toMatch('this call asks for high')
  })

  test('an unknown effort is allowed and noted', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6', null)
    expect((await agent($, { effort: undefined })).deny).toBeUndefined()
    expect(w.activity()[0]).toMatchObject({ verdict: 'allow', effort: null, text: 'Allowed: the effort is not known.' })
  })

  test('the agent definition gives model and effort', async ($, on) => {
    world(on, {
      files: {
        [CONFIG]: JSON.stringify(config()),
        '/work/.claude/agents/heavy.md': agentFile('heavy', 'model: opus\neffort: low'),
        '/home/u/.claude/agents/sub/other-file.md': agentFile('"eager"', 'model: inherit\neffort: high'),
      },
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { model: undefined, effort: undefined, subagent_type: 'heavy' })).deny).toMatch('not Opus')
    expect((await agent($, { effort: undefined, subagent_type: 'eager' })).deny).toMatch('this call asks for high')
  })

  test('an enabled plugin gives the definition of plugin:type', async ($, on) => {
    world(on, {
      plugins: { 'kit@market': true },
      files: {
        [CONFIG]: JSON.stringify(config()),
        '/home/u/.claude/plugins/installed_plugins.json': JSON.stringify({
          version: 2,
          plugins: { 'kit@market': [{ scope: 'user', installPath: '/opt/kit' }] },
        }),
        '/opt/kit/agents/heavy.md': '---\nname: heavy\nmodel: opus\n---\n',
      },
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { model: undefined, subagent_type: 'kit:heavy' })).deny).toMatch('not Opus')
  })

  test('a local route is blocked while the server is down', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
    expect(w.ran).toEqual([])
    expect(w.activity()).toHaveLength(1)
  })

  test('a local call that asks for its own worktree is blocked', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($, { isolation: 'worktree' })
    expect(r.deny).toBe(render('localNoWorktree', { family: 'Haiku', model: 'Qwen4' }))
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'block', text: 'Blocked: Haiku is routed to Qwen4, and a local run cannot get its own worktree yet.' },
    ])
  })

  test('the same call without isolation still goes to the local route', async ($, on) => {
    world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
  })

  test('a local run is noted as sent to the model, not as blocked', async ($, on) => {
    const w = world(on, { serves: ['q4'], files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Haiku subagents run on Qwen4 here.')
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'local', text: 'Sent to Qwen4.' },
    ])
  })

  test('a session on a local model is allowed everything', async ($, on) => {
    const w = world(on, { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18170' }, files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'qwen-35b')
    await step($, 'claude-haiku-5-5', 'low', 'sub1')
    expect((await agent($, { model: 'opus', effort: 'max' })).deny).toBeUndefined()
    expect((await agent($, { agentId: 'sub1', model: 'opus' })).deny).toBeUndefined()
    expect(w.ran).toHaveLength(2)
  })

  test('typed words count for the latest typed prompt only', async ($, on) => {
    world(on)
    await step($, 'claude-opus-5-5')
    await type($, 'ask fable about this')
    expect((await agent($, { model: 'fable' })).deny).toBeUndefined()
    await type($, 'use fable', { kind: 'task-notification' })
    expect((await agent($, { model: 'fable' })).deny).toBeUndefined()
    await type($, 'carry on')
    expect((await agent($, { model: 'fable' })).deny).toMatch('not Fable')
  })

  test('a model typed with an effort: from its own session, that effort only, that prompt only', async ($, on) => {
    world(on)
    await step($, 'claude-opus-5-5')
    await type($, 'We use a trace, no? If not we HAVE to dispatch opus medium agent, it is mandatory')
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toBeUndefined()
    expect((await agent($, { model: 'opus', effort: 'high' })).deny).toBe(render('typedEffort', { max: 'medium', asked: 'high' }))
    await type($, 'use opus')
    expect((await agent($, { model: 'opus', effort: 'low' })).deny).toBeUndefined()
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toMatch('at low at most')
    await type($, 'carry on')
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toMatch('not Opus')
  })

  test('a model and effort behind an arrow: that effort only, in that session only', async ($, on) => {
    let sid = SID
    world(on, {
      sid: () => sid,
      files: withConfig({
        '/work/.claude/agents/om.md': agentFile('opus-medium-executor', 'model: opus\neffort: medium'),
        '/work/.claude/agents/oh.md': agentFile('opus-high-executor', 'model: opus\neffort: high'),
      }),
    })
    await step($, 'claude-opus-5-5', 'high')
    await type($, "please skip any folder that's not part of project 1 / 2 in the check => opus medium")
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toBeUndefined()
    for (const asked of ['low', 'high', 'xhigh']) {
      expect((await agent($, { model: 'opus', effort: asked })).deny).toBe(render('typedEffort', { max: 'medium', asked }))
    }
    const typed = (subagent_type: string) => agent($, { subagent_type, model: undefined, effort: undefined })
    expect((await typed('opus-medium-executor')).deny).toBeUndefined()
    expect((await typed('opus-high-executor')).deny).toBe(render('typedEffort', { max: 'medium', asked: 'high' }))
    sid = 'sid-another1'
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toMatch('not Opus')
  })

  test('a model that is only pasted, or named by a tool, allows nothing', async ($, on) => {
    world(on)
    await step($, 'claude-opus-5-5')
    await type($, 'look at this <pasted_content id="1">=> opus medium</pasted_content>')
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toMatch('not Opus')
    await type($, '=> opus medium', { kind: 'task-notification' })
    expect((await agent($, { model: 'opus', effort: 'medium' })).deny).toMatch('not Opus')
  })

  test('a model without a maximum runs at the effort of the main agent, for its subagents too', async ($, on) => {
    world(on)
    await step($, 'claude-opus-5-5', 'high')
    await step($, 'claude-sonnet-5-6', 'low', 'sub1')
    await type($, 'use fable')
    expect((await agent($, { model: 'fable', effort: 'high' })).deny).toBeUndefined()
    expect((await agent($, { model: 'fable', effort: undefined })).deny).toBeUndefined()
    expect((await agent($, { model: 'fable', effort: 'high', agentId: 'sub1' })).deny).toBeUndefined()
    const wrong = render('sessionEffort', { family: 'Fable', max: 'high', asked: 'low' })
    expect((await agent($, { model: 'fable', effort: 'low' })).deny).toBe(wrong)
    expect((await agent($, { model: 'fable', effort: 'low', agentId: 'sub1' })).deny).toBe(wrong)
  })

  test('an automatic line takes nothing away and gives nothing', async ($, on) => {
    const w = world(on)
    await step($, 'claude-opus-5-5')
    await type($, 'dispatch fable high')
    await type($, '[dm] Cache warm ping (away mode)')
    expect((await agent($, { model: 'fable', effort: 'high' })).deny).toBeUndefined()
    await type($, 'carry on')
    await type($, '[dm] dispatch fable high')
    expect((await agent($, { model: 'fable', effort: 'high' })).deny).toMatch('not Fable')
    await type($, '[dm] all agents on qwen4')
    await type($, '[dm] agents on qwen4')
    expect(w.toasts).toEqual([])
    expect(w.saved()).toEqual(config())
  })

  test('an error inside the gate blocks', async ($, on) => {
    const w = world(on, {
      cwd: () => {
        throw new Error('boom')
      },
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBe(render('gateFailed'))
    expect((await spawn($)).deny).toBe(render('gateFailed'))
    expect(w.ran).toEqual([])
  })
})

describe('agent.spawn', () => {
  test('a Workflow agent is judged on model, not on effort', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6', 'max')
    expect((await spawn($)).deny).toBeUndefined()
    expect((await spawn($, { model: 'opus', workflow: { runId: 'wf_1', agentIndex: 1 } })).deny).toBe(
      render('notLower', { caller: 'Sonnet', family: 'Opus' }),
    )
    expect(w.ran).toHaveLength(1)
  })

  test('a local route blocks it, never sends it to Claude', async ($, on) => {
    world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    const expected = render('workflowLocal', { family: 'Haiku', model: 'Qwen4' })
    expect((await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })).deny).toBe(expected)
    expect((await spawn($, { isTeammate: true, name: 'scout' })).deny).toBe(expected)
  })

  test('a kept type stays on Claude at spawn', async ($, on) => {
    const kept = config(c => {
      c.keepOnClaude = ['workflow-subagent']
      c.profiles.normal.rows.haiku.local = 'qwen4'
    })
    const w = world(on, { files: { [CONFIG]: JSON.stringify(kept) } })
    await step($, 'claude-sonnet-5-6')
    expect((await spawn($)).deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
  })

  test('a Workflow agent without a tool call id is judged too', async ($, on) => {
    world(on)
    expect((await spawn($, { tool_use_id: '', model: 'opus', workflow: { runId: 'wf_1', agentIndex: 1 } })).deny).toMatch('Blocked:')
  })

  test('a spawn made by another mod is judged', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    expect((await spawn($, { tool_use_id: '', model: 'opus', subagentType: 'general-purpose' })).deny).toMatch('not Opus')
    expect(w.ran).toEqual([])
  })

  test('a resumed run and a fork no call started are left alone', async ($, on) => {
    world(on)
    expect((await spawn($, { model: 'fable', resume: { agentId: 'a' } })).deny).toBeUndefined()
    expect((await spawn($, { model: undefined, tool_use_id: '', fork: true, subagentType: 'fork' })).deny).toBeUndefined()
  })

  test('an ordinary Agent call is judged once', async ($, on) => {
    // What the engine does inside next(): the spawn under the same id. Its caller
    // here is a Haiku model, so a second judgment would block it.
    const w = world(on, {
      inside: async e => (await spawn($, { tool_use_id: e.tool_use_id, parentModel: 'claude-haiku-5-5' })).deny ?? 'spawned',
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).result).toBe('spawned')
    expect(w.ran).toHaveLength(2)
    expect((await spawn($, { tool_use_id: `tu${ids}`, parentModel: 'claude-haiku-5-5' })).deny).toMatch('Blocked:')
  })
})

// A request of a subagent: what the hook answers in its place, or '' when it was sent.
const request = async ($: any, agentId: string, model: string, effort: string | null = 'low', index = 0) => {
  let answer = ''
  const level = effort === null ? {} : { effort }
  for await (const c of $.turn.step({ turnId: 't', index, model, messageCount: 1, agentId, ...level })) {
    if (c.kind === 'text') answer += c.text
  }
  return answer
}

// The engine raising the spawn inside an Agent call; the call's result is the new agent's id.
const spawning = ($: any, change: Record<string, unknown> = {}) => async (e: any) =>
  (await spawn($, { tool_use_id: e.tool_use_id, subagentType: e.subagent_type ?? 'general-purpose', ...change })).agentId

const NOT_LOWER = render('notLower', { caller: 'Sonnet', family: 'Sonnet' })

describe('the second judgement, on what really runs', () => {
  test('a higher model than asked is stopped before any request', async ($, on) => {
    const w = world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-sonnet-5-6')).toBe(NOT_LOWER)
    expect(w.requests).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'sonnet', effort: 'low', verdict: 'block', text: 'Blocked: a Sonnet session may only start a cheaper model, not Sonnet.' },
    ])
  })

  test('what really runs as asked is sent', async ($, on) => {
    const w = world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-haiku-5-5')).toBe('')
    expect(w.requests).toEqual([id])
    expect(w.activity()).toEqual([])
  })

  test('a higher effort than asked is stopped', async ($, on) => {
    world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-haiku-5-5', 'high')).toMatch('this call asks for high')
  })

  test('outside the Agent tool only the model counts', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    const a = (await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })).agentId
    const b = (await spawn($, { isTeammate: true })).agentId
    expect(await request($, a, 'claude-haiku-5-5', 'max')).toBe('')
    expect(await request($, b, 'claude-opus-5-5')).toBe(render('notLower', { caller: 'Sonnet', family: 'Opus' }))
    expect(w.requests).toEqual([a])
  })

  test('a local route that appeared in between lets it run', async ($, on) => {
    const w = world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    w.files.set(CONFIG, JSON.stringify(haikuLocal))
    expect(await request($, id, 'claude-haiku-5-5')).toBe('')
  })

  test('a typed family is not blocked the second time', async ($, on) => {
    world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-opus-5-5')
    await type($, 'ask fable')
    const id = (await agent($, { model: 'fable' })).result
    await type($, 'carry on')
    expect(await request($, id, 'claude-fable-5-1', 'low')).toBe('')
  })

  test('a typed family does not lift the effort maximum', async ($, on) => {
    world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-opus-5-5')
    await type($, 'ask fable')
    const id = (await agent($, { model: 'fable' })).result
    await type($, 'carry on')
    expect(await request($, id, 'claude-fable-5-1', 'high')).toBe(
      render('sessionEffort', { family: 'Fable', max: 'low', asked: 'high' }),
    )
  })

  test('a typed effort is not blocked the second time', async ($, on) => {
    world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    await type($, 'haiku high')
    const id = (await agent($, { effort: 'high' })).result
    expect(await request($, id, 'claude-haiku-5-5', 'medium')).toBe('')
  })

  test('a passing fork is not blocked', async ($, on) => {
    const w = world(on, { inside: e => spawning($, { fork: true, subagentType: 'fork' })(e) })
    await step($, 'claude-sonnet-5-6')
    await type($, 'fork this')
    const id = (await agent($, { subagent_type: 'fork', model: undefined })).result
    expect(await request($, id, 'claude-sonnet-5-6', 'max')).toBe('')
    expect(w.requests).toEqual([id])
  })

  test('only the first request is judged', async ($, on) => {
    const w = world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    await request($, id, 'claude-haiku-5-5')
    expect(await request($, id, 'claude-opus-5-5', 'max', 1)).toBe('')
    expect(w.requests).toEqual([id, id])
    expect(w.activity()).toEqual([])
  })

  test('a stopped subagent stays stopped when it is woken again', async ($, on) => {
    const w = world(on, { inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    await request($, id, 'claude-sonnet-5-6')
    await spawn($, { tool_use_id: 'later', resume: { agentId: id } })
    expect(await request($, id, 'claude-sonnet-5-6')).toBe(NOT_LOWER)
    expect(w.requests).toEqual([])
    expect(w.activity()).toHaveLength(1)
  })

  test('a resumed run is left alone', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    await spawn($, { resume: { agentId: 'old' } })
    expect(await request($, 'old', 'claude-fable-5-1', 'max')).toBe('')
    expect(w.activity()).toEqual([])
  })

  test('a subagent without a record runs, noted once', async ($, on) => {
    const w = world(on)
    await request($, 'unseen', 'claude-opus-5-5')
    await request($, 'unseen', 'claude-opus-5-5', 'low', 1)
    expect(w.requests).toEqual(['unseen', 'unseen'])
    expect(w.activity()).toMatchObject([{ verdict: 'allow', family: 'opus', text: 'Allowed: this subagent was not checked at its start.' }])
  })

  test('a first request that comes before the spawn is recorded waits for it', async ($, on) => {
    let early: Promise<string> | undefined
    const w = world(on, {
      started: id => {
        early = request($, id, 'claude-sonnet-5-6')
      },
      inside: e => spawning($)(e),
    })
    await step($, 'claude-sonnet-5-6')
    await agent($)
    expect(await early).toBe(NOT_LOWER)
    expect(w.requests).toEqual([])
  })

  test('a spawn that never settles does not hold up later first requests', async ($, on) => {
    let hangNext = true
    const w = world(on, {
      hang: () => {
        const hang = hangNext
        hangNext = false
        return hang
      },
    })
    await step($, 'claude-sonnet-5-6')
    const hanging = spawn($) // the engine does not answer it until the test does
    const a = (await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })).agentId
    const waiting = request($, a, 'claude-haiku-5-5')
    await w.clock.advance(2000) // the wait runs out; the stale entry is cleared
    expect(await waiting).toBe('')
    const b = (await spawn($, { workflow: { runId: 'wf_1', agentIndex: 2 } })).agentId
    const fast = request($, b, 'claude-haiku-5-5')
    await expect(Promise.race([fast, new Promise(r => setTimeout(() => r('still waiting'), 100))])).resolves.toBe('')
    expect(w.requests).toEqual([a, b])
    // A test must not outlive the file: settle the spawn it left hanging.
    w.releaseHang()
    await hanging
  })

  test('an error in the second judgement stops it', async ($, on) => {
    let down = false
    const w = world(on, { inside: e => spawning($)(e), storeFails: () => down })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    down = true
    expect(await request($, id, 'claude-haiku-5-5')).toBe(render('gateFailed'))
    expect(w.requests).toEqual([])
  })
})

describe('which definition counts', () => {
  const noModel = { model: undefined, effort: undefined }

  test('a file name alone does not fake a definition', async ($, on) => {
    world(on, {
      files: withConfig({
        '/work/.claude/agents/general-purpose.md': agentFile('x', 'model: haiku\neffort: low'),
        '/work/.claude/agents/noname.md': '---\ndescription: d\nmodel: haiku\n---\nx',
        '/work/.claude/agents/nodesc.md': '---\nname: nodesc\nmodel: haiku\n---\nx',
      }),
    })
    await step($, 'claude-sonnet-5-6')
    for (const subagent_type of ['general-purpose', 'noname', 'nodesc']) {
      expect((await agent($, { ...noModel, subagent_type })).deny, subagent_type).toMatch('not Sonnet')
    }
  })

  test('a real definition named general-purpose overrides the built-in', async ($, on) => {
    world(on, { files: withConfig({ '/work/.claude/agents/gp.md': agentFile('general-purpose', 'model: haiku\neffort: low') }) })
    await offer($, 'general-purpose', 'projectSettings')
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { ...noModel, subagent_type: 'general-purpose' })).deny).toBeUndefined()
  })

  test('a file for a type Claude Code still offers as built-in is ignored', async ($, on) => {
    world(on, { files: withConfig({ '/work/.claude/agents/gp.md': agentFile('general-purpose', 'model: haiku\neffort: low') }) })
    await offer($, 'general-purpose', 'built-in')
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { ...noModel, subagent_type: 'general-purpose' })).deny).toMatch('not Sonnet')
  })

  test('plugin agents go by name or file name, with subfolders', async ($, on) => {
    world(on, {
      plugins: { 'kit@market': true },
      files: withConfig({
        '/home/u/.claude/plugins/installed_plugins.json': JSON.stringify({
          version: 2,
          plugins: { 'kit@market': [{ scope: 'user', installPath: '/opt/kit' }] },
        }),
        '/opt/kit/agents/plain.md': '---\nmodel: opus\n---\n',
        '/opt/kit/agents/sub/deep.md': '---\nmodel: opus\n---\n',
        '/opt/kit/agents/shown.md': '---\nname: other\nmodel: opus\n---\n',
      }),
    })
    await step($, 'claude-sonnet-5-6')
    for (const subagent_type of ['kit:plain', 'kit:sub:deep', 'kit:other']) {
      expect((await agent($, { ...noModel, subagent_type })).deny, subagent_type).toMatch('not Opus')
    }
    expect((await agent($, { ...noModel, subagent_type: 'kit:shown' })).deny).toMatch('not Sonnet')
  })

  test('a file that cannot be read is skipped', async ($, on) => {
    world(on, {
      files: withConfig({
        '/work/.claude/agents/a-dangling.md': UNREADABLE,
        '/work/.claude/agents/b.md': agentFile('real', 'model: haiku\neffort: low'),
      }),
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { ...noModel, subagent_type: 'real' })).deny).toBeUndefined()
    expect((await agent($, { subagent_type: 'custom' })).deny).toBeUndefined()
  })

  test('CLAUDE_CODE_SUBAGENT_MODEL is what every subagent gets', async ($, on) => {
    world(on, { env: { CLAUDE_CODE_SUBAGENT_MODEL: 'claude-opus-5-5' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('not Opus')
    expect((await spawn($)).deny).toMatch('not Opus')
  })

  test('CLAUDE_CODE_SUBAGENT_MODEL inherit changes nothing', async ($, on) => {
    world(on, { env: { CLAUDE_CODE_SUBAGENT_MODEL: 'inherit' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
  })

  test('a numeric effort counts as max', async ($, on) => {
    world(on, { files: withConfig({ '/work/.claude/agents/num.md': agentFile('num', 'effort: 9000') }) })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { effort: undefined, subagent_type: 'num' })).deny).toMatch('asks for max')
    await step($, 'claude-sonnet-5-6', 9000 as never)
    expect((await agent($, { effort: undefined })).deny).toMatch('asks for max')
  })
})

describe('the external provider', () => {
  const KEY = `${DIR}/external.key`
  const extConfig = (change: (c: Config) => void = () => {}): Config =>
    config(c => {
      c.server = { kind: 'none', url: '' }
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = {
        id: 'vendor/model-name',
        title: 'Model X',
        context: 131072,
        loadsOnDemand: true,
        nicknames: [],
        runCommand: null,
        external: true,
      }
      change(c)
    })
  const withKey = (change: (c: Config) => void = () => {}): Record<string, string> => ({
    [CONFIG]: JSON.stringify(extConfig(change)),
    [KEY]: 'secret-key',
  })

  test('a run is handed over like a local one; the key stays nowhere', async ($, on) => {
    const w = world(on, { files: withKey(c => (c.profiles.normal.rows.haiku.external = 'modelx')) })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Haiku subagents run on Model X at provider.test.')
    expect(r.deny).toContain(`--model "vendor/model-name"`)
    expect(r.deny).not.toContain('secret-key')
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'local', text: 'Sent to Model X.' },
    ])
    // the run folder holds the helper and no key
    const settings = [...w.files.entries()].find(([path]) => path.endsWith('/settings.json'))!
    const parsed = JSON.parse(settings[1])
    expect(parsed.apiKeyHelper).toBe('cat "/home/u/.claude/pecking-order/external.key"')
    expect(parsed.env.PECKING_ORDER_RUN).toBe('1')
    expect(parsed.env.ANTHROPIC_AUTH_TOKEN).toBe('')
    expect(settings[1]).not.toContain('secret-key')
  })

  test('blocked without a key file, naming the key', async ($, on) => {
    const ready = extConfig(c => (c.profiles.normal.rows.haiku.external = 'modelx'))
    const w = world(on, { files: { [CONFIG]: JSON.stringify(ready) } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBe(
      render('externalNotReady', { family: 'Haiku', model: 'Model X', reason: 'the key file is missing or empty' }),
    )
    expect(w.activity()).toMatchObject([{ verdict: 'block', text: 'Blocked: Haiku is routed to Model X, but the external provider is not ready: the key file is missing or empty.' }])
  })

  test('blocked with an empty key file', async ($, on) => {
    const ready = extConfig(c => (c.profiles.normal.rows.haiku.external = 'modelx'))
    world(on, { files: { [CONFIG]: JSON.stringify(ready), [KEY]: '' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('the key file is missing or empty')
  })

  test('blocked with a plain http address, naming the address', async ($, on) => {
    const http = extConfig(c => {
      c.external = { url: 'http://provider.test', keyFile: null }
      c.profiles.normal.rows.haiku.external = 'modelx'
    })
    world(on, { files: { [CONFIG]: JSON.stringify(http), [KEY]: 'secret-key' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBe(
      render('externalNotReady', {
        family: 'Haiku',
        model: 'Model X',
        reason: 'the address must be https, or http on this machine',
      }),
    )
  })

  test('a session on an external model is not limited or routed again', async ($, on) => {
    const w = world(on, { env: { ANTHROPIC_BASE_URL: 'https://provider.test/api' }, files: withKey() })
    await step($, 'vendor/model-name')
    await step($, 'claude-haiku-5-5', 'low', 'sub1')
    expect((await agent($, { model: 'opus', effort: 'max' })).deny).toBeUndefined()
    expect((await agent($, { agentId: 'sub1', model: 'opus' })).deny).toBeUndefined()
  })

  test('a session behind a company gateway stays limited', async ($, on) => {
    // a Claude-named model at a foreign host is a paid session, not a local one
    world(on, { env: { ANTHROPIC_BASE_URL: 'https://gateway.company.test' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { model: 'opus' })).deny).toMatch('not Opus')
  })

  test('a run that marked itself is exempt, whatever model it runs', async ($, on) => {
    const w = world(on, { env: { PECKING_ORDER_RUN: '1' } })
    await step($, 'anthropic/claude-sonnet-4.5')
    await step($, 'claude-haiku-5-5', 'low', 'sub1')
    expect((await agent($, { model: 'opus', effort: 'max' })).deny).toBeUndefined()
    expect((await agent($, { agentId: 'sub1', model: 'opus' })).deny).toBeUndefined()
    expect(w.ran).toHaveLength(2)
  })

  test('phrases reach an external model while the local server is off', async ($, on) => {
    const w = world(on, { files: withKey() })
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on modelx')
    expect(w.toasts.at(-1)).toBe('This session: all subagents go to Model X.')
    const r = await agent($)
    expect(r.deny).toMatch('All subagents of this session run on Model X.')
    await type($, 'all agents on modelx')
    expect(w.saved().profiles.normal.rows.haiku.external).toBe('modelx')
    expect(w.saved().allAgentsAt).toBe(NOW)
  })

  test('all agents on save counts an external row as filled', async ($, on) => {
    const save = extConfig(c => {
      c.profiles.save.rows.sonnet.external = 'modelx'
      c.profiles.save.rows.haiku.external = 'modelx'
    })
    const w = world(on, { files: { [CONFIG]: JSON.stringify(save), [KEY]: 'secret-key' } })
    await type($, 'all agents on save')
    expect(w.saved().profile).toBe('save')
    expect(w.toasts).toEqual(['Saved for every session: the Save profile is on.'])
  })
})

describe('a model that only runs in some folders', () => {
  const KEY = `${DIR}/external.key`
  const foldered = (change: (c: Config) => void = () => {}): Config =>
    config(c => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = {
        id: 'vendor/model-name',
        title: 'Model X',
        context: 0,
        loadsOnDemand: true,
        nicknames: [],
        runCommand: null,
        external: true,
        onlyIn: ['/work/allowed'],
      }
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx' }
      change(c)
    })

  test('out of its folders the greyed local box is used, and the activity says why', async ($, on) => {
    // the session works in /work/my project, which is not /work/allowed
    const w = world(on, { files: { [CONFIG]: JSON.stringify(foldered()), [KEY]: 'secret-key' }, serves: ['q4'] })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Haiku subagents run on Qwen4 here.')
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'local', text: 'Model X does not run in this folder. Sent to Qwen4.' },
    ])
  })

  test('a real path decides: a link into an allowed folder does not smuggle one in', async ($, on) => {
    // the session folder is a link; through it one lands outside the allowed folder
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(foldered()), [KEY]: 'secret-key' },
      real: { [`${CWD}/link`]: '/elsewhere' },
      cwd: () => `${CWD}/link`,
      serves: ['q4'],
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Haiku subagents run on Qwen4 here.')
  })

  test('in an allowed folder the external model applies', async ($, on) => {
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(foldered()), [KEY]: 'secret-key' },
      cwd: () => '/work/allowed/project',
    })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Haiku subagents run on Model X at provider.test.')
  })

  test('an onlyIn entry that does not resolve just matches nothing', async ($, on) => {
    const gone = foldered(c => (c.localModels.modelx.onlyIn = ['/work/allowed', '/gone']))
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(gone), [KEY]: 'secret-key' },
      cwd: () => '/work/allowed/project',
      statMissing: ['/gone'],
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Haiku subagents run on Model X at provider.test.')
  })

  test('a typed phrase lifts the folder rule for this session, and says so', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(foldered()), [KEY]: 'secret-key' } })
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on modelx')
    expect(w.toasts).toEqual([
      'This session: all subagents go to Model X.',
      'Model X normally does not run in this folder. Allowed for this session, because you typed it.',
    ])
    expect((await agent($)).deny).toMatch('All subagents of this session run on Model X.')
    // the next phrase ends it
    await type($, 'agents on claude')
    const r = await agent($)
    expect(r.deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
  })

  test('a claude -p run, a pasted phrase and an all phrase do not lift it', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(foldered()), [KEY]: 'secret-key' }, serves: ['q4'] })
    await step($, 'claude-sonnet-5-6')
    // from a claude -p run: the folder rule holds, the rows apply
    await type($, 'agents on modelx', { kind: 'sdk' })
    expect(w.toasts.at(-1)).toBe('This session: all subagents go to Model X.')
    expect((await agent($)).deny).toMatch('Haiku subagents run on Qwen4 here.')
    // pasted: not even a switch
    await type($, 'look: <pasted_content id="1">agents on modelx</pasted_content>')
    expect(w.toasts).toHaveLength(1)
    // all: saves the choice for the folders where it applies
    await w.clock.advance(1000)
    await type($, 'all agents on modelx')
    expect(w.saved().profiles.normal.rows.haiku.external).toBe('modelx')
    expect(w.toasts.at(-1)).toBe('Saved for every session: all subagents go to Model X.')
    expect((await agent($)).deny).toMatch('Haiku subagents run on Qwen4 here.')
  })

  test('a model with a runCommand goes through the same folder rule', async ($, on) => {
    const own = foldered(c => {
      c.server = { kind: 'none', url: '' }
      c.localModels.modelx = { ...c.localModels.modelx!, runCommand: 'mytool --task "{task}" --model {model}' }
    })
    // out of the folder there is no greyed box: the Claude limits apply
    const w = world(on, { files: { [CONFIG]: JSON.stringify(own), [KEY]: 'secret-key' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
  })

  test('in its folder the same model uses its own command', async ($, on) => {
    const own = foldered(c => {
      c.server = { kind: 'none', url: '' }
      c.localModels.modelx = { ...c.localModels.modelx!, runCommand: 'mytool --task "{task}" --model {model}' }
    })
    const w = world(on, { files: { [CONFIG]: JSON.stringify(own), [KEY]: 'secret-key' }, cwd: () => '/work/allowed' })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toContain('mytool --task "')
    expect(w.activity()).toMatchObject([{ verdict: 'local', text: 'Sent to Model X.' }])
  })
})

describe('no local AI provider', () => {  const off = () => config(c => (c.server = { kind: 'none', url: '' }))

  test('a local phrase changes nothing and says so', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(off()) } })
    for (const text of ['agents on qwen4', 'all agents on qwen4', 'all agents on save']) await type($, text)
    expect(w.toasts).toEqual(Array(3).fill('No AI provider is set for that model. Pick one in Pecking Order.'))
    expect(w.saved()).toEqual(off())
    expect(w.statuses.at(-1)).toBeUndefined()
  })

  test('an existing switch does not count', async ($, on) => {
    const sw = { typed: { fork: false, families: [], effort: null }, sw: { target: 'qwen4', at: NOW }, seenAt: NOW }
    const w = world(on, { files: { [CONFIG]: JSON.stringify(off()) }, store: { [`session.${SID}`]: sw } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    await $.session.start({ cwd: CWD, surface: null, isInteractive: true })
    expect(w.statuses.at(-1)).toBeUndefined()
  })
})

describe('a call that turns out to be a fork', () => {
  test('is judged again at the spawn', async ($, on) => {
    world(on, {
      inside: async e => (await spawn($, { tool_use_id: e.tool_use_id, fork: true, subagentType: 'fork' })).deny ?? 'spawned',
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).result).toBe(render('fork'))
  })
})

describe('typed phrases', () => {
  test('agents on <model> holds for the session and says so', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on qwen4')
    expect(w.toasts).toEqual(['This session: all subagents go to Qwen4.'])
    expect(w.statuses.at(-1)).toBe('Subagents: Qwen4 (this session). Type "agents on claude" to undo.')
    await w.clock.advance(1000)
    await type($, 'next task')
    // Haiku has no local model on its row, so only the switch routes it (the server is down here).
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
    await type($, 'agents on claude')
    expect((await agent($)).deny).toBeUndefined()
    expect(w.saved()).toEqual(config())
  })

  test('the switch holds after a resume, from the store', async ($, on) => {
    const w = world(on, {
      store: { [`session.${SID}`]: { typed: { fork: false, families: [], effort: null }, sw: { target: 'qwen4', at: NOW - 5 }, seenAt: NOW - 5 } },
    })
    await $.session.start({ cwd: CWD, surface: null, isInteractive: true })
    expect(w.statuses.at(-1)).toMatch('Subagents: Qwen4')
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
  })

  test('all agents on changes the config and beats an older switch', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on qwen4')
    await w.clock.advance(1000)
    await type($, 'all agents on claude')
    expect(w.saved().allAgentsAt).toBe(NOW + 1000)
    expect(w.toasts.at(-1)).toBe('Saved for every session: local subagents are off.')
    expect(w.statuses.at(-1)).toBeUndefined()
    expect((await agent($)).deny).toBeUndefined()
    await type($, 'all agents on qwen4')
    expect(w.saved().profiles.normal.rows.haiku.local).toBe('qwen4')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
    expect([...w.files.keys()].filter(f => f.endsWith('.tmp'))).toEqual([])
  })

  test('all agents on save without a server changes nothing', async ($, on) => {
    const w = world(on)
    await type($, 'all agents on save')
    expect(w.toasts).toEqual(['The local server is not responding. Nothing changed.'])
    expect(w.saved()).toEqual(config())
  })

  test('an ambiguous name changes nothing and lists the models', async ($, on) => {
    const two = config(c => (c.localModels.qwen38 = { ...c.localModels.qwen4!, id: 'q38', title: 'Qwen3.8' }))
    const w = world(on, { files: { [CONFIG]: JSON.stringify(two) } })
    await type($, 'agents on qwen')
    expect(w.toasts).toEqual(['That name matches more than one model: Qwen4, Qwen3.8. Nothing changed.'])
    expect(w.statuses.at(-1)).toBeUndefined()
  })

  test('claude -p cannot change the settings of every session', async ($, on) => {
    const w = world(on)
    await type($, 'all agents on qwen4', { kind: 'sdk' })
    expect(w.saved()).toEqual(config())
    expect(w.toasts).toEqual(['"all agents on ..." only counts when you type it yourself. Nothing changed.'])
    await type($, 'all agents on qwen4', { kind: 'bridge' })
    expect(w.saved().profiles.normal.rows.haiku.local).toBe('qwen4')
  })

  test('words after the name: no switch, and how to write it', async ($, on) => {
    const w = world(on)
    await type($, 'the agents on qwen4 are slow')
    expect(w.toasts).toEqual(['Not switched. To switch, write it as: agents on <name>'])
    expect(w.statuses.at(-1)).toBeUndefined()
  })

  test('our own notices pasted back change nothing', async ($, on) => {
    const w = world(on)
    await type($, 'agents on qwen4')
    const shown = [w.statuses.at(-1)!, w.toasts.at(-1)!].join('\n')
    await type($, 'agents on claude')
    await type($, `what does this mean?\n${shown}`)
    expect(w.statuses.at(-1)).toMatch('Claude only')
    await type($, `seen:\n${w.statuses.at(-1)}`)
    expect(w.toasts).toHaveLength(2)
  })

  test('phone and claude -p count as typed', async ($, on) => {
    const w = world(on)
    await type($, 'agents on qwen4', { kind: 'bridge' })
    await type($, 'agents on claude', { kind: 'sdk' })
    expect(w.toasts).toHaveLength(2)
  })

  test('entries older than 30 days are dropped', async ($, on) => {
    const day = 86_400_000
    const entry = (seenAt: number) => ({ typed: { fork: false, families: [], effort: null }, sw: null, seenAt })
    const w = world(on, { store: { 'session.old': entry(NOW - 31 * day), 'session.young': entry(NOW - 29 * day) } })
    await type($, 'hello')
    expect([...w.store.keys()].filter(k => k.startsWith('session.')).sort()).toEqual([`session.${SID}`, 'session.young'])
  })
})

describe('only the person, one writer at a time', () => {
  test('a peer message with "all agents on claude" changes nothing', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    for (const kind of ['peer', 'peer-send-message', 'task-notification', 'channel', 'scheduled-trigger']) {
      await type($, 'all agents on claude', { kind })
      await type($, 'agents on claude', { kind })
    }
    expect(w.saved()).toEqual(haikuLocal)
    expect(w.toasts).toEqual([])
  })

  test('a pasted block with it changes nothing', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await type($, 'look: <pasted_content id="1">all agents on claude</pasted_content>')
    await type($, `what is this? ${render('workflowLocal', { family: 'Haiku', model: 'Qwen4' })}`)
    expect(w.saved()).toEqual(haikuLocal)
    expect(w.toasts).toEqual([])
  })

  test('two writers: a change made between read and rename survives', async ($, on) => {
    let interrupted = false
    const w = world(on, {
      onWrite: (path, files) => {
        if (!path.endsWith('.tmp') || !path.includes('config.json') || interrupted) return
        interrupted = true
        files.set(CONFIG, JSON.stringify(config(c => (c.profiles.save.rows.opus.effort = 'high'))))
      },
    })
    await type($, 'all agents on qwen4')
    expect(w.saved().profiles.save.rows.opus.effort).toBe('high')
    expect(w.saved().profiles.normal.rows.haiku.local).toBe('qwen4')
    expect(w.saved().allAgentsAt).toBe(NOW)
  })

  test('two writers: one that lands after our rename does not lose our change', async ($, on) => {
    let interrupted = false
    const w = world(on, {
      // The other writer passed its compare on the old file, and renames after us.
      onRename: (to, files) => {
        if (to !== CONFIG || interrupted) return
        interrupted = true
        files.set(CONFIG, JSON.stringify(config(c => (c.profiles.save.rows.opus.effort = 'high'))))
      },
    })
    await type($, 'all agents on qwen4')
    expect(w.saved().profiles.save.rows.opus.effort).toBe('high')
    expect(w.saved().profiles.normal.rows.haiku.local).toBe('qwen4')
    expect(w.toasts).toEqual(['Saved for every session: all subagents go to Qwen4.'])
  })

  // Another session's phrase, typed after ours, is in the file before we are done.
  const later = JSON.stringify(config(c => {
    c.allAgentsAt = NOW + 5
    c.profiles.normal.rows.opus.local = 'qwen4'
  }))
  for (const [name, at] of [['before', 'onWrite'], ['after', 'onRename']] as const) {
    test(`two phrases at once: the later one wins and ours says so (it lands ${name} our rename)`, async ($, on) => {
      let interrupted = false
      const w = world(on, {
        [at]: (path: string, files: Map<string, string>) => {
          if (!path.includes('config.json') || interrupted) return
          interrupted = true
          files.set(CONFIG, later)
        },
      })
      await type($, 'all agents on claude')
      expect(w.files.get(CONFIG)).toBe(later)
      expect(w.toasts).toEqual(['A later "all agents on ..." came from another session. Yours changed nothing.'])
    })
  }

  test('a time in the future, from a clock that was wrong, does not lock the phrases', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(config(c => (c.allAgentsAt = NOW + 9_000_000))) } })
    await type($, 'all agents on qwen4')
    expect(w.saved().allAgentsAt).toBe(NOW)
  })

  test('a writer that keeps overwriting us: given up after 3 more tries, and said', async ($, on) => {
    let renames = 0
    const w = world(on, {
      onRename: (to, files) => {
        if (to !== CONFIG) return
        renames++
        files.set(CONFIG, JSON.stringify(config()))
      },
    })
    await type($, 'all agents on qwen4')
    expect(renames).toBe(4)
    expect(w.toasts).toEqual(['config.json kept changing while it was being saved. Check the setting in Pecking Order.'])
  })

  test('a config that keeps changing is left alone and said', async ($, on) => {
    let n = 0
    const w = world(on, {
      onWrite: (path, files) => {
        if (path.includes('config.json') && path.endsWith('.tmp')) files.set(CONFIG, JSON.stringify(config(c => (c.allAgentsAt = ++n))))
      },
    })
    await type($, 'all agents on qwen4')
    expect(n).toBe(4)
    expect(w.toasts).toEqual(['config.json kept changing while it was being saved. Nothing changed.'])
  })

  test('a broken config is not written over', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: '{ broken' }, store: { lastGood: JSON.stringify(config()) } })
    await type($, 'all agents on qwen4')
    expect(w.files.get(CONFIG)).toBe('{ broken')
    expect(w.toasts).toEqual(['config.json cannot be read. Nothing changed.'])
  })
})

describe('a session running as one of the configured models', () => {
  const KEY = `${DIR}/external.key`
  const both = (change: (c: Config) => void = () => {}): Config =>
    config(c => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = {
        id: 'vendor/model-name',
        title: 'Model X',
        context: 0,
        loadsOnDemand: true,
        nicknames: [],
        runCommand: null,
        external: true,
      }
      change(c)
    })
  // One of our own runs on qwen4: it marked itself and names its key.
  const runWorld = (on: any, change: (c: Config) => void = () => {}) =>
    world(on, {
      env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'qwen4' },
      files: { [CONFIG]: JSON.stringify(both(change)), [KEY]: 'secret-key' },
    })

  test('a local run reaches its own model and every local model by default', async ($, on) => {
    const w = runWorld(on)
    await step($, 'q4')
    // a bare family name maps, inside the run, to the run's own model id
    expect((await agent($, { model: 'haiku' })).deny).toBeUndefined()
    expect((await agent($, { model: 'opus' })).deny).toBeUndefined()
    expect((await agent($, { model: 'q4' })).deny).toBeUndefined()
    expect((await agent($, { model: undefined })).deny).toBeUndefined() // inherits the caller's model
    expect(w.ran).toHaveLength(4)
  })

  test('a local run is refused external models, Claude and unknown models', async ($, on) => {
    runWorld(on)
    await step($, 'q4')
    expect((await agent($, { model: 'modelx' })).deny).toBe(render('callerModel', { caller: 'Qwen4', model: 'Model X' }))
    expect((await agent($, { model: 'vendor/model-name' })).deny).toBe(render('callerModel', { caller: 'Qwen4', model: 'Model X' }))
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBe(render('callerClaude', { caller: 'Qwen4', family: 'Sonnet' }))
    expect((await agent($, { model: 'mystery-model' })).deny).toBe(render('callerModel', { caller: 'Qwen4', model: 'mystery-model' }))
  })

  test('a run started before the mark is recognised by its model id', async ($, on) => {
    world(on, { env: { PECKING_ORDER_RUN: '1' }, files: { [CONFIG]: JSON.stringify(both()), [KEY]: 'secret-key' } })
    await step($, 'q4')
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBe(render('callerClaude', { caller: 'Qwen4', family: 'Sonnet' }))
    expect((await agent($, { model: 'haiku' })).deny).toBeUndefined()
  })

  test('a key that is not a localModels model and no matching model keeps the exemption', async ($, on) => {
    const w = world(on, { env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'nope' }, files: { [CONFIG]: JSON.stringify(both()), [KEY]: 'secret-key' } })
    await step($, 'some-other-model')
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBeUndefined()
    expect(w.ran).toHaveLength(1)
  })

  test('an external run reaches external models, not local ones or Claude', async ($, on) => {
    world(on, { env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'modelx' }, files: { [CONFIG]: JSON.stringify(both()), [KEY]: 'secret-key' } })
    await step($, 'vendor/model-name')
    expect((await agent($, { model: 'haiku' })).deny).toBeUndefined() // maps to its own model
    expect((await agent($, { model: 'modelx' })).deny).toBeUndefined()
    expect((await agent($, { model: 'q4' })).deny).toBe(render('callerModel', { caller: 'Model X', model: 'Qwen4' }))
    expect((await agent($, { model: 'claude-opus-5-5' })).deny).toBe(render('callerClaude', { caller: 'Model X', family: 'Opus' }))
  })

  test('a stored caller row overrides the defaults, and models: [] blocks even itself', async ($, on) => {
    const custom = both(c => {
      c.callers = { qwen4: { claude: ['haiku'], models: [] } }
    })
    world(on, { env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'qwen4' }, files: { [CONFIG]: JSON.stringify(custom), [KEY]: 'secret-key' } })
    await step($, 'q4')
    expect((await agent($, { model: 'claude-haiku-5-5' })).deny).toBeUndefined()
    expect((await agent($, { model: 'haiku' })).deny).toBe(render('callerModel', { caller: 'Qwen4', model: 'Qwen4' }))
    expect((await agent($, { model: 'claude-sonnet-5-6' })).deny).toBe(render('callerClaude', { caller: 'Qwen4', family: 'Sonnet' }))
  })

  test('a spawn inside a run is judged on its target too', async ($, on) => {
    runWorld(on)
    await step($, 'q4')
    expect((await spawn($, { model: 'claude-opus-5-5' })).deny).toBe(render('callerClaude', { caller: 'Qwen4', family: 'Opus' }))
    expect((await spawn($, { model: 'haiku' })).deny).toBeUndefined()
  })

  test('an allowed call of a run is not vetoed by the second judgement', async ($, on) => {
    // The first judgement sees the family name; the subagent's first request
    // reports the real local model id. It must not be read as a Claude call.
    const w = runWorld(on)
    await step($, 'q4')
    const id = (await spawn($, { model: 'haiku' })).agentId
    expect(await request($, id, 'q4')).toBe('')
    expect(w.requests).toEqual([id])
  })

  test('a blocked call of a run is noted', async ($, on) => {
    const w = runWorld(on)
    await step($, 'q4')
    await agent($, { model: 'claude-sonnet-5-6' })
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'sonnet', effort: 'low', verdict: 'block', text: 'Blocked: a session running on Qwen4 may not call Claude Sonnet.' },
    ])
  })
})

describe('the old command of a run inside a local run', () => {
  const ID = 'bbbbbbbb-1111-2222-3333-444444444444'
  const RUN = `${DIR}/runs/${ID}`
  const both = config(c => {
    c.external = { url: 'https://provider.test/api', keyFile: null }
    c.localModels.modelx = {
      id: 'vendor/model-name',
      title: 'Model X',
      context: 0,
      loadsOnDemand: true,
      nicknames: [],
      runCommand: null,
      external: true,
    }
  })
  const files = (route: string): Record<string, string> => ({
    [CONFIG]: JSON.stringify(both),
    [`${RUN}/route.json`]: route,
  })
  const bash = ($: any, command: string) => $.tool.call({ tool: 'Bash', command })

  test('a model the caller may not use is denied, whatever the rows say', async ($, on) => {
    const w = world(on, {
      env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'qwen4' },
      files: files('{"family":"haiku","model":"modelx"}'),
    })
    const r = await bash($, `claude -p "Read x" --settings "${RUN}/settings.json" --session-id ${ID}`)
    expect(r.deny).toBe(render('callerModel', { caller: 'Qwen4', model: 'Model X' }))
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: null, verdict: 'block', text: 'Blocked: a session running on Qwen4 may not use Model X.' },
    ])
  })

  test('a model the caller may use passes', async ($, on) => {
    const w = world(on, {
      env: { PECKING_ORDER_RUN: '1', PECKING_ORDER_CALLER_KEY: 'qwen4' },
      files: files('{"family":"haiku","model":"qwen4"}'),
    })
    expect((await bash($, `claude -p "Read x" --settings "${RUN}/settings.json" --session-id ${ID}`)).deny).toBeUndefined()
    expect(w.ran).toHaveLength(1)
  })

  test('a run without the mark is left alone', async ($, on) => {
    const w = world(on, { files: files('{"family":"haiku","model":"modelx"}') })
    expect((await bash($, `claude -p "Read x" --settings "${RUN}/settings.json" --session-id ${ID}`)).deny).toBeUndefined()
    expect(w.ran).toHaveLength(1)
  })
})

describe('agent folders', () => {
  test('one that cannot be listed blocks nothing, and the others still count', async ($, on) => {
    const agents = `${CWD}/.claude/agents`
    const w = world(on, {
      files: withConfig({ [`${agents}/locked/x.md`]: 'x', [`${agents}/loud.md`]: agentFile('loud', 'effort: high') }),
      locked: [`${agents}/locked`],
    })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { subagent_type: 'quiet' })).deny).toBeUndefined()
    expect((await agent($, { subagent_type: 'loud', effort: undefined })).deny).toMatch('this call asks for high')
    expect(w.ran).toHaveLength(1)
  })
})

describe('the config file', () => {
  test('broken JSON uses the last good copy', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
    w.files.set(CONFIG, '{ broken')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
    expect(w.toasts).toEqual([])
  })

  test('without a good copy the defaults apply, said once', async ($, on) => {
    const w = world(on, { files: { [CONFIG]: '{ broken' } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    expect((await agent($, { effort: 'high' })).deny).toMatch('at most')
    expect(w.toasts).toEqual(['Pecking Order cannot read config.json. The default limits apply.'])
  })

  test('no file: the defaults, silently', async ($, on) => {
    const w = world(on, { files: {} })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    expect(w.toasts).toEqual([])
  })

  test('CLAUDE_CONFIG_DIR moves the folder', async ($, on) => {
    world(on, { env: { CLAUDE_CONFIG_DIR: '/cfg' }, files: { '/cfg/pecking-order/config.json': JSON.stringify(haikuLocal) } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
  })
})

describe('records', () => {
  test('gate.json at session start', async ($, on) => {
    const w = world(on)
    await $.session.start({ cwd: CWD, surface: null, isInteractive: true })
    expect(JSON.parse(w.files.get(`${DIR}/gate.json`)!)).toEqual({ version: '0.1.0', seenAt: NOW })
  })

  test('activity of sessions silent for more than 30 days goes at session start', async ($, on) => {
    const [old, young] = [`${DIR}/activity/old.json`, `${DIR}/activity/young.json`]
    const day = 86_400_000
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(config()), [old]: '[]', [young]: '[]' },
      written: { [old]: NOW - 31 * day, [young]: NOW - 29 * day, [CONFIG]: NOW - 400 * day },
    })
    await $.session.start({ cwd: CWD, surface: null, isInteractive: true })
    expect([old, young, CONFIG].map(path => w.files.has(path))).toEqual([false, true, true])
  })

  test('a fork let through by its name is noted; a typed one is not', async ($, on) => {
    const w = world(on)
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { subagent_type: 'fork', model: undefined, name: 'proactive-watch' })).deny).toBeUndefined()
    const line = { verdict: 'allow', family: 'sonnet', text: 'Allowed: a fork, because its name starts with proactive-.' }
    expect(w.activity()).toMatchObject([line])
    expect((await spawn($, { fork: true, subagentType: 'fork', model: undefined, name: 'proactive-watch' })).deny).toBeUndefined()
    expect(w.activity()).toMatchObject([line, line])
    await type($, 'fork this')
    await agent($, { subagent_type: 'fork', model: undefined, name: 'proactive-watch' })
    expect(w.activity()).toHaveLength(2)
  })

  test('usage.json from session.measure', async ($, on) => {
    const w = world(on)
    const rateLimits = [
      { kind: 'five_hour', percentUsed: 42 },
      { kind: 'seven_day', percentUsed: 18.5 },
    ]
    await $.session.measure({ context: { window: 1 }, rateLimits, changed: ['rateLimits'] })
    expect(JSON.parse(w.files.get(`${DIR}/usage.json`)!)).toEqual({ fiveHour: 42, sevenDay: 18.5, at: NOW })
    w.files.delete(`${DIR}/usage.json`)
    await $.session.measure({ context: { window: 1 }, rateLimits: [], changed: ['context'] })
    expect(w.files.has(`${DIR}/usage.json`)).toBe(false)
  })

  test('activity keeps the newest 200', async ($, on) => {
    const old = Array.from({ length: 200 }, (_, i) => ({ at: i, project: 'p', family: 'haiku', effort: 'low', verdict: 'block', text: 't' }))
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(config()), [`${DIR}/activity/${SID}.json`]: JSON.stringify(old) },
    })
    await step($, 'claude-sonnet-5-6')
    await agent($, { effort: 'high' })
    expect(w.activity()).toHaveLength(200)
    expect(w.activity()[0].at).toBe(1)
    expect(w.activity().at(-1).at).toBe(NOW)
  })
})

describe('a red box on a row', () => {
  test('typing the switch on a model red for the session row says so', async ($, on) => {
    const blocked = config(c => {
      c.profiles.normal.rows.sonnet.blocked = ['qwen4']
    })
    const w = world(on, { files: { [CONFIG]: JSON.stringify(blocked) } })
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on qwen4')
    expect(w.toasts).toEqual(['This session: all subagents go to Qwen4.', 'Qwen4 is blocked for Sonnet in the menu.'])
    // the switch still applies to families whose row does not block the model
    expect((await agent($)).deny).toMatch('Blocked: Haiku is routed to Qwen4, but the Splash server')
  })

  test('the switch and the row skip a model that is red for the family of the call', async ($, on) => {
    const blocked = config(c => {
      c.profiles.normal.rows.haiku = { ...c.profiles.normal.rows.haiku, local: 'qwen4', lastLocal: 'qwen4', blocked: ['qwen4'] }
    })
    const w = world(on, { files: { [CONFIG]: JSON.stringify(blocked) } })
    await step($, 'claude-sonnet-5-6')
    await type($, 'agents on qwen4')
    expect(w.toasts).toEqual(['This session: all subagents go to Qwen4.'])
    // haiku's row is red for qwen4: the call falls through to the Claude limits
    expect((await agent($)).deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
  })

  test('the row skips a red external box, and the activity says where the work went', async ($, on) => {
    const blocked = config(c => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.modelx = {
        id: 'vendor/model-name',
        title: 'Model X',
        context: 0,
        loadsOnDemand: true,
        nicknames: [],
        runCommand: null,
        external: true,
      }
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx', blocked: ['modelx'] }
    })
    const w = world(on, {
      files: { [CONFIG]: JSON.stringify(blocked), [`${DIR}/external.key`]: 'secret-key' },
      serves: ['q4'],
    })
    await step($, 'claude-sonnet-5-6')
    const r = await agent($)
    expect(r.deny).toMatch('Haiku subagents run on Qwen4 here.')
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'local', text: 'Model X is blocked for Haiku. Sent to Qwen4.' },
    ])
  })
})

describe('the old command of a run whose model is red now', () => {
  const ID = 'aaaaaaaa-1111-2222-3333-444444444444'
  const RUN = `${DIR}/runs/${ID}`
  const blocked = (change: (c: Config) => void = () => {}): Config =>
    config(c => {
      c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', blocked: ['qwen4'] }
      change(c)
    })
  const files = (change: (c: Config) => void = () => {}, route: string | null = `{"family":"haiku","model":"qwen4"}`): Record<string, string> => ({
    [CONFIG]: JSON.stringify(blocked(change)),
    ...(route === null ? {} : { [`${RUN}/route.json`]: route }),
  })
  const start = `--settings "${RUN}/settings.json" --session-id ${ID}`
  const resume = `--settings "${RUN}/settings.json" --resume ${ID}`
  const bash = ($: any, command: string) => $.tool.call({ tool: 'Bash', command })

  test('the start command is denied, with where the work goes, and noted', async ($, on) => {
    const w = world(on, { files: files() })
    const r = await bash($, `claude -p "Read x" ${start}`)
    expect(r.deny).toBe(render('routeBlocked', { family: 'Haiku', model: 'Qwen4', next: 'Claude' }))
    expect(r.result).toBeUndefined()
    expect(w.ran).toEqual([])
    expect(w.activity()).toEqual([
      { at: NOW, project: 'my project', family: 'haiku', effort: null, verdict: 'block', text: 'Blocked: Qwen4 is no longer used for Haiku subagents.' },
    ])
  })

  test('--resume is denied too', async ($, on) => {
    const w = world(on, { files: files() })
    const r = await bash($, `claude -p "Read x" ${resume}`)
    expect(r.deny).toBe(render('routeBlocked', { family: 'Haiku', model: 'Qwen4', next: 'Claude' }))
    expect(w.ran).toEqual([])
  })

  test('the next model is named when another box picks the row up', async ($, on) => {
    const w = world(on, {
      files: files(c => {
        c.external = { url: 'https://provider.test/api', keyFile: null }
        c.localModels.modelx = {
          id: 'vendor/model-name',
          title: 'Model X',
          context: 0,
          loadsOnDemand: true,
          nicknames: [],
          runCommand: null,
          external: true,
        }
        c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: 'modelx', blocked: ['qwen4'] }
      }),
    })
    const r = await bash($, `claude -p "Read x" ${start}`)
    expect(r.deny).toBe(render('routeBlocked', { family: 'Haiku', model: 'Qwen4', next: 'Model X' }))
  })

  test('reading the run folder, another command, no route file, and a broken one all pass', async ($, on) => {
    const w = world(on, { files: files() })
    for (const command of [
      `cat "${RUN}/task/task.md"`,
      `ls "${RUN}"`,
      'ls /tmp',
      `grep -r x "${RUN}/task"`,
    ]) {
      expect((await bash($, command)).deny, command).toBeUndefined()
    }
    expect(w.ran).toHaveLength(4)
  })

  test('a run without a route file passes', async ($, on) => {
    world(on, { files: files(() => {}, null) })
    expect((await bash($, `claude -p "Read x" ${start}`)).deny).toBeUndefined()
  })

  test('a run with a broken route file passes', async ($, on) => {
    world(on, { files: files(() => {}, '{ broken') })
    expect((await bash($, `claude -p "Read x" ${start}`)).deny).toBeUndefined()
  })

  test('the same model blocked for another family does not stop the run', async ($, on) => {
    world(on, {
      files: files(c => {
        c.profiles.normal.rows.haiku.blocked = undefined
        c.profiles.normal.rows.sonnet.blocked = ['qwen4']
      }),
    })
    expect((await bash($, `claude -p "Read x" ${start}`)).deny).toBeUndefined()
  })

  test('PowerShell is judged the same way', async ($, on) => {
    world(on, { files: files() })
    const r = await $.tool.call({ tool: 'PowerShell', command: `claude -p "Read x" ${start}` })
    expect(r.deny).toBe(render('routeBlocked', { family: 'Haiku', model: 'Qwen4', next: 'Claude' }))
  })

  test('an error in the hook lets the command through', async ($, on) => {
    world(on, { files: files(), storeFails: () => true })
    const r = await bash($, `claude -p "Read x" ${start}`)
    expect(r.deny).toBeUndefined()
  })
})

describe('Claude when the local server is offline', () => {
  // Haiku's row runs on Qwen4; the server does not respond unless the test says otherwise.
  const offline = (change: (c: Config) => void = () => {}) => ({
    [CONFIG]: JSON.stringify(
      config(c => {
        c.profiles.normal.claudeWhenOffline = true
        c.profiles.normal.rows.haiku.local = 'qwen4'
        change(c)
      }),
    ),
  })
  const RAN = { at: NOW, project: 'my project', family: 'haiku', effort: 'low', verdict: 'allow', text: 'Qwen4 is offline. Ran on Claude.' }
  const DOWN = 'Blocked: Haiku is routed to Qwen4, but the Splash server'
  const switched = { typed: { fork: false, families: [], effort: null }, sw: { target: 'qwen4', at: NOW }, seenAt: NOW }

  // One round of questions per call: the list, and once more because it was refused.
  const ROUND = 2

  test('the call runs on Claude, is noted, and the server was asked in one round', async ($, on) => {
    const w = world(on, { files: offline() })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    expect(w.ran).toEqual(['the task'])
    expect(w.activity()).toEqual([RAN])
    expect(w.fetched.length).toBe(ROUND)
  })

  test('the next call asks again', async ($, on) => {
    const options: World = { files: offline() }
    const w = world(on, options)
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBeUndefined()
    options.serves = ['q4']
    expect((await agent($)).deny).toMatch('Haiku subagents run on Qwen4 here.')
    expect(w.fetched.length).toBe(ROUND + 1)
  })

  test('with the setting off the call is blocked', async ($, on) => {
    const w = world(on, { files: offline(c => (c.profiles.normal.claudeWhenOffline = false)) })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch(DOWN)
    expect(w.ran).toEqual([])
  })

  test('the Claude rules apply: the maximum effort, none and cheaper models', async ($, on) => {
    const w = world(on, { files: offline() })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { effort: 'high' })).deny).toBe(render('effortTooHigh', { family: 'Haiku', max: 'medium', asked: 'high' }))
    expect(w.activity()[0]).toMatchObject({ verdict: 'block', text: 'Blocked: Haiku may run at medium at most, this call asks for high.' })
    w.files.set(CONFIG, offline(c => (c.profiles.normal.rows.haiku.effort = 'none'))[CONFIG]!)
    expect((await agent($)).deny).toBe(render('effortNone', { family: 'Haiku' }))
    await step($, 'claude-haiku-5-5')
    w.files.set(CONFIG, offline()[CONFIG]!)
    expect((await agent($)).deny).toBe(render('notLower', { caller: 'Haiku', family: 'Haiku' }))
    expect(w.ran).toEqual([])
    expect(w.activity().map((one: { verdict: string }) => one.verdict)).toEqual(['block', 'block', 'block'])
  })

  test('a session switch keeps the block', async ($, on) => {
    const w = world(on, { files: offline(), store: { [`session.${SID}`]: switched } })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch(DOWN)
    expect((await spawn($)).deny).toMatch('Workflow agents cannot run locally yet')
    expect(w.ran).toEqual([])
  })

  test('an external model keeps its block', async ($, on) => {
    const external = (c: Config) => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.far = { ...c.localModels.qwen4!, title: 'Far', external: true }
      c.profiles.normal.rows.haiku.external = 'far'
    }
    const w = world(on, { files: offline(external) })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('the external provider is not ready')
    expect(w.ran).toEqual([])
    expect(w.fetched).toEqual([])
  })

  test('a server that is up without the model keeps the block', async ($, on) => {
    world(on, { files: offline(), serves: ['other'] })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('does not offer that model')
  })

  test('a busy server is not offline', async ($, on) => {
    const w = world(on, { files: offline(), busy: true })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toBe(render('serverBusy', { family: 'Haiku', model: 'Qwen4', server: 'Splash' }))
    expect((await agent($, { isolation: 'worktree' })).deny).toMatch('cannot get its own worktree')
    expect((await spawn($)).deny).toMatch('Workflow agents cannot run locally yet')
    expect(w.ran).toEqual([])
  })

  test('a busy server hands out the command for a model it loads on demand', async ($, on) => {
    world(on, { files: offline(c => (c.localModels.qwen4!.loadsOnDemand = true)), busy: true })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($)).deny).toMatch('Haiku subagents run on Qwen4 here.')
  })

  test('a worktree call goes to Claude', async ($, on) => {
    const w = world(on, { files: offline() })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { isolation: 'worktree' })).deny).toBeUndefined()
    expect(w.activity()).toEqual([RAN])
    expect(w.fetched.length).toBe(ROUND)
  })

  test('a worktree call stays refused while the server is up', async ($, on) => {
    world(on, { files: offline(), serves: ['q4'] })
    await step($, 'claude-sonnet-5-6')
    expect((await agent($, { isolation: 'worktree' })).deny).toMatch('cannot get its own worktree')
  })

  test('a Workflow agent falls back the same way', async ($, on) => {
    const options: World = { files: offline() }
    const w = world(on, options)
    await step($, 'claude-sonnet-5-6')
    const started = await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })
    expect(started.deny).toBeUndefined()
    expect(w.activity()).toEqual([{ ...RAN, effort: null }])
    expect(await request($, started.agentId, 'claude-haiku-5-5', 'max')).toBe('')
    const wrong = (await spawn($)).agentId
    expect(await request($, wrong, 'claude-opus-5-5')).toBe(render('notLower', { caller: 'Sonnet', family: 'Opus' }))
    expect((await spawn($, { model: 'opus' })).deny).toMatch('Blocked:')
    options.serves = ['q4']
    expect((await spawn($)).deny).toMatch('Workflow agents cannot run locally yet')
  })

  // The whole path: tool.call falls back, agent.spawn takes its check over, turn.step judges again.
  test('a subagent that fell back is not stopped at its start', async ($, on) => {
    const w = world(on, { files: offline(), inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-haiku-5-5')).toBe('')
    expect(w.requests).toEqual([id])
    expect(w.fetched.length).toBe(ROUND)
  })

  test('a subagent that fell back is still stopped on a higher effort', async ($, on) => {
    const w = world(on, { files: offline(), inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-haiku-5-5', 'high')).toBe(render('effortTooHigh', { family: 'Haiku', max: 'medium', asked: 'high' }))
    expect(w.requests).toEqual([])
  })

  test('a subagent that fell back is still stopped on a wrong model, also one whose row is local', async ($, on) => {
    const both = offline(c => (c.profiles.normal.rows.sonnet.local = 'qwen4'))
    const w = world(on, { files: both, inside: e => spawning($)(e) })
    await step($, 'claude-sonnet-5-6')
    const id = (await agent($)).result
    expect(await request($, id, 'claude-sonnet-5-6')).toBe(NOT_LOWER)
    expect(w.requests).toEqual([])
  })
})
