# Export and import a thread for debugging

## Problem

When another user hits a bad turn (wrong tool call, stuck agent, broken transcript), we have no way to see what they
saw. A thread lives across several files in their data folder (`~/Library/Application Support/n8n Loop`) and their
project, so asking them to "send the files" doesn't work. There is no export, share or bug-report feature today.

## Goal

A user picks **Report a problem…** (or **Export thread…** on a thread) and gets one file they can send us. We pick
**Import thread…**, and the thread opens in our app exactly as they saw it: the transcript, the subagents, the diffs,
the settings each turn ran with, and the Context page showing exactly what their model was sent. From there it's a
normal thread: we can send the next message to reproduce the problem or try a fix.

## Decisions

| Question                      | Decision                                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| Pick turns to include         | No. All or nothing                                                                        |
| Size limits                   | None. Previews and attachments always included                                            |
| Entry points                  | "Report a problem…" plus "Export thread…" on a thread; "Import thread…" for us            |
| Design                        | Existing components only: `DropdownMenu`, `Dialog`, command palette commands, 13px icons  |
| Context page                  | Included in full, as a snapshot taken at export (see below)                               |
| Runtime settings              | Included: export-time snapshot plus a per-turn stamp from now on (see "Runtime settings") |
| Continuing an imported thread | Yes, just like any other thread (see "Continuing an imported thread")                     |

## Scope

| In                                                                                                        | Out                                                                       |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Model history, transcript events, running-turn journal, subagent records                                  | Uploading anywhere; the user sends the file however they like             |
| Attachments, per-turn patches (`.turns/`), the thread's previews folder                                   | Their repository contents beyond what the thread itself touched           |
| Full Context page data: system prompt, tools, tool catalog, messages, usage, memory calls, leads, pricing | Git snapshot refs (`refs/rokura*`); turn patches cover the diffs          |
| Thread meta, app version, OS, model id, non-secret settings, MCP server names/status                      | `auth.json`, MCP tokens, env values, memory store as a whole              |
| Memory entries the thread used (from the marks in history)                                                | Dropping or editing turns before export                                   |
| Secret redaction + review dialog before saving                                                            | Automatic PII removal; we warn, the user decides                          |
| Import into a project we pick, as a normal thread we can keep using, with a banner                        | Their repository; we attach the thread to our own checkout                |
| Model, effort, context window, approvals, network, rules, sandbox, other models                           | Reverting their turns' file changes (their git refs aren't in the bundle) |
| `startup.log`                                                                                             | Capturing `console.*` logs (no log file exists yet; separate work)        |

## Bundle format

A zip with the extension `.loopthread`, so it's one attachment and can open with our app later if we register the type.

```
manifest.json          format version, app version, OS, exportedAt, threadId, title, running, redaction summary, missing
meta.json              ThreadMeta (absolute paths rewritten, see below)
thread.json            { history, events } as stored, unpacked from thread-packing
journal.jsonl          if a turn was running
agents/<agentId>.json  subagent records
turns/                 index.json + per-turn patches
attachments/           the thread's attachment folder
previews/              <project>/.n8n-loop/previews/<threadId>
context/thread-context.json  getThreadContext(threadId) as the Context page receives it
context/agents/<agentId>.json  the same for each subagent, if the Context page can show subagents
context/runtime.json  how the thread was set up to run at export time (see "Runtime settings")
context/settings.json  remaining settings with secrets stripped (allow-list, not deny-list)
context/mcp.json       server names, transport kind, connected or not, tool names; never urls with tokens, headers, env
context/memory.json    only entries referenced by marks in history
logs/startup.log
```

`manifest.json` carries `formatVersion: 1`. Import rejects newer major versions with a clear message.

**Paths.** The user's home directory and project root are replaced by `~` and `$project` everywhere in text, so the
file doesn't leak usernames. Only the placeholders are kept, never the original values.

### The Context page

The Context page reads `host.getThreadContext(threadId)` (`apps/desktop/src/renderer/src/features/context-meter/use-thread-context.ts:55`).
On the host that is `ThreadRegistry.context()` (`packages/host/src/thread-registry.ts:254`). It builds the system prompt,
tools and catalog **live from the current machine's settings and MCP servers**, then adds the history, usage per call,
memory calls and leads. It also adds pricing (`packages/host/src/handlers/thread-handlers.ts:267`).

So rebuilding it on import would show _our_ prompt and tools, not theirs. Instead:

- **Export** calls the same `getThreadContext` and stores the whole `ThreadContext` as `context/thread-context.json`.
  It goes through the same redaction as everything else. The system prompt contains their workspace path, memory and
  project instructions, and tool schemas can contain MCP server text.
