import { MESSAGES } from '../generated/contracts'
import { FAMILIES } from './config'
import { NOTICES } from './messages'
import type { Typed } from './rules'
import type { Effort } from './types'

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

const PASTED = /<pasted_content\b[^>]*>[\s\S]*?(?:<\/pasted_content[^>]*>|$)/gi

// What the person typed: without pasted blocks and without copies of our own block messages.
export function cleanTyped(text: string): string {
  return OWN_TEXT.reduce((rest, pattern) => rest.replace(pattern, ' '), text.replace(PASTED, ' '))
}

// Letters, digits, _ and - bind: "fable-helper" is not "fable".
const BEFORE = '(?<![\\p{L}\\p{N}_-])'
const AFTER = '(?![\\p{L}\\p{N}_-])'
const word = (pattern: string) => new RegExp(`${BEFORE}(?:${pattern})${AFTER}`, 'iu')

const LEVELS = ['low', 'medium', 'high', 'xhigh'] as const // max never forces
const LEVEL = `(?:${LEVELS.join('|')})`
const LIST = `${LEVEL}(?:\\s*(?:,|/|or|and)\\s*${LEVEL})*`
const NOUN = '(?:effort|thinking|reasoning)'
const FAMILY = `(?:${FAMILIES.join('|')})`
const SEP = '[\\s:=]+'
// What may follow "opus high": the end, punctuation, or a word that keeps the effort sense.
const FOLLOWS =
  '(?=[ \\t]*(?:$|\\n)|[ \\t]*[^\\p{L}\\p{N}\\s_-]|\\s+-\\s' +
  `|\\s+(?:effort|thinking|reasoning|subagents?|agents?|please|for|and|to)${AFTER})`

// A level counts in its effort sense only.
const EFFORT_SENSE = [
  `${NOUN}${SEP}(?:at${SEP})?${LIST}`,
  `${LIST}${SEP}${NOUN}`,
  `${FAMILY}\\s+(?:(?:at|on)\\s+)?${LIST}${FOLLOWS}`,
].map(pattern => new RegExp(`${BEFORE}(?:${pattern})${AFTER}`, 'giu'))
const WHOLE_PROMPT = new RegExp(`^\\s*(${LEVEL})\\s*[.!]*\\s*$`, 'i')
const QUESTION = /\?["'”’)\]]*\s*$/

// "xhigh" is no English word, so it counts on its own, except in a question.
const bareXhigh = (text: string) =>
  text.split(/(?<=[.!?])\s+|\n+/).some(sentence => !QUESTION.test(sentence) && word('xhigh').test(sentence))

function typedEffort(text: string): Effort | null {
  const found = [
    ...EFFORT_SENSE.flatMap(pattern => text.match(pattern) ?? []),
    WHOLE_PROMPT.exec(text)?.[1] ?? '',
    bareXhigh(text) ? 'xhigh' : '',
  ]
  const words = found.join(' ').toLowerCase().split(/[^a-z]+/)
  const levels = LEVELS.filter(level => words.includes(level))
  return levels.length === 1 ? levels[0]! : null
}

export function readTyped(text: string): Typed {
  return {
    fork: word('fork|forked').test(text),
    families: FAMILIES.filter(family => word(family).test(text)),
    effort: typedEffort(text),
  }
}
