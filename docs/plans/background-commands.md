# Background commands: plan

A command that runs longer than a tool call (a release, a dev server, a long test run) is started by the app, not hidden behind `nohup … > file &`. Its output streams into the transcript as it prints, the agent waits on it without sleeping, and the user can stop it or open it full size.

Preview of the intended look: `.n8n-loop/previews/d43d6afb-e409-40f3-9b24-77f7b19eeeb3/bg-commands/` (pages "Now" and "Proposed").

## Why

- `run_command` already streams (`onOutput` in `packages/core/src/control/capabilities/tools/run-command.ts` → the row's xterm), but only for as long as the call lasts, and a call is capped at 10 minutes.
- So agents detach long commands to a log file. The app never sees that output, the agent polls with `sleep N; tail`, finds out late, and reads only the tail.
- A detached process has no owner: nothing stops it, nothing reports that it failed, and nothing shows it's still running.

## Principles

1. **The app owns the process.** A job has an id, a start time, a status and a log; the app starts it, stops it and knows when it ends.
2. **One place per job.** A job is one row in the transcript. Waiting on it, stopping it and its ending all show on that row, not as extra rows.
3. **Nothing ends silently.** Every way a job can end is shown to the user and told to the agent.
4. **The transcript stays readable.** Live output is a small window; the full terminal is one click away in its own tab.

## Scope

| In                                                                                     | Out (for now)                                                                                                                                              |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `background: true` on `run_command`, local sandbox                                     | Cloud sandboxes: `CloudSandbox.exec` returns output only at the end (`packages/sandbox/src/cloud/cloud-sandbox.ts`), so jobs need provider streaming first |
| `command_output` (wait / read new output) and `command_stop` tools                     | Sending input to a job (stdin, prompts)                                                                                                                    |
| A foreground command that reaches its time limit becomes a job instead of being killed | Jobs that survive quitting the app                                                                                                                         |
| Job row in the transcript, width- and height-limited, with Stop                        | Jobs started by subagents (they stay foreground-only)                                                                                                      |
| "Open in tab": the job as an artefact tab, full size                                   | Restarting a job, schedules                                                                                                                                |
| Job bar above the composer while the row is out of view                                |                                                                                                                                                            |
| Quit, thread-close and restart handling                                                |                                                                                                                                                            |

## Behaviour

### Starting

- `run_command {command, background: true}` returns at once: `started as job <id>`. Same approval and sandbox rules as a foreground command, including `outside_sandbox`.
- A foreground command that hits `timeout_ms` isn't killed: it becomes a job and the call returns `still running as job <id>` with the output so far. No work is lost to a wrong guess about duration.
- Limit: 4 running jobs per thread. A fifth start fails with the list of running ones.

### Waiting (agent)

- `command_output {job, wait_ms?}` returns when the job exits, when `wait_ms` passes, or when the user sends a message, whichever is first.
- It returns only what's new since the agent's last read, with carriage-return progress lines collapsed to their last state, capped like any tool output (ends kept, the rest in the saved log file the agent can search).
- It also returns early when the job has printed nothing for 2 minutes, saying so, since stdin is closed and a job waiting on a prompt would otherwise hang until the limit.

### When the turn has ended

- A job can outlive the turn (a dev server should). When it exits afterwards, the thread gets a notice ("`pnpm release:mac` exited 1 after 3:25") and the result is given to the agent at the start of its next turn.
- A job that fails after the turn ended marks the thread as needing attention in the sidebar, like a finished turn does.

### The row

- One row per job: command, a "background" tag, a live dot, the time since it **started** (from the job, not from when the row mounted, so it's right after a reload), and Stop.
- The agent's waits don't add rows. While the agent is waiting, the job row says "agent is waiting"; the call's result is in the row's details.
- **Width and height are limited.** The inline terminal is as wide as the transcript column and no wider, and shows at most 12 rows while running (24 once finished, as today). Long lines wrap; nothing scrolls sideways and the row never grows the page.
- **Open in tab.** The row and the job bar have an "Open in tab" button that opens the job as an artefact tab: the same output in a full-size, read-only terminal with the command, status, elapsed time and Stop in the tab's header, laid out like the browser tab. Needs a new `ArtifactKind` (`command`, label "Command") in `packages/protocol/src/host-api/artifacts.ts`. The tab stays after the job ends and is listed on the new-artefact page with the thread's other artefacts.

### The job bar

- Above the composer only while a job is running **and** its row is scrolled out of view: command, elapsed time, last line, Show, Open in tab, Stop. Several jobs collapse to "3 commands running" with a menu.

## Failure contract

| What happens                 | The user sees                                                            | The agent gets                                        |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------- |
| Job exits non-zero           | Row turns to "exit N" in the error colour; notice if the turn has ended  | `exited N` plus the new output                        |
| User presses Stop            | Row: "stopped"; the process group is killed (SIGTERM, SIGKILL after 5 s) | `stopped by the user`; it must not restart it unasked |
| Agent calls `command_stop`   | Row: "stopped by the agent"                                              | `stopped`                                             |
| User stops the turn          | Jobs keep running (Stop turn isn't Stop job); the bar stays              | Nothing until the next turn                           |
| No output for 2 minutes      | Row: "quiet for 2:00"                                                    | Early return saying so                                |
| Output passes 16 MB          | Row notes that older output is in the log file                           | Ends kept, path to the full log                       |
| App quit with jobs running   | A confirm: "2 commands are still running. Quit and stop them?"           | On next open: `ended when the app closed`             |
| App crashed or was killed    | Row: "ended when the app closed" (never a spinner that runs forever)     | Same, at the next turn                                |
| Thread deleted or archived   | Its jobs are stopped first                                               | n/a                                                   |
| Sandbox refuses the command  | Same hint as a foreground command                                        | Same `outside_sandbox` hint                           |
| Agent still uses `nohup`/`&` | Works as today                                                           | A hint in the result to use `background`              |

## Work items

1. **Job manager** (`packages/sandbox`, `packages/protocol/src/sandbox.ts`): `spawnJob` beside `exec` on `LocalSandbox`: same seatbelt wrapping and process group, no timeout, output to a capped ring buffer plus a log file, exit and idle events. `CloudSandbox` reports it as unsupported.
2. **Tools** (`packages/core/src/control/capabilities/tools`): the `background` input and timeout-to-job in `run-command.ts`; new `command_output` and `command_stop`; registry and subagent tool lists (subagents don't get them).
3. **Session events and durability** (`packages/core/src/control/loop`, `packages/host`): job started / output / ended as journal events with output batched (not one event per chunk); on load, a job without an end event is marked ended.
4. **Turn boundaries**: exit notice after the turn ended, result injected at the next turn, sidebar attention state; `command_output` returns when the user steers.
5. **Lifecycle** (`apps/desktop/src/main/index.ts`, host shutdown): quit confirm, stop on thread delete, kill all in `shutdown()` within the existing quit deadline.
6. **Transcript row** (`apps/desktop/src/renderer/src/features/transcript`): job row, waits folded into it, start-time clock, width/row limits in `CommandTerminal`.
7. **Artefact tab** (`apps/desktop/src/renderer/src/features/artifacts`, `features/tabs`): `command` kind, full-size read-only terminal view, "Open in tab" from row and bar.
8. **Job bar** above the composer, shown by row visibility.
9. **Prompt** (`packages/core/src/intelligence/context/system-prompt.ts`): when to use `background`, never `nohup`/`sleep; tail`, don't restart what the user stopped.
10. **Tests**: job manager (exit, stop kills the group, idle, cap), tools (wait returns on exit / timeout / steer), reducer (reload mid-job), timeout-to-job.

Order: 1 → 2 → 3 gives a working agent-side feature with today's row; 6–8 are the UI; 4–5 close the holes and ship with it, not after.

## Open questions

- Quit: confirm and stop (planned), or let jobs finish detached and re-attach to the log on next open? The second is what `nohup` gives today for a release, but leaves processes the app can't stop.
- Should a failing job wake the agent on its own when no turn is running, or only notify the user?
- Is 12 live rows the right inline height, or should it follow the last N lines only (no scrollback inline at all)?