- **Import** stores it beside the thread. For imported threads, `getThreadContext` returns the snapshot instead of
  building it, so the Context page renders unchanged with no renderer changes.
- **Caveat.** The system prompt and tool list are as they were **at export time**, the same as what the user's own
  Context page shows. The app doesn't record the prompt per turn. If a turn ran under different settings, the snapshot
  won't show that. Per-turn prompt capture is separate work.

### Runtime settings

Today a thread stores only `modelId` and `contextLimit` (`ThreadMeta`, `packages/host/src/stores/workspace-store.ts:57`).
Everything else that decides how a turn runs lives in global settings and can change between turns:

- The reasoning effort is per model.
- Approval policy, network access and permission rules are app-wide.
- The subagent, observer and small models are app-wide.

No event records any of it: `turn.started` (`packages/core/src/control/loop/session.ts:534`) carries only the text, attachments
and intent, and `context.updated` carries only token counts (`StepUsage`). So we need two parts.

**A. Snapshot at export: `context/runtime.json`.** Built from `resolveRuntime` (`packages/host/src/runtime.ts:28`)
and `SettingsStore`.

| Field                                                                                                | Source                                                                                       |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Model: id, display name, provider, adapter, provider model id, custom or catalog, base URL host only | `settings.modelFor(thread.modelId)` → `ModelSummary`                                         |
| Context window: model's max, model cap, thread cap, effective                                        | `ModelSummary.contextWindow`/`contextLimit`, `thread.contextLimit`, `effectiveContextWindow` |
| Reasoning: kind and levels, chosen effort                                                            | `ModelSummary.reasoning`, `.effort`                                                          |
| Key source (credential / env / missing), never the key                                               | `ModelSummary.keySource`                                                                     |
| Approval policy                                                                                      | `settings.policy` (`read-only` / `ask` / `auto` / `yolo`)                                    |
| Permission rules, with paths rewritten                                                               | `settings.rules`                                                                             |
| Network access                                                                                       | `settings.network` (`off` / `git` / `full`)                                                  |
| Placement and sandbox: local or cloud, worktree or Local, mounts (rewritten), allowed folders        | `store.placement`, `store.mounts`, `allowedFolders`                                          |
| Subagent, observer and small models, plus the resolved memory model                                  | `settings.subagentModel`, `observerModel`, `smallModel`                                      |
| Memory: watch mode, ask-first                                                                        | `settings.memoryWatch`, `memoryAskFirst`                                                     |
| Message while running (steer or queue), push snapshots                                               | `settings.messageWhileRunning`, `pushSnapshots`                                              |
| MCP servers: name, enabled, connected, tool count                                                    | MCP manager                                                                                  |
| App version, OS, arch, Electron version                                                              | `app.getVersion()`, `process`                                                                |

**B. Record it per turn from now on.** Add a `runtime` stamp to `turn.started` with the same fields, minus MCP and
app version. Only write it when something changed since the previous turn, so events don't grow. Then an export shows
exactly which model, effort, policy and network each turn ran with. Old threads have no stamp; for those the export
falls back to A and the banner says "Settings as of export".

On import, the banner shows model, effort, context window, policy and network. Each turn header in the transcript
shows a small "model · effort" note wherever the stamp changed.

### Continuing an imported thread

An imported thread is an ordinary thread once it lands. What import has to do to make that work:

- **Project.** Import asks which project to put it in (the current one is preselected). It goes into that project's
  Local checkout. Cloud placement, `cloudBoxId` and `worktreeId` are dropped, and `owner` becomes this host.
- **Paths.** `$project` in history, events and agent records is rewritten to our project's root, and `~` to our home.
  So when the model reads its earlier tool calls, the paths point at real files here. Redacted secrets stay
  `[redacted:secret]`.
- **Model.** If their model is enabled here, the thread uses it, along with their thread cap. If not, it uses our
  default model, and the banner says "Ran on X there, running on Y here". Effort, policy, network and rules are ours,
  as for every thread. The banner lists theirs next to ours where they differ, so we can match them on purpose.
- **Usage.** `inheritedTurns` is set to the imported turn count. It already keeps forked turns' usage out of this
  thread's totals (`workspace-store.ts:80`), so their spend isn't counted as ours.
- **Their turns.** Imported turns show their diffs from the turn patches. Revert and "restore to here" are disabled
  for them, because their git refs aren't here. Our new turns get snapshots as usual.
- **Context page.** For turns before the import it shows their snapshot (their system prompt, tools and catalog). For
  turns we run it builds the context live, as usual. `ThreadContext` gets an optional `imported: {turns, system,
  tools, catalog}`, and the page picks that one when the selected turn is older than `turns`.
