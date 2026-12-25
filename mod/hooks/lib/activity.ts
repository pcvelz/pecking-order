// The records the settings window reads: activity, gate.json and usage.json.
import type { EngineInterface } from 'claude-code'
import { dataDir, readIfThere, writeWhole } from './files'
import type { Effort, Family } from './types'

export type Entry = {
  at: number
  project: string
  family: Family | null
  effort: Effort | null
  verdict: 'allow' | 'block' | 'local'
  text: string
}

// Parallel calls of one session take turns, so no entry is lost.
let queue: Promise<void> = Promise.resolve()

async function append($: EngineInterface, entry: Omit<Entry, 'at' | 'project'>): Promise<void> {
  const path = `${await dataDir($)}/activity/${await $.session.id()}.json`
  let entries: unknown = []
  try {
    entries = JSON.parse((await readIfThere($, path)) ?? '[]')
  } catch {
    // a broken record file starts again
  }
  const project = (await $.session.cwd()).split(/[\\/]/).filter(Boolean).pop() ?? ''
  const all = [...(Array.isArray(entries) ? entries : []), { at: await $.clock.now(), project, ...entry }]
  await writeWhole($, path, JSON.stringify(all.slice(-200))) // oldest first
}

// A record that cannot be written changes no verdict.
export function note($: EngineInterface, entry: Omit<Entry, 'at' | 'project'>): Promise<void> {
  queue = queue.then(() => append($, entry)).catch(() => $.ui.log('the activity record could not be written'))
  return queue
}

const KEPT_MS = 30 * 86_400_000

// The records of sessions that noted nothing for 30 days. Cleaning up never gets in the way.
export async function dropOldActivity($: EngineInterface): Promise<void> {
  try {
    const dir = `${await dataDir($)}/activity`
    if (!(await $.fs.exists(dir))) return
    const now = await $.clock.now()
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json') || now - entry.mtimeMs <= KEPT_MS) continue
      await $.fs.remove(`${dir}/${entry.name}`)
    }
  } catch {
    $.ui.log('old activity records could not be removed')
  }
}

export async function noteGate($: EngineInterface): Promise<void> {
  const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version: string }
  const record = { version: manifest.version, seenAt: await $.clock.now() }
  await writeWhole($, `${await dataDir($)}/gate.json`, JSON.stringify(record))
}

export async function noteUsage($: EngineInterface, limits: { kind: string; percentUsed: number }[]): Promise<void> {
  const used = (kind: string) => limits.find(limit => limit.kind === kind)?.percentUsed ?? null
  const fiveHour = used('five_hour')
  const sevenDay = used('seven_day')
  if (fiveHour === null && sevenDay === null) return
  const record = { fiveHour, sevenDay, at: await $.clock.now() }
  await writeWhole($, `${await dataDir($)}/usage.json`, JSON.stringify(record))
}
