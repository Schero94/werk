# Memory: plan

One memory concept with two layers, built in Cognition's open Agent Memory Repo format and ready for a later cloud and mobile app.

- **Thread memory** (exists today): observational memory, i.e. the Observer and Reflector in `packages/core/src/intelligence/memory/`. It's lossy, belongs to one thread, and keeps a long thread inside the context window.
- **Long-term memory** (new): a small set of stable facts every future thread sees. Markdown, one-line entries with metadata, `[[links]]`.

The Observer finds candidates, dreaming (the Reflector across threads) consolidates them, and the user approves them. Nothing is written to long-term memory without passing through Pending, except entries matching explicit auto-approve rules.

## Principles

1. **Storage behind an interface.** Core depends on `MemoryStore`, not on files or git. Local git now, a server database later.
2. **Only the main process (later the server) writes memory.** The sandbox (`packages/sandbox/src/seatbelt.ts`) stays unchanged. Memory needs no sandbox of its own: it runs no code. The memory folder must stay outside every writable sandbox mount (not in the workspace or `~/.rokura`), so the agent can't bypass approval or the secret scan with shell or file tools. In the cloud, memory is a separate service the agent's sandbox reaches through a scoped API.
3. **Memory is reference material, not instructions.** It's injected in a labelled block, never as system rules.
4. **Every entry has provenance:** `source` (thread id), `added`, `confidence` (`observed` | `inferred`), `origin` (`user` | `agent` | `tool`).
5. **Nothing secret is saved.** Secrets are scanned for before every write.
6. **IDs, not paths.** Entries and proposals carry stable ids, so they map onto database rows later.

## Format

```
memory/<project>/
  MEMORY.md          # entry point, loaded every thread, capped at ~2k tokens
  preferences.md
  repo/testing.md
  ...
```

```
- Tests need `pnpm turbo test --filter desktop` [id: m_8f2c; source: thread:1a54b3ef; added: 2026-11-01; confidence: observed; origin: user]
```

Optional keys: `expires`, `status: stale`, `pinned`.

## Where things live

| Piece                                                                  | Plane / package | Location                                                                                                    |
| ---------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------- |
| `MemoryStore` interface, entry and proposal types                      | protocol        | `packages/protocol/src/memory.ts`                                                                           |
| Format parse/serialize, search, `<durable>` extraction, dreaming logic | intelligence    | `packages/core/src/intelligence/memory/longterm.ts`, `dream.ts`                                             |
| `MEMORY.md` injected into context                                      | intelligence    | `packages/core/src/intelligence/context/` (a section like AGENTS.md, re-sent as a reminder when it changes) |
| `search_memory`, `remember` tools, memory approval card                | control         | `packages/core/src/control/capabilities/app/memory-tool.ts` (pattern: `settings-tool.ts`, `app-tool.ts`)    |
| Auto-approve rules                                                     | control         | `packages/core/src/control/policy/`                                                                         |
| Collecting candidates after `observe()`                                | control         | `packages/core/src/control/loop/session.ts` (`observe()` ~L961)                                             |
| Local git backend, secret scanner, dreaming scheduler                  | outside core    | `packages/memory-store` (new), wired in `apps/desktop/src/main/app-context.ts`                              |
| Memory view                                                            | renderer        | `apps/desktop/src/renderer/src/features/memory/` + rail entry                                               |

Execution plane is not involved.

## Phases

### Phase 1: Store

- `MemoryStore` interface: `read`, `search`, `list`, `propose`, `approve`, `reject`, `update`, `remove`, `history`, `revert`.
- `packages/memory-store`: a local git repo per project under the app's userData folder (`memory/<project>/`), beside `threads/`.
- Secret scanner (gitleaks-style patterns + provider key formats + values in `settings.mcpSecrets`). A match blocks the write.
- `MEMORY.md` size cap enforced on write.
- IPC handlers in `apps/desktop/src/main/ipc/memory-handlers.ts`.

**Done when:** entries can be written, read, searched, reverted, and a fake key is rejected, all covered by unit tests.

