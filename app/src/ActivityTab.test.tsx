import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { ActivityTab, Recent } from './ActivityTab.tsx'
import { App } from './App.tsx'
import { FakeBackend, sample } from './test/fake.ts'

const entry = (at: number, project: string, verdict: 'allow' | 'block' | 'local', text: string) => ({
  at,
  project,
  family: 'haiku',
  effort: 'high',
  verdict,
  text,
})

const NOW = 10 * 60_000
const FOUR = [
  // two session files, each oldest first, one after the other
  entry(1000, 'one', 'block', 'Blocked: first.'),
  entry(3000, 'one', 'local', 'Sent to third.'),
  entry(2000, 'two', 'block', 'Blocked: second.'),
  entry(500, 'two', 'block', 'Blocked: oldest.'),
]

const order = () =>
  screen.getAllByRole('listitem').map((row) => row.textContent!.match(/first|second|third|oldest/)![0])

describe('Activity', () => {
  it('the panel shows the newest three, merged over all sessions', () => {
    render(<Recent records={FOUR} now={NOW} />)
    expect(order()).toEqual(['third', 'second', 'first'])
    expect(screen.getAllByRole('listitem')[0]!.textContent).toBe('localHaiku sent to third.9 min ago')
    expect(screen.queryByText(/Blocked:/)).toBeNull()
  })

  it('the whole list has the model, the effort and the project', () => {
    render(<ActivityTab records={FOUR} now={NOW} onBack={() => {}} />)
    expect(order()).toEqual(['third', 'second', 'first', 'oldest'])
    expect(screen.getAllByRole('listitem')[0]!.textContent).toContain('local · Haiku · high · one · 9 min ago')
  })

  it('has an empty state', () => {
    render(<ActivityTab records={[null, 'x', { at: 'y' }]} now={NOW} onBack={() => {}} />)
    expect(screen.getByText('No subagent has been blocked yet.')).toBeTruthy()
  })

  it('opens from the panel and goes back, by Escape too', async () => {
    const backend = new FakeBackend(sample())
    backend.records = { activity: FOUR, usage: null, gate: { version: '0.1.0', seenAt: Date.now() } }
    const user = userEvent.setup()
    render(<App backend={backend} />)
    await user.click(await screen.findByRole('button', { name: 'Show all' }))
    expect(screen.queryByRole('radiogroup', { name: 'Haiku' })).toBeNull()
    expect(within(screen.getByRole('main')).getAllByRole('listitem')).toHaveLength(4)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('radiogroup', { name: 'Haiku' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('radiogroup', { name: 'Haiku' })).toBeTruthy()
    expect(backend.did).toEqual([])
  })
})
