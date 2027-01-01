import { describe, expect, test } from 'claude-code/testing'
import { MESSAGES } from './generated/contracts'
import { render } from './lib/messages'
import { automatic, cleanTyped, readTyped } from './lib/typed'
import type { MessageKey } from './lib/types'

// The "not" is about the folders, not about the model.
const ARROW = "please skip any folder that's not part of project 1 / 2 in the check => opus medium"

describe('effort words', () => {
  const table: [string, string, string | null][] = [
    ['the misfire sentence', 'do as much as possible on the high loads. High load is exactly the deadlock', null],
    ['low priority', 'this is a low priority item', null],
    ['medium-sized', 'a medium-sized change', null],
    ['high priority and high memory', 'high priority and high memory', null],
    ['a low number', 'pick a low number', null],
    ['at a high level', 'explain at a high level', null],
    ['identifier with xhigh', 'use sonnet-xhigh-executor', null],
    ['high-quality compound', 'a high-quality result', null],
    ['effort-high compound', 'a high-quality result from dispatch-caps:effort-high', null],
    ['underscore compound', 'use haiku_xhigh please', null],
    ['near-miss words', 'highlight the haiku follow-up', null],
    // an effort without a model allows nothing
    ['high effort', 'please use high effort', null],
    ['effort: high', 'effort: high', null],
    ['thinking low', 'thinking low', null],
    ['a request without a model', 'can you use high effort for this?', null],
    ['bare whole prompt', ' High ', null],
    ['xhigh anywhere', 'go for xhigh on this one', null],
    ['max effort', 'max effort', null],
    // a model with a level right behind it
    ['opus high', 'dispatch opus high', 'opus high'],
    ['opus: high', 'opus: high', 'opus high'],
    ['opus effort high', 'opus effort high', 'opus high'],
    ['sonnet at medium', 'run sonnet at medium', 'sonnet medium'],
    ['haiku on low', 'haiku on low', 'haiku low'],
    ['a level before a family', 'a high opus agent', null],
    ['opus at high risk', 'opus at high risk', null],
    ['low priority cleanup', 'use sonnet for low priority cleanup', null],
    ['for this', 'sonnet at medium for this', 'sonnet medium'],
    ['before agents', 'two opus high subagents', 'opus high'],
    ['before please', 'opus high please', 'opus high'],
    ['before a dash', 'opus high - go', 'opus high'],
    ['before punctuation', 'opus high, then wait', 'opus high'],
    ['before effort', 'opus high effort', 'opus high'],
    ['before another word', 'opus medium should do this', 'opus medium'],
    ['before and', 'opus high and fast', 'opus high'],
    ['to is no follower of on', 'set haiku on medium to high load', null],
    ['and is no follower of on', 'sonnet on high and dry', null],
    ['negated family', 'never run opus high', null],
    ['negation in another clause', "don't stall, use opus high", 'opus high'],
    ['the negated level does not count', "don't use opus low, use opus high", 'opus high'],
    ['fable xhigh', 'fable xhigh', 'fable xhigh'],
    ['case', 'Dispatch Haiku HIGH', 'haiku high'],
    ['a list of two levels', 'haiku high or low', null],
    ['a slash between two levels', 'haiku low/medium', null],
    ['two levels in two places', 'opus high here. opus low there', null],
    ['the same level twice', 'haiku high, and high effort', 'haiku high'],
    ['qualified plus prose', 'opus high, the high loads are heavy', 'opus high'],
    ['max is not unlocked', 'dispatch haiku max', null],
    ['a level on the next line', 'use haiku\nhigh load again', null],
    ['a question', 'is opus high better', null],
    ['a question with a mark', 'should we use opus high?', null],
    ['a request question', 'can you use opus high for this?', 'opus high'],
    ['a request to dispatch', 'can we dispatch opus medium?', 'opus medium'],
    ['a clause boundary before it', 'when that is done, use opus high', 'opus high'],
    ['empty text', '', null],
    ['no level', 'dispatch haiku agent', null],
    ['the sentence goes on after the level', 'please dispatch fable high to really work on this', 'fable high'],
    ['and after a start verb', 'dispatch fable high and let it trim the PR', 'fable high'],
    ['a fable high on this one', 'use a fable high on this one', 'fable high'],
    ["a quote with 'fable high' in a sentence", "if the last prompt says 'fable high' that you can dispatch it", 'fable high'],
    ['a negated carry-on', "don't dispatch fable high to do this", null],
    ['a questioned carry-on', 'why was fable high to be blocked', null],
    ['to then a second level stays unclear', 'haiku medium to high', null],
    ['each model its own level', 'opus medium for the plan, haiku low for the rest', 'opus medium, haiku low'],
    // "if not" is a condition, not a refusal
    ['if not we have to', 'We use a trace, no? If not we HAVE to dispatch opus medium agent, it is always mandatory', 'opus medium'],
    ['if not then', 'if not then run opus medium', 'opus medium'],
    ['if not, with a comma', 'if not, opus medium', 'opus medium'],
    ['a refusal behind if not', 'if not we should never use opus medium', null],
    ['if not the model itself', 'if not opus medium', null],
    // what stands behind an arrow is the instruction: a "not" before it refuses nothing
    ['an arrow ends a refusal', ARROW, 'opus medium'],
    ['a thin arrow too', 'skip what is not ours -> opus medium', 'opus medium'],
    ['a unicode arrow too', 'skip what is not ours → opus medium', 'opus medium'],
    ['a double unicode arrow too', 'skip what is not ours ⇒ opus medium', 'opus medium'],
    ['a refusal behind the arrow', "the docs => don't use opus medium", null],
    ['a refusal without an arrow stays', 'do not run this on opus medium', null],
    // an agent word or a version between the model and its level
    ['subagent in between', 'dispatch Opus subagent medium and let it look', 'opus medium'],
    ['agent in between', 'find out with a Sonnet agent medium what it is', 'sonnet medium'],
    ['a version in between', 'go on, sonnet 5.6 medium', 'sonnet medium'],
    ['a version alone is no level', 'the Opus 4 series, that in high context it forgets things', null],
    ['an agent word and then prose', 'dispatch the Sonnet agent. How low is the disk', null],
    // a request is an order, whatever its verb looks like; a question about it is not
    ['can you, with a word in between', 'can you rather dispatch opus medium for the review, based on our notes?', 'opus medium'],
    ['can you please first', 'okay, can you please first dispatch a Sonnet medium agent for this?', 'sonnet medium'],
    ['can we, with a typo in the verb', 'here is the file, can we dipsatch sonnet medium on it?', 'sonnet medium'],
    ['where we can', 'Is there something left where we can dispatch an Opus medium agent for?', 'opus medium'],
    ['please, with a question at the end', 'please do an opus low dispatch, that is what I propose, can it work?', 'opus low'],
    ['the question is a later clause', 'meanwhile dipsatch opus medium to look, shouldnt it be done by now?', 'opus medium'],
    ['a question about a past run', 'Did an Opus medium agent also check the claim?', null],
    ['why can we', 'why can we not see opus high here?', null],
    ['what can we', 'what can we expect of opus high?', null],
  ]

  const pairs = (text: string) =>
    Object.entries(readTyped(text).efforts ?? {})
      .map(([family, level]) => `${family} ${level}`)
      .join(', ') || null

  for (const [name, text, expected] of table) {
    test(name, () => expect(pairs(text)).toBe(expected))
  }

  test('the model of a pair is named too, also behind "if not"', () => {
    expect(readTyped('If not we HAVE to dispatch opus medium agent').families).toEqual(['opus'])
  })
})

