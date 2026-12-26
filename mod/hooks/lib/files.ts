// The config file and the other files under <Claude folder>/pecking-order.
import type { EngineInterface } from 'claude-code'
import { DEFAULT_CONFIG } from '../generated/contracts'
import { parseConfig } from './config'
import { notice } from './messages'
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

// Where the external provider's key lives: beside the config unless the config
// names a file, which may start with ~/.
export async function externalKeyFile($: EngineInterface, config: Config): Promise<string> {
  const set = config.external?.keyFile
  if (!set) return `${await dataDir($)}/external.key`
  if (set === '~' || set.startsWith('~/')) {
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (!home) throw new Error('no home folder')
    return `${home.replace(/\\/g, '/').replace(/\/+$/, '')}${set.slice(1)}`
  }
  return set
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
    $.ui.toast(notice('defaults'))
  }
  return DEFAULT_CONFIG
}

type Plan = (base: Config) => { config: Config | null; notice: string }

// Whether what is in the file now already holds our change.
function holds(text: string | null, plan: Plan): boolean {
  const now = text === null ? null : parseConfig(text)
  if (now === null) return false
  const again = plan(now).config
  return again !== null && JSON.stringify(again) === JSON.stringify(now)
}

// Reads the file again, lets `plan` change it, and writes it. A change made meanwhile is
// kept; one that overwrites ours is seen when reading back, and ours is applied to it.
export async function changeConfig($: EngineInterface, plan: Plan): Promise<string> {
  const path = `${await dataDir($)}/config.json`
  const tmp = `${path}.${await $.session.id()}.tmp`
  let renamed = false
  let phraseAt: number | null = null
  for (let attempt = 0; attempt <= 3; attempt++) {
    const before = await readIfThere($, path)
    const base = before === null ? DEFAULT_CONFIG : parseConfig(before)
    if (base === null) return notice('unreadable')
    if (attempt === 0) phraseAt = base.allAgentsAt
    const planned = plan(base)
    if (planned.config === null) return planned.notice
    // A phrase of another session came in between and was typed later: that one wins.
    if (base.allAgentsAt !== phraseAt && (base.allAgentsAt ?? 0) > (planned.config.allAgentsAt ?? 0)) return notice('later')
    const text = `${JSON.stringify(planned.config, null, 2)}\n`
    await $.fs.write(tmp, text)
    if ((await readIfThere($, path)) !== before) continue
    await $.fs.rename(tmp, path)
    renamed = true
    const after = await readIfThere($, path)
    if (after === text || holds(after, plan)) return planned.notice
  }
  return notice(renamed ? 'overwritten' : 'changing')
}
