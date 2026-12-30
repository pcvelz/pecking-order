import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { HELP } from '../../mod/hooks/generated/contracts.ts'
import { nextBox, pickEffort, pickExternal, pickLocal, setBox, setCallerClaude, setCallerModel } from '../../mod/hooks/lib/config.ts'
import type { Config } from '../../mod/hooks/lib/types.ts'
import { Matrix } from './Matrix.tsx'
import { model, QWEN4, QWEN38, sample } from './test/fake.ts'

function Harness({
  start,
  offered,
  externalReady = true,
  offline,
}: {
  start: Config
  offered: string[] | null
  externalReady?: boolean
  offline?: boolean
}) {
  const [config, setConfig] = useState(start)
  return (
    <Matrix
      config={config}
      offered={offered}
      externalReady={externalReady}
      offline={offline}
      onEffort={(family, effort) => setConfig((c) => pickEffort(c, family, effort))}
      onLocal={(family, key) => setConfig((c) => setBox(c, family, key, nextBox(c, family, key)))}
      onExternal={(family, key) => setConfig((c) => setBox(c, family, key, nextBox(c, family, key)))}
      onRename={() => {}}
      onCallerClaude={(callerKey, family, allowed) => setConfig((c) => setCallerClaude(c, callerKey, family, allowed))}
      onCallerModel={(callerKey, targetKey, allowed) => setConfig((c) => setCallerModel(c, callerKey, targetKey, allowed))}
    />
  )
}

