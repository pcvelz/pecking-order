import { describe, expect, test } from 'claude-code/testing'
import { DEFAULT_CONFIG } from './generated/contracts'
import { localDeny, statusText } from './lib/messages'
import type { Config, LocalResult } from './lib/types'

const config: Config = {
  ...DEFAULT_CONFIG,
  server: { kind: 'llamacpp', url: 'http://127.0.0.1:8080' },
  localModels: {
    qwen4: { id: 'q4', title: 'Qwen4', context: 0, loadsOnDemand: false, nicknames: [], runCommand: null },
  },
}
const row = { via: 'row', model: 'qwen4' } as const
const command: LocalResult = { kind: 'command', command: '"/bin/claude" -p "a $1 {model}"', resume: 'u-1', tool: 'Bash' }

describe('localDeny, every outcome of the local run', () => {
  test('a command from the row', () => {
    expect(localDeny(row, command, config, 'haiku')).toBe(
      [
        'Haiku subagents run on Qwen4 here. This task is ready to start there.',
        'Run this command once, unchanged, with the Bash tool in the background (timeout 7200000), and go on with other work. Its output is the subagent\'s answer; you are woken when it is there.',
        '"/bin/claude" -p "a $1 {model}"',
        'Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. If it ends with an error, tell the user what it said and use no other model.',
        'To follow up: the same command with --resume u-1 instead of --session-id u-1. If that finds no conversation, run it again unchanged.',
      ].join('\n'),
    )
  })

  test('a command from the session switch, without a follow-up', () => {
    const own: LocalResult = { kind: 'command', command: 'run it', resume: '', tool: 'PowerShell' }
    expect(localDeny({ via: 'switch', model: 'qwen4' }, own, config, 'opus')).toBe(
      [
        'All subagents of this session run on Qwen4. This task is ready to start there.',
        'Run this command once, unchanged, with the PowerShell tool in the background (timeout 7200000), and go on with other work. Its output is the subagent\'s answer; you are woken when it is there.',
        'run it',
        'Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. If it ends with an error, tell the user what it said and use no other model.',
      ].join('\n'),
    )
  })

  test('server down', () => {
    expect(localDeny(row, { kind: 'down' }, config, 'haiku')).toMatch(
      'Blocked: Haiku is routed to Qwen4, but the llama.cpp server at http://127.0.0.1:8080 is not responding.',
    )
  })

  test('model missing', () => {
    expect(localDeny(row, { kind: 'missing' }, config, 'sonnet')).toMatch(
      'Blocked: Sonnet is routed to Qwen4. llama.cpp is running but does not offer that model.',
    )
  })

  test('anything else still blocks', () => {
    expect(localDeny(row, { kind: 'odd' } as never, config, 'haiku')).toMatch('Blocked:')
  })
})

test('the status line says how to undo', () => {
  expect(statusText(config, null)).toBeUndefined()
  expect(statusText(config, 'qwen4')).toBe('Subagents: Qwen4 (this session). Type "agents on claude" to undo.')
  expect(statusText(config, 'claude')).toMatch('Claude only')
})
