# Terminal on every machine

A terminal tab opens a shell on the machine the thread's code is on. For a thread on this computer, that's this computer. For a thread in the cloud, it's the project's cloud machine. It works the same in the desktop app (signed in or out), on the web, and later on the phone. Today the terminal only exists on this computer, so cloud threads, the web and the cloud server have none.

## Where we are

- Shells live in the desktop app's main process: `apps/desktop/src/main/terminals.ts` (node-pty, a 256 KB buffer of recent output, output sent about once a frame) and `apps/desktop/src/main/tabs.ts` (tabs per checkout, in memory, gone when the app quits).
- The host only lends them folders: `terminalHandlers()` in `apps/desktop/src/main/ipc/terminal-handlers.ts` asks the host for the place's folders.
- All tab and terminal calls, plus the `terminalData`, `terminalExit` and `tabsChanged` pushes, are `local-only` in `packages/protocol/src/host-api/capabilities.ts`. The cloud server refuses them (`apps/server/src/no-app.ts`) and drops the pushes (`apps/server/src/http.ts`). The web client says it has no local machine (`apps/desktop/src/renderer/src/lib/remote-host.ts`), so it never shows a terminal.
- A `Place` is `{projectId, worktreeId}` (`packages/host/src/app-context.ts:88`). A worktree knows its machine, but the main checkout doesn't say which machine's it is, so Local and Cloud main checkouts share one key.
- The shell gets the whole app environment (`shellEnv()`). On this computer that's the user's own. On a server it would include the server's secrets.
- The protocol already suits a remote client. A snapshot carries `end`, so several viewers can line pushed output up with it, and input, resize and clear are plain calls.
- Daytona has terminal sessions on the machine: create with an id, folder, environment and size; connect over a WebSocket; send input; resize; list; kill. A session outlives the connection, so the host can reconnect to it after a restart (checked in Daytona's docs, not yet in code).

## Decisions

1. **The shell runs where the code is.** The tab's place decides the machine: this computer, or the project's cloud machine. There's no "open a cloud shell from a laptop thread" or the reverse.
2. **The host owns tabs and shells.** Tabs move from the desktop's main process into the host, behind a `Shells` interface with one backend per kind of machine. The desktop keeps node-pty for this computer and serves it to the host through the main bridge it already has. The terminal screens don't change.
3. **Terminal calls are allowed per machine, not per call.** They stop being `local-only`. A call for a place on this computer needs a client on this computer, as today. A call for a cloud place works from any of the account's devices.
4. **Tabs are kept in the account, shells on their machine.** A cloud tab is a record (place, owner thread, title, folder, Daytona session id), so it shows on every device and survives a host restart, which reconnects to its session. Tabs on this computer stay in memory, since their shell can't outlast the app.
5. **One shell, many viewers.** The laptop and the browser can show the same cloud tab at once. Both type into it and both see the output, as with tmux. Each starts from a snapshot and catches up from `end`.
6. **No server secrets in any shell.** A shell started by a server gets a clean environment: `PATH`, `HOME`, `LANG`, `TERM`, the project's own cloud secrets, and nothing from the host process. On Daytona that's natural, since the machine never had them. In the Docker `local` sandbox mode the host builds the environment from an allow list, which also fixes the same leak in agent commands.
7. **No GitHub token in the shell.** The plan keeps the git login out of the agent's shell and the repo's config, and a person's terminal is the same machine. `git fetch` and `git push` in a cloud terminal won't sign in, and the prompt says so on first use: "Push from the thread's Git menu; the terminal has no GitHub login." _Open: a credential helper that asks the host for each push would make it work without storing the token, about a day more._
8. **Opening a terminal can start the machine.** On a stopped machine the tab says "Starting cloud machine…" and wakes it. On a project with no machine yet, it says what the composer says (set up Cloud first) rather than making one quietly.
9. **Idle rules stay as they are.** Typing counts as use and keeps the machine awake. An open tab with nobody typing doesn't, so the machine still stops after 15 minutes idle. A stopped machine ends its shells; the tab shows "The machine stopped" with Restart, which wakes it. A deleted machine (5 days unused) ends its tabs.
10. **Phone later.** The phone shows cloud tabs read-only at first. Typing comes with the phone's own plan.

## Work

1. **Places know their machine** (about half a day). `Place` gains `placement` for the main checkout. Every caller (tabs, `placeFolders`, `openPlace`, the sidebar) passes it, and tabs key on it. Tests: Local and Cloud main checkouts keep separate tabs.
2. **`Shells` in the host** (about 1 day). `packages/host/src/terminals/`: `Shells` (start, write, resize, snapshot, clear, close, data and exit events), `Tabs` moved from the desktop, and the snapshot buffer and frame batching moved from `terminals.ts`. Backends:
   - `bridgeShells`: this computer, through the desktop's main bridge to node-pty.
   - `daytonaShells`: Daytona sessions over WebSocket (in `packages/sandbox/src/cloud/`, beside the other REST calls, with no SDK, as today). It reconnects on drop and on host start, and an ended session marks its tab exited.
   - `boxShells`: the Docker `local` sandbox mode, node-pty inside the server container with the allow-listed environment.
   - `fakeShells`: for tests.

   One contract suite runs over fake, node-pty and, with a key set, live Daytona.

3. **Protocol and access** (about half a day). Tab and terminal calls and pushes become portable. `invokeCapability` gains a per-place check: the server's dispatcher refuses a place on this computer for a remote client, with "Terminals on <laptop> open only there." Pushes go only to the account's devices; another account's shell id gets "No such terminal." `HOST_API_VERSION` goes up, so an old web client gets the refresh prompt.
4. **Tabs in the account** (about half a day). Cloud tabs are a `DocumentStore` document per project, so Stage 2's change notices reach every device. The host starts with them and reconnects their sessions.
5. **Clean environments** (about half a day). An allow-listed environment for server shells and for agent commands in the `local` sandbox mode. Tests: nothing named `N8N_LOOP_*`, `DATABASE_URL` or `*_KEY` from the host reaches a shell or a command.
6. **Screens** (about 1 day). The terminal button shows wherever the tab's machine can serve it, not only when the client is local. Tab titles say "Cloud" on cloud tabs, beside the "Cloud sandbox" label. A cloud tab shows the starting, stopped and ended states with Restart. The web build includes the terminal view (xterm is already in the renderer). Keystrokes are batched about once a frame on remote clients, so fast typing doesn't make one request per key.
7. **Speed** (part of step 6). Target: a key echoes within 150 ms from the browser to a cloud machine in the same region. Input goes as `/api/call` posts and output comes over the event stream. If that misses the target, a WebSocket for terminal traffic alone is the next step (about a day); nothing else moves.
8. **Checks** (about 1 day). Unit and contract tests as above. Server tests: a remote client opens a cloud tab and is refused a laptop tab, and a revoked device stops getting output. `verify-loop` in the desktop: a laptop tab unchanged, a cloud tab on a worktree, both open, one restarted. In the browser on `localhost:4317`: open a tab, type, reload, and the output is still there; restart the server and the tab reconnects; stop the machine and Restart wakes it. Then live on Daytona.

About **5 days** in all, plus a day for the credential helper if chosen. It belongs to Stage 3, after the cloud host runs threads on Daytona, and it needs Stage 2's change notices for tabs on several devices. Until those land, tabs refetch when the window gains focus.

## Risks

- **Latency.** Each key goes browser → host → Daytona. A host in another region than the machines is noticeable; both live in `europe-west1` in Stage 5.
- **Session limits.** Daytona's limits on sessions per machine and on idle WebSockets are unknown. The host keeps one connection per tab, closes tabs nobody has looked at in a day, and reports a refused session as "Too many terminals on this machine."
- **A shared machine.** All threads of a project share the machine, so a terminal can see and change other worktrees' files, as the agent can. That's the same trust as today's local terminal, but it's worth saying in the tab's empty state.
- **The `local` sandbox mode isn't isolated.** Even with a clean environment, a shell there runs as the server's user inside its container. It's for local testing only, and the plan doesn't change that.
