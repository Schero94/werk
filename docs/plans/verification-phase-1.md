# Verification phase 1: `verify-loop` and `loopctl`

Phase 1 of `docs/plans/verification.md`. It gives agents a lever: a small, tested CLI that launches this checkout's dev build on its own data, drives it the way a user does, and keeps the evidence. Nothing in the product changes. Gaps found on the way (missing labels, no hook for something) get written into the feature map's Gotchas and the phase 4 list, not fixed here.

Done means: from a clean state, one command sequence launches an isolated Loop, seeds the fake model and a project, sends a prompt, watches a scripted tool call write a file, checks the transcript, the changes panel and the file after a reload, saves screenshots, and cleans up, with your data and `~/.n8n-loop` untouched.

## What the code already gives us

- `--user-data-dir` wins over the default data folder (`apps/desktop/src/main/index.ts:41`). electron-vite 5 passes anything after `--` to Electron (`ELECTRON_CLI_ARGS`) and has `--remoteDebuggingPort`, and `apps/desktop/scripts/dev.mjs` forwards its arguments, so no product change is needed to launch an isolated dev instance.
- The dev build's data-folder switch (`apps/desktop/src/main/dev-data.ts`) keys off the starting folder, so with our own `--user-data-dir` its profiles land next to ours (`<dir> Dev Profiles`), never next to yours.
- `window.n8nLoop.devData()` returns the data folder in use (`packages/protocol/src/host-api/ipc.ts:617`). `doctor` uses it to prove the instance is on our folder before anything is driven.
- User-wide files (`mcp.json`, OAuth tokens) live in `~/.n8n-loop`, which `N8N_LOOP_HOME` moves (`packages/mcp/src/config.ts:24`). Secrets live in `auth.json` in the data folder (`packages/host/src/stores/settings-store.ts:134`). Both stay inside the test instance's folders.
- Settings and models can be set through the real IPC API: `addCredential`, `addModels`, `selectModel`, `updateSettings`, `createProject` (`ipc.ts:137-158`). Custom credentials take `adapter: 'openai-compatible'` and a `baseURL` (`packages/protocol/src/settings.ts:157`), served by `@ai-sdk/openai-compatible`, i.e. streamed Chat Completions.
- Onboarding shows while every model's key is missing (`apps/desktop/src/renderer/src/app/app.tsx:375`), so seeding a model plus a reload lands on the main screen.
- `apps/desktop/scripts/e2e-update.mjs` already drives the app over raw CDP with Node's built-in `WebSocket`. We reuse that approach, no new dependencies.

## Decisions

