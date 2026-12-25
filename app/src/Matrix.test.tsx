import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { HELP } from '../../mod/hooks/generated/contracts.ts'
import { pickEffort, pickLocal } from '../../mod/hooks/lib/config.ts'
import type { Config } from '../../mod/hooks/lib/types.ts'
import { Matrix } from './Matrix.tsx'
import { model, QWEN4, sample } from './test/fake.ts'

function Harness({ start, offered }: { start: Config; offered: string[] | null }) {
  const [config, setConfig] = useState(start)
  return (
    <Matrix
      config={config}
      offered={offered}
      onEffort={(family, effort) => setConfig((c) => pickEffort(c, family, effort))}
      onLocal={(family, key) => setConfig((c) => pickLocal(c, family, key))}
      onRename={() => {}}
    />
  )
}

const show = (config = sample(), offered: string[] | null = Object.keys(config.localModels)) => {
  render(<Harness start={config} offered={offered} />)
  return userEvent.setup()
}

const row = (name: string) => within(screen.getByRole('radiogroup', { name }))
const box = (family: string, name: string) => row(family).getByRole('radio', { name })
const checked = (family: string) =>
  row(family)
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('aria-checked') === 'true')
    .map((radio) => radio.getAttribute('aria-label'))
const tip = async () => (await screen.findByRole('tooltip')).textContent

describe('Matrix', () => {
  it('exactly one box is active per row', () => {
    show()
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('aria-label'))).toEqual([
      'Fable',
      'Opus',
      'Sonnet',
      'Haiku',
    ])
    expect(checked('Fable')).toEqual(['none'])
    expect(checked('Opus')).toEqual(['low'])
    expect(checked('Sonnet')).toEqual(['medium'])
    expect(checked('Haiku')).toEqual(['medium'])
  })

  it('picking Qwen4 for Haiku greys medium', async () => {
    const user = show()
    await user.click(box('Haiku', 'Qwen4'))
    expect(checked('Haiku')).toEqual(['Qwen4'])
    expect(box('Haiku', 'medium').dataset.state).toBe('remembered')
    expect(checked('Sonnet')).toEqual(['medium'])
  })

  it('clicking medium switches back', async () => {
    const user = show()
    await user.click(box('Haiku', 'Qwen4'))
    await user.click(box('Haiku', 'medium'))
    expect(checked('Haiku')).toEqual(['medium'])
    expect(box('Haiku', 'medium').dataset.state).toBe('active')
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('off')
  })

  it('arrow keys move and space picks', async () => {
    const user = show()
    for (let i = 0; i < 20 && document.activeElement !== box('Haiku', 'medium'); i++) await user.tab()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(box('Haiku', 'high'))
    expect(checked('Haiku')).toEqual(['medium'])
    await user.keyboard(' ')
    expect(checked('Haiku')).toEqual(['high'])
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(document.activeElement).toBe(box('Haiku', 'low'))
    await user.keyboard('{End}{Enter}')
    expect(checked('Haiku')).toEqual(['Qwen3.8'])
  })

  it('a row is one tab stop, on its active box', async () => {
    const user = show()
    for (let i = 0; i < 20 && document.activeElement !== box('Fable', 'none'); i++) await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(box('Opus', 'low'))
    await user.tab()
    expect(document.activeElement).toBe(box('Sonnet', 'medium'))
  })

  it('provider None renders no local column', () => {
    const config = sample({ server: { kind: 'none', url: '' } })
    show(pickLocal(config, 'haiku', 'qwen4'))
    expect(screen.queryByRole('radio', { name: 'Qwen4' })).toBeNull()
    expect(screen.queryByText('Local')).toBeNull()
    // the local value is ignored, so the Claude box counts again
    expect(checked('Haiku')).toEqual(['medium'])
  })

  it('a model not offered is shown greyed with the localMissing help', async () => {
    const user = show(sample(), ['qwen4'])
    expect(box('Haiku', 'Qwen3.8').dataset.missing).toBe('true')
    expect(box('Haiku', 'Qwen4').dataset.missing).toBeUndefined()
    expect(screen.getByText('not offered now')).toBeTruthy()
    await user.hover(box('Haiku', 'Qwen3.8'))
    expect(await tip()).toBe(HELP.localMissing)
  })

  it('each kind of box has its help, also on keyboard focus', async () => {
    const user = show(pickLocal(sample(), 'sonnet', 'qwen4'))
    for (let i = 0; i < 20 && document.activeElement !== box('Fable', 'none'); i++) await user.tab()
    expect(await tip()).toBe(HELP.effortNone)
    await user.tab()
    expect(await tip()).toBe(HELP.claudeBox)
    await user.tab()
    expect(document.activeElement).toBe(box('Sonnet', 'Qwen4'))
    expect(await tip()).toBe(HELP.localBox)
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    expect(document.activeElement).toBe(box('Sonnet', 'medium'))
    expect(await tip()).toBe(HELP.claudeBoxGrey)
  })

  it('the full file name is in the hover text of a local title', async () => {
    const user = show()
    await user.hover(screen.getByRole('button', { name: 'Qwen4' }))
    expect(await tip()).toBe(QWEN4.id)
  })

  it('with 6 local models the local half scrolls and the Claude half stays', () => {
    const localModels = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => [k, model(k, `${k}.gguf`)]))
    show(sample({ localModels }))
    expect(screen.getByTestId('matrix-scroll').className).toContain('overflow-x-auto')
    for (const group of screen.getAllByRole('radiogroup')) {
      expect(within(group).getAllByRole('radio')).toHaveLength(12)
      expect((group.firstElementChild as HTMLElement).className).toContain('sticky')
    }
  })

  it('a row whose model was removed from the list still shows it', () => {
    show(pickLocal(sample({ localModels: {} }), 'haiku', 'gone'), [])
    expect(checked('Haiku')).toEqual(['gone'])
  })
})
