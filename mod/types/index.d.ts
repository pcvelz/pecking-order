// The values the gate keeps in the session, so a reload of the mod does not lose them.
export type PeckingOrderLoop = { model: string; effort: string | null }

// A subagent since it started: what is still to check on its first request
// (null: nothing), and the block text when it was stopped there.
export type PeckingOrderStart = { check: object | null; stopped?: string }

declare module 'claude-code' {
  interface PluginState {
    'pecking-order': {
      loop: StateFamily<PeckingOrderLoop>
      // Where each agent type comes from, as Claude Code offers it.
      source: StateFamily<string>
      start: StateFamily<PeckingOrderStart>
      warned: boolean
    }
  }
}
