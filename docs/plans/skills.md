# Learned skills: plan

Agents write and improve their own skills for a project, kept by n8n Loop rather than in the repository. Together with long-term memory this is the continual-learning loop: memory holds one-line facts, skills hold procedures (steps, scripts, state), and the daily pass moves knowledge between them as it proves itself. The skill gets better, memory gets better, the agent picks and follows the right procedure more often.

Decided (Nov 17, 2026):

- **Not in the repo.** Learned skills live in the host's data folder. Nothing appears in git status; teammates never see one. Promotion to `.agents/skills/` is a later, user-only step.
- **Auto-approve for now.** Every change saves straight away. Every change is also a revision, so any of them can be undone.
- **No new UI yet.** Learned skills show in the existing Skills list and skill picker with a "learned" label; nothing else.
- **Follows the memory switch.** A project with long-term memory off gets no learned skills, no `skill` tool, no notes, no state folder and no usage log; the daily pass skips it. Its repo, home and app skills work as before.

## What already exists

- Skills are read from three roots, app → home → project, re-scanned every turn; `load_skill` reads files fresh (`packages/core/src/control/capabilities/skills/skills.ts`, `skill-tools.ts`). A project skill replaces a global one of the same name (`PRECEDENCE` in `skill-tools.ts`).
- Long-term memory: `JsonMemoryStore` under `<dataDir>/memory`, scopes keyed on the repo's canonical remote (`projectMemoryScopes` in `packages/host/src/long-term-memory.ts`), the memory watch scoring and gating candidates (`packages/host/src/memory-watch/`), daily dreaming with a file lease (`packages/host/src/dreaming.ts`, `packages/core/src/intelligence/memory/dreaming.ts`).
- Secret scan (`packages/host/src/secret-scan.ts`) and per-thread sandbox with `allowFolder` (`packages/host/src/runtime.ts`).
- `memory.md` lists "promotion to AGENTS.md or skills" as not yet done. This plan is that, and more.

Missing: a sanctioned way for the agent to write a skill, somewhere for a skill to keep what it learns, and a loop that measures skills and improves them.

## On disk

```
<dataDir>/skills/<scope>/
  <name>/
    SKILL.md        the procedure: frontmatter (name, description) + steps
    *.mjs, *.sh     scripts the procedure runs
    notes.md        lessons from using it, newest last
    evals/          real cases from threads, one file each
    runs.jsonl      one line per use and how it went
    .history/       every earlier version of every file, with who and why
  .notes/<name>.md  notes on a skill this scope doesn't own (repo or app skill)
  .state/<name>/    what a skill's scripts keep between runs (any skill: learned, repo or app)
```

- `<scope>` is the project's memory scope (`memoryScopeKey(projectMemoryScopes(...).project)`), made filename-safe with a short hash: `repo-github.com-acme-api-3f2a`. Clones, worktrees and machines that share the repo's memory share its skills.
- Notes on a skill from the repo or the app go in `.notes/`: the agent learns about skills it can't edit without touching the repo.
- Hidden files and folders are already skipped by `listSkills` and `load_skill`'s file list, so `.history`, `.notes` and `.state` never show as skill files.
- State sits outside the skill folders so the sandbox can open it for writing without opening the procedure (see "Sandbox" below).

Caps (enforced by the store): `SKILL.md` 20k chars, `notes.md` 8k chars (the daily pass compacts it), 40 files per skill, 1 MB per file, 5 MB of state per skill, 50 learned skills per scope.

## The layers

| Layer            | Changes                             | Who writes               | Reaches the agent                 |
| ---------------- | ----------------------------------- | ------------------------ | --------------------------------- |
| `SKILL.md`       | Slowly                              | `skill` tool, daily pass | `load_skill`                      |
| `notes.md`       | Every use that teaches              | `skill` tool (`note`)    | Appended to `load_skill`'s output |
| `.state/<name>/` | Every run                           | The skill's own scripts  | Only through the scripts          |
| `evals/`         | When a use clearly worked or failed | Observer, daily pass     | Never; checks proposed changes    |
| `runs.jsonl`     | Every use                           | Host, at turn end        | Never; feeds scoring              |

Notes live in the skill folder rather than as a memory scope: they travel with the skill when it's promoted or retired, and the skill pass reads one folder.

## Code