describe('families and fork', () => {
  test('whole words, without case', () => {
    expect(readTyped('use Fable and HAIKU. fable again')).toEqual({ fork: false, families: ['haiku', 'fable'], efforts: {} })
  })

  test('letters, digits, _ and - bind', () => {
    for (const text of ['fable-helper', 'fable_helper', 'fables', 'fable2', 'myfable', 'éfable', 'pitchfork', 'fork-join']) {
      expect(readTyped(text), text).toEqual({ fork: false, families: [], efforts: {} })
    }
  })

  test('punctuation does not bind', () => {
    expect(readTyped("opus's turn, (sonnet)").families).toEqual(['sonnet', 'opus'])
  })

  test('fork and forked', () => {
    expect(readTyped('please fork this').fork).toBe(true)
    expect(readTyped('a Forked agent').fork).toBe(true)
  })

  test('a word that is refused allows nothing', () => {
    expect(readTyped("don't fork that").fork).toBe(false)
    expect(readTyped('never use Opus here').families).toEqual([])
    expect(readTyped('do this without a fork, and not on fable').fork).toBe(false)
    expect(readTyped('do this without a fork, and not on fable').families).toEqual([])
  })

  test('a "not" before an arrow refuses nothing behind it', () => {
    expect(readTyped(ARROW).families).toEqual(['opus'])
  })

  test('"can\'t you" asks for it, "you can\'t" refuses it', () => {
    expect(readTyped("Can't you do the whole walkthrough in Sonnet here?").families).toEqual(['sonnet'])
    expect(readTyped('why cant we let haiku commit these changes').families).toEqual(['haiku'])
    expect(readTyped("you can't use opus here").families).toEqual([])
    expect(readTyped("we can't use opus here").families).toEqual([])
  })

  test('a family without a level forces nothing', () => {
    expect(readTyped('dispatch fable to do this')).toEqual({ fork: false, families: ['fable'], efforts: {} })
  })

  test('the refusal holds for its own clause only', () => {
    expect(readTyped('not sonnet, use opus').families).toEqual(['opus'])
    expect(readTyped("don't use opus for the tests. Opus may do the review").families).toEqual(['opus'])
    expect(readTyped('can you fork this?').fork).toBe(true)
  })
})

