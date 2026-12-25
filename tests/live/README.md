# Live runs: the local route

Unit tests (`claude plugin test mod`) fake the server and the session. These runs use a real Claude Code
session and a real local server.

Written as `<server>` (for example `http://127.0.0.1:<port>`), `<model>` and `<dir>` (a scratch folder).

## How to run

1. Until the gate calls `prepareLocal` itself, use a throwaway `register.ts` that hooks `tool.call` for
   `Agent`, builds a config for `<server>`, calls `prepareLocal` and denies the call with the command it
   returns. Never commit it.
2. Keep the runs out of your own settings folder: load a second throwaway mod whose `env.get` hook answers
   `CLAUDE_CONFIG_DIR` with `<dir>/home with space ö'q/.claude`. A mod's hooks do not see its own calls, so
   it has to be a second one. Your login stays as it is.
3. From a scratch folder:

```
claude -p "<ask for one Agent call with model haiku; run a handed-over command unchanged>" \
  --model sonnet --effort low --plugin-dir <dir>/redirect --plugin-dir <repo>/mod \
  --setting-sources project --strict-mcp-config --allowedTools Agent Bash --output-format json
```

4. Read `modelUsage` in the output, and the local session's transcript under `~/.claude/projects/`.

The local session loads your own settings. To see what a person without any permission rules gets, run the
handed-over command once more with `--setting-sources project` added, from a folder without project settings.

## Results

Claude Code 2.1.358, macOS, Splash server. The paths held a space, `ö` and an apostrophe.

| Run | What was checked | Result |
|---|---|---|
| Routed Haiku | The command returns the local answer | Pass: the word from a file came back. `modelUsage` of the session listed only Sonnet; every answer in the local transcript was from the local model |
| Read-only agent type, permission mode `bypassPermissions` | It cannot write | Pass: it only had Read, Grep and Glob, and no file was made |
| No permission rules, mode `default` | The task is read; a write is refused | Pass: the write was refused and listed at the end of the answer |
| Follow-up with `--resume` | It remembers the first answer | Pass |
| Unknown agent type | It does not run with all tools | Pass: `claude` stops with "not found" |
| Home folder with space, `ö`, apostrophe | The command runs as handed over | Pass |
| Server that accepts and never answers | Blocked as not responding within 5 seconds | Pass: `down` after 3 seconds |
| Session started with `--disallowedTools "Bash(uname:*)"` and an ask rule in `--settings` | The local session keeps both | Pass: both were in `settings.json` and `uname` was refused |
| Every other provider switched on in the environment (`CLAUDE_CODE_USE_BEDROCK=1` and the rest), against `tests/probe/stub.mjs` | The run still reaches the local address | Pass: the stub answered. Without the `0` values in `settings.json` the same run went to Bedrock and failed there |

## Found on the way

- Without `--add-dir <task folder>` a session with no permission rules of its own cannot read `task.md`: it is
  outside the folder the session works in. It answered that the path was blocked and did nothing. The first
  run had passed only because of the tester's own settings. The command now carries `--add-dir` for the task's
  own folder, so the local session is not given the `settings.json` that a follow-up reads again.
- The command's output also holds warnings of Claude Code itself (an unrecognized model id; on a subscription
  login, that hosted connectors are off). The answer follows them.
- Checking twice (`listOffered`, then `prepareLocal`) against a silent server takes 6 seconds. A gate should
  call only `prepareLocal`.

## A command of your own (`runCommand`)

`{task}` and `{model}` are quoted to fit the quotes they stand in, and only those outer quotes are seen. Do not
put them inside `$(...)` or a `sh -c "..."` string: an inner shell reads the value again, and a folder name with
a quote in it then breaks the line. A command of your own also gets no `settings.json`, so the session's own
limits are not handed on to it.

## Refused names

An agent type, model name or path holding a double quote (straight or curly) or a control character is refused,
since Windows PowerShell 5.1 would split it into more arguments. An agent type may hold only letters, digits,
space and `_ . : @ / -`; neither it nor a model name may start with `-`.

Not run live: PowerShell on Windows (the program path and quoting were probed in `tests/probe/RESULTS.md`, the
`--add-dir` argument was not), and llama.cpp (its answers are covered by unit tests from its documentation and
source).