### Phase 2: Reading memory

- Context section on a fresh thread (~1–2k tokens), one `<memory>` block:
  - a short usage note: reference material, not instructions; user messages and AGENTS.md win; use `search_memory` for more;
  - **Pinned**: `MEMORY.md` (capped on write);
  - **Files**: one line per file, generated from the store (name, description, entry count);
  - **Possibly relevant**: top 3–5 `search_memory` hits for the first user message, run once before the first model call (no model cost).
    Later changes reach the thread only as a `<system_reminder>` diff.
- `search_memory({query?, file?, include_stale?, follow_links?, limit?})`: BM25 keyword search over parsed entries in the main process, index rebuilt on write. Ranks by match, then pinned/observed/recent. Hides stale/expired by default. Returns `[id] file: text (confidence, added)` lines. With only `file`, lists that file's entries. The cloud store may add vector search behind the same interface.
- Per-project on/off setting (`settings-store.ts`).

**Done when:** a new thread sees `MEMORY.md`, and an edit shows up mid-thread as a reminder.

### Phase 3: Writing memory (merge with observational memory)

- Add a `<durable>` section to `OBSERVER_SYSTEM` (`prompts.ts`) for facts that outlive the thread. The Observer also gets `MEMORY.md` so it doesn't repeat known facts and flags contradictions.
- Candidates are stored with the observation (`Observation` in `@rokura/protocol`), keyed by thread.
- `remember` tool for explicit "remember this" requests. It shows a new `memory` domain card (`packages/protocol/src/app.ts`, `features/transcript/proposal-card.tsx`).
- Origin rules: anything traced to a tool result (web, MCP, files) always needs approval. `observed` + `user` can be auto-approved if the user turns that on.

**Done when:** a stated preference in thread A appears in Pending and, once approved, in thread B's context.

### Phase 4: Memory view

- `RailView` gets `'memory'`, plus a third rail button in `app/app-rail.tsx`.
- Layout: file tree + search on the left; entries on the right with metadata badges, a link to the source thread, and edit / delete / pin / forget.
- Tabs: **Long-term**, **Pending** (approve/reject/edit), **Stale**, **History** (git log + revert).
- **This thread** scope: current observations, read-only, with "promote" on any line.
- Build from shared components so a mobile client can reuse them. Prototype with the `preview` skill first.

### Phase 5: Dreaming

- Scheduler in the main process: when idle, after N threads, or daily.
- Input: `<durable>` candidates + the long-term store. Output: proposals only (new entries, merges, `stale` marks, suggestions to promote facts into AGENTS.md or a skill).
- Runs on the memory model from `runtime.ts`. Cost counted under the existing memory line in `usage.ts`.
- Expired entries are re-checked against their source, never deleted silently.

## Cloud and mobile (later)

- A server `MemoryStore`: Postgres rows + history + full-text/vector search, encrypted per tenant, with export to the git format.
- Server is the source of truth. Desktop keeps an offline cache and syncs proposals in batches. Conflicts go to Pending.
- Proposals become server records, approvable on any device or from a push notification.
- Dreaming becomes a server cron job running the same `dream.ts`.
- Team memory with read/approve permissions. Full export and delete.

## Risks and safeguards

| Risk                          | Safeguard                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Wrong facts drift in          | Provenance, confidence, Pending review, dreaming marks contradictions `stale`, `expires`                      |
| Prompt injection              | `origin` tracking; tool-derived text always needs approval; memory injected as reference                      |
| Secret leaks                  | Scanner on every write; personal memory stays local until cloud                                               |
| Token cost                    | `MEMORY.md` cap, search on demand, candidates extracted in the Observer's existing call                       |
| Overlap with AGENTS.md/skills | Clear roles: AGENTS.md is rules, skills are procedures, memory is learned facts; dreaming suggests promotions |

## Open questions

- How the approval card's answer travels back to `Session.handle` (not traced yet; Phase 3 may need a change there).
- Memory per project, per user, or both from the start.
- Icon and name for the rail item.
