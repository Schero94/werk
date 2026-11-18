# Review (fresh subagent, given spec, diff, proof)

## Design
Reference: `CommandPalette` (Cmd+K), `command-palette.tsx`, on `components/ui/command`. The reviewer could not view images; I compared them myself in Prove (proof/thread.png vs proof/esc-cmdk.png): same glass dialog, search row, row highlight, footer.

- [x] Low, list wrapper classes copied from Cmd+K. Answered: identical classes to command-palette.tsx:358; a shared constant would touch the reference file, left out to keep the change small.
- [x] Low, long names don't truncate. Answered: the name stays whole and the folder truncates, like the reference's detail line; the common case reads best.
- [x] Low, placeholder ellipsis vs spec. Answered: the ellipsis matches Cmd+K; the spec text was loose.
- [x] Low, "recently opened" on each recent row. Answered: it is the pattern in the user's reference image.
- [x] Low, footer lacks toggle hint. Answered: optional, left out.
- [x] Low, one generic icon. Answered: the explorer rows in Cmd+K use the same FileIcon.
- [x] Medium, paths and project prefix. Answered: searchFiles('') returns "folder/rest" with the project folder first (seen in query.png), same as Cmd+K's file search.

## Code
- [x] Medium, Ctrl+P conflicts with "up" on non-Mac. Fixed: removed the Ctrl+N/Ctrl+P aliases from QuickOpen; Ctrl+P toggles.
- [x] Medium, shortcut in a terminal. Fixed: handler ignores events inside `.xterm`.
- [x] Medium, shortcut swallowed where it can't open, and quickOpen left true. Fixed: `canQuickOpen` gates the listener and resets the state.
- [x] Medium, stale results and empty-flash. Fixed: results are keyed by term; "Searching…", "No matching files" and "Search failed." are separate states.
- [x] Medium, active index out of range. Fixed: clamped (`at`).
- [x] Low, duplicates and 100 cap. Fixed in quickOpenRows, with a test.
- [x] Low, recency is tab order. Answered: tabs are the only recents the app keeps; good enough for v1.
- [x] Low, spec file name drift. Answered: logic lives in quick-open-logic.ts.
- [x] Low, setState during render ("wasOpen"). Answered: the same pattern as command-palette.tsx:105.
- [x] Low, component size / useFileSearch hook. Answered: about 170 lines, one concern; left as is.
- [x] Low, app.tsx growth. Answered: about 25 lines next to the Cmd+K handler.
- [x] Low, navigator.platform. Answered: the same as the Cmd+K handler.
- [x] Low, effect deps. Fixed: depends on canQuickOpen.
- [x] Low, extra tests. Fixed in part: duplicates and empty case added. Windows paths: the host returns "/" paths.
- [x] Low, a11y roles. Answered: the reference has the same gap; a shared follow-up.
- [x] Low, error state. Fixed: "Search failed.".

Re-run after fixes: typecheck clean, 114 tests pass.
