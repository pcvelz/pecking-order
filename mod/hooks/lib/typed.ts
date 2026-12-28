import { MESSAGES } from '../generated/contracts'
import { FAMILIES } from './config'
import { NOTICES } from './messages'
import type { Typed } from './rules'
import { asked, negated } from './sentence'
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

const LEVELS = ['low', 'medium', 'high', 'xhigh'] as const // max never forces
const LEVEL = `(?:${LEVELS.join('|')})`
const LIST = `${LEVEL}(?:\\s*(?:,|/|or|and)\\s*${LEVEL})*`
const NOUN = '(?:effort|thinking|reasoning)'
const FAMILY = `(?:${FAMILIES.join('|')})`
const SEP = '[\\s:=]+'
// What may follow: the end, punctuation, or a word that keeps the effort sense.
const FOLLOWS =
  '(?=[ \\t]*(?:$|\\n)|[ \\t]*[^\\p{L}\\p{N}\\s_-]|\\s+-\\s' +
  `|\\s+(?:effort|thinking|reasoning|subagents?|agents?|please|for)${AFTER})`

// A level counts in its effort sense only.
const SENSES = [
  `${NOUN}${SEP}(?:at${SEP})?${LIST}`,
  `${LIST}${SEP}${NOUN}`,
  `${FAMILY}\\s+(?:(?:at|on)\\s+)?${LIST}`,
]
const pattern = (source: string) => new RegExp(`${BEFORE}(?:${source})`, 'giu')
const NAMED = SENSES.map(sense => pattern(`${sense}${AFTER}`)) // wherever it stands
// A typed pair the sentence carries on with: "fable high to trim it". After "to" or "and"
// no second level may follow, so "haiku medium to high" stays unclear; "and" only counts
// behind a start verb, so "opus high and fast" stays free.
const CARRY = 'on|in|with|as|so|because|while|when|if|that|this|now|again|once|here|then|only|just|instead|by|from'
const NOSECOND = `(?!\\s+${LEVEL}${AFTER})`
const STARTVERB = `(?:dispatch|use|run|start|spawn|launch|send)(?:\\s+(?:please|a|an|one|the|another|my|our))*\\s+`
const CARRYON = pattern(
  `${FAMILY}\\s+${LIST}\\s+(?:${CARRY}|to${NOSECOND})${AFTER}|${STARTVERB}${FAMILY}\\s+${LIST}\\s+and${NOSECOND}${AFTER}`,
)
const FORCING = [...SENSES.map(sense => pattern(`${sense}${AFTER}${FOLLOWS}`)), CARRYON]
const WHOLE_PROMPT = new RegExp(`^\\s*(${LEVEL})\\s*[.!]*\\s*$`, 'i')

const levelsIn = (found: string[]) => {
  const words = found.join(' ').toLowerCase().split(/[^a-z]+/)
  return LEVELS.filter(level => words.includes(level))
}

// Matches that are not negated or questioned in their clause.
const meant = (text: string, patterns: RegExp[]) =>
  patterns.flatMap(p =>
    [...text.matchAll(p)]
      .filter(match => !negated(text, match.index) && !asked(text, match.index))
      .map(match => match[0]),
  )

function typedEffort(text: string): Effort | null {
  // "xhigh" is no English word, so it counts on its own, except in a question.
  const xhigh = [...text.matchAll(pattern(`xhigh${AFTER}`))].some(
    match => !negated(text, match.index) && !asked(text, match.index),
  )
  const forced = levelsIn([...meant(text, FORCING), WHOLE_PROMPT.exec(text)?.[1] ?? '', xhigh ? 'xhigh' : ''])
  // A second level named anywhere makes it unclear which one is meant.
  const unclear = levelsIn(meant(text, NAMED)).some(level => !forced.includes(level))
  return forced.length === 1 && !unclear ? forced[0]! : null
}

// A word that allows something, unless it is refused: "don't fork that". A question counts,
// since "can you fork this?" asks for it.
const allowed = (text: string, words: string) =>
  [...text.matchAll(new RegExp(word(words), 'giu'))].some(match => !negated(text, match.index))

export function readTyped(text: string): Typed {
  return {
    fork: allowed(text, 'fork|forked'),
    families: FAMILIES.filter(family => allowed(text, family)),
    effort: typedEffort(text),
  }
}
