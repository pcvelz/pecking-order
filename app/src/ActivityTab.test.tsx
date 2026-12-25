import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { HELP } from '../../mod/hooks/generated/contracts.ts'
import { ActivityTab } from './ActivityTab.tsx'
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

describe('Activity tab', () => {
  it('lists the newest first, merged over all sessions', () => {
    // two session files, each oldest first, one after the other
    render(
      <ActivityTab
        records={[entry(1000, 'one', 'block', 'first'), entry(3000, 'one', 'local', 'third'), entry(2000, 'two', 'block', 'second')]}
      />,
    )
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent!.match(/first|second|third/)![0])).toEqual(['third', 'second', 'first'])
    expect(rows[0]!.textContent).toContain('one')
    expect(rows[0]!.textContent).toContain('Haiku, high')
    expect(rows[0]!.textContent).toContain('local')
  })

  it('has an empty state', () => {
    render(<ActivityTab records={[null, 'x', { at: 'y' }]} />)
    expect(screen.getByText('No subagent has been blocked yet.')).toBeTruthy()
  })

  it('opens from the tabs, by keyboard too, with its help', async () => {
    const backend = new FakeBackend(sample())
    const user = userEvent.setup()
    render(<App backend={backend} />)
    await screen.findByRole('radiogroup', { name: 'Haiku' })
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Limits' }))
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Activity' }))
    expect((await screen.findByRole('tooltip')).textContent).toBe(HELP.activity)
    expect(screen.getByText('No subagent has been blocked yet.')).toBeTruthy()
  })
})
