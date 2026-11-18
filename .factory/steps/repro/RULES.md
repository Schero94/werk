# Repro

Shows the problem with a failing test or a recording before anything changes.

- Show the problem failing before anything changes: a red test, a log or a screenshot in proof/.
- Reproduce in the state the customer had (their settings, their version) when the goal comes from a report.
- Install dependencies first when the worktree has no node_modules.
- Screenshots count only when named repro-… or before-…; otherwise show a log with the failure.
