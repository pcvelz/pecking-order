# Probes

Three facts the design assumes, tested before anything is built on them.

Claude Code 2.1.358 on macOS. Local runs used a local Splash server with a model
written here as `<model>`. `<dir>` is a scratch folder.

## 1. A local run over 10 minutes in background Bash

**Question:** does a `claude -p` run that takes more than 10 minutes finish when
started in background Bash, and is the waiting interactive session woken with
its answer?

**Setup:** an interactive session in tmux (Sonnet, low effort) with a throwaway
mod that denies every Agent call and hands over one command. The task file asks
for eleven separate `sleep 60` calls, then `echo LONG-OK`. The user asks for an
Agent call, and nothing else is typed until the answer arrives.

**Command** (handed over by the deny, run by the session with
`run_in_background: true`):

```
<full path>/claude -p "Read <dir>/long.md and do what it says." --agent general-purpose
  --model <model> --settings <dir>/local.json --session-id <uuid> --strict-mcp-config
  --permission-mode dontAsk --allowedTools "Bash(sleep:*)" "Bash(echo:*)" "Read"
```

`local.json` holds only an `env` block with the four values of the design.

- Run A used the normal setup, with all our hooks on in the session and the child.
- Run B had no hooks of ours: the session was started with
  `--setting-sources local` (in a folder whose local settings hold no hooks), and
  the child got `--setting-sources project` from a folder without project settings.

**Output, run A:**

```
11 Bash calls "sleep 60" in the child transcript, child total duration 13.1 min
11:05:39 Agent call denied, command then started in background
11:18:54 prompt.submit origin {"kind":"task-notification"}  (nothing typed in between)
The probe's answer is LONG-OK (exit code 0).
```

**Output, run B:**

```
11 Bash calls "sleep 60" in the child transcript, child total duration 11.7 min
11:20:36 Agent call denied, command then started in background
11:32:24 prompt.submit <task-notification>  (nothing typed in between)
The subagent's answer is: LONG-OK   The command finished with exit code 0.
```

**Also seen:**

- The first attempt of run A handed over a command starting with plain `claude`.
  In that session's shell, `claude` was a shell function that could not find the
  binary (`command not found: claude`, exit 127). With the full path it ran.
- For a model id it does not know, Claude Code warns that the model is
  unrecognized and assumes a 1M-token context window.

**For the design:** long local runs can be handed to background Bash. The block
message should name the full path of the running binary, not `claude`, and the
context window of a local model has to be set explicitly.

Verdict: works

## 2. The command on a Windows runner

**Question:** does the handed-over line run on a GitHub Windows runner and reach
a server, in Git Bash and in PowerShell, with a user folder with and without a
space? The line starts with the quoted full path of the program (see probe 1).

**Command** (`.github/workflows/probe-windows.yml`, against
`tests/probe/stub.mjs`), with forward slashes in every path and no Anthropic
login:

```
Git Bash:    "<full path>" -p "Read <task.md> and do what it says." <rest>
PowerShell:  & "<full path>" -p "Read <task.md> and do what it says." <rest>

<rest> = --agent general-purpose --model stub-model --settings "<settings.json>"
         --session-id <uuid> --strict-mcp-config --permission-mode default
```

`<full path>` was
`C:/npm/prefix/node_modules/@anthropic-ai/claude-code/bin/claude.exe`, the
program the npm package installs.

**Output**, all four jobs green on the first run (Claude Code 2.1.358). The space
variant in Git Bash:

```
line: "C:/npm/prefix/.../claude.exe" -p "Read D:/a/_temp/po user/.claude/pecking-order/task.md and do what it says." ...
--- output (exit 0) ---
[claude-code:unrecognized_model] {"model":"stub-model","query_source":"sdk"}
WIN-OK
REQUEST POST /v1/messages?beta=true model=stub-model auth=***
PROMPT Read D:/a/_temp/po user/.claude/pecking-order/task.md and do what it says.
PROBE-PASS
```

