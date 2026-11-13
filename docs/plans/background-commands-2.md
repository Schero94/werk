# Background commands, round 2: plan

Round 1 (`docs/plans/background-commands.md`) is built: `run_command background: true`, `command_output`, `command_stop`, the job row, Open in tab, and the quit, delete and restart handling. Using it showed three problems: the transcript is noisy, the agent polls more than it needs to, and the agent can lose or guess a job's id. This round fixes all three and builds the job bar that was left out of round 1.

## What went wrong in use

From the demo run (a 36 s script, started twice):

- **Rows named after the tool, not the command.** `command_output` and `command_stop` have no labels in the renderer, so they read "Command output 1 time" and "command stop 1 time". Their rows show `job_2fbdb6 exited 0 after 0:36`. The id means nothing to the user.
- **Several rows for one command.** The run row already shows running, waiting, stopped and the elapsed time. Each wait or stop also added its own row, spread over three groups. This breaks round 1's principle 2: one place per job.
- **Polling.** `command_output` waits 30 s by default (`DEFAULT_WAIT_MS` in `packages/core/src/control/capabilities/tools/command-jobs.ts`), so a 36 s job took two waits. A release took about ten.
- **A guessed id.** The agent called `command_output` in the same batch as the `run_command` that started the job, so it had no id yet and made one up. The call failed. Nothing tells the agent which jobs are running except an error, and after the conversation is summarised it can lose the id of a dev server it started long ago.
- **Nothing on stopping.** The prompt covers starting and waiting (`packages/core/src/intelligence/context/system-prompt.ts:43`) but not stopping. Dev servers stay running until the thread reaches its 4-job limit. If the agent uses `kill` or `pkill`, the row says "exited" instead of "stopped by the agent".

## Principles

1. **One place per job, for real.** Waits and stops show on the job's row. They add at most a one-line reference where they happened.
2. **Name the command, not the id.** The user sees `fake-build.sh` or `pnpm release:mac`, never `job_…`. Ids are for the agent only.
3. **One wait per job.** By default a wait lasts until the job ends (up to the tool-call limit). Waking early is for the user's messages and for jobs that go quiet, not for checking progress.
4. **The agent always knows what's running.** It never needs a failed call to find a job's id.

## Scope

| In                                                                                    | Out (for now)                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Labels for `command_output` and `command_stop` in rows, group headers and progress    | Renaming the tools                                      |
| Waits and stops folded into the job row; a one-line reference where they're elsewhere | Subagent jobs (subagents still don't get the job tools) |
| `job` optional on both tools when only one job is running                             | Cloud sandboxes (same reason as round 1)                |
| Default wait until the job ends, capped at 10 min                                     | Waits longer than one tool call                         |
| A "Background commands" context section listing running jobs                          | Sending input to a job                                  |
| Prompt: wait once, stop when done, never `kill`/`pkill` a job                         |                                                         |
| The job bar above the composer (round 1, not yet built)                               |                                                         |

## Behaviour

### Naming a command

- One helper, `shortCommand(command)`, in `packages/protocol` so that core summaries and the renderer give the same name:
  - It drops leading `VAR=value` assignments and `cd … &&`.
  - When the program is a shell or interpreter (`sh`, `bash`, `zsh`, `node`, `python`, `tsx`) and its next argument is a file, it gives that file's base name: `zsh .n8n-loop/…/fake-build.sh` → `fake-build.sh`.
  - Otherwise it gives the program and its first argument: `pnpm release:mac`, `pnpm dev`.
  - It's cut to 40 characters.
- Tool summaries use it: `Waited for fake-build.sh · exited 0 after 0:36`, `Stopped pnpm dev after 4:12`. Only the agent's result text names the id.

### The transcript

- **Labels:**
  - `TOOL_LABELS` (`tool-row.tsx`): `command_output` → "Wait", `command_stop` → "Stop".
  - `TOOL_VERBS` (`group-items.ts`): "waited on N command(s)", "stopped N command(s)". Waits count distinct jobs, not calls, like file tools count distinct files.
  - `TOOL_PROGRESS`: "waiting for command", "stopping command".
- **Folding:**
  - A wait or stop in the **same group** as its job's run row adds no row. The run row already shows "agent is waiting" and the ending.
  - Elsewhere, it shows a one-line reference, for example "Waited for `fake-build.sh` · exited 0 · 0:36". Clicking it scrolls to the job's row and flashes it. Expanding it shows the call's result, as now.
  - A group whose only items are references counts them in its header ("Waited on 1 command") and doesn't open by default.
- **Finding the job:** the reducer keeps a map from job id to the run row's call id, filled on `job.updated`. Waits and stops find their command through it. If the run row isn't loaded, the reference falls back to `job_…`.

### The tools

- `job` is optional on `command_output` and `command_stop`:
  - With no id and exactly one job running, they use that job.
  - With no id and none running, `command_output` uses the most recently started job in the thread (so waiting just after it ended still works) and `command_stop` says nothing is running.
  - With two or more running, they fail and list each job's id **and** command.