const show = (config = sample(), offered: string[] | null = Object.keys(config.localModels), externalReady = true) => {
  render(<Harness start={config} offered={offered} externalReady={externalReady} />)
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

  // the server is down: nothing is offered
  const offline = (setting: boolean, change: (c: Config) => void = () => {}) => {
    const config = pickLocal(sample(), 'haiku', 'qwen4')
    config.profiles.normal.claudeWhenOffline = setting
    change(config)
    render(<Harness start={config} offered={[]} offline />)
    return userEvent.setup()
  }

  it('offline with the setting off: the header says so and the row looks as before', async () => {
    const user = offline(false)
    expect(screen.getByText('offline').className).toContain('text-warn')
    expect(screen.getByText('offline').parentElement!.textContent).toBe('Local · offline')
    expect(checked('Haiku')).toEqual(['Qwen4'])
    expect(box('Haiku', 'medium').dataset.state).toBe('remembered')
    expect(screen.getAllByText('server not responding')).toHaveLength(2)
    expect(screen.queryByText('not offered now')).toBeNull()
    await user.hover(box('Haiku', 'Qwen4'))
    expect(await tip()).toBe(HELP.localOffline)
  })

  it('offline with the setting on: the Claude box is active, the local one grey with its check', async () => {
    const user = offline(true)
    expect(checked('Haiku')).toEqual(['medium'])
    const local = box('Haiku', 'Qwen4')
    expect(local.dataset.state).toBe('waiting')
    expect(local.querySelector('span')!.className).toContain('bg-grey')
    expect(local.querySelector('path')!.getAttribute('d')).toBe('M20 6 9 17l-5-5')
    await user.hover(local)
    expect(await tip()).toBe(HELP.localOfflineClaude)
  })

  it('offline leaves a row alone whose external model applies', () => {
    offline(true, (c) => {
      c.external = { url: 'https://provider.test/api', keyFile: null }
      c.localModels.far = { ...model('Far', 'vendor/far'), external: true }
      c.profiles.normal.rows.haiku.external = 'far'
    })
    expect(checked('Haiku')).toEqual(['Far'])
    expect(box('Haiku', 'medium').dataset.state).toBe('remembered')
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('remembered')
  })

  it('one local column says only offline, and keeps Local for a screen reader', () => {
    offline(false, (c) => {
      c.localModels = { qwen4: QWEN4 }
    })
    expect(screen.getByText('Local').className).toContain('sr-only')
  })

  it('each kind of box has its help, also on keyboard focus', async () => {
    const user = show(pickLocal(sample(), 'sonnet', 'qwen4'))
    for (let i = 0; i < 20 && document.activeElement !== box('Fable', 'none'); i++) await user.tab()
    expect(await tip()).toBe(HELP.effortNone)
    await user.tab()
    expect(await tip()).toBe(HELP.claudeBox)
    await user.tab()
    expect(document.activeElement).toBe(box('Sonnet', 'Qwen4'))
    expect(await tip()).toBe(HELP.localBoxOn)
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    expect(document.activeElement).toBe(box('Sonnet', 'medium'))
    expect(await tip()).toBe(HELP.claudeBoxGrey)
  })

  // hovering the same box again after a click does not reopen the tooltip:
  // hover a neighbour first, then the box under test
  const readTip = async (user: ReturnType<typeof show>, family: string, name: string) => {
    await user.hover(box(family, 'Qwen3.8'))
    await user.hover(box(family, name))
    return tip()
  }

  it('a local box goes round: empty, ticked, red, empty', async () => {
    const user = show()
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('off')
    expect(await readTip(user, 'Haiku', 'Qwen4')).toBe(HELP.localBox)
    await user.click(box('Haiku', 'Qwen4'))
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('active')
    expect(box('Haiku', 'Qwen4').getAttribute('aria-checked')).toBe('true')
    expect(await readTip(user, 'Haiku', 'Qwen4')).toBe(HELP.localBoxOn)
    // the second click blocks it, and the row steps back to Claude
    await user.click(box('Haiku', 'Qwen4'))
    expect(box('Haiku', 'Qwen4 blocked').dataset.state).toBe('blocked')
    expect(box('Haiku', 'Qwen4 blocked').getAttribute('aria-checked')).toBe('false')
    expect(box('Haiku', 'Qwen4 blocked').getAttribute('aria-label')).toBe('Qwen4 blocked')
    expect(checked('Haiku')).toEqual(['medium'])
    expect(await readTip(user, 'Haiku', 'Qwen4 blocked')).toBe(HELP.localBoxBlocked)
    // the third click makes it empty again
    await user.click(box('Haiku', 'Qwen4 blocked'))
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('off')
  })

  it('a red box shows a cross, not a check', async () => {
    const user = show()
    await user.click(box('Haiku', 'Qwen4'))
    await user.click(box('Haiku', 'Qwen4'))
    expect(box('Haiku', 'Qwen4 blocked').dataset.state).toBe('blocked')
    expect(box('Haiku', 'Qwen4 blocked').querySelector('svg path')!.getAttribute('d')).toBe('M6 6l12 12M18 6L6 18')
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

describe('the External block', () => {
  const MODELX = { ...model('Model X', 'vendor/model-name'), external: true as const }
  const extSample = () =>
    sample({
      external: { url: 'https://provider.test/api', keyFile: null },
      localModels: { qwen4: QWEN4, modelx: MODELX },
    })

  it('lists only external models; Local keeps the others', () => {
    show(extSample())
    expect(screen.getByText('Local')).toBeTruthy()
    expect(screen.getByText('External')).toBeTruthy()
    expect(box('Haiku', 'Model X')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Model X' })).toBeTruthy() // its title
    expect(box('Haiku', 'Qwen4')).toBeTruthy()
    expect(screen.queryByText('Qwen3.8')).toBeNull()
  })

  it('picking an external box greys the Claude box and the local one', async () => {
    const user = show(pickLocal(extSample(), 'haiku', 'qwen4'))
    await user.click(box('Haiku', 'Model X'))
    expect(checked('Haiku')).toEqual(['Model X'])
    expect(box('Haiku', 'medium').dataset.state).toBe('remembered')
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('remembered')
  })

  it('picking a Claude box clears both; picking the local box drops the external one', async () => {
    const chosen = pickExternal(pickLocal(extSample(), 'haiku', 'qwen4'), 'haiku', 'modelx')
    const user = show(chosen)
    await user.click(box('Haiku', 'medium'))
    expect(checked('Haiku')).toEqual(['medium'])
    expect(box('Haiku', 'Model X').dataset.state).toBe('off')
    await user.click(box('Haiku', 'Qwen4'))
    expect(box('Haiku', 'Model X').dataset.state).toBe('off')
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('active')
  })

  it('an external box goes round: ticked, red, empty; blocking brings the greyed local box back', async () => {
    const user = show(pickLocal(extSample(), 'haiku', 'qwen4'))
    await user.click(box('Haiku', 'Model X'))
    expect(box('Haiku', 'Model X').dataset.state).toBe('active')
    await user.hover(box('Haiku', 'Qwen4'))
    await user.hover(box('Haiku', 'Model X'))
    expect(await tip()).toBe(HELP.externalBoxOn)
    await user.click(box('Haiku', 'Model X'))
    expect(box('Haiku', 'Model X blocked').dataset.state).toBe('blocked')
    expect(box('Haiku', 'Model X blocked').getAttribute('aria-label')).toBe('Model X blocked')
    await user.hover(box('Haiku', 'Qwen4'))
    await user.hover(box('Haiku', 'Model X blocked'))
    expect(await tip()).toBe(HELP.externalBoxBlocked)
    // the row steps back: external off, the greyed local box is active again
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('active')
    expect(box('Haiku', 'Qwen4').getAttribute('aria-checked')).toBe('true')
    expect(checked('Haiku')).toEqual(['Qwen4'])
    await user.click(box('Haiku', 'Model X blocked'))
    expect(box('Haiku', 'Model X').dataset.state).toBe('off')
  })

  it('a red box stays red while it is remembered, and a row can hold two', async () => {
    const c = extSample()
    c.profiles.normal.rows.haiku = { effort: 'medium', local: 'qwen4', lastLocal: 'qwen4', external: null, blocked: ['modelx'] }
    show(c)
    // modelx is red while qwen4 runs: the red state wins over the greyed one
    expect(box('Haiku', 'Model X blocked').dataset.state).toBe('blocked')
    expect(box('Haiku', 'Qwen4').dataset.state).toBe('active')
  })

  it('external off hides the block; the red boxes of a hidden model are kept', () => {
    const off = sample({ external: { url: '', keyFile: null }, localModels: { qwen4: QWEN4, modelx: MODELX } })
    show(pickExternal(pickLocal(off, 'haiku', 'qwen4'), 'haiku', 'modelx'))
    expect(screen.queryByText('External')).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Model X' })).toBeNull()
    expect(checked('Haiku')).toEqual(['Qwen4'])
    expect(box('Haiku', 'medium').dataset.state).toBe('remembered')
  })

  it('an external model of a provider that is not ready is shown missing', async () => {
    const user = show(extSample(), Object.keys(extSample().localModels), false)
    expect(box('Haiku', 'Model X').dataset.missing).toBe('true')
    expect(box('Haiku', 'Qwen4').dataset.missing).toBeUndefined()
    await user.hover(box('Haiku', 'Model X'))
    expect(await tip()).toBe(HELP.externalMissing)
  })

  it('the external box has its own help and colour', async () => {
    const user = show(extSample())
    await user.hover(box('Haiku', 'Model X'))
    expect(await tip()).toBe(HELP.externalBox)
    expect(extSample().localModels.modelx.external).toBe(true)
  })

  it('a model with onlyIn carries a mark and a hover text about the folders', async () => {
    const c = extSample()
    c.localModels.modelx.onlyIn = ['/work/allowed', '~/harmless']
    const user = show(c)
    const title = screen.getByRole('button', { name: 'Model X' })
    expect(within(title).getByTestId('only-in')).toBeTruthy()
    await user.hover(title)
    const text = await tip()
    expect(text).toContain('vendor/model-name')
    expect(text).toContain('/work/allowed')
    expect(text).toContain('~/harmless')
    expect(text).toContain('Set in config.json.')
  })
})

describe('the caller rows below the separator', () => {
  const KIMI = { ...model('Kimi 2', 'k3.2-flash'), external: true as const }
  const callerSample = () =>
    sample({
      external: { url: 'https://provider.test/api', keyFile: null },
      localModels: { qwen4: QWEN4, 'qwen3.8': QWEN38, 'kimi-2': KIMI },
    })
  const caller = (key: string) => within(screen.getByTestId(`caller-${key}`))
  const callerBox = (key: string, name: string) => caller(key).getByRole('checkbox', { name })

  it('renders one row per localModels entry, local first then external', () => {
    show(callerSample())
    expect(screen.getByTestId('caller-qwen4')).toBeTruthy()
    expect(screen.getByTestId('caller-qwen3.8')).toBeTruthy()
    expect(screen.getByTestId('caller-kimi-2')).toBeTruthy()
    // each row names its caller once, in its left label
    expect(caller('qwen4').getByText('Qwen4')).toBeTruthy()
    expect(caller('qwen3.8').getByText('Qwen3.8')).toBeTruthy()
    expect(caller('kimi-2').getByText('Kimi 2')).toBeTruthy()
  })

  it('a local caller: Claude blocked, local targets allowed, external blocked', () => {
    show(callerSample())
    for (const family of ['Haiku', 'Sonnet', 'Opus', 'Fable']) {
      const box = callerBox('qwen4', `Qwen4 call ${family}`)
      expect(box.dataset.state).toBe('blocked')
      expect(box.getAttribute('aria-checked')).toBe('false')
    }
    for (const target of ['Qwen4', 'Qwen3.8']) {
      const box = callerBox('qwen4', `Qwen4 use ${target}`)
      expect(box.dataset.state).toBe('active')
      expect(box.getAttribute('aria-checked')).toBe('true')
    }
    expect(callerBox('qwen4', 'Qwen4 use Kimi 2').dataset.state).toBe('blocked')
  })

  it('an external caller: its own kind allowed, Claude and local blocked', () => {
    show(callerSample())
    expect(callerBox('kimi-2', 'Kimi 2 use Kimi 2').dataset.state).toBe('active')
    expect(callerBox('kimi-2', 'Kimi 2 use Kimi 2').getAttribute('aria-checked')).toBe('true')
    for (const target of ['Qwen4', 'Qwen3.8']) {
      expect(callerBox('kimi-2', `Kimi 2 use ${target}`).dataset.state).toBe('blocked')
    }
    for (const family of ['Haiku', 'Sonnet', 'Opus', 'Fable']) {
      expect(callerBox('kimi-2', `Kimi 2 call ${family}`).dataset.state).toBe('blocked')
    }
  })

  it('clicking a caller box toggles it', async () => {
    const user = show(callerSample())
    await user.click(callerBox('qwen4', 'Qwen4 call Haiku'))
    expect(callerBox('qwen4', 'Qwen4 call Haiku').dataset.state).toBe('active')
    expect(callerBox('qwen4', 'Qwen4 call Haiku').getAttribute('aria-checked')).toBe('true')
    await user.click(callerBox('qwen4', 'Qwen4 call Haiku'))
    expect(callerBox('qwen4', 'Qwen4 call Haiku').dataset.state).toBe('blocked')
    expect(callerBox('qwen4', 'Qwen4 call Haiku').getAttribute('aria-checked')).toBe('false')
  })

  it('rows follow the model list: added, renamed and removed models', () => {
    const added = callerSample()
    added.localModels['mini'] = model('Mini', 'mini-q4')
    show(added)
    expect(screen.getByTestId('caller-mini')).toBeTruthy()
    expect(caller('mini').getByText('Mini')).toBeTruthy()
    // renamed title shows on the row
    const renamed = callerSample()
    renamed.localModels['qwen4'] = { ...QWEN4, title: 'Sparkle' }
    cleanup()
    show(renamed)
    expect(screen.getByTestId('caller-qwen4')).toBeTruthy()
    expect(caller('qwen4').getByText('Sparkle')).toBeTruthy()
    // removed: no row anymore
    const removed = callerSample()
    delete removed.localModels['qwen3.8']
    cleanup()
    show(removed)
    expect(screen.queryByTestId('caller-qwen3.8')).toBeNull()
  })

  it('caller rows are groups, not radiogroups: the top radio tests are untouched', () => {
    show(callerSample())
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('aria-label'))).toEqual([
      'Fable',
      'Opus',
      'Sonnet',
      'Haiku',
    ])
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toContain('Qwen4')
  })

  it('every caller box is a tab stop even when its row is fully blocked', async () => {
    const user = show(callerSample())
    for (let i = 0; i < 80 && document.activeElement !== callerBox('kimi-2', 'Kimi 2 call Haiku'); i++) await user.tab()
    expect(document.activeElement).toBe(callerBox('kimi-2', 'Kimi 2 call Haiku'))
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(callerBox('kimi-2', 'Kimi 2 call Sonnet'))
  })
})