| Shell | Folder | Exit | Reply | Prompt arrived whole | Job |
|---|---|---|---|---|---|
| Git Bash | `pouser` | 0 | WIN-OK | yes | pass |
| Git Bash | `po user` | 0 | WIN-OK | yes | pass |
| PowerShell | `pouser` | 0 | WIN-OK | yes | pass |
| PowerShell | `po user` | 0 | WIN-OK | yes | pass |

(`auth=***` is GitHub masking the log. The job passes only when the request
carried the token from the settings file.)

**For the design:** one line works in both shells when every path is quoted and
written with forward slashes; only PowerShell needs `&` in front. Not tested:
backslash paths, a `.cmd` or `.ps1` shim as the program, non-English letters in
the folder, and a shell started by Claude Code itself.

Verdict: works

## 3. `agent.spawn` for Workflow agents and teammates

**Question:** does an `agent.spawn` hook see a Workflow agent and a teammate with
their model, and does a deny stop each? Does an ordinary Agent call raise
`agent.spawn` after `tool.call`, with the same `tool_use_id`?

**Setup:** a throwaway mod that logs `tool.call`, `agent.spawn` and `turn.step`,
run once passing through and once returning `{ deny: 'probe' }`.

**Commands:** a Workflow, a named Agent call and a plain Agent call in one
headless run:

```
CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 claude -p "<one workflow agent, one agent named scout,
  one plain agent, all haiku>" --model sonnet --effort low --plugin-dir <dir>/mod
  --setting-sources project --strict-mcp-config --teammate-mode in-process
  --allowedTools Agent Workflow SendMessage Read
```

The named agent did **not** become a teammate there (`isTeammate` absent, result
`async_launched`). The teammate was therefore tested in an interactive session in
tmux (Haiku), with `--teammate-mode in-process`, agent teams on, and the prompt
"call the Agent tool with name scout, model haiku".

**Output, passing through** (trimmed):

```
tool.call        Workflow  toolu_01CiNN..
tool.call.done             toolu_01CiNN..  status async_launched
agent.spawn                toolu_01CiNN..  model "haiku" parentModel claude-sonnet-5-6
                           subagentType workflow-subagent workflow {runId, agentIndex 1} resume null
agent.spawn.started        model claude-haiku-5-5  -> WF-OK

tool.call        Agent     toolu_01Ch3Y..  model haiku
agent.spawn                toolu_01Ch3Y..  model "haiku" subagentType general-purpose
agent.spawn.started        model claude-haiku-5-5  -> PLAIN-OK

tool.call        Agent     toolu_017oyD..  name scout          (interactive session)
agent.spawn                toolu_017oyD..  model "haiku" parentModel claude-haiku-5-5
                           isTeammate true name scout resume null
agent.spawn.started        agentId ascout-..  teammateId scout@session-..  -> TM-OK
```

**Output, with the deny:**

```
Workflow: the tool call launches, then the run fails with
  "Workflow agent spawn denied by a plugin: probe" (0 subagent tokens)
Teammate:                          "Error: Subagent spawn denied by a plugin: probe"
Named and plain agent (headless):  "Error: Subagent spawn denied by a plugin: probe"
turn.step: main loop only, no agent ran
```

**Ordinary Agent calls:** yes. `tool.call` comes first, `agent.spawn` follows
inside its `next()`, with the same `tool_use_id`.

**For the design:**

- `agent.spawn` is one place that covers Agent calls, teammates and Workflow agents.
- A Workflow agent carries the Workflow call's `tool_use_id`, and its spawn comes
  after that call has already returned. It cannot be judged at `tool.call`, and
  the deny text reaches the session as a failed workflow.
- `model` is the alias as asked for; the full id is known only from `next()`.
- Not tested: resumed runs, a teammate in its own pane, a workflow with several
  agents.

Verdict: works
