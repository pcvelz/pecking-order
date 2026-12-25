import { FAMILY_LABEL } from '../generated/contracts'
import { applyAll, type AllTarget } from './config'
import type { Config, LocalModel } from './types'

export type Phrase = { scope: 'session' | 'all'; target: AllTarget } | { ambiguous: string[] } | null

type Found = { at: number; phrase: NonNullable<Phrase> }

const START = '(?<![\\p{L}\\p{N}_-])'
const END = '(?![\\p{L}\\p{N}_-])'
// "all agents on", "all subagents on", "all the agents on"; anything else is this session.
const PREFIX = new RegExp(`${START}(all\\s+(?:the\\s+)?)?(?:sub[- ]?)?agents\\s+on(?=\\s)`, 'giu')
const NEGATION = new RegExp(`${START}(?:don['’]?t|not|never)${END}`, 'iu')
const SENTENCE_END = /[.!?](?=\s)|\n/g

const squash = (text: string) => text.toLowerCase().replace(/[\s._-]+/g, '')

function negated(text: string, at: number): boolean {
  const before = text.slice(0, at)
  let start = 0
  for (const end of before.matchAll(SENTENCE_END)) start = end.index + 1
  return NEGATION.test(before.slice(start))
}

// Up to three words after "agents on", on the same line and in the same clause.
function nameWords(rest: string): string[] {
  const words: string[] = []
  for (const raw of (/^\s*([^\n]*)/.exec(rest)?.[1] ?? '').split(/\s+/).slice(0, 3)) {
    const word = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (word !== '') words.push(word)
    if (/[.!?,;:)]["'”’]?$/.test(raw)) break
  }
  return words
}

function matchModel(words: string[], models: Record<string, LocalModel>): [string, LocalModel][] {
  for (let count = words.length; count > 0; count--) {
    const name = squash(words.slice(0, count).join(''))
    if (name.length < 3) continue
    const matches = Object.entries(models).filter(([key, model]) =>
      [key, model.title, model.id.split(/[\\/]/).pop()!, ...model.nicknames].some(n => squash(n).startsWith(name)),
    )
    if (matches.length > 0) return matches
  }
  return []
}

function named(words: string[], all: boolean, models: Record<string, LocalModel>): Phrase {
  const scope = all ? 'all' : 'session'
  const first = words[0]?.toLowerCase()
  if (first === 'claude') {
    // "agents on Claude Code" is about the program, not about the switch.
    return /^code(?![\p{L}])/iu.test(words[1] ?? '') ? null : { scope, target: 'claude' }
  }
  if (first === 'save' || first === 'normal') return all ? { scope, target: first } : null
  const matches = matchModel(words, models)
  if (matches.length > 1) return { ambiguous: matches.map(([, model]) => model.title) }
  return matches.length === 1 ? { scope, target: { model: matches[0]![0] } } : null
}

// The last phrase that means something wins.
export function parsePhrase(text: string, models: Record<string, LocalModel>, extra: Config['extraPhrases']): Phrase {
  const found: Found[] = []
  const add = (at: number, phrase: Phrase) => {
    if (phrase !== null && !negated(text, at)) found.push({ at, phrase })
  }

  for (const match of text.matchAll(PREFIX)) {
    add(match.index, named(nameWords(text.slice(match.index + match[0].length)), match[1] !== undefined, models))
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
      add(match.index, { scope: 'session', target })
    }
  }

  return found.sort((a, b) => a.at - b.at).pop()?.phrase ?? null
}

// What an "all agents on" phrase does. `offered` is null when the server does not respond.
export function planAll(config: Config, target: AllTarget, offered: string[] | null, now: number): { config: Config | null; notice: string } {
  if (target === 'save' && offered === null) {
    return { config: null, notice: 'The local server is not responding. Nothing changed.' }
  }
  const result = applyAll(config, target, offered ?? [], now)
  if (result.missing.length > 0) {
    const rows = result.missing.map(family => FAMILY_LABEL[family]).join(' and ')
    return {
      config: null,
      notice: `No local model that is offered now for ${rows}. Pick one in Pecking Order. Nothing changed.`,
    }
  }
  const what =
    typeof target !== 'string'
      ? `all subagents go to ${config.localModels[target.model]!.title}`
      : target === 'claude'
        ? 'local subagents are off'
        : `the ${target === 'save' ? 'Save' : 'Normal'} profile is on`
  return { config: result.config, notice: `Saved for every session: ${what}.` }
}
