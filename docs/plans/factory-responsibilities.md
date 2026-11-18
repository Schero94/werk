# Factory responsibilities: execution plan

Factory today is stage 3 of the delegation ladder (a whole task, unwatched; you review). Its scarce resource is **your attention**, and it already protects it well: the host refuses a step without proof, a separate agent verifies, and you approve the spec and the merge. This plan moves it toward stage 4 (a standing responsibility; you manage). The scarce resource there is **trust**, so the work is making trust measured, earned, bounded and reversible. It also keeps stage 5 in view: protecting the user's ability to judge.

## What exists, what's missing

| Have                                                                                        | Where                                                  | Missing                                               |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| Goal → spec → repro → build → prove → review → verify → PR → merge, host-gated              | `packages/host/src/factory.ts`, `factory-gates.ts`     | Work only starts from a person typing a goal          |
| Post-merge watch: an hourly read-only automation that can call `factory_hand_off`           | `factory.ts` `watch()`, `factory-run.ts` `watchPrompt` | Watch ends after ≤168 h and has no goal of its own    |
| Lineage: `source.workId`, `source.automationId`                                             | `FactoryWork.source`                                   | UI only says "Handed over"                            |
| Per-skill `used` / `corrected`; per-step `tries`; `askKind`                                 | `FactoryStepSkill`, `FactoryStepRecord`                | Nothing rolls these into a project track record       |
| Merge rule `ask \| auto`, per project                                                       | `FactorySettingsInput.merge`                           | No middle ground, no earning, no demotion, no revert  |
| Per-step model and MCP settings                                                             | `FactoryStepSettings`                                  | No policy on paths, spend or outward messages         |
| Local checks: typecheck, lint, tests, build, and `verify-loop` driving the real desktop app | repo scripts, `.agents/skills/verify-loop`             | Not run on a schedule, nothing reads them as a signal |

## Decisions

| Question                                | Decision                                                                                                                                                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New top-level object?                   | Yes: a **Responsibility** (goal, success metric, signals, authority, budget, escalation). Work items stay as they are and gain a `responsibilityId`.                                                                       |
| Where do signals come from?             | Everything is local: no Sentry, no CI. A **signal** is a line in `.factory/signals/<responsibility>.jsonl` (time, kind, severity, fingerprint, evidence path). Real services later are just more writers of the same file. |
| Who produces events with no production? | **Local agents.** A _probe_ runs real local checks on a schedule. A _simulator_ agent plays production: it injects faults into a throwaway worktree and emits the symptoms a user or Sentry would.                         |
| Build a new scheduler?                  | No. A responsibility's monitor is an automation, as the watch already is (`ctx.automations.save`, `policy: 'read-only'`). Reuse catch-up, no-overlap and run records.                                                      |
| Where does authority live?              | In the repository, `.factory/responsibilities/<slug>.md`, so changes are reviewed and committed like rules. The host enforces it; the agent can't edit its own policy.                                                     |
| Who defines responsibilities?           | Both. The user can write one; Factory also **proposes** one after seeing repeated hand-offs of the same kind. A proposal is an approval, never auto-enabled.                                                               |
| Does a regression revert or fix?        | Revert first (fast, safe), fix second as ordinary work linked to the revert.                                                                                                                                               |
| What changes for the main app?          | Nothing at stage 2, except a "Send to Factory" action that carries a thread's context into a goal, and later "Make this a responsibility".                                                                                 |
| Do automations go away?                 | No. An automation is a responsibility with no success metric. They keep working; the Automations page links to the responsibility when one exists.                                                                         |

## Phases

Each phase ships alone and has an exit check that is observed, not asserted.

### Phase 0: measure (1 week)

Without a baseline, "trust is going up" is a feeling.

