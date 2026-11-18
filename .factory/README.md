# .factory

Factory works one goal at a time, each in its own worktree and branch, and commits what it did here:

- `steps/<step>/RULES.md`: what each step must do. Steps: spec, repro, build, prove, review, verify, pr, merge.
- Skills aren't here: n8n Loop keeps them with the project's memory, so every piece sees a fix at once. A step owns the skills it created; any step can borrow them. Each piece's `log.md` names the skills every step loaded.
- `memory.md`: Factory's own memory for this project, written by you.
- `work/<slug>/`: one piece of work: `spec.md`, `log.md` (written by the host as each step's proof is accepted), `mistakes.md`, `lessons.md` and `proof/`.

Each piece writes only its own folder, so pieces on different branches never conflict here. Factory's memory is `memory.md` plus the `lessons.md` of every merged piece.
