// The model and effort an agent definition file sets.
import type { EngineInterface } from 'claude-code'
import { EFFORTS } from './config'
import { claudeDir, readIfThere } from './files'
import { familyOf } from './rules'
import type { Effort, Family } from './types'

export type Definition = { model: Family | null; effort: Effort | null }

type Parsed = Definition & { name: string | null }

function parse(text: string): Parsed {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const field = (key: string) =>
    new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head)?.[1]?.trim().replace(/^["']|["']$/g, '') || null
  const effort = field('effort')?.toLowerCase() as Effort | undefined
  return {
    name: field('name'),
    model: familyOf(field('model')), // "inherit" names no family
    effort: effort !== undefined && effort !== 'none' && EFFORTS.includes(effort) ? effort : null,
  }
}

// <dir>/<type>.md, else the file in <dir> whose name field is the type.
async function inFolder($: EngineInterface, dir: string, type: string): Promise<Definition | null> {
  if (!(await $.fs.exists(dir))) return null
  const direct = await readIfThere($, `${dir}/${type}.md`)
  if (direct !== null) return parse(direct)
  for (const file of await $.fs.list(dir)) {
    if (!file.name.endsWith('.md')) continue
    const parsed = parse(await $.fs.read(`${dir}/${file.name}`))
    if (parsed.name === type) return parsed
  }
  return null
}

async function pluginFolders($: EngineInterface, plugin: string, cwd: string): Promise<string[]> {
  const enabled = (await $.settings.read({ key: 'enabledPlugins' })) as Record<string, unknown> | undefined
  const text = await readIfThere($, `${await claudeDir($)}/plugins/installed_plugins.json`)
  if (text === null) return []
  type Install = { scope?: string; projectPath?: string; installPath?: string }
  const installed = (JSON.parse(text) as { plugins?: Record<string, Install[]> }).plugins ?? {}
  return Object.entries(installed).flatMap(([key, installs]) => {
    if (key.split('@')[0] !== plugin || !enabled?.[key]) return []
    const here = installs.find(i => i.projectPath && `${cwd}/`.startsWith(`${i.projectPath.replace(/\\/g, '/')}/`))
    const path = (here ?? installs.find(i => i.scope === 'user') ?? installs[0])?.installPath
    return path ? [`${path}/agents`] : []
  })
}

// .claude/agents from cwd upwards, then ~/.claude/agents; for plugin:type the enabled plugin's agents.
export async function findDefinition($: EngineInterface, type: string, cwd: string): Promise<Definition | null> {
  if (/[\\/]|\.\./.test(type)) return null
  const from = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  const colon = type.indexOf(':')
  const folders: string[] = []
  if (colon >= 0) {
    folders.push(...(await pluginFolders($, type.slice(0, colon), from)))
  } else {
    for (let dir = from; ; dir = dir.slice(0, dir.lastIndexOf('/'))) {
      folders.push(`${dir}/.claude/agents`)
      if (!dir.includes('/')) break
    }
    folders.push(`${await claudeDir($)}/agents`)
  }
  for (const folder of folders) {
    const found = await inFolder($, folder, type.slice(colon + 1))
    if (found !== null) return { model: found.model, effort: found.effort }
  }
  return null
}