- Compute per project and per kind of work: first-time-proven rate (`tries == 0` at every step), user send-backs (`answer.approve === false`), merges, post-merge regressions (watch hand-offs whose `source.workId` is the merge), and human touches per merged item (spec approval, merge approval, question, stopped).
- Add `factory-stats.ts` in the host, derived from existing records, so there is no new storage. Expose `factoryStats` over IPC and show a "Track record" block on the Factory Overview and Settings pages.
- **North star:** human touches per merged item, falling while the regression rate stays flat.
- **Exit:** numbers for this repo's past work, checked by hand against `log.md` for three items.

### Phase 0.5: local signals and the simulator (1–2 weeks)

The loop needs events, and there is no production. So we make them locally, and honestly labelled as simulated.

- **Signal file:** append-only `.factory/signals/<responsibility>.jsonl`, written only by the host. Each line carries `source: 'probe' | 'simulated' | 'manual'`, so stats and the ratchet can ignore or discount simulated ones.
- **Probes (real, deterministic):** scheduled read-only automations that run `pnpm typecheck`, lint, tests and build on `main`, plus a `verify-loop` smoke of the desktop app. A failing check is a signal with its log as evidence. This is the CI substitute.
- **Simulator agent (synthetic):** works only in a throwaway git worktree on a branch named `sim/<id>`, never in the user's checkout. It takes a recent merged change and (a) injects a plausible regression (a broken edge case, a null path, a slow loop), (b) runs the app or tests to produce the symptom, (c) writes the signal with the evidence. It also records the ground truth (what it broke) in a sealed `sim/<id>.truth.json` the monitor cannot read.
- **Ground truth is the point.** Because we know what was injected, we can score detection: caught or missed, time to catch, and false alarms from clean runs. This gives the detection reliability number that real production would take months to give.
- **Controls:** the simulator also runs clean rounds with nothing injected, so false-positive rate is measured. It never merges, never touches `main`, has a cap on rounds per day.
- **Exit:** 10 rounds (7 injected, 3 clean); the report shows detection rate, false alarms and time to catch, checked by hand against the truth files.

### Phase 1: revert-first safety net (1–2 weeks)

Autonomy needs a cheap undo before it gets more room.

- In the watch run, when a regression is attributable to the merge, `factory_hand_off` gains a `revert: true` path. The host opens the revert PR with its own proof (the failing signal) and links the follow-up fix.
- The revert is subject to the same merge rule, but it is always shown first in "Needs you", marked urgent.
- Lineage shown on the work page: change → regression → revert → fix, from `source`.
- **Failure contracts:** the revert doesn't apply cleanly → ask, with the conflict; the signal was a false alarm → the user dismisses it, and that is recorded as a false positive in stats (this is how we learn whether detection can be trusted).
- Runs on a simulator branch first: the injected regression merges into a scratch `sim/` base, the probe catches it, the revert is opened against that base. Nothing here touches the real `main`.
- **Exit:** a simulated regression is detected, reverted and linked, with screenshots of each state, and a clean round produces no revert.

### Phase 2: responsibility v1, local probes only (2–3 weeks)

The smallest slice that proves the stage 4 loop, using the local signals from Phase 0.5.

- `Responsibility` in `packages/protocol/src/host-api/factory.ts`: `goal`, `metric` (a probe, such as "typecheck and tests pass on main" or "app smoke passes", and a threshold), `schedule`, `authority`, `budget`, `escalation`, `enabled`. Stored beside Factory data, mirrored to `.factory/responsibilities/`.
- The monitor automation reads the metric. When it breaks, it starts work with `source.responsibilityId`. It does not start a second item for something already open (dedupe by issue fingerprint).
- UI: a **Responsibilities** page in the Factory sidebar (list rows, no bordered table; follow `ListPage` and `SettingsRow`), a form, and a detail page showing metric history, the work it produced and its track record.
- **Exit:** a responsibility on "main stays green" turns a failing probe (real, or simulated) into a handed-off, proven, reviewed PR with no one typing a goal.

### Phase 3: authority and the ratchet (2 weeks)

