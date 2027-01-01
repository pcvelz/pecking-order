// Written by scripts/sync-contracts.mjs from shared/. Do not edit; run `npm run sync`.
import type { Config, Family, HelpKey, MessageKey } from '../lib/types'

export const DEFAULT_CONFIG: Config = {
  "version": 1,
  "profile": "normal",
  "profiles": {
    "normal": {
      "onlyLowerModels": true,
      "blockForks": true,
      "claudeWhenOffline": false,
      "rows": {
        "fable": {
          "effort": "none",
          "local": null,
          "lastLocal": null
        },
        "opus": {
          "effort": "low",
          "local": null,
          "lastLocal": null
        },
        "sonnet": {
          "effort": "medium",
          "local": null,
          "lastLocal": null
        },
        "haiku": {
          "effort": "medium",
          "local": null,
          "lastLocal": null
        }
      }
    },
    "save": {
      "onlyLowerModels": true,
      "blockForks": true,
      "claudeWhenOffline": false,
      "rows": {
        "fable": {
          "effort": "none",
          "local": null,
          "lastLocal": null
        },
        "opus": {
          "effort": "low",
          "local": null,
          "lastLocal": null
        },
        "sonnet": {
          "effort": "medium",
          "local": null,
          "lastLocal": null
        },
        "haiku": {
          "effort": "medium",
          "local": null,
          "lastLocal": null
        }
      }
    }
  },
  "allAgentsAt": null,
  "server": {
    "kind": "none",
    "url": ""
  },
  "external": {
    "url": "",
    "keyFile": null
  },
  "localModels": {},
  "extraPhrases": {
    "on": {},
    "off": []
  }
}

export const MESSAGES: Record<MessageKey, string[]> = {
  "localRoute": [
    "{family} subagents run on {model} here. This task is ready to start there.",
    "Run this command once, unchanged, with the {tool} tool in the background (timeout 7200000), and go on with other work. Its output is the subagent's answer; you are woken when it is there.",
    "{command}",
    "Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. If it ends with an error, tell the user what it said and use no other model.",
    "To follow up: the same command with --resume {resume} instead of --session-id {resume}. If that finds no conversation, run it again unchanged."
  ],
  "externalRoute": [
    "{family} subagents run on {model} at {host}. This task is ready to start there.",
    "Run this command once, unchanged, with the {tool} tool in the background (timeout 7200000), and go on with other work. Its output is the subagent's answer; you are woken when it is there.",
    "{command}",
    "Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. If it ends with an error, tell the user what it said and use no other model.",
    "To follow up: the same command with --resume {resume} instead of --session-id {resume}. If that finds no conversation, run it again unchanged."
  ],
  "externalNotReady": [
    "Blocked: {family} is routed to {model}, but the external provider is not ready: {reason}.",
    "Only the user can fix this, in the menu under Providers, External. Do not use another model instead."
  ],
  "sessionSwitch": [
    "All subagents of this session run on {model}. This task is ready to start there.",
    "Run this command once, unchanged, with the {tool} tool in the background (timeout 7200000), and go on with other work. Its output is the subagent's answer; you are woken when it is there.",
    "{command}",
    "Do not call the Agent tool again for this task or do it yourself. It can wait long for its turn: quiet is normal. If it ends with an error, tell the user what it said and use no other model.",
    "To follow up: the same command with --resume {resume} instead of --session-id {resume}. If that finds no conversation, run it again unchanged."
  ],
  "serverDown": [
    "Blocked: {family} is routed to {model}, but the {server} server at {url} is not responding.",
    "Start the server, or pick another box for {family} in Pecking Order. Do not use another model instead."
  ],
  "serverBusy": [
    "Blocked: {family} is routed to {model}. {server} is loading a model.",
    "Try again shortly. Do not use another model instead."
  ],
  "modelMissing": [
    "Blocked: {family} is routed to {model}. {server} is running but does not offer that model.",
    "Load the model, or pick another box for {family} in Pecking Order. Do not use another model instead."
  ],
  "notLower": [
    "Blocked: a {caller} session may only start a cheaper model, not {family}.",
    "Use a cheaper model, or do the work yourself."
  ],
  "effortNone": [
    "Blocked: {family} subagents are off.",
    "Use another model. Only the user can allow it, by typing \"{family}\"."
  ],
  "effortTooHigh": [
    "Blocked: {family} may run at {max} at most, this call asks for {asked}.",
    "Send it again with effort {max} or lower."
  ],
  "typedEffort": [
    "Blocked: the user asked for effort {max}, this call uses {asked}.",
    "Send it again with effort {max}."
  ],
  "sessionEffort": [
    "Blocked: {family} has no maximum here, so it runs at the effort of this session, {max}. This call uses {asked}.",
    "Send it again with effort {max}."
  ],
  "fork": [
    "Blocked: forks are off.",
    "Use a normal subagent. Only the user can allow it, by typing \"fork\"."
  ],
  "workflowLocal": [
    "Blocked: {family} is routed to {model}, and Workflow agents cannot run locally yet.",
    "Use the Agent tool instead. Only the user can lift this, by typing \"agents on claude\"."
  ],
  "localNoWorktree": [
    "Blocked: {family} is routed to {model}, and a local run cannot get its own worktree yet.",
    "Send it again without isolation, or do the work yourself."
  ],
  "routeBlocked": [
    "Blocked: {model} is no longer used for {family} subagents.",
    "They run on {next} now. Send this task again with the Agent tool; the old command and --resume no longer work."
  ],
  "callerClaude": [
    "Blocked: a session running on {caller} may not call Claude {family}.",
    "Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use."
  ],
  "callerModel": [
    "Blocked: a session running on {caller} may not use {model}.",
    "Only the user can allow it, in the Pecking Order menu. Or send the task on a model this caller may use."
  ],
  "callerFolder": [
    "Blocked: {model} does not run in this folder.",
    "Start the task in one of its folders, or send it on a model this caller may use here."
  ],
  "gateFailed": [
    "Blocked: Pecking Order could not check this call.",
    "Try once more. If it keeps failing, tell the user."
  ]
}