- `command_output`'s default wait goes from 30 s to "until it ends", capped at `MAX_WAIT_MS` (10 min). `wait_ms: 0` still reads without waiting. It still returns early on a user message or after 2 min of no output.
- The id error ("No job …") lists commands as well as ids.

### What the agent is told

- **A context section, "Background commands"** (a `ContextSection` that isn't a snapshot, so it's given again whenever it changes). It lists each running job's id, command and start time, for example `job_89a76a: pnpm dev (since 14:02)`. It has no elapsed time, so it only changes when a job starts or ends. It's left out when nothing is running.
- **Prompt**, replacing line 43:
  - Run long commands with `background: true`.
  - Wait on a job once with `command_output` and no `wait_ms`, unless you have other work to do meanwhile. The user watches it live, so don't check just to see progress.
  - Don't call `command_output` in the same batch as the `run_command` that starts the job.
  - When you're done with a job (for example a dev server after checking the page), stop it with `command_stop`. Never use `kill`, `pkill` or `lsof … | xargs kill` on it.
  - Don't restart a command the user stopped.
  - Never use `nohup`, `&` or `sleep`.

### The job bar (carried over from round 1)

- It shows above the composer only while a job is running **and** its row is scrolled out of view. It shows the command (`shortCommand`), elapsed time, the last line, Show (scroll to the row), Open in tab, and Stop.
- Two or more jobs collapse to "2 commands running" with a menu of each.

## Failure contract

| What happens                                       | The user sees                                                    | The agent gets                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| No `job` given, one job running                    | The wait folds into that job's row                               | That job's output                                                     |
| No `job` given, two or more running                | A failed Wait row naming the command(s)                          | Error listing each running job's id and command                       |
| No `job` given, none running (`command_output`)    | Reference to the most recent job                                 | Its ending and any unread output; error if the thread never had a job |
| Wait sent in the same batch as the start           | One failed Wait row (rare once the prompt says not to)           | No job yet; the error says to wait for `run_command`'s result first   |
| Job runs longer than 10 min                        | Still one row; each wait shows on it, "agent is waiting" between | "still running" after 10 min; it waits again                          |
| Wait or stop in a different group from its job     | A one-line reference that scrolls to the row                     | Unchanged                                                             |
| The job's run row isn't in the loaded transcript   | Reference shows `job_…` instead of the command                   | Unchanged                                                             |
| Agent kills the process with `kill`/`pkill` anyway | Row shows how it ended (exit code or signal), not "stopped"      | Its ending; the prompt forbids this                                   |
| Summarised conversation lost the id                | Nothing                                                          | The id is in the "Background commands" section                        |
| Job bar while its row is visible                   | No bar                                                           | n/a                                                                   |

## Work items

1. **Preview first** (`.n8n-loop/previews/…/bg-commands-2/`, using the preview skill). Show the demo run as it reads now and as it would after this round: labels, folded waits, a reference line, and the job bar. Get sign-off before changing the renderer.
2. **`shortCommand`** in `packages/protocol`, with tests on real commands: `pnpm release:mac`, `zsh path/to/x.sh`, `FOO=1 node scripts/a.mjs`, `cd apps/desktop && pnpm dev`, and very long ones.
3. **Tools** (`packages/core/src/control/capabilities/tools/command-jobs.ts`):
   - optional `job`, with the rules above
   - default wait until the job ends
   - summaries through `shortCommand`
   - errors that list commands
4. **Context section** (`packages/core/src/execution/jobs.ts` plus wherever sections are built for the session, beside `context-block.ts`): running jobs. Check that it's given again after the conversation is summarised.
5. **Prompt** (`packages/core/src/intelligence/context/system-prompt.ts`) and its test.
6. **Renderer, labels** (`apps/desktop/src/renderer/src/features/transcript/tool-row.tsx`, `group-items.ts`): `TOOL_LABELS`, `TOOL_VERBS`, `TOOL_PROGRESS`, and counting distinct jobs.
7. **Renderer, folding:**
   - the job-id → call-id map in `transcript-reducer.ts`
   - hiding waits and stops that are in their job's group
   - the reference line, with scroll-and-flash
8. **Job bar** (`features/transcript` or `features/composer`), shown based on whether the row is visible.
9. **Tests:**
   - Core: no-id rules, a default wait that returns at exit, the context section appearing, changing and disappearing.
   - Renderer: grouping (a wait in the same group adds no row; a wait in another group becomes a reference) and labels.
   - Reducer: the map after a reload.
10. **Check in the app:** rerun the demo script and a real `pnpm dev` start, check the page, then stop. The transcript should show one row per job and no failed calls.

Order: 1 → 2–5 (agent side; can ship on their own, since they already cut the rows by cutting the calls) → 6–7 → 8 → 10. Item 9 goes alongside each.

## Open questions

- Should a wait in the same group add nothing at all, or a small "waited 0:23" mark on the run row so the time the agent spent is visible?
- Should the "Background commands" section also list jobs that ended since the last turn, replacing the separate ended-jobs note, or keep the two apart?
- Should the job bar appear for jobs from earlier turns only, since during a turn the agent is usually waiting on the job right next to the row?