- Policy fields: `paths` allowed and denied, `merge` (`ask | auto-if`), the conditions for `auto-if` (verifier agreed, change under N lines, only allowed paths, tests proven), `messages` (which Slack channels, if any), `maxTries`.
- **Ratchet:** a responsibility starts at `ask`. After K consecutive clean merges (default 10, no regression in the watch window, no send-back) the host _proposes_ raising it. The user approves the change; it is never silent. One regression, or a false-negative found in audit, drops it back and says why.
- **Budget:** per work item, wall-clock and tokens; per responsibility per week. Hitting one stops the work into "Needs you" with what it had done.
- Simulated outcomes count toward the ratchet at a discount (default half), and never alone: a raise needs at least some real merges too.
- **Exit:** tests for each deny path in `packages/host/test/factory.test.ts` style; a demotion on a simulated regression.

### Phase 4: protect judgment (2 weeks)

- **Calibration:** Verify records a confidence (a few buckets). Stats compare it with post-merge outcomes. Show "when it says high, it is right N% of the time", and use it as a gate input for `auto-if`.
- **Audit sampling:** a share of auto-merged work (default 1 in 5, higher when new) is sent to you after the fact as "Audit". Findings feed the ratchet and the Mistakes log.
- **Independent verification:** Review and Verify default to a different model family from Build, using the existing `FactoryStepSettings.modelId`. Show it on the work page.
- **Exit:** a week of real merges with calibration buckets populated, and at least one audit item reviewed.

### Phase 5: the briefing and the ladder (2 weeks)

- **Briefing** replaces scanning the queue: what shipped, what it decided for you, what it reverted, what it is unsure about, what it wants changed in its own playbook (playbook edits are proposals you approve). Daily or weekly; also a macOS notification.
- **Ranked "Needs you":** order by what blocks the most and what is least certain, with a one-line reason on each row, rather than by time.
- **App ladder:** "Send to Factory" from a thread; "Make this a responsibility" from a thread or from a repeated hand-off. The composer stays stage 2.
- **Exit:** a full day where the briefing alone is enough to decide whether anything needs opening.

### Later: more signals

Sentry, PostHog, Linear triage, hosted CI and Slack reports as signals, each just another writer to the signal file, with no change to responsibilities, authority or the briefing. Cross-responsibility scheduling and file conflicts when several run at once.

## Risks

| Risk                                                   | Mitigation                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Auto-revert fires on a false alarm and thrashes        | Phase 1 records false positives; revert needs a signal tied to the merge; stays `ask` until proven      |
| Ratchet rewards easy work and trust over-generalises   | Track record is per kind of work and per responsibility, not per project                                |
| The agent edits its own authority or the gates         | Policy and gates are host-side; `.factory/responsibilities/` is outside the agent's allowed paths       |
| Detection quality is unknown                           | Phase 0.5 scores it against injected ground truth before Phase 3 depends on it                          |
| Simulated results flatter the system and inflate trust | Tagged `simulated`, discounted in the ratchet, never sufficient alone; the report separates them        |
| The simulator damages the real checkout                | Throwaway worktree on `sim/` branches only; host refuses writes outside it; no push, no merge to `main` |
| The monitor learns to spot simulator fingerprints      | Truth files sealed from the monitor; injected faults vary by kind; clean rounds mixed in                |
| Scope creep into a general agent platform              | Phase 2 uses local probes only; other signals wait for it to work                                       |
| Backward compatibility                                 | All new fields optional; existing work and `merge` setting keep their meaning; no data migration        |

## Not doing

- Stage 5 mission-level autonomy. We only keep limits and values as explicit policy fields so it can come later.
- Cloud or multi-machine responsibilities (see `docs/plans/cloud.md`).
- Any change to the main app's composer beyond the two bridge actions.

## Open questions

1. Which local probes first: typecheck and tests (cheap, deterministic) and then the `verify-loop` app smoke (slower, closer to what a user sees)?
2. What default for K (clean merges before a raise is proposed), and for the audit rate?
3. Should a responsibility be able to message Slack at all in v1, or only produce PRs and the briefing?