export const HELP: Record<HelpKey, string> = {
  "profile": "Which set of subagent limits is in use. Normal is the everyday set and Save is the thriftier one. Each keeps its own settings.",
  "save": "Saves usage: Sonnet and Haiku subagents run on a model that is not Claude. If none was picked yet, or it is gone, you are asked to pick one first.",
  "onlyLowerModels": "A subagent must use a cheaper model than its caller (cheapest first: Haiku, Sonnet, Opus, Fable). Typing the model's name allows it for that message.",
  "blockForks": "Blocks forks, which are subagents that copy the whole conversation. Typing \"fork\" in your message allows one.",
  "claudeWhenOffline": "While the local server does not respond, subagents of a row with a local model run on Claude, within the Claude limits.",
  "provider": "The program that serves your local models: Splash or llama.cpp (start it with --jinja for tools). None hides the local boxes.",
  "serverUrl": "The address of your local model server. If it does not respond, subagents sent to it are blocked, unless \"Use Claude when local is offline\" is on.",
  "claudeBox": "The highest effort subagents of this model may use. A call asking for more is blocked, unless you typed the model with that effort, like \"opus medium\".",
  "claudeBoxGrey": "Remembered but not in use: subagents of this model now run on another model. Click the box to switch back to Claude.",
  "effortNone": "No subagents on this Claude model. Typing the model's name allows one for that message, at the effort of your session.",
  "localBox": "Runs this model's subagents on this local model. With strict permission settings a local run is close to read-only.",
  "localBoxOn": "Now running this model's subagents. Click again to block it: agents that still know the old command are stopped and told where the work goes.",
  "localBoxBlocked": "Blocked for this row: subagents are not sent to it, and an agent that still knows the old command is stopped and sent on. Click to unblock it.",
  "localMissing": "The server does not offer this model now. Subagents sent to it are blocked, never passed to Claude. llama.cpp also needs --jinja.",
  "localOffline": "The local server is not responding. Subagents sent to this model are blocked.",
  "localOfflineClaude": "The local server is not responding. A row on this model runs on Claude, within the Claude limits. A session switch is still blocked.",
  "externalProvider": "A provider you choose that speaks the Anthropic Messages API, for example OpenRouter. Your prompts and code go there. The dot shows whether it is ready.",
  "externalAddress": "The address of the external provider, without /v1 at the end. It must be https, or http on this machine. Emptying it switches External off and forgets the key.",
  "externalKey": "The key the provider gave you. It is kept in a file of its own, never in the settings; the menu never shows it.",
  "externalModels": "The models of this provider that you added, one id per box. Typing works on its own; the provider's list is only suggestions.",
  "externalBox": "Runs this model's subagents on this external model. Your prompts and code go to that provider.",
  "externalBoxOn": "Now running this model's subagents. Click again to block it: agents that still know the old command are stopped and told where the work goes.",
  "externalBoxBlocked": "Blocked for this row: subagents are not sent to it, and an agent that still knows the old command is stopped and sent on. Click to unblock it.",
  "externalMissing": "The external provider is not ready: the address must be https and the key file there. Subagents sent to it are blocked, never passed to Claude.",
  "usage": "Your 5-hour and weekly usage as Claude Code last reported it, with the age of the figures. It is only information and changes no rule.",
  "activity": "Recent blocked calls and local runs, newest first: the time, the project, what was asked and why.",
  "gateStatus": "Whether the gate, the part inside Claude Code that enforces these settings, is installed and was seen recently.",
  "reset": "Puts the limits of the profile in use back to their defaults. Your list of local models is kept.",
  "phrases": "Type \"agents on <model>\" or \"agents on claude\" to switch this session. Put \"all\" in front to change the saved settings for every session."
}

export const FAMILY_LABEL: Record<Family, string> = {
  "haiku": "Haiku",
  "sonnet": "Sonnet",
  "opus": "Opus",
  "fable": "Fable"
}

export const SERVER_LABEL: Record<'splash' | 'llamacpp', string> = {
  "splash": "Splash",
  "llamacpp": "llama.cpp"
}