| Where                                                                                         | What                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/protocol/src/skills.ts`                                                             | `SkillScope` gains `'learned'`. `SkillInfo` gains optional `learned: {version, uses, successRate}`                                                                                                |
| `packages/core/src/control/capabilities/skills/skills.ts`                                     | `skillRoots()` takes the learned folder; order app → global → learned → project                                                                                                                   |
| `packages/core/src/control/capabilities/skills/skill-tools.ts`                                | `PRECEDENCE` adds `learned` below `project`. `renderList` labels "(learned)". `load_skill` appends notes and reports the use (`onLoad` callback). Guidance text explains notes vs skill vs memory |
| `packages/core/src/control/capabilities/skills/skill-write-tool.ts` (new)                     | The `skill` tool, `{spec, policy, run}` like `memory-tool.ts`, calling an injected `SkillStore`                                                                                                   |
| `packages/core/src/intelligence/skills/` (new)                                                | Pure logic: skill dreaming prompts and decisions, eval checks, scoring                                                                                                                            |
| `packages/host/src/stores/skill-store.ts` (new)                                               | `SkillStore`: folder per scope, atomic writes, revisions, caps, secret scan, path safety, `runs.jsonl`                                                                                            |
| `packages/host/src/app-context.ts` (~line 282)                                                | Pass the learned folder to `skillsForSession`, add the `skill` tool next to `memoryTools`, both only when the project's memory is on                                                              |
| `packages/host/src/runtime.ts`                                                                | `allowFolder` on the scope's `.state/` when the sandbox is made, next to the user's allowed folders (line ~134)                                                                                   |
| `packages/host/src/memory-watch/index.ts`                                                     | `follow()` tracks skills loaded in a turn alongside recalled entries and writes their outcome at `turn.finished`; Observer skill flags go to notes                                                |
| `packages/host/src/dreaming.ts`                                                               | After memory's pass, under the same lease, run the skill pass per scope                                                                                                                           |
| `packages/host/src/handlers/skill-handlers.ts`                                                | List learned skills with the rest                                                                                                                                                                 |
| `apps/desktop/src/renderer/src/features/skills/skills-panel.tsx`, `composer/skill-picker.tsx` | Show `learned` skills with the project's, labelled "learned". No other UI                                                                                                                         |

### The `skill` tool

Actions, all for the current project's learned scope:

- `create {name, description, body}`: new skill. Refused when a repo or app skill has the name (add a `note` to it instead).
- `update {name, description?, body}`: replace `SKILL.md`. `reason` required.
- `write_file {name, file, body}` / `remove_file {name, file}`: scripts and references. Not hidden paths, nothing outside the folder.
- `note {name, text}`: append a lesson. Works on any listed skill; for repo and app skills it goes to `.notes/`.
- `delete {name, reason}`: moves the folder to `.history`, not gone.

Every write: path check (realpath stays inside the skill folder), secret scan of the text, caps, then a revision `{file, before, after, actor: agent | dream | user, threadId, reason, at}` in `.history/`. Results say what changed so the transcript reads well. With auto-approve the policy allows without a card; the policy hook stays so asking first can come back as a setting.

### Sandbox

The skills folder is outside the workspace, so neither the agent's `write_file` nor its shell can write it. Only the scope's `.state/` is opened, so the tool stays the only way to change a procedure and every change is in history.

Checked (Nov 17, 2026): `LocalSandbox.allowFolder` adds to a set that both the file tools' path checks and each command's seatbelt profile read at call time (`packages/sandbox/src/local-sandbox.ts:198`, `:366`), so a folder opened mid-session works for the next command; the session already does this for folders the user approves (`packages/core/src/control/loop/session.ts:1713`). But the set lives on the sandbox, and a new session (app restart, `invalidateSessions` after a skill or MCP change) makes a new sandbox. So `.state/` is opened where the sandbox is made in `runtime.ts`, like the user's allowed folders, and created there if missing, rather than on `load_skill`.

### Prompt guidance

Added to the skills section:

- Save a **note** when following a skill surprised you: a step was wrong, missing, or needed a workaround. One or two sentences.
- **Update** the skill when you had to depart from it and the new way worked; say why.
- **Create** a skill when you did a multi-step procedure for this project that will come up again, especially with a script that took work to get right. A single fact goes to memory instead.
- If a skill's steps fail, fix the skill in the same turn, after the task.

## The learning loop

Fastest to slowest:

1. **During a turn.** The agent loads a skill (use recorded), follows it, scripts update their state, and it notes or fixes what was wrong.
2. **At turn end.** The host writes a `runs.jsonl` line per loaded skill: thread, version, outcome, and the notes or updates made. The outcome uses the rule the memory watch already applies to recalled entries (`follow()` in `packages/host/src/memory-watch/index.ts`), with no model call:
   - `used`: the turn ran to completion and the user didn't step in.
   - `corrected`: the user sent a message while the turn ran, or stopped it after the agent had started work.
   - nothing recorded: the turn failed or ran out of room, which says nothing about the skill.

   A correction in the user's next message, after a completed turn, can't be told from a follow-up request by events alone. The memory watch's redirection review and the Observer already read the conversation with a model; they report it as `skill-problem` below, which lands as a note and counts against that use. The Observer's `<durable>` output gains two kinds: `skill-candidate` (a repeatable procedure was just done) and `skill-problem` (a loaded skill misled the agent); problems become notes, candidates are kept as evidence.

3. **Daily skill pass** (after memory dreaming, same lease and model), per scope:
   - **Fold**: notes repeated or confirmed by later runs become a `SKILL.md` update; folded notes are cleared.
   - **Check**: an update is checked by the memory model against `evals/`: would the new version have handled each case? Failing updates are dropped and logged.
   - **Create**: clusters of memory entries and `skill-candidate` evidence on the same procedure (seen in 2+ threads) become a new skill; the entries it absorbs are marked stale in memory, pointing at the skill.
   - **Demote**: notes that are project facts, not steps, move to project memory.
   - **Describe**: a skill loaded but not followed, or not loaded when its procedure was done, gets its description rewritten so the right one is picked.
   - **Roll back**: a version whose success rate over its last N uses (default 5) is clearly worse than the one before is reverted, with the reason in history.
   - **Retire**: unused for 60 days, or failing with nothing left to try: deleted to `.history`, notes demoted to memory.
4. **Over weeks.** Skills that stay stable and keep succeeding are marked ready to promote. Promotion itself (copy into `.agents/skills/` as an uncommitted change) comes with the UI, later.

All of it applies directly for now and is recorded as revisions with `actor: dream`.

## Phases

### Phase 1: Store and loader

- `SkillScope` `learned`, `skillRoots()` and `PRECEDENCE`, `SkillStore` with folder layout, revisions, caps, secret scan, path safety.
- Learned skills in the Skills list and picker.

**Done when:** a skill written to the store appears in the context list of the next turn, `load_skill` loads it, a repo skill of the same name wins, and tests cover path escapes, a blocked fake key and caps.

### Phase 2: The `skill` tool and guidance

- `skill-write-tool.ts`, wired in `app-context.ts`; notes appended by `load_skill`; prompt guidance.

**Done when:** in a test session the agent creates a skill, notes on a repo skill, updates its own, and every change has a revision that restores the previous file.

### Phase 3: State

- `.state/` opened in `runtime.ts` when the sandbox is made; `load_skill` output names the skill's state folder for its scripts.

**Done when:** a skill's script run from a thread writes its state and reads it back in a later thread, after an app restart; a shell command writing that skill's `SKILL.md` is refused.

### Phase 4: Usage and outcomes

- `onLoad` from `load_skill`, outcome per turn into `runs.jsonl`, Observer `skill-candidate` / `skill-problem`, `evals/` from clear wins and failures.

**Done when:** a thread that loads a skill and is corrected produces a `corrected` line and a note.

### Phase 5: Skill pass

- `packages/core/src/intelligence/skills/` logic, run from `Dreamer`; fold, check, create, demote, describe, roll back, retire. Usage under the dreaming line.

**Done when:** replayed threads with repeated notes produce a checked update; a seeded bad version is rolled back; two threads doing the same procedure produce a new skill.

### Later

- Promote to repo; "Learned" label with history and revert in the Skills view; proposals in "Waiting for you" when asking first is turned back on; sharing learned skills across hosts with memory's sync.

## Open questions

- **Global learned skills.** Procedures that apply to every project (e.g. how the user likes PRs written) could live in `<dataDir>/skills/user/`. Out of scope until project skills work.
