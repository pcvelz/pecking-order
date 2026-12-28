import { describe, expect, test } from 'claude-code/testing'
import { MESSAGES } from './generated/contracts'
import { render } from './lib/messages'
import { automatic, cleanTyped, readTyped } from './lib/typed'
import type { MessageKey } from './lib/types'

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
    ['high effort', 'please use high effort', 'high'],
    ['effort: high', 'effort: high', 'high'],
    ['effort=high', 'effort=high', 'high'],
    ['thinking low', 'thinking low', 'low'],
    ['reasoning medium', 'reasoning medium', 'medium'],
    ['medium thinking', 'use medium thinking', 'medium'],
    ['opus high', 'dispatch opus high', 'high'],
    ['sonnet at medium', 'run sonnet at medium', 'medium'],
    ['haiku on low', 'haiku on low', 'low'],
    ['a level before a family', 'a high opus agent', null],
    ['think is a verb', 'I think high memory use is the cause', null],
    ['opus at high risk', 'opus at high risk', null],
    ['low priority cleanup', 'use sonnet for low priority cleanup', null],
    ['xhigh in a question', 'why was xhigh blocked?', null],
    ['xhigh after a question', 'why was it blocked? use xhigh', 'xhigh'],
    ['effort at high', 'set effort at high', 'high'],
    ['for this', 'sonnet at medium for this', 'medium'],
    ['before agents', 'two opus high subagents', 'high'],
    ['before please', 'opus high please', 'high'],
    ['before a dash', 'opus high - go', 'high'],
    ['before punctuation', 'opus high, then wait', 'high'],
    ['before effort', 'opus high effort', 'high'],
    ['before another word', 'opus low load', null],
    ['noun then level before another word', 'I was thinking low latency matters here', null],
    ['to is no follower', 'set haiku on medium to high load', null],
    ['and is no follower', 'sonnet on high and dry', null],
    ['and after one level', 'opus high and fast', null],
    ['negated xhigh', "don't use xhigh here", null],
    ['negated pattern', 'no high effort', null],
    ['negated family', 'never run opus high', null],
    ['negation in another clause', "don't stall, use high effort", 'high'],
    ['the negated level does not count', "don't use low effort, use high effort", 'high'],
    ['level then noun before another word', 'high effort on this', null],
    ['a question without a mark', 'why was xhigh blocked', null],
    ['fable xhigh', 'fable xhigh', 'xhigh'],
    ['case', 'Dispatch Haiku HIGH', 'high'],
    ['bare whole prompt', ' High ', 'high'],
    ['whole prompt with a full stop', 'medium.', 'medium'],
    ['xhigh anywhere', 'go for xhigh on this one', 'xhigh'],
    ['two distinct levels', 'high effort or low effort', null],
    ['a list of two levels', 'haiku high or low', null],
    ['the same level twice', 'haiku high, and high effort', 'high'],
    ['qualified plus prose', 'opus high, the high loads are heavy', 'high'],
    ['max never forces', 'max effort', null],
    ['max never forces a family either', 'dispatch haiku max', null],
    ['level word at a line end', 'use haiku\nhigh', 'high'],
    ['level word starting the text', 'high effort please', 'high'],
    ['a question forces nothing', 'should we use high effort?', null],
    ['a question with a family forces nothing', 'is opus high better', null],
    ['a request question forces', 'can you use high effort for this?', 'high'],
    ['a clause boundary before it still forces', 'when that is done, use high effort', 'high'],
    ['empty text', '', null],
    ['no word', 'dispatch haiku agent', null],
    ['the sentence goes on after the level', 'please dispatch fable high to really work on this', 'high'],
    ['and after a start verb', 'dispatch fable high and let it trim the PR', 'high'],
    ['a fable high on this one', 'use a fable high on this one', 'high'],
    ['fable high to trim it', 'fable high to trim it', 'high'],
    ["a quote with 'fable high' in a sentence", "if the last prompt says 'fable high' that you can dispatch it", 'high'],
    ['a negated carry-on forces nothing', "don't dispatch fable high to do this", null],
    ['a questioned carry-on forces nothing', 'why was fable high to be blocked', null],
    ['to then a second level stays unclear', 'haiku medium to high', null],
    ['a level list does not become a carry-on', 'dispatch fable high or low', null],
    ['max stays no carrier', 'dispatch fable max to do it', null],
  ]

  for (const [name, text, expected] of table) {
    test(name, () => expect(readTyped(text).effort).toBe(expected))
  }
})

describe('families and fork', () => {
  test('whole words, without case', () => {
    expect(readTyped('use Fable and HAIKU. fable again')).toEqual({ fork: false, families: ['haiku', 'fable'], effort: null })
  })

  test('letters, digits, _ and - bind', () => {
    for (const text of ['fable-helper', 'fable_helper', 'fables', 'fable2', 'myfable', 'éfable', 'pitchfork', 'fork-join']) {
      expect(readTyped(text), text).toEqual({ fork: false, families: [], effort: null })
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

  test('a family without a level forces nothing', () => {
    expect(readTyped('dispatch fable to do this')).toEqual({ fork: false, families: ['fable'], effort: null })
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
  const nothing = { fork: false, families: [], effort: null }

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