- **A running turn in the bundle** is imported as interrupted, the same as after a crash. The user can resume or send
  a new message.
- **Memory.** Their memory entries come along in `context/memory.json` for reading only. They aren't added to our
  memory store. Marks in history that point at entries we don't have are kept as they are.
- **Fork, rename, archive, delete, export** all work as on any thread. Exporting an import keeps the original
  manifest under `manifest.importedFrom`, so a round trip back to the user shows where it came from.

## Entry points and design

All of these use components that already exist, so nothing new needs designing.

- **Thread row menu.** The sidebar thread row has no menu today. Add a `DropdownMenu` (same trigger and items as the
  worktree menu in `features/sidebar/project-threads.tsx:1106`) with Rename, Archive and **Export thread…**. Do the
  same in `features/projects/thread-list.tsx`.
- **Report a problem…** A command in the command palette (`features/command-palette/app-commands.tsx`) and an item in
  the app's Help menu. It opens the export dialog with the current thread selected and a free-text "What went wrong?"
  field saved into `manifest.json`.
- **Import thread…** A command palette command plus an item in the sidebar project menu (`features/sidebar/sidebar.tsx:524`,
  which then preselects that project). It opens the native file picker, then a small `Dialog` to choose the project and
  see the model it will run on.
- **Export dialog.** A `Dialog` matching `features/settings/add-credential-dialog.tsx`. It shows: thread title, what's
  included (a plain list with sizes), "N secrets removed", personal-data hits with short snippets, the note field, then
  **Export…**, which opens the native save dialog.
- **Imported thread.** A banner above the transcript (same style as existing notices in `transcript-view.tsx`):
  "Imported from v0.1.4 · macOS · claude-… · exported 13 Nov". It has a button to open the bundle's context files and
  the user's note, and lists their settings next to ours where they differ. It can be dismissed. The composer works as
  usual.

## Approach

1. **Collect** in the host next to `forkThread` (`packages/host/src/stores/workspace-store.ts:575`), which already
   knows every piece that belongs to a thread. `collectThreadBundle(id)` returns the file list in memory and adds the
   `getThreadContext` snapshot.
2. **Scan** every text file with `findSecrets` (`packages/host/src/secret-scan.ts:23`) and `findPersonalData`
   (`packages/host/src/pii-scan.ts:32`). Seed `findSecrets` with the user's real saved keys from settings so exact
   matches are caught. Secrets are always replaced with `[redacted:secret]`. Personal data is listed, not removed.
3. **Review** in the export dialog, then the native save dialog.
4. **Write** the zip from the main process.
5. **Import**:
   - Pick the file in the native open dialog and validate the manifest with zod.
   - Unpack under a fresh thread id, so an import can never overwrite a real thread.
   - Rewrite placeholders to the chosen project's paths.
   - Set `meta.imported = { manifest fields, importedAt, turns }` and `inheritedTurns`, then add the thread to the
     chosen project's Local checkout.
6. **Serve** the imported turns from stored data, then run new turns as usual (see "Continuing an imported thread"):
   - Transcript from events.
   - Context page from the snapshot for imported turns.
   - Subagent transcripts from the agent records.
   - Diffs from the turn patches.

## Work items

