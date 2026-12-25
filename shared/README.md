# Config reference

The settings live in `~/.claude/pecking-order/config.json` (under `CLAUDE_CONFIG_DIR` when that is set).
`config.schema.json` is the schema, `default-config.json` is what applies without a file.

## Fields

- `version`: always 1.
- `profile`: the profile in use, `normal` or `save`.
- `profiles.<name>.onlyLowerModels`: a subagent must use a lower model than its caller (haiku, sonnet, opus, fable).
- `profiles.<name>.blockForks`: forks are blocked.
- `profiles.<name>.rows.<family>`: one row each for `haiku`, `sonnet`, `opus` and `fable`.
- `rows.<family>.effort`: highest effort allowed: `none`, `low`, `medium`, `high`, `xhigh` or `max`. Kept while `local` is set.
- `rows.<family>.local`: key in `localModels` this family runs on, or null for Claude.
- `rows.<family>.lastLocal`: the local model last picked on this row; turning Save on puts it back in `local`.
- `allAgentsAt`: time of the last `all agents on ...` phrase in milliseconds since 1970, or null.
- `server.kind`: `none`, `splash` or `llamacpp`. With `none` every `local` value is ignored but kept.
- `server.url`: address of the local server.
- `localModels.<key>`: one entry per local model; the key is what `local` and `lastLocal` hold. A model cannot be called claude, save or normal.
- `localModels.<key>.id`: the model name sent to the server.
- `localModels.<key>.title`: the short name shown to you.
- `localModels.<key>.context`: context size of the model in tokens, or 0 when unknown.
- `localModels.<key>.loadsOnDemand`: the server can load the model although it does not list it; skips the "not offered" check.
- `localModels.<key>.nicknames`: extra names the session switch accepts for this model.
- `localModels.<key>.runCommand`: replaces the built-in command, with `{task}` and `{model}` filled in; null for the built-in one.
- `extraPhrases.on`: your own whole phrases that switch a session to a model, as `"phrase": "<key in localModels>"`.
- `extraPhrases.off`: your own whole phrases that work like `agents on claude`.
- `keepOnClaude`: agent types that are never sent to a local model, for example agents that need a browser. Optional.
- `wrapperAgents`: agent types that run on Haiku only to start another program, for example one that asks another provider.
  They stay on Claude, also start from a Haiku session (not from a Haiku subagent), and a typed effort does not apply to them. Haiku's own limits do. Optional.

## Writing the file

The menu and the gate both write it. Each reads the file again, changes only its own part, writes a temporary
file beside it and renames that into place. A reader that finds broken JSON uses its last good copy.

## Folders of local runs

Each local run gets a folder in `runs/`, beside the config file, with its task and settings. When the menu starts, it
deletes the ones nothing was written to for 14 days, also when such a run is still waiting. `activity/` holds what
each session was refused or sent to a local model; the gate deletes a session's file after 30 days without a new line.

## Messages and help texts

`messages.json` holds the block messages (one string per line), `help.json` the hover texts. After a change to
either, or to `default-config.json` or `labels.json`, run `npm run sync`.

Placeholders in messages:

- `{family}`: the model the call is for: Haiku, Sonnet, Opus or Fable.
- `{model}`: the title of the local model.
- `{server}`: Splash or llama.cpp.
- `{url}`: the address of the local server.
- `{caller}`: the model of the caller: Haiku, Sonnet, Opus or Fable.
- `{asked}`: the effort the call has, in lower case.
- `{max}`: the effort the call may use (`effortTooHigh`) or must use (`typedEffort`), in lower case.
- `{command}`: the command to run.
- `{resume}`: the session id of the local run. Empty when the model has a `runCommand`; the follow-up line is then left out.
- `{tool}`: `Bash`, or `PowerShell` on Windows without Git Bash.

The display names for `{family}`, `{caller}` and `{server}` are in `labels.json`, generated as `FAMILY_LABEL` and
`SERVER_LABEL`.
