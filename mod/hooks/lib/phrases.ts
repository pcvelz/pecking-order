import { FAMILY_LABEL } from '../generated/contracts'
import { applyAll, type AllTarget } from './config'
import { notice } from './messages'
import type { Config, LocalModel } from './types'

export type Phrase =
  | { scope: 'session' | 'all'; target: AllTarget }
  | { ambiguous: string[] }
  | { unclear: true } // meant as the switch, but not written as one
  | null

type Found = { at: number; phrase: NonNullable<Phrase> }

const START = '(?<![\\p{L}\\p{N}_-])'
const END = '(?![\\p{L}\\p{N}_-])'
// "all agents on", "all subagents on", "all the agents on"; anything else is this session.
const PREFIX = new RegExp(`${START}(all\\s+(?:the\\s+)?)?(?:sub[- ]?)?agents\\s+on(?=\\s)`, 'giu')
const NEGATION = new RegExp(`${START}(?:don['’]?t|not|never)${END}`, 'iu')
const CLAUSE_END = /[.!?](?=\s|$)|[\n,;:]|(?<![\p{L}\p{N}_-])but(?![\p{L}\p{N}_-])/giu
const SENTENCE_END = /([.!?])["'”’)\]*`]*(?=\s|$)|\n/g
// The words that may follow the name.
const FOLLOWERS = new Set(
  'please now again instead for and then from until only so because while this today'.split(' '),
)

const squash = (text: string) => text.toLowerCase().replace(/[\s._-]+/g, '')

// A negation counts earlier in the same clause.
function negated(text: string, at: number): boolean {
  const before = text.slice(0, at)
  let start = 0
  for (const end of before.matchAll(CLAUSE_END)) start = end.index + end[0].length
  return NEGATION.test(before.slice(start))
}

function asked(text: string, at: number): boolean {
  for (const end of text.matchAll(SENTENCE_END)) if (end.index >= at) return end[1] === '?'
  return false
}

const lineFrom = (text: string): string[] => (/^[^\n]*/.exec(text)?.[0] ?? '').split(/\s+/).filter(Boolean)
const punctuated = (token: string) => /[^\p{L}\p{N}]$/u.test(token)

// What comes after the name: the end, punctuation, or one of the followers.
function endsWell(next: string | undefined): boolean {
  if (next === undefined || /^[^\p{L}\p{N}]/u.test(next)) return true
  return FOLLOWERS.has(next.replace(/[^\p{L}\p{N}]+$/u, '').toLowerCase())
}

// Up to three words after "agents on", on the same line and in the same clause.
function nameWords(tokens: string[]): string[] {
  const words: string[] = []
  for (const token of tokens.slice(0, 3)) {
    const word = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (word === '') break
    words.push(word)
    if (/[.!?,;:)]["'”’]?$/.test(token)) break
  }
  return words
}

// The longest run of words that names a model, and how many words that was.
function matchModel(words: string[], models: Record<string, LocalModel>): { matches: [string, LocalModel][]; used: number } {
  for (let used = words.length; used > 0; used--) {
    const name = squash(words.slice(0, used).join(''))
    if (name.length < 3) continue
    const matches = Object.entries(models).filter(([key, model]) =>
      [key, model.title, model.id.split(/[\\/]/).pop()!, ...model.nicknames].some(n => squash(n).startsWith(name)),
    )
    if (matches.length > 0) return { matches, used }
  }
  return { matches: [], used: 0 }
}

// null: an ordinary sentence.
function named(tokens: string[], all: boolean, models: Record<string, LocalModel>): Phrase {
  const scope = all ? 'all' : 'session'
  const words = nameWords(tokens)
  const first = words[0]?.toLowerCase()
  let phrase: NonNullable<Phrase>
  let used = 1
  if (first === 'claude') {
    phrase = { scope, target: 'claude' }
  } else if (first === 'save' || first === 'normal') {
    if (!all) return null
    phrase = { scope, target: first }
  } else {
    const found = matchModel(words, models)
    if (found.matches.length === 0) return null
    used = found.used
    phrase =
      found.matches.length > 1
        ? { ambiguous: found.matches.map(([, model]) => model.title) }
        : { scope, target: { model: found.matches[0]![0] } }
  }
  return punctuated(tokens[used - 1]!) || endsWell(tokens[used]) ? phrase : { unclear: true }
}

// The last phrase that means something wins.
export function parsePhrase(text: string, models: Record<string, LocalModel>, extra: Config['extraPhrases']): Phrase {
  const found: Found[] = []
  const add = (at: number, phrase: Phrase) => {
    if (phrase !== null && !negated(text, at) && !asked(text, at)) found.push({ at, phrase })
  }

  for (const match of text.matchAll(PREFIX)) {
    add(match.index, named(lineFrom(text.slice(match.index + match[0].length)), match[1] !== undefined, models))
  }

  const own: [string, AllTarget][] = [
    ...Object.entries(extra.on)
      .filter(([, key]) => Object.hasOwn(models, key))
      .map(([phrase, key]): [string, AllTarget] => [phrase, { model: key }]),
    ...extra.off.map((phrase): [string, AllTarget] => [phrase, 'claude']),
  ]
  for (const [phrase, target] of own) {
    const words = phrase.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (words[0] === '') continue
    for (const match of text.matchAll(new RegExp(`${START}${words.join('\\s+')}${END}`, 'giu'))) {
      const rest = text.slice(match.index + match[0].length)
      const ends = /^[^\s\p{L}\p{N}]/u.test(rest) || endsWell(lineFrom(rest)[0])
      add(match.index, ends ? { scope: 'session', target } : { unclear: true })
    }
  }

  found.sort((a, b) => a.at - b.at)
  const meant = found.filter(({ phrase }) => !('unclear' in phrase))
  return (meant.length > 0 ? meant : found).pop()?.phrase ?? null
}

// What an "all agents on" phrase does. `offered` is null when the server does not respond.
export function planAll(config: Config, target: AllTarget, offered: string[] | null, now: number): { config: Config | null; notice: string } {
  if (config.server.kind === 'none' && (typeof target !== 'string' || target === 'save')) {
    return { config: null, notice: notice('noProvider') }
  }
  if (target === 'save' && offered === null) return { config: null, notice: notice('serverSilent') }
  const result = applyAll(config, target, offered ?? [], now)
  if (result.missing.length > 0) {
    const rows = result.missing.map(family => FAMILY_LABEL[family]).join(' and ')
    return { config: null, notice: notice('notOffered', { rows }) }
  }
  const saved =
    typeof target !== 'string'
      ? notice('savedLocal', { model: config.localModels[target.model]!.title })
      : target === 'claude'
        ? notice('savedClaude')
        : notice('savedProfile', { profile: target === 'save' ? 'Save' : 'Normal' })
  return { config: result.config, notice: saved }
}
