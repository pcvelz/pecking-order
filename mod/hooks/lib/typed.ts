import { MESSAGES } from '../generated/contracts'
import { FAMILIES } from './config'
import { NOTICES } from './messages'
import type { Typed } from './rules'
import { asked, negated, ordered } from './sentence'
import type { Effort, Family } from './types'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// One line of a message as a pattern: any value in a placeholder, any wrapping between words.
function linePattern(line: string): string {
  return line
    .split(/(\{\w+\}|\s+)/)
    .filter(part => part !== '')
    .map(part => (/^\s+$/.test(part) ? '\\s+' : /^\{\w+\}$/.test(part) ? '[^\\n]*?' : escape(part)))
    .join('')
    .replace(/\\\.$/, '\\.(?!\\w)') // a value may hold a dot itself
}

// Every line of every message, notice and status line; the line that introduces a
// command takes the command with it.
const OWN_TEXT: RegExp[] = [...Object.values(MESSAGES), ...Object.values(NOTICES).map(line => [line])].flatMap(lines =>
  lines.flatMap((line, i) => {
    if (line === '{command}') return []
    const command = lines[i + 1] === '{command}' ? '(?:[^\\n]*\\n[^\\n]*)' : ''
    return [new RegExp(linePattern(line) + command, 'g')]
  }),
)

// A script that types into the session marks its line with [dm]: nobody typed that.
export const automatic = (text: string): boolean => /^\s*\[dm\](?=\s|$)/i.test(text)

const PASTED = /<pasted_content\b[^>]*>[\s\S]*?(?:<\/pasted_content[^>]*>|$)/gi

// What the person typed: without pasted blocks and without copies of our own block messages.
export function cleanTyped(text: string): string {
  return OWN_TEXT.reduce((rest, pattern) => rest.replace(pattern, ' '), text.replace(PASTED, ' '))
}

// Letters, digits, _ and - bind: "fable-helper" is not "fable".
const BEFORE = '(?<![\\p{L}\\p{N}_-])'
const AFTER = '(?![\\p{L}\\p{N}_-])'
const word = (pattern: string) => new RegExp(`${BEFORE}(?:${pattern})${AFTER}`, 'iu')

const LEVEL = '(?:low|medium|high|xhigh)' // max is never unlocked
const FAMILY = `(?:${FAMILIES.join('|')})`
const NOUN = '(?:effort|thinking|reasoning)'
// With "at" or "on" in between ("opus at high risk") the level must end there, or be
// followed by a word that keeps its effort sense.
const FOLLOWS =
  '(?=[ \\t]*(?:$|\\n)|[ \\t]*[^\\p{L}\\p{N}\\s_-]|\\s+-\\s' +
  `|\\s+(?:effort|thinking|reasoning|subagents?|agents?|please|for)${AFTER})`
// What may stand between a model's name and its level: a version and an agent word, as in
// "sonnet 5.6 medium" and "opus subagent medium". No other words: "the Opus 4 series, that in
// high context" names no effort.
const BETWEEN = '(?:[ \\t]+\\d+(?:\\.\\d+)?)?(?:[ \\t]+(?:sub[- ]?)?agents?)?'
// A level right behind a model's name counts whatever follows: "opus medium", "opus: medium".
const PAIR = new RegExp(
  `${BEFORE}(${FAMILY})${BETWEEN}(?:[ \\t:=]+(?:${NOUN}[ \\t:=]+)?(${LEVEL})${AFTER}|\\s+(?:at|on)\\s+(${LEVEL})${AFTER}${FOLLOWS})`,
  'giu',
)
// A second level right behind the first: "haiku medium to high", "opus low/medium".
const SECOND = new RegExp(`^\\s*,?\\s*(?:/|(?:or|and|to)\\s)\\s*(${LEVEL})${AFTER}`, 'iu')

// The effort typed right behind a model's name, per model. An effort without a model
// allows nothing. With two levels for one model it is unclear which is meant: then only
// the name counts.
function typedEfforts(text: string): Partial<Record<Family, Effort>> {
  const found = new Map<Family, Effort | null>()
  for (const match of text.matchAll(PAIR)) {
    if (negated(text, match.index)) continue
    // "is opus high better?" asks about it, "can you dispatch opus high?" asks for it.
    if (asked(text, match.index) && !ordered(text, match.index)) continue
    const family = match[1]!.toLowerCase() as Family
    const level = (match[2] ?? match[3])!.toLowerCase() as Effort
    const second = SECOND.exec(text.slice(match.index + match[0].length))?.[1]?.toLowerCase() ?? level
    const unclear = second !== level || (found.has(family) && found.get(family) !== level)
    found.set(family, unclear ? null : level)
  }
  return Object.fromEntries([...found].filter(([, level]) => level !== null))
}

// A word that allows something, unless it is refused: "don't fork that". A question counts,
// since "can you fork this?" asks for it.
const allowed = (text: string, words: string) =>
  [...text.matchAll(new RegExp(word(words), 'giu'))].some(match => !negated(text, match.index))

export function readTyped(text: string): Typed {
  return {
    fork: allowed(text, 'fork|forked'),
    families: FAMILIES.filter(family => allowed(text, family)),
    efforts: typedEfforts(text),
  }
}