describe('automatic', () => {
  test('only a message that starts with the marker', () => {
    for (const text of ['[dm] ping', '  [dm] ping\nuse fable', '[DM] ping', '[dm]']) expect(automatic(text), text).toBe(true)
    for (const text of ['use fable [dm]', 'use fable\n[dm] ping', '[dm]x', 'dm ping', '']) expect(automatic(text), text).toBe(false)
  })
})

describe('cleanTyped', () => {
  const clean = (text: string) => readTyped(cleanTyped(text))
  const nothing = { fork: false, families: [], efforts: {} }

  test('keeps what was typed', () => {
    expect(cleanTyped('use opus high')).toBe('use opus high')
  })

  test('removes pasted blocks, closed or not', () => {
    expect(clean('go <pasted_content id="1">fable fork high effort</pasted_content>')).toEqual(nothing)
    expect(clean('go <pasted_content id="1">\nfable\n')).toEqual(nothing)
    expect(clean('<pasted_content>x</pasted_content> opus <pasted_content>y</pasted_content>').families).toEqual(['opus'])
  })

  test('removes every copy of our own block messages', () => {
    const vars = {
      family: 'Fable',
      model: 'Qwen3.8',
      server: 'Splash',
      url: 'http://127.0.0.1:18170',
      caller: 'Opus',
      asked: 'high',
      max: 'low',
      tool: 'Bash',
      command: '"/bin/claude" -p "Read /tmp/fable/task.md" --effort high',
      resume: '1234',
    }
    for (const key of Object.keys(MESSAGES) as MessageKey[]) {
      const message = render(key, vars)
      expect(clean(message), key).toEqual(nothing)
      expect(clean(`why did I get this?\n  ⎿  Error: ${message}\nuse haiku`).families, key).toEqual(['haiku'])
    }
  })

  test('removes a copy the terminal wrapped', () => {
    expect(clean('Blocked: forks are off.\nUse a normal subagent. Only the user can allow\n  it, by typing "fork".')).toEqual(nothing)
  })

  test('a block message with all agents on claude in it holds no phrase', () => {
    expect(cleanTyped(render('workflowLocal', { family: 'Haiku', model: 'Qwen4' }))).not.toMatch('agents on')
  })
})
