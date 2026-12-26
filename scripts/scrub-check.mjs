// Fails when a tracked file holds a home folder path or a word from the private word list.
// The list lives outside the repo, since it would itself publish the words.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const list = join(homedir(), '.config', 'pecking-order', 'scrub-words.txt')
const words = existsSync(list)
  ? readFileSync(list, 'utf8').split('\n').map((word) => word.trim().toLowerCase()).filter(Boolean)
  : []

// This machine's home folder, and any user folder of macOS or Windows.
const home = [homedir(), homedir().replaceAll('\\', '/')].map((path) => path.toLowerCase())
const userFolder = /(\/Users\/|[a-z]:[\\/]+Users[\\/]+)[a-z0-9._-]+/i

const found = []
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
for (const file of files) {
  const path = join(root, file)
  if (!existsSync(path)) continue // deleted, not yet staged
  const lines = [file, ...readFileSync(path, 'utf8').split('\n')]
  lines.forEach((line, index) => {
    const lower = line.toLowerCase()
    const where = index === 0 ? `${file} (name)` : `${file}:${index}`
    if (userFolder.test(line) || home.some((folder) => lower.includes(folder))) found.push(`${where}: home folder path`)
    for (const word of words) if (lower.includes(word)) found.push(`${where}: ${word}`)
  })
}

if (words.length === 0) console.log(`word list missing: ${join('~', '.config', 'pecking-order', 'scrub-words.txt')}`)
if (found.length > 0) {
  console.error(found.join('\n'))
  process.exit(1)
}
console.log('clean')
