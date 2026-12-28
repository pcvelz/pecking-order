import { FAMILY_LABEL } from '../generated/contracts'
import { applyAll, anyProvider, modelRoutable, type AllTarget } from './config'
import { isReserved } from './models'
import { notice } from './messages'
import { asked, instructed, negated, quoted } from './sentence'
import type { Config, LocalModel } from './types'

export type Phrase =
  | { scope: 'session' | 'all'; target: AllTarget }
  | { scope: 'session'; unblock: boolean }
  | { ambiguous: string[] }
  | { unclear: true } // meant as the switch, but not written as one
  | null

type Found = { at: number; phrase: NonNullable<Phrase> }

const START = '(?<![\\p{L}\\p{N}_-])'
const END = '(?![\\p{L}\\p{N}_-])'
// The optional words before "agents on". Saved settings only for exactly "all"
// or "all the"; "all my agents" and anything else switch this session.
const PREFIX = new RegExp(`${START}((?:all\\s+)?(?:(?:the|my|our|your|these)\\s+)?)?(?:sub[- ]?)?agents\\s+on(?=\\s)`, 'giu')
// The words that may follow the name.
const FOLLOWERS =
  /^(?:please|now|again|instead|only|and|then|because|while|until|for now|for this|for the rest|from now on|from here|this session|this time)(?![\p{L}\p{N}])/iu
// Longer talk is not told that it did not switch.
const SHORT_MESSAGE = 12

const squash = (text: string) => text.toLowerCase().replace(/[\s._-]+/g, '')

const lineFrom = (text: string): string[] => (/^[^\n]*/.exec(text)?.[0] ?? '').split(/\s+/).filter(Boolean)
const punctuated = (token: string) => /[^\p{L}\p{N}]$/u.test(token)

// What comes after the name: the end, punctuation, or one of the followers.
function endsWell(after: string[]): boolean {
  return after.length === 0 || /^[^\p{L}\p{N}]/u.test(after[0]!) || FOLLOWERS.test(after.join(' '))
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
    // A model going by a reserved word is never matched: the phrase belongs to the switch.
    const matches = Object.entries(models).filter(
      ([key, model]) =>
        ![model.title, ...model.nicknames].some(isReserved) &&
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
  return punctuated(tokens[used - 1]!) || endsWell(tokens.slice(used)) ? phrase : { unclear: true }
}

// A phrase counts only when its clause is an instruction. The last one that counts wins.
export function parsePhrase(text: string, models: Record<string, LocalModel>, extra: Config['extraPhrases']): Phrase {
  const found: Found[] = []
  const add = (at: number, phrase: Phrase) => {
    if (phrase !== null && !negated(text, at) && !asked(text, at) && !quoted(text, at)) found.push({ at, phrase })
  }

  for (const match of text.matchAll(PREFIX)) {
    const prefix = match[1] ?? ''
    const phrase = named(lineFrom(text.slice(match.index + match[0].length)), /^all\s+(?:the\s+)?$/iu.test(prefix), models)
    // "all", "all the" and determiners belong to what stands before "agents on".
    const said = instructed(text, match.index + prefix.length)
    add(match.index, phrase === null || said ? phrase : { unclear: true })
  }

  // Built-in phrases back to Claude for this session; they need no custom config.
  for (const match of text.matchAll(new RegExp(`${START}(?:(?:(?:back\\s+to|use\\s+only)\\s+claude)|plain\\s+claude|local\\s+off)${END}`, 'giu'))) {
    const rest = text.slice(match.index + match[0].length)
    const ends = /^[^\s\p{L}\p{N}]/u.test(rest) || endsWell(lineFrom(rest))
    add(match.index, ends && instructed(text, match.index, true) ? { scope: 'session', target: 'claude' } : { unclear: true })
  }

  // Stop blocking subagents for this session, and its undo phrases.
  const unblockPatterns: [string, boolean][] = [
    [`${START}stop\\s+blocking\\s+(?:sub[- ]?)?agents${END}`, true],
    [`${START}(?:resume|start)\\s+blocking\\s+(?:sub[- ]?)?agents${END}`, false],
    [`${START}block\\s+(?:sub[- ]?)?agents\\s+again${END}`, false],
  ]
  for (const [source, unblock] of unblockPatterns) {
    for (const match of text.matchAll(new RegExp(source, 'giu'))) {
      const rest = text.slice(match.index + match[0].length)
      const ends = /^[^\s\p{L}\p{N}]/u.test(rest) || endsWell(lineFrom(rest))
      add(match.index, ends && instructed(text, match.index, true) ? { scope: 'session', unblock } : { unclear: true })
    }
  }

  // "ignore <model>": drops this session's local or external switch back to Claude.
  for (const match of text.matchAll(new RegExp(`${START}ignore${END}`, 'giu'))) {
    if (!instructed(text, match.index, true)) continue
    const tokens = lineFrom(text.slice(match.index + match[0].length))
    const words = nameWords(tokens)
    if (words.length === 0) continue
    const found = matchModel(words, models)
    if (found.used === 0 || found.matches.length === 0) continue
    const ends = punctuated(tokens[found.used - 1]!) || endsWell(tokens.slice(found.used))
    const phrase: Phrase =
      found.matches.length > 1
        ? { ambiguous: found.matches.map(([, model]) => model.title) }
        : { scope: 'session', target: 'claude' }
    add(match.index, ends ? phrase : { unclear: true })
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
      const ends = /^[^\s\p{L}\p{N}]/u.test(rest) || endsWell(lineFrom(rest))
      const said = ends && instructed(text, match.index, true)
      add(match.index, said ? { scope: 'session', target } : { unclear: true })
    }
  }

  found.sort((a, b) => a.at - b.at)
  const meant = found.filter(({ phrase }) => !('unclear' in phrase))
  if (meant.length > 0) return meant.pop()!.phrase
  return text.trim().split(/\s+/).length <= SHORT_MESSAGE ? (found.pop()?.phrase ?? null) : null
}

// What an "all agents on" phrase does. `offered` is null when a provider that
// had to be asked does not respond.
export function planAll(config: Config, target: AllTarget, offered: string[] | null, now: number): { config: Config | null; notice: string } {
  const usable =
    typeof target !== 'string' ? modelRoutable(config, target.model) : target === 'save' ? anyProvider(config) : true
  if ((typeof target !== 'string' || target === 'save') && !usable) {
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
