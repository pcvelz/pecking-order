# Config reference

The settings live in `~/.claude/pecking-order/config.json` (under `CLAUDE_CONFIG_DIR` when that is set).
`config.schema.json` is the schema, `default-config.json` is what applies without a file.

## Fields

- `version`: always 1.
- `profile`: the profile in use, `normal` or `save`.
- `profiles.<name>.onlyLowerModels`: a subagent must use a cheaper model than its caller (cheapest first: haiku, sonnet, opus, fable).
- `profiles.<name>.blockForks`: forks are blocked.
- `profiles.<name>.claudeWhenOffline`: while the local server does not respond, a subagent that a row sends to a local model is judged by the Claude limits instead, and runs on Claude if they allow it. A session switch and an external model stay blocked. A server that is loading a model is not offline. Optional, absent means false.
- `profiles.<name>.rows.<family>`: one row each for `haiku`, `sonnet`, `opus` and `fable`.
- `rows.<family>.effort`: highest effort allowed: `none`, `low`, `medium`, `high`, `xhigh` or `max`. Kept while `local` or `external` is set.
- `rows.<family>.local`: key in `localModels` this family runs on, or null for Claude.
- `rows.<family>.lastLocal`: the local model last picked on this row; turning Save on puts it back in `local`.
- `rows.<family>.external`: key in `localModels` this family runs on at the external provider, or null. Absent means null. Kept while set: the local choice stays greyed.
- `rows.<family>.blocked`: keys in `localModels` blocked on this row; absent means none. A blocked model is skipped, on the row and on the session switch, and an agent that still knows the old run command is denied, with where the work goes.
- `allAgentsAt`: time of the last `all agents on ...` phrase in milliseconds since 1970, or null.
- `server.kind`: `none`, `splash` or `llamacpp`. With `none` every `local` value is ignored but kept.
- `server.url`: address of the local server.
- `external.url`: address of the external provider; empty means switched off. Every `external` row value is then ignored but kept.
- `external.keyFile`: the provider's key file, which may start with `~/`; null means `external.key` beside the config file.
- `localModels.<key>`: one entry per model, local or external; the key is what `local`, `lastLocal` and `external` hold. A model cannot be called claude, save or normal.
- `localModels.<key>.id`: the model name sent to the server or the provider.
- `localModels.<key>.title`: the short name shown to you.
- `localModels.<key>.context`: context size of the model in tokens, or 0 when unknown.
- `localModels.<key>.loadsOnDemand`: the server can load the model although it does not list it; skips the "not offered" check.
- `localModels.<key>.nicknames`: extra names the session switch accepts for this model.
- `localModels.<key>.runCommand`: replaces the built-in command, with `{task}` and `{model}` filled in; null for the built-in one.
- `localModels.<key>.external`: true for a model of the external provider. Optional.
- `localModels.<key>.onlyIn`: folders the model may run in, with everything below them; `~/` is the home folder. Absent: everywhere, empty: nowhere. Optional.
- `extraPhrases.on`: your own whole phrases that switch a session to a model, as `"phrase": "<key in localModels>"`.
- `extraPhrases.off`: your own whole phrases that work like `agents on claude`.
- `keepOnClaude`: agent types that are never sent to a local or external model, for example agents that need a browser. Optional.
- `wrapperAgents`: agent types that run on Haiku only to start another program, for example one that asks another provider.
  They stay on Claude, also start from a Haiku session (not from a Haiku subagent), and a typed effort does not apply to them. Haiku's own limits do. Optional.
- `callers.<key>`: limits for a session running as non-Claude model `<key>` (a key in `localModels`) when it starts subagents. Optional.
  - `callers.<key>.claude`: Claude families (`haiku`, `sonnet`, `opus`, `fable`) this caller may call; absent caller entry means none (`[]`), so all Claude calls are blocked by default.
  - `callers.<key>.models`: keys in `localModels` this caller may route to. Absent `models` (or absent `callers.<key>`) defaults to every model of its own kind: local callers reach all local models (itself included), external callers reach all external models. Cross-kind targets and Claude models not listed are refused.

## The external provider's key

The key is never in this file. The menu writes it to `external.key` beside the config, on macOS and Linux readable by the
user only (0600), or it is read from `external.keyFile` when one is set. The menu never shows the key, and a run reads it
through a helper command, so it never lands in a run's folder either.

## Writing the file

The menu and the gate both write it. Each reads the file again, changes only its own part, writes a temporary
file beside it and renames that into place. A reader that finds broken JSON uses its last good copy.

## Folders of local runs

Each local run gets a folder in `runs/`, beside the config file, with its task and settings. `route.json` in that folder holds the family and the model key of the run; the gate reads it to stop an old command or `--resume` whose model is blocked now. When the menu starts, it
deletes the ones nothing was written to for 14 days, also when such a run is still waiting. `activity/` holds what
each session was refused or sent to a local model; the gate deletes a session's file after 30 days without a new line.

## Messages and help texts

`messages.json` holds the block messages (one string per line), `help.json` the hover texts. After a change to
either, or to `default-config.json` or `labels.json`, run `npm run sync`.

Placeholders in messages:

- `{family}`: the model the call is for: Haiku, Sonnet, Opus or Fable.
- `{next}`: the model that picks the work up now, or Claude (`routeBlocked`).
- `{model}`: the title of the local or external model.
- `{server}`: Splash or llama.cpp.
- `{url}`: the address of the local server.
- `{host}`: the provider's address by its host (`externalRoute`).
- `{reason}`: what keeps the external provider from being used (`externalNotReady`).
- `{caller}`: the model of the caller: Haiku, Sonnet, Opus or Fable.
- `{asked}`: the effort the call has, in lower case.
- `{max}`: the effort the call may use (`effortTooHigh`) or must use (`typedEffort`, `sessionEffort`), in lower case.
- `{command}`: the command to run.
- `{resume}`: the session id of the local run. Empty when the model has a `runCommand`; the follow-up line is then left out.
- `{tool}`: `Bash`, or `PowerShell` on Windows without Git Bash.

The display names for `{family}`, `{caller}` and `{server}` are in `labels.json`, generated as `FAMILY_LABEL` and
`SERVER_LABEL`.
