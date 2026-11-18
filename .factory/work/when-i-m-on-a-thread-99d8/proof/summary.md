# Cmd+P quick file open: proof

## What changed
- `quick-open-logic.ts`: shortcut matcher, path split, row order. `quick-open.tsx`: the palette, built on the Cmd+K dialog, rows, footer and classes. `app.tsx`: Cmd/Ctrl+P handler and mount; it only opens where project files are available (not cloud threads).

## Checks
1. quick-open.test.ts passes: all 114 desktop tests pass. Proof: proof/test.log (red before: proof/repro-red.log)
2. Typecheck clean; lint (oxlint) 0 errors, warnings only. Proof: proof/check.log
3. Cmd+P on a (new) thread, same look as Cmd+K (compare with the Cmd+K shot below): proof/thread.png
4. Works on a sub page (an open file tab) and on a new thread: proof/subpage.png, proof/thread.png
5. Query filters ("al" gives alpha.ts with its folder); Enter opens the file tab: proof/query.png, proof/open.png
6. Esc closes; Cmd+K still opens: proof/esc.png, proof/esc-cmdk.png

![new thread](thread.png)
![query](query.png)
![opened](open.png)
![sub page, recents](subpage.png)
![Cmd+K reference](esc-cmdk.png)

## Performance
Dataset: `loopctl seed scale` (25 projects, 2000 files each, 300 threads, 40 MCP servers), live app. Timed `searchFiles('', q)` over 5 queries x 5 runs: p50 24 ms, p95 34 ms, max 177 ms (first cold call). Comparison with main: this change adds no host code (`git diff -- packages` is empty); it calls the same `file:search-files` IPC that main's Cmd+K "Search file names…" already uses, so main's search path is identical, so its timing is the same by construction. The renderer adds one 120 ms debounce per keystroke burst.

## Typecheck, lint, tests
- Typecheck: pass. Lint: 0 errors. Tests: 114 pass, 0 fail. See proof/check.log and proof/test.log.