| Question                    | Decision                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where does the skill live?  | `.agents/skills/verify-loop/`, committed, next to `preview` and `diagram`. Root script `pnpm loopctl` runs it.                                                                                                               |
| Language                    | Plain Node ESM (`.mjs`), Node ≥ 22 built-ins only (`fetch`, `WebSocket`, `node:test`). No build step, no dependency.                                                                                                         |
| Per-checkout state          | `$TMPDIR/loop-verify/<hash of checkout path>/`: `state.json`, `data/` (user-data-dir), `home/` (`N8N_LOOP_HOME`), `repos/` (seeded projects), `logs/`, `fake-model/`. A worktree gets its own hash, so its own instance.     |
| How it launches             | `node apps/desktop/scripts/dev.mjs --remoteDebuggingPort <p> -- --user-data-dir=<data>`, detached in its own process group, env `N8N_LOOP_HOME=<home>`, `ELECTRON_ENABLE_LOGGING=1`, output to `logs/app.log`.               |
| Ports                       | Debugging port: first free from 9300. Fake model: first free from 9400. Vite's renderer port is whatever it picks (it isn't strict), read from the log. All saved in `state.json`.                                           |
| Which page is "the app"     | The CDP target of type `page` whose URL is the renderer's `index.html`. `find.html` and browser tabs are other targets and are ignored.                                                                                      |
| How elements are found      | Chromium's own accessibility tree (`Accessibility.queryAXTree` by role and name), so labels are checked the way a screen reader sees them. No CSS selectors in journeys; `eval` stays an escape hatch.                       |
| How input is sent           | Trusted CDP input (`Input.dispatchMouseEvent` at the element's centre, `Input.insertText`, `Input.dispatchKeyEvent` with modifiers), not `el.click()`. Focus, hover and shortcuts behave as for a user.                      |
| Fake model                  | A small OpenAI-compatible server (`/v1/chat/completions`, streaming) that plays scripted turns, plus a background model that answers titles and summaries with fixed text. Seeded as a custom credential, like any endpoint. |
| How seeding happens         | Through `window.n8nLoop` over CDP, the same calls the Settings page makes, never by writing `settings.json` or `auth.json`. Then a reload.                                                                                   |
| Evidence                    | `--task <name>` (or `LOOPCTL_TASK`) sends everything to `.n8n-loop/evidence/<name>/`: numbered screenshots, snapshots, `steps.jsonl` (every command, its arguments and result), log excerpts. Gitignored already.            |
| Output                      | Every command prints one JSON object (`{ok, ...}`), exit code 0 or 1. Errors say what to do next (`"not launched: run loopctl launch"`).                                                                                     |
| Product changes             | None. Missing labels and hooks are listed in the feature map and in phase 4.                                                                                                                                                 |
| Shared with unit-test mocks | No. `MockLanguageModelV4` fakes the model inside the process; this fakes it over HTTP so the real adapter, streaming and retries run. Revisit in phase 2.                                                                    |

## Scope

| Area        | In phase 1                                                                                                         | Not in phase 1                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Instance    | `launch`, `doctor`, `status`, `cleanup`, `logs`                                                                    | Packaged builds (stay with `e2e-update.mjs`), several instances per checkout |
| Inspection  | `snapshot`, `screenshot`, `eval`, `call`, `find`                                                                   | Video, visual diffing                                                        |
| Interaction | `click`, `type`, `press`, `send`, `wait-for`, `wait-settle`, `reload`                                              | Drag and drop, native menus and dialogs (folder picker)                      |
| Model       | Fake server with scripted turns, `model` to load a script, `requests` to read what the app sent; `profile` seeding | `--profile all` matrix runs (phase 2), recording real turns into scripts     |
| Data        | `seed project` (temp git repo + `createProject`), `seed settings`                                                  | Thread-bundle and automation fixtures (phase 2, when a journey needs them)   |
| Evidence    | Task folder, `steps.jsonl`, numbered screenshots, `evidence` summary                                               | Proof card in the app (phase 4)                                              |
| Docs        | `SKILL.md` with the proof bar; feature map index plus five feature files                                           | The other 18 feature files (grown as features are touched)                   |
| Tests       | `node:test` for the fake model, script parsing, arg parsing, AX lookup helpers; one live end-to-end run            | Running the live run in `pnpm check` (phase 2's `pnpm verify`)               |

## Layout

```
.agents/skills/verify-loop/
  SKILL.md                 how to use it, the proof bar, the verdicts
  loopctl.mjs              entry: parses the command, prints JSON
  lib/
    state.mjs              state dir, state.json, ports, checkout hash
    instance.mjs           launch, doctor, status, cleanup, logs
    cdp.mjs                CDP client: targets, send/receive, events, one connection per command
    ax.mjs                 accessibility lookup, snapshot formatting, element centre
    input.mjs              click, type, press (key names and modifiers)
    seed.mjs               fake profile, models.json profiles, projects
    evidence.mjs           task folder, steps.jsonl, numbered files
  fake-model/
    server.mjs             the OpenAI-compatible server (runs detached)
    script.mjs             script format: parse, validate, next turn
  features/
    README.md              index of all 23 areas, mapped or not
    composer-and-transcript.md
    sidebar-threads.md
    worktrees.md
    changes-and-commit.md
    automations-and-inbox.md
  scripts/                 example fake-model scripts used by the feature files
    hello.json
    write-file.json
    ask-user.json
    error-500.json
    slow-stream.json
  test/
    fake-model.test.mjs
    script.test.mjs
    args.test.mjs
    ax.test.mjs
```

## Commands

Every command takes `--task <name>` for evidence and `--json` is the only output format. `loopctl <command> --help` prints its arguments and an example.

**Instance**

- `launch [--fresh]`: starts the fake model server and the dev build, waits for the renderer (target found, `window.n8nLoop` defined, `#root` has content, at most 90 s), seeds the fake profile, reloads, runs `doctor`. `--fresh` wipes `data/`, `home/` and `repos/` first. If an instance for this checkout is already up and healthy, it says so and does nothing.
- `doctor`: each check named with pass or fail: state file present; launcher and fake model processes alive; the debugging port is held by our Electron (its parent chain reaches our launcher's process group); the target is our renderer URL; `devData().path` equals our `data/` (the guard against ever driving your real app); `N8N_LOOP_HOME` in effect (`mcp.json` absent from your home after launch is not the check, the host's reported path is); no build error in `logs/app.log` since the last rebuild; the checkout's HEAD and dirty state at launch versus now (informational: watch mode rebuilds on change).
- `status`: the state file plus whether each process is alive, in one line each.
- `logs [--since <step|time>] [--grep <re>] [--tail <n>]`: main-process and renderer console output (`ELECTRON_ENABLE_LOGGING` puts both in `app.log`).
- `cleanup [--keep-data]`: kills the launcher's process group and the fake model, removes `data/`, `home/`, `repos/` unless `--keep-data`. Never touches `.n8n-loop/evidence/`. Kills only pids recorded in `state.json`.

**Inspection**

- `snapshot [--root <role:name>] [--interactive]`: the accessibility tree as indented `role "name" [ref]` lines, trimmed of generic wrappers. `--interactive` keeps only things you can act on. Saved to the task folder when there's a task.
- `screenshot [<label>]`: PNG of the window (`Page.captureScreenshot`), saved as `NN-<label>.png` in the task folder, path in the output.
- `find <role> <name>`: whether it's there, how many, their refs and boxes. Exact name, or `/regex/`.
- `eval <js>`: runs in the renderer, returns the value. Marked in `steps.jsonl` as not a user path.
- `call <method> [json args]`: `window.n8nLoop[method](...args)`. Same marking.

**Interaction**

- `click <role> <name> [--nth n] [--double] [--right]`: scrolls into view, clicks the centre. Fails if 0 or more than 1 match (without `--nth`), listing the matches.
- `type <role> <name> <text>`: focuses by clicking, then inserts the text.
- `press <keys>`: e.g. `Enter`, `Escape`, `Meta+K`, `Shift+Tab`.
- `send <prompt>`: types into the composer and presses Enter, then returns the new thread id (read from the URL or the workspace).
- `wait-for <role> <name> [--gone] [--timeout ms]`: polls the AX tree.
- `wait-settle [--timeout ms]`: no thread in `running`, the fake model has no request in flight, and no DOM mutation for 500 ms. On timeout, says what was still busy.
- `reload`: reloads the renderer and waits for it, for persistence checks.

**Model and data**

- `model <script.json | -> [--append]`: loads turns into the fake model (replaces by default).
- `requests [--last n]`: what the app sent the fake model (model id, messages summary, tools offered), for asserting on prompts.
- `profile <name>`: seeds a profile from `.n8n-loop/verify/models.json` as a credential plus models and selects it. A missing key fails with the profile name and `keyEnv` to set.
- `seed project <name> [--files <dir>]`: makes `repos/<name>` as a git repo with one commit (optionally copying files in), then `createProject` on it.
- `seed settings <json>`: `updateSettings` with the given fields (policy, memory watch, …).

## Fake model

The server speaks just enough of Chat Completions for `@ai-sdk/openai-compatible`: `POST /v1/chat/completions` with `stream: true` (SSE `data:` chunks, `[DONE]`, a final usage chunk) and `stream: false`. `GET /v1/models` lists the two models. Control endpoints are under `/__fake/` (load script, read requests, health) and only answer on 127.0.0.1.

Two models are seeded:

- `fake-main`: the thread model. Each request takes the next scripted turn.
- `fake-small`: set as the small, subagent and observer model, so titles, summaries and memory never consume scripted turns. It answers with fixed short text (`"Fake title"`), or valid JSON when the request asks for a JSON response format. Memory watch is seeded `off` to keep background calls rare.

A script is a list of turns; one turn is one model response:

```json
{
  "turns": [
    {
      "expect": "write a hello file",
      "say": "I'll create it.",
      "tools": [
        {
          "name": "write_file",
          "args": {"path": "hello.txt", "content": "hi\n"}
        }
      ]
    },
    {"say": "Created `hello.txt`."}
  ]
}
```

- `say`: text, streamed in small chunks. `tools`: tool calls in order (finish reason `tool_calls`). Both may be present.
- `expect` (optional): a substring or `/regex/` the last user or tool message must match; a mismatch answers with an error text and is flagged in `requests`, so a journey fails on the model step that went wrong, not three steps later.
- `chunkDelayMs`, `firstTokenDelayMs`: slow streams for stop and cancel paths. `hang: true`: never finishes until the request is aborted.
- `error: {status, message}`: an HTTP error, for retry and error-card paths.
- `reasoning`: text sent as reasoning deltas, for the reasoning display.
- `usage: {input, output}`: reported token counts, for the context meter.
- When the script runs out, the answer is `"(fake model: no scripted turn left)"` and `requests` flags it.

Tool names and argument shapes follow what the app offers in the request's `tools`; the server checks a scripted tool name exists there and flags it if not, so a renamed tool breaks the script loudly.

## The proof bar (goes into `SKILL.md`)

- Go through the user's path: `click`, `type`, `press`, `send`. `eval` and `call` set up state or read it; they never stand in for the action being proven.
- Cover what the change can reach: success, cancel or stop, error, empty, and persistence after `reload` (and after `launch` again when it's stored on disk).
- Capture the trigger and the end state: a screenshot before and after, and the `snapshot` of the part that changed.
- Check side effects where they land: the file in `repos/`, `git status` there, the stored setting through `call getSettings`, what the model was sent through `requests`.
- End with one verdict: `live-ui-verified`, `unit-test-verified`, `type-check-only`, `blocked` (the harness or environment failed; say which `doctor` check) or `failed`. A harness failure is `blocked`, never a lesser pass.
- Run the same path on `main` (`git stash` is not allowed; use a worktree) only when a failure might be old, and say so in one line.

## Feature map

`features/README.md` lists the 23 areas from `apps/desktop/src/renderer/src/features/` with a status each (`mapped`, `not yet`). The five mapped in phase 1 cover the paths most changes touch:

- `composer-and-transcript.md`: sending, streaming, tool rows, approvals, ask_user, stop, error card, attachments.
- `sidebar-threads.md`: new thread, rename, archive, unread marks, project switching, the Needs you group.
- `worktrees.md`: new worktree dialog, moving a thread, branch shown, cleanup.
- `changes-and-commit.md`: changes panel, diff view, stage, commit, discard.
- `automations-and-inbox.md`: create an automation, Run now, the run thread, Inbox row and reading pane.

Each file has four sections: **Sub-features**, **How to get to it (user POV)**, **Driving it with loopctl** (the exact commands and the fake-model script they need, from `scripts/`), **Gotchas** (things that bit us: labels that are missing or ambiguous, timing, what can't be reached and why). Each file names its end state: the snapshot lines and side effects that prove it worked.

## Failure contracts

| What goes wrong                                 | What happens                                                                                   | Verdict                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------- |
| Electron can't start inside the agent's sandbox | `launch` retries with `--no-sandbox --disable-gpu`; if still failing, says to rerun outside it | `blocked`                   |
| Port taken by something else                    | Next free port; never attaches to a process we didn't start                                    | n/a                         |
| `devData().path` isn't our `data/`              | `doctor` fails, nothing is driven, `launch` refuses to seed                                    | `blocked`                   |
| Renderer never loads (build error)              | `launch` stops at 90 s with the last 40 lines of `app.log`                                     | `blocked`                   |
| Element not found, or more than one             | Command fails with the closest names in the AX tree and a snapshot path                        | Journey `failed` or map fix |
| Fake model asked for a turn it doesn't have     | Text reply plus a flag in `requests`; `wait-settle` output names it                            | `failed` with the reason    |
| Scripted tool isn't offered by the app          | Flagged in `requests`; the turn is still sent so the app's own error shows                     | `failed`                    |
| Profile key missing                             | `profile` fails naming the profile and its `keyEnv`                                            | `blocked` for that profile  |
| Previous run left processes behind              | `launch` reads `state.json`, kills only those pids, starts clean                               | n/a                         |
| `cleanup` after a crash                         | Same pids-only kill; folders removed; evidence kept                                            | n/a                         |

## Work items

Each item ends with its check; the next starts only once it passes.

### 0. Spike (throwaway, findings go into this doc)

- Launch the dev build with `--remoteDebuggingPort 9300 -- --user-data-dir=$TMPDIR/loop-verify/spike/data` and `N8N_LOOP_HOME`, from the agent's sandbox, then outside it if needed.
- Confirm: the renderer target and its URL; `devData().path`; that your `~/Library/Application Support/n8n Loop` and `~/.n8n-loop` mtimes didn't move.
- Seed a custom credential pointing at a 30-line stub server, add a model, select it, reload: onboarding gone, main screen shown.
- Send one prompt through the composer; log every request the stub gets (to see which background calls happen and what JSON they expect).
- Find the composer, send button, sidebar rows, and changes panel through `Accessibility.queryAXTree`; list what has no usable name.
- **Check:** a short findings list appended here; any decision above that turned out wrong gets changed before item 1.

### 1. State and instance (`lib/state.mjs`, `lib/instance.mjs`, `lib/cdp.mjs`)

- Checkout hash, state dir, `state.json` read/write, free-port finder.
- `launch`, `status`, `doctor`, `logs`, `cleanup` as above, without seeding yet.
- **Check:** `launch` → `doctor` all pass → `cleanup` → `status` shows nothing running and `ps` has none of the recorded pids. Launch twice in a row is a no-op the second time. Your data folder untouched (mtime before and after).

### 2. Inspection (`lib/ax.mjs`, `snapshot`, `screenshot`, `find`, `eval`, `call`)

- AX tree fetch, trimming rules, role/name matching (exact and regex), node → box.
- **Check:** `snapshot --interactive` of the main screen lists the composer, the sidebar rows and the settings button by name; `screenshot` writes a PNG that opens; `ax.test.mjs` covers trimming and matching on a recorded tree.

### 3. Interaction (`lib/input.mjs`, `click`, `type`, `press`, `wait-for`, `reload`)

- Trusted mouse and key events; key name table with modifiers; ambiguous and missing matches fail with suggestions.
- **Check:** open the command palette with `press Meta+K`, `type` into it, `press Escape`, `wait-for … --gone`; open Settings by `click` and back. Screenshots of each step.

### 4. Fake model (`fake-model/`, `model`, `requests`)

- Server, script format and validation, streaming with delays, errors, hang, usage, reasoning, `fake-small` answers, request log.
- **Check:** `node --test .agents/skills/verify-loop/test/` passes, covering: a text turn, a tool-call turn, `expect` mismatch, running out, error status, abort during `hang`, JSON answers from `fake-small`. Then a real `@ai-sdk/openai-compatible` `streamText` call against it from a test (the same package the app uses) gets the text and the tool call.

### 5. Seeding (`lib/seed.mjs`, `profile`, `seed project`, `seed settings`; `launch` seeds `fake`)

- Fake profile through `addCredential`, `addModels`, `selectModel`, `updateSettings` (small, subagent, observer models; memory watch off; policy `auto`), then reload.
- `models.json` profiles: catalog providers through `kind: 'catalog'`, custom ones through `kind: 'custom'` with context window and reasoning, then `updateModel` for `effort` and `contextLimit`.
- **Check:** after `launch`, `call getSettings` shows the fake credential and models selected, and the main screen shows (no onboarding). `profile anthropic` without a key fails with a message naming `ANTHROPIC_API_KEY`.

### 6. Evidence (`lib/evidence.mjs`, `send`, `wait-settle`, `evidence`)

- Task folder, `steps.jsonl`, numbered files, the `evidence` summary command (an `index.md` listing steps with their screenshots and the final verdict line when given).
- `send` and `wait-settle` here, since they're the first commands that need the model and evidence together.
- **Check:** with the `hello.json` script, `send "hi"` → `wait-settle` → the transcript snapshot contains the scripted reply; `steps.jsonl` has every step; `cleanup` leaves the task folder in place.

### 7. `SKILL.md`

- Frontmatter in the `preview` skill's format. Sections: When to use, Launch, Doctor, Drive, Model scripts, Evidence, Cleanup, Proof bar, Verdicts, Helpers (the command list), Gotchas that apply everywhere (sandbox flags, first launch takes ~30 s while Vite builds).
- Root `package.json` script `"loopctl": "node .agents/skills/verify-loop/loopctl.mjs"`.
- **Check:** a fresh subagent given only "verify that the command palette opens with Cmd+K, use the verify-loop skill" can do it from `SKILL.md` alone (we read its report for where it got stuck, and fix the doc).

### 8. Feature map

- `features/README.md` index and the five files, each written by driving the feature with `loopctl`, not from reading code alone. Scripts they need go into `scripts/`.
- **Check:** every command in every "Driving it" section has been run once and its end state seen; missing labels are listed in Gotchas and copied to phase 4 in `docs/plans/verification.md`.

### 9. Prove it end to end

- `launch --fresh` → `seed project demo` → `model scripts/write-file.json` → `send "write a hello file"` → `wait-settle` → snapshot shows the tool row and the reply → changes panel shows `hello.txt` → `repos/demo/hello.txt` has the content → `reload` → the thread is still there with the same transcript → `cleanup`.
- Then: evidence folder still there, your data folder and `~/.n8n-loop` mtimes unchanged, no recorded pid alive.
- **Check:** `pnpm check` passes (lint and format cover the new `.mjs` files); the run's evidence `index.md` is the proof for phase 1, and the verdict is `live-ui-verified`.

Phase 1 ends with everything staged, nothing committed.

**Result (Nov 17):** all items done. `node --test .agents/skills/verify-loop/test/*.test.mjs` passes (16 tests: args, AX lookups, keys, script format, the fake server over HTTP). The step 9 run is in `.n8n-loop/evidence/phase1-proof/index.md` with verdict `live-ui-verified`; it went further than planned and drove all five mapped features (send + tool, changes panel, rename, commit, new worktree, automation Run now, Inbox, archive, reload). `cleanup` left no process alive and your data folder's mtimes didn't move. Not done: the fresh-subagent check of `SKILL.md` (item 7), since subagents can't run commands yet (phase 4).

## Risks

- **Sandbox.** The agent's seatbelt may stop Electron or its GPU process. Mitigation: `--no-sandbox --disable-gpu` like `E2E_ELECTRON_ARGS`; otherwise `launch` runs outside the sandbox with approval, which an automation can't give (phase 5 needs this settled).
- **Background model calls** may expect structured output the fake can't guess. The spike logs them; `fake-small` grows answers for each one found.
- **Global skills** in `~/.agents/skills` still load in the test instance (the skills loader uses the real home). Harmless for driving the UI; noted in Gotchas, and `requests` lets a journey check the prompt it cares about.
- **Personal project** (`createPersonalProject`) writes under `~/n8n Loop/Personal` in your real home. Journeys use `seed project` instead; the feature map says not to drive that button.
- **Folder pickers and native dialogs** can't be driven over CDP. Projects come from `seed project`; anything else behind a native dialog is marked unreachable in the map.
- **Watch-mode rebuilds** restart main mid-journey if you save a file while it runs. `doctor` reports a rebuild since the last step; the journey reruns rather than trusting a half-run.
