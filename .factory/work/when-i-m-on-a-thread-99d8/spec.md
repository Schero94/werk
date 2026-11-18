# Cmd+P quick file open

## Goal
On any thread view (thread, its sub pages, new thread), Cmd/Ctrl+P opens a VS Code-style file search palette, styled like the Cmd+K palette.

## Design
- New `QuickOpen` component in `apps/desktop/src/renderer/src/features/command-palette/quick-open.tsx`, built on the same Dialog and `@/components/ui/command` primitives and the same `paletteContentClass`/footer as `CommandPalette`.
- Search input placeholder "Search files by name". Each row: file icon, file name, dimmed parent directory path on the right of the name. Recently opened files (from open file tabs / recents) are shown first when the query is empty, with a "recently opened" note.
- Query goes through `host.searchFiles("", query)` (debounced, max 100 results, gitignore honoured). Arrow keys navigate, Enter opens via `ArtifactsContext.openFile`, Esc closes.
- Shortcut: window keydown in `app.tsx` next to the Cmd+K handler (meta/ctrl, no alt/shift, key `p`), preventDefault so no print dialog. Works with no thread open too (new thread), opening files in the project.
- A pure helper (`quick-open-shortcut.ts` plus ranking/split-path helpers) is unit-tested.
- Out of scope: ":line" and "@symbol" suffixes, content search.

## Done when
1. `pnpm --filter desktop test` passes, including a new `apps/desktop/test/quick-open.test.ts` covering the Cmd/Ctrl+P matcher (accepts meta+p on mac and ctrl+p elsewhere; rejects alt/shift/other keys) and the path split (name and dir) and recent-first ordering.
2. `pnpm` typecheck and lint for the desktop app pass with no new errors.
3. A screenshot, taken in the real app via verify-loop, shows Cmd+P on a thread page opening the palette with file rows (icon, name, dim dir), in the same visual style as Cmd+K.
4. A screenshot shows Cmd+P on a thread sub page and on a new thread also opening it.
5. A screenshot shows that typing a query filters results, and that Enter opens the file in a file tab.
6. A screenshot shows Esc closing the palette, and Cmd+K still opening the command palette.
7. proof/summary.md has a "## Performance" section: the search timed on the scale seed (`pnpm loopctl seed scale`) against main.
