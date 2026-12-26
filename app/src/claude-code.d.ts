// The gate's lib types its hooks against 'claude-code', a module that only
// exists inside Claude Code. The window never runs those files; this stands
// in so the type check over the shared code has something to resolve.
declare module 'claude-code' {
  export type EngineInterface = any
}
