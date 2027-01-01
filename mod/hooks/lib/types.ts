// Shared by the gate and the settings window: no imports from 'claude-code' here.

export type Family = 'haiku' | 'sonnet' | 'opus' | 'fable' // lowest to highest

export type Effort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type ProfileName = 'normal' | 'save'

export type Row = { effort: Effort; local: string | null; lastLocal: string | null; external?: string | null; blocked?: string[] }

// claudeWhenOffline: a row's local model whose server is down leaves the call to the Claude rules; absent means false.
export type Profile = { onlyLowerModels: boolean; blockForks: boolean; claudeWhenOffline?: boolean; rows: Record<Family, Row> }

// One non-Claude caller (key in localModels): which Claude families it may call and
// which localModels keys it may route to. models absent: every model of its own kind.
export type CallerRow = { claude: Family[]; models?: string[] }

export type LocalModel = {
  id: string
  title: string
  context: number // in tokens, 0 when unknown
  loadsOnDemand: boolean
  nicknames: string[]
  runCommand: string | null
  external?: boolean // a model of the external provider
  onlyIn?: string[] // folders the model may run in; absent: everywhere, empty: nowhere
}

export type Server = { kind: 'none' | 'splash' | 'llamacpp'; url: string }

export type External = { url: string; keyFile: string | null } // keyFile null: external.key beside the config

export type Config = {
  version: 1
  profile: ProfileName
  profiles: Record<ProfileName, Profile>
  allAgentsAt: number | null // milliseconds since 1970
  server: Server
  external?: External
  localModels: Record<string, LocalModel>
  extraPhrases: { on: Record<string, string>; off: string[] }
  keepOnClaude?: string[] // agent types that are never sent to a local model
  wrapperAgents?: string[] // agent types whose Haiku only starts another program
  callers?: Record<string, CallerRow> // non-Claude caller permissions; absent key: defaults (local->local, external->external, no Claude)
}

export type MessageKey =
  | 'localRoute'
  | 'externalRoute'
  | 'externalNotReady'
  | 'sessionSwitch'
  | 'serverDown'
  | 'serverBusy'
  | 'modelMissing'
  | 'notLower'
  | 'effortNone'
  | 'effortTooHigh'
  | 'typedEffort'
  | 'sessionEffort'
  | 'fork'
  | 'workflowLocal'
  | 'localNoWorktree'
  | 'routeBlocked'
  | 'callerClaude'
  | 'callerModel'
  | 'callerFolder'
  | 'gateFailed'

export type HelpKey =
  | 'profile'
  | 'save'
  | 'onlyLowerModels'
  | 'blockForks'
  | 'claudeWhenOffline'
  | 'provider'
  | 'serverUrl'
  | 'claudeBox'
  | 'claudeBoxGrey'
  | 'effortNone'
  | 'localBox'
  | 'localBoxOn'
  | 'localBoxBlocked'
  | 'localMissing'
  | 'localOffline'
  | 'localOfflineClaude'
  | 'externalProvider'
  | 'externalAddress'
  | 'externalKey'
  | 'externalModels'
  | 'externalBox'
  | 'externalBoxOn'
  | 'externalBoxBlocked'
  | 'externalMissing'
  | 'usage'
  | 'activity'
  | 'gateStatus'
  | 'reset'
  | 'phrases'

export type LocalInput = {
  config: Config
  family: Family // whose subagents this run is for
  model: string // a key of config.localModels
  prompt: string
  agentType: string | null
  mode: string
  cwd: string
}

export type LocalResult =
  // resume is '' when the model has a runCommand: the gate then leaves out the follow-up line.
  | { kind: 'command'; command: string; resume: string; tool: 'Bash' | 'PowerShell' }
  | { kind: 'down' }
  // The server is swapping or loading a model.
  | { kind: 'busy' }
  | { kind: 'missing' }
  // The external provider cannot be used: which of the address and the key file is wrong.
  | { kind: 'notReady'; address: boolean; key: boolean }
