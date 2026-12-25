// The values the gate keeps in the session, so a reload of the mod does not lose them.
export type PeckingOrderLoop = { model: string; effort: string | null }

declare module 'claude-code' {
  interface PluginState {
    // source: where each agent type comes from, as Claude Code offers it
    'pecking-order': { loop: StateFamily<PeckingOrderLoop>; source: StateFamily<string>; warned: boolean }
  }
}
