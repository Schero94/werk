# Automations and Inbox 0.1: execution plan

An automation is a saved prompt that runs on a schedule ("every weekday at 9:00") in a project. Each run is an ordinary thread: same agents, same tools, same MCP servers. Results land in an **Inbox** where the user reads them, approves what the run is waiting on, or replies, without leaving the page.

The look and flow come from the preview in `.n8n-loop/previews/3be43510-…/automations/` (sidebar rows, Inbox, list, form, one automation, run thread). This plan builds that for real.

## Decisions

| Question                                 | Decision                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Does an automation need a project?       | Yes. Its runs are threads in that project and show in its sidebar list with a clock mark.       |
| What's a run?                            | A thread with `automationId` set, plus a run record (start, end, outcome, summary) in the host. |
| What can a run do on its own?            | Its own approval policy, chosen on the form (default `ask`), stored on the thread.              |
| Which MCP servers does a run get?        | The ones ticked on the form, or all enabled when "All" (`null`). Stored on the thread.          |
| The app was closed at run time           | On the next launch each overdue automation runs **once**, then goes back to its schedule.       |
| The window is closed but the app is open | Runs as normal (macOS keeps the host alive).                                                    |
| Schedules                                | Daily, weekdays, weekly (one day), hourly (at minute N). Local time. No cron syntax in 0.1.     |
| Where's the data?                        | `automations.json` in the data folder, next to `workspace.json`.                                |

## Scope

| Layer    | In 0.1                                                                                                                                                                                            | Not in 0.1                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Protocol | `Automation`, `AutomationInput`, `AutomationRun`, `AutomationsView`; schedule maths (`nextRunAt`, `describeSchedule`); IPC calls and `automationsChanged` push; `automationId` on `ThreadSummary` | Cron expressions, time zones other than local  |
| Host     | `AutomationStore` (JSON, atomic), `AutomationScheduler` (30 s tick, catch-up once, no overlap), run records from `turn.finished`, per-thread policy and MCP servers, OS notification              | Running on a cloud host without a desktop      |
| Handlers | `listAutomations`, `saveAutomation`, `deleteAutomation`, `setAutomationEnabled`, `runAutomation`, `sendToThread`, `messageThread`, `markThreadsRead`                                              | Sharing automations between machines           |
| Desktop  | `notify()` on `DesktopShell` with Electron `Notification`; click focuses the window and opens the thread                                                                                          | Notification actions (Approve from the banner) |
| Renderer | Sidebar rows (Inbox, Automations), Inbox page with reading pane, Automations list, form, one automation, "Started by" line on run threads, titlebar crumbs                                        | Templates gallery beyond the 6 idea cards      |

## Failure contracts

| What goes wrong                                         | What happens                                                                                                                                   | User sees                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| App closed at run time                                  | Next launch: the scheduler's first tick finds `nextRunAt <= now`, runs once, sets `nextRunAt` to the next slot after now                       | One run, marked "Caught up" in its record                         |
| App quits mid-run                                       | Existing recovery marks the thread `interrupted`; the run record keeps `finishedAt: null` and is closed as `interrupted` at boot               | Inbox: "Interrupted"; opening the thread offers Continue as today |
| Previous run still going when the next is due           | Skipped; `nextRunAt` moves on; record `skipped` with the reason                                                                                | Inbox row "Skipped: the last run was still going"                 |
| Project deleted, model missing or no key                | No thread is made; a run record with `outcome: 'failed'`, `threadId: null`, `error`                                                            | Inbox row "Failed" with the error; Automations list shows it too  |
| Turn fails (model error, sandbox)                       | Record outcome `failed` with the turn's error                                                                                                  | Inbox "Failed"; thread shows the usual error card                 |
| Run waits on an approval or `ask_user`                  | Thread status `waiting`; marked unread; notification "needs you". No timeout: it waits like any thread                                         | Inbox "Needs you" with Approve/Deny, sidebar count in amber       |
| An MCP server is down at run time                       | Same as threads today: its tools are missing from the session, the agent says so                                                               | The answer explains what it couldn't reach                        |
| A ticked MCP server was removed from settings           | Ignored when building the session; form shows it as "removed"                                                                                  | Nothing breaks                                                    |
| Scheduler throws                                        | Caught per automation and logged; the tick continues with the rest; the timer keeps going                                                      | That run's record shows the error                                 |
| Two copies of the app (dev + stable) on one data folder | Each tick re-reads `automations.json` and claims a run by writing the new `nextRunAt` before starting; a copy that sees it already moved skips | One run (a tiny race window remains; acceptable for 0.1)          |
| `automations.json` unreadable                           | Logged; treated as empty; not overwritten until the user saves                                                                                 | Empty list                                                        |

