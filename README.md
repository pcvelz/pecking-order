<div align="center">

# Pecking Order

### A plugin that limits which model each subagent may use and at what effort, and a menu to change the limits with a click.

Subagents can also run on your own local model or an external provider.

[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Claude Code 2.1.339+](https://img.shields.io/badge/Claude%20Code-2.1.339%2B-D97757)

**[Install](#install) · [What it does](#what-it-does) · [Profiles](#profiles) · [The table](#the-table) · [Local models](#local-models) · [External provider](#external-provider) · [Phrases](#phrases)**

</div>

---

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/panel-dark.png">
  <img src="docs/screenshots/panel-light.png" width="372" alt="The Pecking Order menu">
</picture>
</div>

**Out of the box:**

- A model can only start cheaper models, never itself or a more expensive one like Fable.
- Opus at low effort at most, Sonnet and Haiku at medium.
- No forks.

The gate checks every subagent before it starts. One that breaks a limit is blocked, and the message tells Claude what to do instead.

## What It Does

| Area | What it does |
|------|--------------|
| **Model limits** | A subagent must use a cheaper model than its caller. See [The table](#the-table). |
| **Effort limits** | Each model has a highest effort its subagents may use, or no subagents at all. |
| **Forks** | Blocks subagents that copy the whole conversation, unless you ask for one. |
| **Profiles** | Normal for every day, Save for when your usage runs low. See [Profiles](#profiles). |
| **Local models** | Sends the subagents of a model you pick to a model on your own machine. See [Local models](#local-models). |
| **External provider** | Sends them to a provider you choose instead, for example OpenRouter. See [External provider](#external-provider). |
| **No fallback to Claude** | If your local or external model is unavailable, the subagent is blocked. One opt-in exception: [an offline local server](#when-the-local-server-is-offline). |
| **Phrases** | Switches local and external models on and off from the prompt. See [Phrases](#phrases). |
| **Activity** | The menu lists recent blocks and local runs, with the reason. |

## Install

```bash
# Installs the plugin and its menu
/plugin install pecking-order --marketplace pcvelz/pecking-order
```

### Update

The menu offers to enable auto-update the first time it opens. Every update brings the plugin and the menu together.

## Profiles

A profile is one set of limits. There are two, and each keeps its own settings.

| Profile | Fable | Opus | Sonnet | Haiku | Cheaper models only | Block forks |
|---------|-------|------|--------|-------|-------------------|-------------|
| **Normal** | none | low | medium | medium | on | on |
| **Save** | none | low | local model | local model | on | on |

The values are the highest effort allowed. "none" means no subagents on that model.

Save is a switch next to Normal. It remembers, per model, which model you picked last, and brings it back the next time. If none was picked yet, or the server no longer offers it, the menu asks you to pick one before Save turns on. It never picks a different model by itself.

## The table

The panel has one row per Claude model and one active box per row: the highest effort allowed, or another model, local or external.

A row that runs on a local or external model keeps its Claude setting as a greyed-out box. The row "Providers" folds open: **Local** to the choice of server and its address, **External** to the address, key and models of a provider you choose.

### Calls that name no model

A subagent call that names no model gets the model its agent type sets, or else counts as the caller's own model. With "cheaper models only" on, it is then blocked and Claude has to name a cheaper one. The same goes for agent types built into Claude Code, because it does not tell a plugin which model those use. A Haiku session can start no Claude subagents unless you type the model's name.

### Rows set to a local or external model

A row set to a local or external model is outside the cheaper-model and effort limits: its subagents run there whatever the caller or the effort, and typing an effort changes nothing there. Typing the Claude model's name does: for that message its subagents run on Claude.

An external choice is kept one step further: it greys the local box instead of replacing it, so clicking the local box brings it back as it was.

Each local and external box answers a click in three ways: an empty box ticks it, a ticked box turns into a red cross that blocks the model for that row, and a red box turns empty again. A blocked model is skipped: the row falls back to its next choice (the greyed local box, then Claude), and an agent that still knows the old run command is stopped and told where the work goes. What already runs is not stopped. Blocking is one row and one profile at a time; Claude boxes have no third state.

### Sessions that run on a local or external model

Each local or external model has its own row under the Claude models. It sets which models a session running on that model may start:

| Target | Default |
|--------|---------|
| **Claude models** | Blocked. |
| **Local models** | Allowed for a local model, blocked for an external one. |
| **External models** | Allowed for an external model, blocked for a local one. |

A click on a box allows or blocks that model, in both profiles. "Block forks" applies to these sessions too; the cheaper-model and effort limits do not.

### Controls

Hover over a control in the panel to see its text.

<!-- controls:start -->
| Control | What it does |
|---|---|
| Profile | Which set of subagent limits is in use. Normal is the everyday set and Save is the thriftier one. Each keeps its own settings. |
| Save | Saves usage: Sonnet and Haiku subagents run on a model that is not Claude. If none was picked yet, or it is gone, you are asked to pick one first. |
| Cheaper models only | A subagent must use a cheaper model than its caller (cheapest first: Haiku, Sonnet, Opus, Fable). Typing the model's name allows it for that message. |
| Block forks | Blocks forks, which are subagents that copy the whole conversation. Typing "fork" in your message allows one. |
| Use Claude when local is offline | While the local server does not respond, subagents of a row with a local model run on Claude, within the Claude limits. |
| Local AI provider | The program that serves your local models: Splash or llama.cpp (start it with --jinja for tools). None hides the local boxes. |
| Server address | The address of your local model server. If it does not respond, subagents sent to it are blocked, unless "Use Claude when local is offline" is on. |
| Claude box | The highest effort subagents of this model may use. A call asking for more is blocked, unless you typed the model with that effort, like "opus medium". |
| Greyed-out Claude box | Remembered but not in use: subagents of this model now run on another model. Click the box to switch back to Claude. |
| None box | No subagents on this Claude model. Typing the model's name allows one for that message, at the effort of your session. |
| Local box | Runs this model's subagents on this local model. With strict permission settings a local run is close to read-only. |
| Local box, on | Now running this model's subagents. Click again to block it: agents that still know the old command are stopped and told where the work goes. |
| Local box, blocked | Blocked for this row: subagents are not sent to it, and an agent that still knows the old command is stopped and sent on. Click to unblock it. |
| Model not offered | The server does not offer this model now. Subagents sent to it are blocked, never passed to Claude. llama.cpp also needs --jinja. |
| Local box, server offline | The local server is not responding. Subagents sent to this model are blocked. |
| Local box, offline, Claude stands in | The local server is not responding. A row on this model runs on Claude, within the Claude limits. A session switch is still blocked. |
| External provider | A provider you choose that speaks the Anthropic Messages API, for example OpenRouter. Your prompts and code go there. The dot shows whether it is ready. |
| External address | The address of the external provider, without /v1 at the end. It must be https, or http on this machine. Emptying it switches External off and forgets the key. |
| External key | The key the provider gave you. It is kept in a file of its own, never in the settings; the menu never shows it. |
| External models | The models of this provider that you added, one id per box. Typing works on its own; the provider's list is only suggestions. |
| External box | Runs this model's subagents on this external model. Your prompts and code go to that provider. |
| External box, on | Now running this model's subagents. Click again to block it: agents that still know the old command are stopped and told where the work goes. |
| External box, blocked | Blocked for this row: subagents are not sent to it, and an agent that still knows the old command is stopped and sent on. Click to unblock it. |
| External model not ready | The external provider is not ready: the address must be https and the key file there. Subagents sent to it are blocked, never passed to Claude. |
| Usage line | Your 5-hour and weekly usage as Claude Code last reported it, with the age of the figures. It is only information and changes no rule. |
| Activity | Recent blocked calls and local runs, newest first: the time, the project, what was asked and why. |
| Gate status | Whether the gate, the part inside Claude Code that enforces these settings, is installed and was seen recently. |
| Reset | Puts the limits of the profile in use back to their defaults. Your list of local models is kept. |
| Phrases | Type "agents on &lt;model&gt;" or "agents on claude" to switch this session. Put "all" in front to change the saved settings for every session. |
<!-- controls:end -->

### Typed model names, efforts and forks

What you type changes the limits for that one prompt:

- **A model's name**, for example "fable" or "opus", lets that model through the cheaper-model rule. A model set to none has no maximum of its own, so it then runs at exactly the effort of your session. One set to a local or external model runs on Claude for that message, within the effort of its greyed-out box.
- **A model's name with an effort right behind it**, such as "opus medium", allows that model at exactly that effort, also above the row's limit. A lower or a higher call on that model is blocked; other models keep their own limits. An effort without a model ("high effort") changes nothing, "max" never counts, and with two efforts for one model only the name counts. A version or the word "agent" may stand in between: "sonnet 5.6 medium", "opus subagent medium". A request counts ("can you dispatch opus medium?"), a question about it does not ("is opus high better?").
- **"fork" or "forked"** allows a fork.

"don't", "not", "never" or "without" earlier in the same part of the sentence cancels it: "don't use opus" allows nothing. "If not, ...", "if not we ..." and "can't you ..." cancel nothing, and an arrow starts a new part: "skip what is not ours => opus medium" allows Opus at medium.

Only text you enter counts, also while Claude is working and in the prompt of a `claude -p` run. Text from an agent, another session or a tool never counts. Pasted blocks are filtered out where Claude Code marks them, so this is best effort.

If a script of your own types into a session, let its message start with `[dm]`. Such a message allows nothing and switches nothing, and what you typed before it still counts.

Also good to know:

- A session on a local or external model has [its own limits](#sessions-that-run-on-a-local-or-external-model). A model that is not in your settings is not limited.
- The main session may start forks whose name begins with `proactive-`. Claude picks that name itself, so the menu lists each one under Lately.
- A fork that is allowed skips the other rules.
- Workflow agents and teammates are checked on their model only, not on effort.

## Local models

Pick your server under **Providers, Local**. The menu reads the list of models from it, and each model gets a column and a short name. Click the name to change it; "claude", "save" and "normal" are taken by the [phrases](#phrases).

| Server | Notes |
|--------|-------|
| **[Splash](https://github.com/incoai/splash)** | Apple silicon Macs. Lists only the loaded model. A model seen once stays in your settings, marked "not offered now". |
| **[llama.cpp](https://github.com/ggml-org/llama.cpp)** | Needs `--jinja`, or the model cannot use tools. Current builds have it on by default. In router mode, a listed model that is not loaded counts as available. |
| **None** | Hides the local boxes. Your choices are kept. |

Without settings there is no local server, so nothing runs locally until you add one. The address and login of your paid session are never changed.

If your server holds one model at a time, use the same local model on every row. With two models, a subagent on the one waits until the server is done with the other, and that can take hours.

### Your first local run

1. Start a server, one of these two, and leave it running.

   [Splash](https://github.com/incoai/splash), at `http://127.0.0.1:8000`:

   ```bash
   brew install incoai/tap/splash
   splash serve --model unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M
   ```

   [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/server), at `http://127.0.0.1:9931`, with the path of your own model file:

   ```bash
   llama-server -m /path/to/model.gguf --alias qwen --jinja
   ```

2. Open the menu, click **Local** under Providers and pick the server. It says "connected" when the server answers, and "loading a model" while it is busy with that.
3. Does it say "not responding"? Then check the server address that shows below it. Click "connected" to see the address at any other time.
4. On the Haiku row, tick a box under Local.
5. In a session that runs on a higher model than Haiku, ask: "Use a subagent on your smallest model to list the files in this folder." Do not type "Haiku" here: naming a model runs it on Claude for that message.

The call is answered with `Haiku subagents run on Qwen here. This task is ready to start there.`, where "Qwen" is your model's short name. Claude then runs the command from that message in the background, unchanged; Claude Code may ask you to approve it. When the command ends, Claude has the answer. The menu lists the run under Lately, as "Haiku sent to Qwen."

#### Without the menu

Save this as `~/.claude/pecking-order/config.json`. It is the default settings with one llama.cpp model on the Haiku row of the Normal profile.

```json
{
  "version": 1,
  "profile": "normal",
  "profiles": {
    "normal": {
      "onlyLowerModels": true,
      "blockForks": true,
      "claudeWhenOffline": false,
      "rows": {
        "fable": { "effort": "none", "local": null, "lastLocal": null },
        "opus": { "effort": "low", "local": null, "lastLocal": null },
        "sonnet": { "effort": "medium", "local": null, "lastLocal": null },
        "haiku": { "effort": "medium", "local": "qwen", "lastLocal": "qwen" }
      }
    },
    "save": {
      "onlyLowerModels": true,
      "blockForks": true,
      "claudeWhenOffline": false,
      "rows": {
        "fable": { "effort": "none", "local": null, "lastLocal": null },
        "opus": { "effort": "low", "local": null, "lastLocal": null },
        "sonnet": { "effort": "medium", "local": null, "lastLocal": null },
        "haiku": { "effort": "medium", "local": null, "lastLocal": null }
      }
    }
  },
  "allAgentsAt": null,
  "server": { "kind": "llamacpp", "url": "http://127.0.0.1:9931" },
  "external": { "url": "", "keyFile": null },
  "localModels": {
    "qwen": {
      "id": "qwen",
      "title": "Qwen",
      "context": 0,
      "loadsOnDemand": false,
      "nicknames": [],
      "runCommand": null
    }
  },
  "extraPhrases": { "on": {}, "off": [] }
}
```

`id` is the name the server knows the model by: for llama.cpp the `--alias`, for Splash the `--model` value. For Splash, also set `kind` to `splash` and `url` to its address. Then ask for a subagent as in step 5.

### When the local server is offline

By default a subagent sent to a local model is blocked while the server does not respond. Turn on **Use Claude when local is offline** (per profile) and such a subagent runs on Claude instead, if the Claude limits of its row allow it: cheaper models only, "none" and the highest effort all hold. The menu shows "offline", and the Claude box of the row lights up. The next subagent asks the server again.

It does not apply to a session switch ("agents on qwen4"), to an external model, or to a server that is up but does not offer the model. A server that is loading a model is not offline: the subagent is told to try again shortly, unless the server loads that model on demand.

### What a local run may do

A subagent sent to a local model is blocked, and the message gives Claude one command to run in the background. That command starts a second Claude Code session on your local model, and its output is the subagent's answer. Claude is woken when it ends. The same holds for a subagent sent to an external model: one command, one session on that provider, and the output is the answer.

- It keeps the instructions and tool list of the subagent type.
- It gets the same permission mode as your session, never more. `auto` becomes `acceptEdits`, because the check behind `auto` needs a Claude model.
- Nobody can answer a permission prompt there. Whatever would need approval is refused, and the local agent is asked to list what was refused. With strict permission settings a local run is close to read-only.
- It starts without your MCP servers.
- It carries no Anthropic login. An external run carries the provider's key through a helper command that reads the key file; the key is never copied into the run's folder or the settings.
- It may take two hours, the longest Claude Code normally lets a background command run. To allow more, set `BASH_MAX_TIMEOUT_MS` in Claude Code's settings.
- The message also tells Claude how to follow up in the same local session, or go on after the run was stopped.

Workflow agents, teammates and subagents that ask for their own worktree cannot run on a local or external model yet. When such a model applies to them they are blocked.

Some agent types should stay on Claude, for example one that drives a browser. List their names under `keepOnClaude` in the [settings file](#settings-file): they are never sent to a local model, and the Claude limits apply to them.

Do you have an agent type that runs on Haiku only to start another program, for example to ask another provider? List it under `wrapperAgents`. It stays on Claude, may also start from a Haiku session, and an effort you type does not apply to it.

## External provider

An external provider runs a subagent instead of your own machine: a service you choose and pay. The steps below use **OpenRouter** as the example; it speaks the interface Claude Code needs. A provider with only the OpenAI format works through a translating proxy such as LiteLLM in between: give Pecking Order the proxy's address.

1. Open the menu and click **External** under Providers. The settings fold open below the buttons.
2. Put the address in **Address**: `https://openrouter.ai/api` for OpenRouter, without `/v1` at the end (the path would double and give a 404). It must be `https`, or `http` on this machine; emptying the field switches External off.
3. Click **Key** and paste the key the provider gave you. It is written to a file of its own beside the config file, `external.key`, readable by you only; it is never in the settings, and the menu never shows it. Change the host or empty the address later and the key is forgotten, since it belongs to that provider only.
4. Under **Models**, type or pick the id of the model you want, copied from the provider's list of models, for example `vendor/model-name`, and press Enter. The provider's list is only suggestions; typing works on its own.
5. Tick the box on a row of the table. An **External** block sits next to Claude and Local, in its own colour.

Know this before you tick the box:

- The prompt and the code the subagent reads leave your machine and go to that provider. So does everything the subagent reads along the way. You pay the provider for it.
- A run that fails never falls back to Claude: the subagent says so. A missing key or a wrong address blocks the subagent before it starts, with a message that says what to fix.
- The interface a provider needs is the Anthropic Messages API: `POST <address>/v1/messages`. OpenRouter offers it at the address above; a provider with only the OpenAI format needs LiteLLM or another translating proxy in between.
- OpenRouter's own warning: only Anthropic's models there are guaranteed to work; other models may not work correctly.

An external model is asked nothing before a run: its list is long and says nothing about your key. Only the address and the key file are checked. While **External** is open, the line "Your prompts and code go to this provider." always stands there.

### Only in some folders

A model can be limited to some folders, local ones and external ones. That is for using an external provider for harmless projects only, and being sure no other project ever goes there. It is set in the [settings file](#settings-file), not in the menu:

```json
"modelx": {
  "id": "vendor/model-name",
  "title": "Model X",
  "context": 0,
  "loadsOnDemand": true,
  "nicknames": [],
  "runCommand": null,
  "external": true,
  "onlyIn": ["~/harmless", "/work/allowed"]
}
```

- A folder counts with everything below it; `~/` is your home folder. A session whose folder is not in the list never runs that model: the greyed box is used instead, and without one the Claude limits apply. Each session is judged by the folder it works in now and the one it started in.
- Typing "agents on modelx" lifts the limit for that one session and says so. "all agents on ..." or a model name in a sentence does not lift it; an "all" phrase saves the choice for the folders where it applies.
- It looks at the session's folder: a session in an allowed folder that reads files from elsewhere is not stopped.
- Whoever can write config.json can change it; it is a rule you set, not a security boundary.

## Phrases

Type one of these anywhere in a message. "qwen4" stands for the short name of one of your models, local or external.

| Typed | Where | Effect |
|-------|-------|--------|
| `agents on qwen4` | this session | All subagents go to that local model. |
| `agents on claude` | this session | Local is off, including the local boxes in the table. |
| `back to claude`, `use only claude`, `plain claude`, `local off` | this session | Same as `agents on claude`. |
| `ignore <model>` | this session | Drops a local or external switch for this session and goes back to Claude. |
| `stop blocking subagents`, `stop blocking agents` | this session | Stops Pecking Order refusing subagents in this session. The status line says so. |
| `resume blocking subagents`, `block subagents again` | this session | Turns Pecking Order blocks back on for this session. |
| `all agents on qwen4` | saved, every session | The same as clicking Qwen4 on all four rows. |
| `all agents on claude` | saved, every session | The same as clicking the remembered Claude box on all four rows. |
| `all agents on save`, `all agents on normal` | saved, every session | Switches the profile. |

The phrases also work over SSH, where the menu cannot be seen. The name of an external model works exactly like a local one.

- "save" and "normal" work only with "all".
- "all my agents", or any other wording than the three with "all", switches this session only.
- The last one typed wins and holds until the next one, also after you resume the session.
- A phrase with "all" overrides switches typed earlier in any session. It always shows a notice that says what changed. "all agents", "all subagents" and "all the agents" count.
- Upper case, spaces, dots and dashes in the name are ignored, and the start of a name is enough. If it fits more than one model, nothing changes and a notice lists them. If it fits none, nothing happens.
- "don't", "not" or "never" earlier in the same sentence cancels the phrase.
- Every switch shows a short notice. While a session switch is set, the status line says so and how to undo it.
- A Claude model you name in your prompt is not moved by the session switch for that prompt. Its row in the table still applies.

## Messages you may see

A routed task is not a refusal: its first line says where the subagent runs, and the rest is one command to run. The true refusals start with "Blocked:". These are first lines, with example names filled in.

| First line | What to do |
|------------|------------|
| `Sonnet subagents run on Qwen3.8 here. This task is ready to start there.` | Nothing. Claude runs the command in the message; its output is the subagent's answer. |
| `Haiku subagents run on Model X at openrouter.ai. This task is ready to start there.` | Nothing. Claude runs the command in the message. If it fails, Claude says so. |
| `All subagents of this session run on Qwen4. This task is ready to start there.` | Nothing. To undo it, type "agents on claude". |
| `Blocked: Haiku is routed to Model X, but the external provider is not ready: the key file is missing or empty.` | Only you can fix it, in the menu under Providers, External. |
| `Blocked: Haiku is routed to Qwen4, but the Splash server at <url> is not responding.` | Start the server, or pick another box for that model. |
| `Blocked: Haiku is routed to Qwen4. Splash is loading a model.` | Claude tries again shortly. |
| `Blocked: Haiku is routed to Qwen4. Splash is running but does not offer that model.` | Load the model, or pick another box for that model. |
| `Blocked: a Sonnet session may only start a cheaper model, not Sonnet.` | Claude uses a cheaper model, or does the work itself. |
| `Blocked: Fable subagents are off.` | Claude uses another model. Type "fable" to allow it. |
| `Blocked: Haiku may run at medium at most, this call asks for high.` | Claude sends it again at medium or lower. |
| `Blocked: the user asked for effort high, this call uses low.` | Claude sends it again at high. |
| `Blocked: Fable has no maximum here, so it runs at the effort of this session, high. This call uses low.` | Claude sends it again at high. For another effort, type it: "fable low". |
| `Blocked: forks are off.` | Claude uses a normal subagent. Type "fork" to allow one. |
| `Blocked: Haiku is routed to Qwen4, and Workflow agents cannot run locally yet.` | Claude uses the Agent tool, or you type "agents on claude". |
| `Blocked: Haiku is routed to Qwen4, and a local run cannot get its own worktree yet.` | Claude sends it again without a worktree, or does the work itself. |
| `Blocked: Model X is no longer used for Sonnet subagents.` | Send the task again with the Agent tool. It runs on the model the message names; the old command and --resume no longer work. |
| `Blocked: a session running on Qwen4 may not call Claude Sonnet.` | Only you can allow it, in the Pecking Order menu. Or the session sends the task on a model it may use. |
| `Blocked: a session running on Qwen4 may not use Model X.` | Only you can allow it, in the Pecking Order menu. Or the session sends the task on a model it may use. |
| `Blocked: Model X does not run in this folder.` | Start the task in one of its folders, or send it on a model this caller may use here. |
| `Blocked: Pecking Order could not check this call.` | Claude tries once more. If it keeps failing, it tells you. Until it is solved you can [switch the gate off](#switch-it-off). |

## Troubleshooting

1. Open the menu. **Lately** shows what was blocked and why, and the bottom line shows whether the gate is active.
2. No icon on a GNOME desktop: install the AppIndicator extension. Double-click the icon to open the panel.
3. Open an issue on [GitHub](https://github.com/pcvelz/pecking-order/issues) with the message you got.

## Settings file

The settings are one JSON file, `~/.claude/pecking-order/config.json`, or `pecking-order/config.json` under `CLAUDE_CONFIG_DIR` when that is set. The menu writes it, and so does a phrase with "all". The gate reads it directly.

Without a file, the Normal limits apply with no local server. If the file is broken, the last good copy is used. If there is none, you get the defaults and a notice, once per session.

You can also edit it by hand. The fields are described in the [config reference](shared/README.md), and [default-config.json](shared/default-config.json) is what applies without a file. Extra names for a model, phrases of your own, folders a model may run in, and your own command for a local run can also be set here. With your own command, what a local run may do is up to that command.

The provider's key is not in this file: it lives in `external.key` beside it, or in the file `external.keyFile` names.

## Switch it off

| Way | What it does |
|-----|--------------|
| **`agents on claude`** | Turns local and external models off for this session. The limits stay. |
| **Provider "None"** | Turns local models off everywhere. The choices stay. |
| **An empty External address** | Turns External off everywhere and forgets the key. The choices stay. |
| **The two switches** | Turn off "cheaper models only" or "block forks" for the profile in use. |
| **A red box** | Blocks one model for one row. Agents that still know the old command are stopped and sent on. |
| **`/plugin disable pecking-order@pecking-order`** | Turns the whole gate off. `/plugin enable` with the same name turns it back on. |

## Requirements

- **Claude Code 2.1.339 or newer.**
- **macOS, Windows or Linux.** The gate needs no bash, jq or Python.
- **For local models only:** a Splash server (Apple silicon Macs) or a llama.cpp server with `--jinja`.
- **For an external provider:** an address with the Anthropic Messages API, and the key the provider gave you.

Pecking Order catches an agent's ordinary mistakes; it is not a security boundary. It is not made by or affiliated with Anthropic.

## Credits

Parts of the menu come from [cc-switch](https://github.com/farion1231/cc-switch) (MIT). Details are in [THIRD_PARTY.md](THIRD_PARTY.md).

## License

[MIT](LICENSE)
