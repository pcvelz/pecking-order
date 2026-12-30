// The menu app rides in the plugin and installs itself; the gate only asks it to, once per version.
import type { EngineInterface } from 'claude-code'
import { dataDir, readIfThere } from './files'

const PROGRAM = 'menu/macos/Pecking Order.app/Contents/MacOS/pecking-order'

// What menu.json says the installed menu is; missing or broken counts as nothing.
async function installedVersion($: EngineInterface): Promise<string | null> {
  const text = await readIfThere($, `${await dataDir($)}/menu.json`)
  if (text === null) return null
  try {
    const record = JSON.parse(text) as { version?: unknown }
    return typeof record.version === 'string' ? record.version : null
  } catch {
    return null
  }
}

export async function installMenu($: EngineInterface, isInteractive: boolean): Promise<void> {
  try {
    if (!isInteractive) return
    if ((await $.session.info()).platform !== 'macos') return
    if ((await $.env.get('SSH_CONNECTION')) || (await $.env.get('SSH_TTY'))) return
    if ((await $.env.get('PECKING_ORDER_RUN')) === '1') return
    const program = `${$.plugin.root}/${PROGRAM}`
    if (!(await $.fs.exists(program))) return
    const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version: string }
    if ((await installedVersion($)) === manifest.version) return
    const { exitCode, stderr } = await $.process.run([program, '--install'], { timeoutMs: 60_000 })
    if (exitCode !== 0) $.ui.log(`the menu could not be installed: ${stderr.split('\n')[0] ?? ''}`)
  } catch {
    $.ui.log('the menu could not be installed')
  }
}
