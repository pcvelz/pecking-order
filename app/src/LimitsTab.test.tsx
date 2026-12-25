import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_CONFIG, HELP } from '../../mod/hooks/generated/contracts.ts'
import { App } from './App.tsx'
import { FakeBackend, QWEN4, sample } from './test/fake.ts'

async function open(backend: FakeBackend) {
  const user = userEvent.setup()
  render(<App backend={backend} />)
  await screen.findByRole('radiogroup', { name: 'Haiku' })
  return user
}

const box = (family: string, name: string) =>
  within(screen.getByRole('radiogroup', { name: family })).getByRole('radio', { name })
const button = (name: string) => screen.getByRole('button', { name })
const pressed = (name: string) => button(name).getAttribute('aria-pressed') === 'true'
const connected = () => screen.findByText('connected')

describe('Limits tab', () => {
  it('opens with no file and writes it at the first click', async () => {
    const backend = new FakeBackend()
    const user = await open(backend)
    expect(backend.writes).toBe(0)
    await user.click(box('Haiku', 'low'))
    await waitFor(() => expect(backend.config.profiles.normal.rows.haiku.effort).toBe('low'))
    expect(backend.config.version).toBe(1)
  })

  it('both checkboxes save at once', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await user.click(screen.getByRole('checkbox', { name: 'Subagents must be a lower model than the caller' }))
    await user.click(screen.getByRole('checkbox', { name: 'Block forks' }))
    await waitFor(() => expect(backend.config.profiles.normal.blockForks).toBe(false))
    expect(backend.config.profiles.normal.onlyLowerModels).toBe(false)
    expect(backend.config.profiles.save.blockForks).toBe(true)
  })

  it('turning Save on without a known model asks for one and leaves Normal active', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Save'))
    const dialog = within(await screen.findByRole('dialog'))
    expect(backend.config.profile).toBe('normal')
    expect(pressed('Normal')).toBe(true)
    const confirm = dialog.getByRole('button', { name: 'Turn Save on' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    // nothing is chosen for the person
    const selects = dialog.getAllByRole('combobox') as HTMLSelectElement[]
    expect(selects.map((s) => s.value)).toEqual(['', ''])
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button('Save'))
    expect(pressed('Normal')).toBe(true)
    expect(backend.writes).toBe(0)
  })

  it('choosing in that dialog turns Save on, and Save restores it later', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Save'))
    const dialog = within(await screen.findByRole('dialog'))
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Sonnet' }), 'qwen3.8')
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Haiku' }), 'qwen4')
    await user.click(dialog.getByRole('button', { name: 'Turn Save on' }))
    await waitFor(() => expect(pressed('Save')).toBe(true))
    expect(backend.config.profiles.save.rows.sonnet.local).toBe('qwen3.8')
    expect(backend.config.profiles.save.rows.haiku.local).toBe('qwen4')

    await user.click(button('Save')) // the switch goes off again
    await waitFor(() => expect(pressed('Normal')).toBe(true))
    await user.click(button('Save'))
    await waitFor(() => expect(pressed('Save')).toBe(true))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(box('Sonnet', 'Qwen3.8').getAttribute('aria-checked')).toBe('true')
  })

  it('asks again only for the model that is gone', async () => {
    const config = sample()
    config.profiles.save.rows.sonnet.lastLocal = 'qwen3.8'
    config.profiles.save.rows.haiku.lastLocal = 'qwen4'
    const backend = new FakeBackend(config)
    backend.serves = [QWEN4.id]
    const user = await open(backend)
    await connected()
    await user.click(button('Save'))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.queryByRole('combobox', { name: 'Haiku' })).toBeNull()
    const sonnet = dialog.getByRole('combobox', { name: 'Sonnet' }) as HTMLSelectElement
    expect([...sonnet.options].map((o) => o.value)).toEqual(['', 'qwen4'])
  })

  it('the save dialog asks in plain words, not the hover help', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Save'))
    const el = await screen.findByRole('dialog')
    expect(within(el).getByText('Pick the local model these subagents run on.')).toBeTruthy()
    expect(el.textContent).not.toContain(HELP.save)
  })

  it('Save with provider None says to pick a provider first', async () => {
    const backend = new FakeBackend(sample({ server: { kind: 'none', url: '' } }))
    const user = await open(backend)
    await user.click(button('Save'))
    expect((await screen.findByRole('dialog')).textContent).toContain('Pick a local AI provider first.')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a write conflict reloads and applies the click again', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    backend.meanwhile = (c) => ({ ...c, allAgentsAt: 1234 })
    await user.click(box('Opus', 'high'))
    await waitFor(() => expect(backend.config.profiles.normal.rows.opus.effort).toBe('high'))
    expect(backend.config.allAgentsAt).toBe(1234)
  })

  it('says so when a click cannot be saved', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    backend.writeConfig = async () => {
      throw new Error('disk full')
    }
    await user.click(box('Opus', 'high'))
    expect((await screen.findByRole('alert')).textContent).toContain('disk full')
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing changed')
    expect(box('Opus', 'low').getAttribute('aria-checked')).toBe('true')
  })

  it('never writes over a broken file', async () => {
    const backend = new FakeBackend('{ broken')
    const user = await open(backend)
    expect(screen.getByRole('alert').textContent).toContain('config.json cannot be read')
    await user.click(box('Opus', 'high'))
    expect(backend.file).toBe('{ broken')
  })

  it('says which settings it shows for a broken file: the defaults, or the last good ones', async () => {
    const never = new FakeBackend('{ broken')
    await open(never)
    expect(screen.getByRole('alert').textContent).toBe('config.json cannot be read. The defaults are shown.')
    // reading it again does not turn the defaults into good settings
    never.touch()
    await new Promise((done) => setTimeout(done, 50))
    expect(screen.getByRole('alert').textContent).toBe('config.json cannot be read. The defaults are shown.')
    cleanup()

    const once = new FakeBackend(sample())
    await open(once)
    once.file = '{ broken'
    once.touch()
    expect((await screen.findByRole('alert')).textContent).toBe('config.json cannot be read. The last good settings are shown.')
    expect(box('Haiku', 'Qwen4')).toBeTruthy()
  })

  it('a checkbox changes the profile in use, also right after a switch of profile', async () => {
    const backend = new FakeBackend(sample({ profile: 'save' }))
    const user = await open(backend)
    await connected()
    // the profile changes in the file before the panel has read it again
    backend.meanwhile = (c) => ({ ...c, profile: 'normal' })
    await user.click(screen.getByRole('checkbox', { name: 'Block forks' }))
    await waitFor(() => expect(backend.config.profiles.normal.blockForks).toBe(false))
    expect(backend.config.profiles.save.blockForks).toBe(true)
  })

  it('says a newer version wrote the settings, and writes nothing', async () => {
    const backend = new FakeBackend(JSON.stringify({ ...sample(), version: 2 }))
    const user = await open(backend)
    expect(screen.getByRole('alert').textContent).toBe('These settings were written by a newer version of Pecking Order.')
    await user.click(box('Opus', 'high'))
    expect(backend.writes).toBe(0)
    expect(backend.config.version).toBe(2)
  })

  it('follows changes made elsewhere', async () => {
    const backend = new FakeBackend(sample())
    await open(backend)
    backend.change((c) => ({ ...c, profile: 'save' }))
    await waitFor(() => expect(pressed('Save')).toBe(true))
  })

  it('picking a provider fills in its address and asks the server', async () => {
    const backend = new FakeBackend()
    const user = await open(backend)
    expect(screen.queryByRole('textbox', { name: 'Server address' })).toBeNull()
    expect(backend.asked).toEqual([])
    await user.selectOptions(screen.getByRole('combobox', { name: 'Local AI provider' }), 'llamacpp')
    await waitFor(() => expect(backend.config.server).toEqual({ kind: 'llamacpp', url: 'http://127.0.0.1:9931' }))
    await waitFor(() => expect(Object.keys(backend.config.localModels)).toHaveLength(2))
    expect(backend.asked).toContain('http://127.0.0.1:9931/v1/models')
  })

  it('keeps an address that is already set, and lets it be edited', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Local AI provider' }), 'llamacpp')
    await waitFor(() => expect(backend.config.server.url).toBe('http://127.0.0.1:8000'))
    // the address stays out of sight until the state of the server is clicked
    await connected()
    expect(screen.queryByRole('textbox', { name: 'Server address' })).toBeNull()
    await user.click(button('Server connected, address'))
    const input = screen.getByRole('textbox', { name: 'Server address' })
    await user.clear(input)
    await user.type(input, 'http://box:1234{Enter}')
    await waitFor(() => expect(backend.config.server.url).toBe('http://box:1234'))
    await waitFor(() => expect(backend.asked).toContain('http://box:1234/v1/models'))
  })

  it('remembers models and greys the ones no longer listed', async () => {
    const backend = new FakeBackend(sample())
    backend.serves = ['Other-7B-Q4.gguf']
    await open(backend)
    await waitFor(() => expect(Object.keys(backend.config.localModels)).toEqual(['qwen4', 'qwen3.8', 'other']))
    await waitFor(() => expect(box('Haiku', 'Qwen4').dataset.missing).toBe('true'))
    expect(box('Haiku', 'Other').dataset.missing).toBeUndefined()
  })

  it('says when the server does not respond and asks again on refresh', async () => {
    const backend = new FakeBackend(sample())
    backend.serves = null
    const user = await open(backend)
    await screen.findByText('not responding')
    expect(box('Haiku', 'Qwen4').dataset.missing).toBe('true')
    backend.serves = [QWEN4.id]
    await user.click(button('Ask the server again'))
    await connected()
  })

  it('renames a local model by its title, keeping its key', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Qwen4'))
    const input = screen.getByRole('textbox', { name: 'Short name' })
    await user.clear(input)
    await user.type(input, 'Sparkle{Enter}')
    await waitFor(() => expect(backend.config.localModels.qwen4!.title).toBe('Sparkle'))
  })

  it('refuses a name the typed phrases use, in any case and with spaces', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    for (const name of ['CLAUDE', ' save ', 'Normal']) {
      await user.click(button('Qwen4'))
      const input = screen.getByRole('textbox', { name: 'Short name' })
      await user.clear(input)
      await user.type(input, `${name}{Enter}`)
      expect(screen.getByRole('alert').textContent).toBe('This name is used by the typed phrases. Pick another one.')
      expect(backend.config.localModels.qwen4!.title).toBe('Qwen4')
    }
    expect(backend.writes).toBe(0)
  })

  it('Reset puts the profile in use back and keeps the models', async () => {
    const config = sample()
    config.profiles.normal.blockForks = false
    config.profiles.normal.rows.haiku = { effort: 'max', local: 'qwen4', lastLocal: 'qwen4' }
    const backend = new FakeBackend(config)
    const user = await open(backend)
    await connected()
    await user.click(button('Reset'))
    await waitFor(() => expect(backend.config.profiles.normal.blockForks).toBe(true))
    const { haiku } = backend.config.profiles.normal.rows
    expect(haiku).toEqual({ ...DEFAULT_CONFIG.profiles.normal.rows.haiku, lastLocal: 'qwen4' })
    expect(Object.keys(backend.config.localModels)).toHaveLength(2)
  })

  it('Reset in Save keeps the remembered local models in use', async () => {
    const config = sample({ profile: 'save' })
    config.profiles.save.rows.sonnet = { effort: 'high', local: null, lastLocal: 'qwen3.8' }
    config.profiles.save.rows.haiku = { effort: 'high', local: 'qwen4', lastLocal: 'qwen4' }
    const backend = new FakeBackend(config)
    const user = await open(backend)
    await connected()
    await user.click(button('Reset'))
    await waitFor(() => expect(backend.config.profiles.save.rows.sonnet.local).toBe('qwen3.8'))
    expect(backend.config.profiles.save.rows.haiku).toEqual({ effort: 'medium', local: 'qwen4', lastLocal: 'qwen4' })
    expect(backend.config.profile).toBe('save')
  })

  it('shows the usage figures with their age', async () => {
    const backend = new FakeBackend(sample())
    backend.records.usage = { fiveHour: 42, sevenDay: null, at: Date.now() - 3 * 60_000 }
    const user = await open(backend)
    await waitFor(() => expect(screen.getByTestId('usage').textContent).toBe('5-hour 42%week -'))
    await user.hover(screen.getByTestId('usage'))
    expect((await screen.findByRole('tooltip')).textContent).toBe(`${HELP.usage} Seen 3 min ago.`)
  })

  it('shows the two install lines without gate.json', async () => {
    const backend = new FakeBackend(sample())
    await open(backend)
    expect(screen.getByTestId('gate').textContent).toBe('Gate not installed')
    expect(screen.getByText('/plugin marketplace add pcvelz/pecking-order')).toBeTruthy()
    expect(screen.getByText('/plugin install pecking-order@pecking-order')).toBeTruthy()
  })

  it('counts the gate as seen recently for 24 hours', async () => {
    const backend = new FakeBackend(sample())
    backend.records.gate = { version: '0.1.0', seenAt: Date.now() - 2 * 3_600_000 }
    const user = await open(backend)
    await waitFor(() => expect(screen.getByTestId('gate').textContent).toBe('Gate active'))
    expect(screen.queryByText('/plugin install pecking-order@pecking-order')).toBeNull()
    await user.hover(screen.getByTestId('gate'))
    expect((await screen.findByRole('tooltip')).textContent).toBe(`${HELP.gateStatus} Version 0.1.0, seen 2 h ago.`)
  })

  it('says when the gate was not seen for more than a day', async () => {
    const backend = new FakeBackend(sample())
    backend.records.gate = { version: '0.1.0', seenAt: Date.now() - 50 * 3_600_000 }
    await open(backend)
    await waitFor(() => expect(screen.getByTestId('gate').textContent).toBe('Gate not seen for 2 days'))
  })

  it('survives half-written records', async () => {
    const backend = new FakeBackend(sample())
    backend.records = { activity: [null, 5, { at: 'x' }], usage: [], gate: { version: 1 } }
    await open(backend)
    expect(screen.getByTestId('usage').textContent).toBe('5-hour -week -')
    expect(screen.getByTestId('gate').textContent).toBe('Gate not installed')
  })

  it('keeps the activity when gate.json is missing or half-written', async () => {
    const backend = new FakeBackend(sample())
    const at = Date.now() - 60_000
    backend.records.activity = [{ at, project: 'p', family: 'fable', effort: 'low', verdict: 'block', text: 'Blocked: Fable subagents are off.' }]
    await open(backend)
    expect(await screen.findByText('Fable subagents are off.')).toBeTruthy()
    expect(button('Show all')).toBeTruthy()
    expect(screen.getByText('/plugin install pecking-order@pecking-order')).toBeTruthy()
  })

  it('an address in use stays when the server answers meanwhile', async () => {
    const backend = new FakeBackend(sample())
    backend.serves = null
    const user = await open(backend)
    await screen.findByText('not responding')
    expect(button('Server not responding, address').getAttribute('aria-expanded')).toBe('true')
    await user.click(screen.getByRole('textbox', { name: 'Server address' }))
    backend.serves = [QWEN4.id]
    await user.click(button('Ask the server again'))
    await connected()
    expect(screen.getByRole('textbox', { name: 'Server address' })).toBeTruthy()
  })

  it('asks the server again when the panel opens, but not every time', async () => {
    const backend = new FakeBackend(sample())
    await open(backend)
    await connected()
    const asked = backend.asked.length
    window.dispatchEvent(new Event('focus'))
    expect(backend.asked).toHaveLength(asked)
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    window.dispatchEvent(new Event('focus'))
    now.mockRestore()
    expect(backend.asked.length).toBeGreaterThan(asked)
    expect(screen.getByText('connected')).toBeTruthy()
  })

  it('Escape closes what is on top first, and the panel last', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Save'))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(button('Qwen4'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Short name' })).toBeNull()
    expect(backend.did).toEqual([])
    await user.keyboard('{Escape}')
    expect(backend.did).toEqual(['hide'])
  })

  it('Quit stops the app', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await user.click(button('Quit'))
    expect(backend.did).toEqual(['quit'])
  })

  // WebKit (the panel on macOS) tabs to a button or checkbox only when it says it may.
  it('every button and checkbox is in the tab order in WebKit too', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    const controls = () => [...document.querySelectorAll('button, input, select')]
    for (const control of controls()) expect(control.getAttribute('tabindex'), control.outerHTML).not.toBeNull()
    await user.click(button('Save'))
    await screen.findByRole('dialog')
    for (const control of controls()) expect(control.getAttribute('tabindex'), control.outerHTML).not.toBeNull()
  })

  it('every control shows its help on keyboard focus', async () => {
    const backend = new FakeBackend(sample())
    const user = await open(backend)
    await connected()
    await user.click(button('Server connected, address'))
    const seen = new Set<string>()
    for (let i = 0; i < 40; i++) {
      await user.tab()
      const tip = screen.queryAllByRole('tooltip').at(-1)?.textContent
      if (tip) seen.add(tip)
    }
    const keys = ['profile', 'save', 'onlyLowerModels', 'blockForks', 'provider', 'serverUrl', 'claudeBox'] as const
    for (const key of [...keys, 'effortNone', 'usage', 'gateStatus', 'reset', 'phrases'] as const) {
      expect(seen, key).toContain(HELP[key])
    }
  }, 30_000) // forty tooltips take jsdom a while
})
