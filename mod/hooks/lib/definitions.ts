// The model and effort an agent definition file sets. A file counts only when
// Claude Code would load it under that type; a file name alone proves nothing.
import type { EngineInterface } from 'claude-code'
import { claudeDir, readIfThere } from './files'
import { effortOf, familyOf } from './rules'
import type { Effort, Family } from './types'

export type Definition = { model: Family | null; effort: Effort | null }

type Parsed = Definition & { name: string | null; described: boolean }

type AgentFile = { path: string; folders: string[]; stem: string }

function parse(text: string): Parsed {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const field = (key: string) =>
    new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head)?.[1]?.trim().replace(/^["']|["']$/g, '') || null
  return {
    name: field('name'),
    described: /^description:[ \t]*(?:\S|\r?\n[ \t]+\S)/m.test(head),
    model: familyOf(field('model')), // "inherit" names no family
    effort: effortOf(field('effort')),
  }
}

// Every .md file under dir, subfolders included, as Claude Code reads them. A folder that
// cannot be listed counts as empty: one of them must not block every subagent, and the
// check at a subagent's first request still sees the model it really gets.
async function agentFiles($: EngineInterface, dir: string, folders: string[]): Promise<AgentFile[]> {
  const found: AgentFile[] = []
  for (const entry of await $.fs.list(dir).catch(() => [])) {
    const path = `${dir}/${entry.name}`
    if (entry.name.endsWith('.md') && entry.kind !== 'dir') {
      found.push({ path, folders, stem: entry.name.slice(0, -3) })
    } else if (entry.kind !== 'file' && folders.length < 5) {
      found.push(...(await agentFiles($, path, [...folders, entry.name])))
    }
  }
  return found
}

// The first file in dir that Claude Code would load as `type`.
async function inFolder($: EngineInterface, dir: string, type: string, ofPlugin: boolean): Promise<Definition | null> {
  if (!(await $.fs.exists(dir))) return null
  for (const file of await agentFiles($, dir, [])) {
    let text: string
    try {
      text = await $.fs.read(file.path)
    } catch {
      continue // unreadable or a dangling link: not a definition
    }
    const parsed = parse(text)
    // A plugin's agent goes by its name or else its file name, behind its subfolders.
    // Any other needs a name and a description.
    const loadedAs = ofPlugin
      ? [...file.folders, parsed.name ?? file.stem].join(':')
      : parsed.described ? parsed.name : null
    if (loadedAs === type) return { model: parsed.model, effort: parsed.effort }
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
    const found = await inFolder($, folder, type.slice(colon + 1), colon >= 0)
    if (found !== null) return found
  }
  return null
}
