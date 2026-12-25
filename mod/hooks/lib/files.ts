// The config file and the other files under <Claude folder>/pecking-order.
import type { EngineInterface } from 'claude-code'
import { DEFAULT_CONFIG } from '../generated/contracts'
import { parseConfig } from './config'
import type { Config } from './types'

export async function claudeDir($: EngineInterface): Promise<string> {
  const set = await $.env.get('CLAUDE_CONFIG_DIR')
  if (set) return set.replace(/\\/g, '/').replace(/\/+$/, '')
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  if (!home) throw new Error('no home folder')
  return `${home.replace(/\\/g, '/').replace(/\/+$/, '')}/.claude`
}

export async function dataDir($: EngineInterface): Promise<string> {
  return `${await claudeDir($)}/pecking-order`
}

export async function readIfThere($: EngineInterface, path: string): Promise<string | null> {
  return (await $.fs.exists(path)) ? await $.fs.read(path) : null
}

// A reader never sees half a file: write beside it, then rename into place.
export async function writeWhole($: EngineInterface, path: string, text: string): Promise<void> {
  const tmp = `${path}.${await $.session.id()}.tmp`
  await $.fs.write(tmp, text)
  await $.fs.rename(tmp, path)
}

// The file; broken: the last good copy; without one: the defaults, said once per session.
export async function loadConfig($: EngineInterface): Promise<Config> {
  const path = `${await dataDir($)}/config.json`
  let text: string | null = null
  let config: Config | null = null
  try {
    text = await readIfThere($, path)
    if (text === null) return DEFAULT_CONFIG
    config = parseConfig(text)
  } catch {
    // unreadable: the same as broken
  }
  const kept = await $.store.get('lastGood')
  if (config !== null) {
    if (kept !== text) await $.store.set('lastGood', text)
    return config
  }
  const last = typeof kept === 'string' ? parseConfig(kept) : null
  if (last !== null) return last
  const warned = await $.state.get({ plugin: 'pecking-order', key: 'warned' })
  if (!warned.value) {
    await $.state.set({ plugin: 'pecking-order', key: 'warned' }, true)
    $.ui.toast('Pecking Order cannot read config.json. The default limits apply.')
  }
  return DEFAULT_CONFIG
}

// Reads the file again, lets `plan` change it, and writes it unless someone else did meanwhile.
export async function changeConfig(
  $: EngineInterface,
  plan: (base: Config) => { config: Config | null; notice: string },
): Promise<string> {
  const path = `${await dataDir($)}/config.json`
  const tmp = `${path}.${await $.session.id()}.tmp`
  for (let attempt = 0; attempt <= 3; attempt++) {
    const before = await readIfThere($, path)
    const base = before === null ? DEFAULT_CONFIG : parseConfig(before)
    if (base === null) return 'config.json cannot be read. Nothing changed.'
    const { config, notice } = plan(base)
    if (config === null) return notice
    await $.fs.write(tmp, `${JSON.stringify(config, null, 2)}\n`)
    if ((await readIfThere($, path)) !== before) continue
    await $.fs.rename(tmp, path)
    return notice
  }
  return 'config.json kept changing while it was being saved. Nothing changed.'
}
