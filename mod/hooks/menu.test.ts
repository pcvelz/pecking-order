import { describe, expect, mock, test } from 'claude-code/testing'

const DIR = '/home/u/.claude/pecking-order'
const CWD = '/work/my project'
const SID = 'sid-12345678'
const NOW = 100_000_000_000
const VERSION = '0.1.0'
const APP = 'menu/macos/Pecking Order.app/Contents/MacOS/pecking-order'

type World = {
  platform?: string
  env?: Record<string, string>
  files?: Record<string, string> // what is under the data folder
  noApp?: boolean // the bundled program is not there
  runResult?: { exitCode: number; stdout: string; stderr: string }
  runThrows?: boolean
}

// Everything beneath the mod: files in memory, the runs it was asked for, the lines it logged.
function world(on: any, w: World = {}) {
  const files = new Map(Object.entries(w.files ?? {}))
  const logged: string[] = []
  const ran: string[][] = []
  const store = new Map<string, unknown>()
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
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
  mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: CWD }))
  on('session.info', () => ({ value: { platform: w.platform ?? 'macos' } }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({
    value: files.has(e.path) || (!w.noApp && e.path.endsWith(`/${APP}`)),
  }))
  on('fs.read', (_: unknown, e: { path: string }) => {
    if (e.path.endsWith('/.claude-plugin/plugin.json')) return { value: JSON.stringify({ version: VERSION }) }
    const text = files.get(e.path)
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: text }
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.rename', (_: unknown, e: { from: string; to: string }) => {
    files.set(e.to, files.get(e.from)!)
    files.delete(e.from)
    return { value: undefined }
  })
  on('fs.list', (_: unknown, e: { path: string }) => ({ value: [] }))
  on('fs.remove', (_: unknown, e: { path: string }) => ({ value: files.delete(e.path) }))
  on('ui.log', (_: unknown, e: { text?: string }) => {
    logged.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    ran.push(e.argv)
    if (w.runThrows) throw new Error('run down')
    return { value: w.runResult ?? { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  return { files, logged, ran }
}

const start = ($: any, isInteractive = true) => $.session.start({ cwd: CWD, surface: null, isInteractive })
const menu = (version: string) => ({ [`${DIR}/menu.json`]: JSON.stringify({ version }) })

describe('the menu installs itself at session start', () => {
  test('a first start on macOS runs the bundled program with --install', async ($, on) => {
    const w = world(on)
    await start($)
    expect(w.ran).toHaveLength(1)
    expect(w.ran[0]![1]).toBe('--install')
    expect(w.ran[0]![0]).toMatch(new RegExp(`${APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    expect(w.logged).toEqual([])
  })

  test('the same version in menu.json runs nothing', async ($, on) => {
    const w = world(on, { files: menu(VERSION) })
    await start($)
    expect(w.ran).toEqual([])
  })

  test('an older version runs it', async ($, on) => {
    const w = world(on, { files: menu('0.0.9') })
    await start($)
    expect(w.ran).toHaveLength(1)
  })

  test('a broken menu.json runs it', async ($, on) => {
    const w = world(on, { files: { [`${DIR}/menu.json`]: '{ broken' } })
    await start($)
    expect(w.ran).toHaveLength(1)
  })

  test('Linux runs nothing', async ($, on) => {
    const w = world(on, { platform: 'linux' })
    await start($)
    expect(w.ran).toEqual([])
  })

  test('a session that is not interactive runs nothing', async ($, on) => {
    const w = world(on)
    await start($, false)
    expect(w.ran).toEqual([])
  })

  test('an SSH session runs nothing', async ($, on) => {
    const w = world(on, { env: { SSH_CONNECTION: '1 2 3 4' } })
    await start($)
    expect(w.ran).toEqual([])
  })

  test('an SSH_TTY session runs nothing', async ($, on) => {
    const w = world(on, { env: { SSH_TTY: '/dev/pts/0' } })
    await start($)
    expect(w.ran).toEqual([])
  })

  test('one of our own local runs runs nothing', async ($, on) => {
    const w = world(on, { env: { PECKING_ORDER_RUN: '1' } })
    await start($)
    expect(w.ran).toEqual([])
  })

  test('without the bundled app nothing runs', async ($, on) => {
    const w = world(on, { noApp: true })
    await start($)
    expect(w.ran).toEqual([])
    expect(w.logged).toEqual([])
  })

  test('a failing exit code leaves the session start working and logs one line', async ($, on) => {
    const w = world(on, { runResult: { exitCode: 1, stdout: '', stderr: 'first line\nsecond line' } })
    await start($)
    expect(w.ran).toHaveLength(1)
    expect(w.logged).toEqual(['the menu could not be installed: first line'])
  })

  test('a rejecting process.run leaves the session start working and logs one line', async ($, on) => {
    const w = world(on, { runThrows: true })
    await start($)
    expect(w.ran).toHaveLength(1)
    expect(w.logged).toEqual(['the menu could not be installed'])
  })
})