## Work items

### 1. Protocol (`packages/protocol`)

- [x] `src/host-api/automations.ts`: zod `AutomationSchedule` (`daily`/`weekdays`/`weekly`/`hourly`), `AutomationInput` (name, prompt, projectId, modelId, policy, mcpServers, schedule, enabled, notify); types `Automation` (+ id, createdAt, updatedAt, nextRunAt, lastRunAt), `AutomationRun` (id, automationId, threadId|null, startedAt, finishedAt, outcome, summary, error, caughtUp), `AutomationsView`. Pure `nextRunAt(schedule, after)` and `describeSchedule(schedule)`.
- [x] `ThreadSummary.automationId?` (`src/host-api/types.ts:199`).
- [x] Invokes in `src/host-api/ipc.ts` and `ipc-channels.ts`; push `automationsChanged: null` (`ipc.ts:524`).
- [x] Tests: `nextRunAt` across DST, weekday rollover, hourly, weekly.
- [x] `runDigest(events)` and `answerSummary(answer)`: shared by the host (run summaries) and the Inbox (reading pane), so `run-digest.ts` in the renderer isn't needed.

### 2. Host (`packages/host`)

- [x] `ThreadMeta`: `automationId?`, `policy?`, `mcpServers?` (`src/stores/workspace-store.ts:58`); `createThread` takes them (`:518`); `workspace()` passes `automationId` through (`src/app-context.ts:435`).
- [x] Policy per thread: `meta.policy ?? settings.policy` at `src/thread-registry.ts:211` and `src/turn-runtime.ts:21`.
- [x] MCP per thread: `forSession(servers?)` filters connections by name (`packages/mcp/src/service.ts:290`); call with `meta.mcpServers` at `src/app-context.ts:241`.
- [x] `src/automations.ts`: `AutomationStore` and `AutomationScheduler` (start/stop, tick, `runNow(id)`, `onThreadEvent` for `turn.finished` and `approval.request`, close interrupted runs at boot).
- [x] Wire into `AppContext` (`startAutomationRun` makes the thread without opening it); stop in `dispose`.
- [x] `DesktopShell.notify?` (`src/env.ts`).
- [x] `src/handlers/automation-handlers.ts` and register in `src/create-host.ts`; `sendToThread`, `messageThread`, `markThreadsRead` in thread handlers. (`setAutomationEnabled` dropped: the switch saves the automation.)
- [x] Tests: scheduler catch-up once, overlap skip, failed start record, run record on finish, interrupted at boot, unreadable file. (Policy/MCP per thread still untested.)

### 3. Desktop main (`apps/desktop/src/main`)

- [x] `notify` in `electron-env.ts` with Electron `Notification`; click shows the window and opens the thread.

### 4. Renderer (`apps/desktop/src/renderer/src`)

- [ ] `features/automations/`: `use-automations.ts`, `run-digest.ts` (answer, pending approvals, outcome from events), `inbox-page.tsx`, `automations-page.tsx`, `automation-page.tsx`, `automation-form.tsx`, `ideas.ts`, `index.ts`. Ported from the preview, real components only.
- [ ] Sidebar: Inbox and Automations rows above Projects (`features/sidebar/sidebar.tsx:355`); clock mark on run threads in `ThreadRow`.
- [ ] `app/app.tsx`: `hubPage` state (stored), `showingHub` beside `showingUsage` (`:719`), nav history field (`app/use-nav-history.ts`), page branch before usage (`:1497`), titlebar crumbs (`app/titlebar.tsx`).
- [ ] Run thread: "Started by <automation>" line above the transcript.

### 5. Check

- [ ] `pnpm typecheck`, lint, host tests, renderer tests.
- [ ] Walk the real app in dev: make an automation, Run now, approve from Inbox, reply, restart and see catch-up.
