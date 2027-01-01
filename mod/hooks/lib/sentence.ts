// How a place in a message is meant: negated, asked, quoted or instructed.
// Shared by the typed phrases and the effort words.

const END = '(?![\\p{L}\\p{N}_-])'
const FILLERS = '(?:(?:please|ok|okay|yes|now|then|and|so|also|just|but)\\s+)*'
const VERB = '(?:run|put|set|switch|move|keep|use|have|let)\\s+'
const DETERMINED = '(?:all\\s+)?(?:of\\s+)?(?:(?:the|my|our|your|these)\\s+)?'

const NEGATION = new RegExp(
  "(?<![\\p{L}\\p{N}_-])(?:no|not|never|without|stop|cannot|(?:don|can|won|shouldn|mustn|doesn|didn)['’]?t)" + END,
  'iu',
)
// An arrow ends a clause too: what stands behind it is the instruction itself, so the "not" in
// "skip what is not ours => opus medium" refuses nothing.
const CLAUSE_END = /[.!?](?=\s|$)|[\n,;:→⇒]|[=-]>|(?<![\p{L}\p{N}_-])but(?![\p{L}\p{N}_-])/giu
const SENTENCE_END = /([.!?]+)["'”’)\]*`]*(?=\s|$)|\n/g
const QUESTION_WORD = new RegExp(
  `^${FILLERS}(?:why|how|what|when|which|is|are|do|does|did|can|could|should|would)(?![\\p{L}\\p{N}'’])`,
  'iu',
)
// The one question that is an instruction: "can you run ...", "can we dispatch ...".
const REQUEST = new RegExp(
  `^${FILLERS}(?:can|could)\\s+(?:you|we)\\s+${FILLERS}(?:${VERB}|(?:dispatch|start|spawn|launch|send)\\s+)`,
  'iu',
)

// What an instruction may hold before "agents on": fillers, a verb, "all" with a
// determiner ("all the agents on ..." needs no verb), and which agents.
const INSTRUCTION = new RegExp(
  `^${FILLERS}(?:(?:(?:can|could)\\s+you\\s+${FILLERS})?${VERB}${DETERMINED}|(?:all\\s+(?:(?:of|the|my|our|your|these)\\s+)?)?)$`,
  'iu',
)
// Before a phrase of the user's own: fillers, or a request.
const LEAD_IN = new RegExp(`^${FILLERS}(?:(?:can|could)\\s+you\\s+${FILLERS})?$`, 'iu')

const trimStart = (text: string) => text.replace(/^[^\p{L}\p{N}]+/u, '')

// The clause up to `at`.
function clauseBefore(text: string, at: number): string {
  const before = text.slice(0, at)
  let start = 0
  for (const end of before.matchAll(CLAUSE_END)) start = end.index + end[0].length
  return before.slice(start)
}

// "If not we have to use opus": says what should happen otherwise, and refuses nothing.
const IF_NOT = new RegExp(
  '(?<![\\p{L}\\p{N}_-])if\\s+(?:not|no)\\s+(?=(?:then|we|i|you|it|they|please|just|use|run|start|send|dispatch|spawn|launch)' +
    `${END})`,
  'giu',
)

// "Can't you use opus?" asks for it. "You can't use opus" has the words the other way round
// and stays a refusal.
const CANT_YOU = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:can|won)['’]?t\\s+(?:you|we|i)${END}`, 'giu')

export const negated = (text: string, at: number): boolean =>
  NEGATION.test(clauseBefore(text, at).replace(IF_NOT, '').replace(CANT_YOU, ''))

// The sentence around `at`: where it starts and ends, and whether it ends in "?".
function sentenceAt(text: string, at: number): { start: number; end: number; question: boolean } {
  let start = 0
  for (const end of text.matchAll(SENTENCE_END)) {
    if (end.index >= at) return { start, end: end.index, question: end[1]?.includes('?') ?? false }
    start = end.index + end[0].length
  }
  return { start, end: text.length, question: false }
}

// A sentence that ends in "?", or a sentence or clause that starts like a question.
// A question word asks only when no clause boundary (`, ; :`) stands between it
// and the phrase; "can/could you <verb> ...?" is a request, not a question.
export function asked(text: string, at: number): boolean {
  const { start, question } = sentenceAt(text, at)
  const sentence = trimStart(text.slice(start))
  if (question && !REQUEST.test(sentence)) return true
  const broken = /[,;:\n]/.test(text.slice(start, at))
  return [broken ? '' : sentence, clauseBefore(text, at) + text.slice(at)].some(from => {
    const words = trimStart(from)
    return words !== '' && QUESTION_WORD.test(words) && !REQUEST.test(words)
  })
}

const WONDERS = new RegExp(`^${FILLERS}(?:why|how|what|when|which)${END}`, 'iu')
const ASKS_FOR = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:(?:can|could)\\s+(?:you|we)|(?:you|we)\\s+(?:can|could)|please)${END}`, 'iu')

// A question that still orders what stands at `at`: "can you rather dispatch opus medium?", or an
// order with the question behind it: "start opus medium, or is it done?". The shape of the sentence
// decides and not a list of verbs: people mistype those. Only for a model typed with its effort; a
// phrase that switches a session needs a real instruction (see `instructed`).
export function ordered(text: string, at: number): boolean {
  const { start, end } = sentenceAt(text, at)
  const sentence = trimStart(text.slice(start, end))
  const clause = trimStart(clauseBefore(text, at) + text.slice(at, end))
  if (WONDERS.test(sentence) || WONDERS.test(clause)) return false
  if (ASKS_FOR.test(clauseBefore(text, at))) return true
  return !QUESTION_WORD.test(sentence) && !QUESTION_WORD.test(clause) && text.slice(at, end).includes(',')
}

// Inside quotes or backticks: talked about, not said.
export function quoted(text: string, at: number): boolean {
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at)
  const count = (mark: string) => line.split(mark).length - 1
  return (
    count('"') % 2 === 1 ||
    count('`') % 2 === 1 ||
    count('“') > count('”') ||
    /['‘“«]\s*$/.test(line) ||
    /^\s*['‘]/.test(clauseBefore(text, at))
  )
}

// Whether what stands before `at` in its clause makes the rest an instruction.
export const instructed = (text: string, at: number, ownPhrase = false): boolean =>
  (ownPhrase ? LEAD_IN : INSTRUCTION).test(trimStart(clauseBefore(text, at)))
