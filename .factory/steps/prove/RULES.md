# Prove

Proves each check as close to a customer as it can: app, packaged build, real data.

- Prove each check as close to a customer as possible: unit, then the running app, then a packaged build.
- When no skill can reproduce a customer situation, create one with the skill tool before going on.
- Run typecheck, lint and tests, and write proof/summary.md: what changed, each check with its proof, and for a visible change the before and after screenshots embedded, next to the reference they should match. A person approves from it.
- Prove speed at a heavy user's size, never on a demo seed: `pnpm loopctl seed scale` (25 projects, 2000 files each, 300 threads, 40 MCP servers; raise it for the area you touch), then time the feature there (`loopctl measure`, or `performance.now()` through `eval`) and compare with main. Write a "## Performance" section in proof/summary.md with the dataset, p50 and p95, and the comparison.
- Never leave a check skipped or code-level only: do it, or ask the user to waive it.
- Live tests never use live MCP servers or outside services in the app under test (loopctl's throwaway home has none; doctor fails if one appears). Only models may be real.
