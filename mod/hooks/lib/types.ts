// Shared by the gate and the settings window: no imports from 'claude-code' here.

export type Family = 'haiku' | 'sonnet' | 'opus' | 'fable' // lowest to highest

export type Effort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type ProfileName = 'normal' | 'save'

export type Row = { effort: Effort; local: string | null; lastLocal: string | null }

export type Profile = { onlyLowerModels: boolean; blockForks: boolean; rows: Record<Family, Row> }

export type LocalModel = {
  id: string
  title: string
  context: number // in tokens, 0 when unknown
  loadsOnDemand: boolean
  nicknames: string[]
  runCommand: string | null
}

export type Server = { kind: 'none' | 'splash' | 'llamacpp'; url: string }

export type Config = {
  version: 1
  profile: ProfileName
  profiles: Record<ProfileName, Profile>
  allAgentsAt: number | null // milliseconds since 1970
  server: Server
  localModels: Record<string, LocalModel>
  extraPhrases: { on: Record<string, string>; off: string[] }
  keepOnClaude?: string[] // agent types that are never sent to a local model
  wrapperAgents?: string[] // agent types whose Haiku only starts another program
}

export type MessageKey =
  | 'localRoute'
  | 'sessionSwitch'
  | 'serverDown'
  | 'modelMissing'
  | 'notLower'
  | 'effortNone'
  | 'effortTooHigh'
  | 'typedEffort'
  | 'fork'
  | 'workflowLocal'
  | 'localNoWorktree'
  | 'gateFailed'

export type HelpKey =
  | 'profile'
  | 'save'
  | 'onlyLowerModels'
  | 'blockForks'
  | 'provider'
  | 'serverUrl'
  | 'claudeBox'
  | 'claudeBoxGrey'
  | 'effortNone'
  | 'localBox'
  | 'localMissing'
  | 'usage'
  | 'activity'
  | 'gateStatus'
  | 'reset'
  | 'phrases'

export type LocalInput = {
  config: Config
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
  | { kind: 'missing' }