| #   | Item                                                                                                                                        | Where                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | Bundle schema (manifest incl. note, meta, context files) with zod, `formatVersion`                                                          | `packages/protocol/src/thread-bundle.ts` (new)                                                             |
| 2   | `collectThreadBundle(id)` and `importThreadBundle(files)`                                                                                   | `packages/host/src/stores/workspace-store.ts`                                                              |
| 3   | Context snapshot at export; `getThreadContext` returns the snapshot for imported threads                                                    | `packages/host/src/handlers/thread-handlers.ts:267`, `thread-registry.ts:254`                              |
| 4   | Path rewriting (`~`, `$project`) and redaction pass using the two scanners                                                                  | `packages/host/src/thread-bundle/redact.ts` (new)                                                          |
| 5   | Settings allow-list, MCP status summary, memory entries from history marks                                                                  | same module, reading `settings-store.ts`, `memory-store.ts`                                                |
| 6   | Zip read/write (small dependency, e.g. `fflate`) with zip-slip checks on import                                                             | `packages/host/src/thread-bundle/zip.ts` (new)                                                             |
| 7   | IPC: `prepareThreadExport(id, note)` → summary, `saveThreadExport(token)`, `readThreadImport()` → preview, `importThread(token, projectId)` | `ipc-channels.ts`, `ipc.ts`, `thread-handlers.ts`                                                          |
| 8   | File save/open dialogs on `DesktopShell`; add the dialog calls to `LOCAL_ONLY_INVOKES`                                                      | `apps/desktop/src/main/electron-env.ts`, `env.ts`, `capabilities.ts`                                       |
| 9   | `ThreadMeta.imported`; placeholder rewrite to the chosen project; model fallback; `inheritedTurns`; revert disabled for imported turns      | `workspace-store.ts`, `thread-handlers.ts`, `runtime.ts`                                                   |
| 10  | Thread row `DropdownMenu` with Export thread…                                                                                               | `features/sidebar/thread-row.tsx`, `features/projects/thread-list.tsx`                                     |
| 11  | Export dialog (review, note, Export…)                                                                                                       | `features/threads/export-dialog.tsx` (new)                                                                 |
| 12  | Commands: Report a problem…, Import thread…; Help menu item                                                                                 | `features/command-palette/app-commands.tsx`, main app menu                                                 |
| 13  | Import dialog (project, model); imported-thread banner with settings diff                                                                   | `features/threads/import-dialog.tsx` (new), `features/transcript/transcript-view.tsx`                      |
| 13b | Context page uses `imported` snapshot for turns before the import                                                                           | `thread-registry.ts:254`, `features/context-meter/context-page.tsx`                                        |
| 14  | `context/runtime.json` builder (fields in "Runtime settings")                                                                               | `packages/host/src/thread-bundle/runtime.ts` (new), using `runtime.ts`, `settings-store.ts`                |
| 15  | Optional `runtime` stamp on `turn.started`, written only when it changed; shown in the turn header                                          | `packages/protocol` (event schema), `packages/core/src/control/loop/session.ts:534`, `transcript-view.tsx` |
| 16  | Tests (see the list below)                                                                                                                  | `packages/host/test`, `apps/desktop/test/ipc-contract.test.ts`                                             |

Item 16 covers:

- An export→import round trip matches the original after path rewriting.
- The Context snapshot is served for imported turns, and live context for turns after them.
- An imported thread can send a turn. Paths in its history point at the chosen project, and its imported usage isn't
  counted.
- Redaction catches the user's saved keys.
- Zip-slip entries are refused.
- A newer format version is rejected.
- `runtime.json` never contains a key, token or full base URL with credentials.
- The per-turn stamp is written only when something changed.
- The IPC contract test still passes.

Order: 15 first and on its own (it's useful before export exists, and every turn recorded before the release makes
exports better) → 1–6 and 14 (host, testable on their own) → 7–8 → 9 → 10–13. Items 1–6 and 10–11 can run in parallel against the
schema.

## Failure contract

| Situation                                                       | Behaviour                                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Exporting a thread whose turn is still running                  | Allowed; journal included; manifest marks `running: true`                                                                             |
| A subagent, turn or preview file is missing or unreadable       | Skipped and listed in `manifest.missing`; export still succeeds                                                                       |
| The thread's model was removed from settings since it ran       | `runtime.json` keeps the model id with `missing: true`; per-turn stamps still name it                                                 |
| `getThreadContext` fails at export (e.g. an MCP server is down) | Export still succeeds without the snapshot; `manifest.missing` says so; the imported Context page shows "Not included in this export" |
| Very large bundle                                               | Exported anyway; the dialog shows the size so the user knows before sending                                                           |
| Secret scanner finds a match                                    | Always redacted, count shown; the user can't opt out                                                                                  |
| Personal-data scanner finds a match                             | Shown with snippets; the user continues or cancels                                                                                    |
| User cancels the save dialog                                    | Nothing written; the prepared bundle is discarded                                                                                     |
| Import file isn't a zip, or the manifest fails validation       | Error naming the problem; nothing written                                                                                             |
| Import from a newer format major version                        | "Exported by a newer version (x.y), update to open it"; nothing written                                                               |
| Zip entry tries to escape the target folder                     | Import refused                                                                                                                        |
| Same file imported twice                                        | Second import gets a new id; both appear, labelled with the export date                                                               |
| Imported thread: send, fork, rename, archive, delete, export    | Allowed, as on any thread                                                                                                             |
| Their model isn't enabled here                                  | Runs on our default model; banner names both                                                                                          |
| No project exists here                                          | Import dialog offers to create one first, like "New thread" does                                                                      |
| Imported history references tools or MCP servers we don't have  | Renders from stored events; the model sees those tools aren't in its list now and carries on                                          |
| Imported turn revert or restore                                 | Disabled with a tooltip: "Their files aren't on this computer"                                                                        |
| Imported history contains `[redacted:secret]`                   | Kept as is; the model sees the placeholder                                                                                            |
| A turn was running when exported                                | Imported as interrupted; resume or send as after a crash                                                                              |

## Open questions

None right now.
