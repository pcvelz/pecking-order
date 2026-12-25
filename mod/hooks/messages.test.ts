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
        'Blocked: Haiku is routed to Qwen4.',
        "Run this with the Bash tool in the background, unchanged, with timeout 7200000: it can wait long for its turn. Its output is the subagent's answer:",
        '"/bin/claude" -p "a $1 {model}"',
        'To follow up, or to go on after it was stopped, run it again with --resume u-1 instead of --session-id u-1. If that finds no conversation, run it again unchanged.',
      ].join('\n'),
    )
  })

  test('a command from the session switch, without a follow-up', () => {
    const own: LocalResult = { kind: 'command', command: 'run it', resume: '', tool: 'PowerShell' }
    expect(localDeny({ via: 'switch', model: 'qwen4' }, own, config, 'opus')).toBe(
      [
        'Blocked: this session sends all subagents to Qwen4.',
        "Run this with the PowerShell tool in the background, unchanged, with timeout 7200000: it can wait long for its turn. Its output is the subagent's answer:",
        'run it',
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
