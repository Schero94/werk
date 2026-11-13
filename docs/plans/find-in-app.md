# Find in app (Cmd+F)

## Why

There is no way to search what's on screen. In a long thread, a diff or a page in the built-in browser, users scroll
and scan by eye. They expect Cmd+F (Ctrl+F elsewhere) to work like Chrome: a small bar at the top right, every match
highlighted, the current one picked out, "2/7", next and previous, and Esc to close.

## Principles

- **Use Chrome's own find.** The app is Chromium. `webContents.findInPage` gives the same highlighting, scrolling,
  frame search and match counts as Chrome without any DOM walking of our own.
- **Search what's visible.** It searches the view in front, as Chrome searches the tab in front. It is not a search
  over all threads (that's the command palette's job).
- **Don't break other editors' find.** Monaco already has its own Cmd+F. When it has focus, it keeps it.

## Scope

| In                                                                   | Out (v1)                                                   |
| -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Cmd/Ctrl+F opens the bar; Enter / Shift+Enter, Cmd+G / Cmd+Shift+G   | Searching threads that aren't open (command palette's job) |
| Transcript, sidebar, settings, memory, usage: anything in the window | Terminals: xterm draws to a canvas, so there's no DOM text |
| Component previews and canvases (iframes; Chromium searches frames)  | Regex, whole word                                          |
| The built-in browser tab (its own `WebContentsView`)                 | Turns not yet loaded (see open questions)                  |
| Match case toggle                                                    | Find and replace                                           |
| Monaco keeps its own find when focused                               | Remembering the last query across restarts                 |

## Design

### Engine (main process)

A `FindController` in `apps/desktop/src/main/find.ts` wraps the target's `webContents`:

- `find(text, {forward, findNext, matchCase})` calls `findInPage`; `findNext: false` for a new query, `true` for next
  and previous.
- It listens to `found-in-page` and pushes `{activeMatchOrdinal, matches}` to the renderer on a new push channel,
  only on `finalUpdate` so the counter doesn't flicker.
- `stop()` calls `stopFindInPage('keepSelection')`, like Chrome leaving the last match selected.
- Requests carry an id; results for an older id are dropped, so fast typing never shows a stale count.

### Which page is searched

| What has focus or is in front | Target                                                             |
| ----------------------------- | ------------------------------------------------------------------ |
| The browser tab               | That tab's `WebContentsView` (`apps/desktop/src/main/browser.ts`)  |
| A Monaco editor               | Nothing: Cmd+F goes to Monaco's own find widget                    |
| A terminal                    | Nothing in v1 (later: `@xterm/addon-search`)                       |
| Anything else                 | The app window's `webContents` (`apps/desktop/src/main/window.ts`) |

Switching thread, tab or page while the bar is open re-runs the query on the new target, as Chrome does per tab.

### Shortcut

- In the app window: a capture-phase `keydown` listener in `app.tsx`, next to the Cmd+K one (line ~640), that skips
  when the event target is inside `.monaco-editor` or a terminal.
- In the browser tab: keystrokes go to that page, not to our renderer. A `before-input-event` handler on the browser
  view's `webContents` catches Cmd+F / Cmd+G / Esc and pushes "open find" to the renderer.

### The bar (renderer)

`apps/desktop/src/renderer/src/features/find/find-bar.tsx`: input, `n/m` counter, up, down, close, match-case
toggle, in the app's own components and theme. It sits at the top right of the window bar (`window-bar.tsx`), so the
browser `WebContentsView`, which is layered over the window, never covers it. Opening it with text selected seeds the
query from the selection, like Chrome. Closing returns focus to where it was.

### The one real risk: the bar finds itself

Chromium's find also matches text inside `<input>` fields, so a bar living in the page it searches counts its own
query as a match, and selecting the active match can pull focus out of the input. Work item 1 checks this first.

- If it doesn't happen (or ignoring the input is clean), keep the bar in the renderer.
- If it does, host the bar in its own small `WebContentsView` over the window, loading the same renderer bundle on a
  `#find` route. `browser.ts` already layers an overlay view this way (`ensureOverlay`). The searched page then never
  contains the bar.

## Failure contract

| Situation                                    | Behaviour                                                         |
| -------------------------------------------- | ----------------------------------------------------------------- |
| No matches                                   | Counter shows `0/0`, input tinted red, no scroll                  |
| Query cleared                                | Highlights removed, counter hidden                                |
| Target page closes or navigates mid-search   | Results dropped; query re-runs on whatever is in front now        |
| Match inside a closed `<details>` (tool row) | Chromium opens it to show the match (verify; otherwise not found) |
| Content streams in while the bar is open     | Count updates on the next keystroke or Enter, as in Chrome        |
| Monaco or terminal focused                   | Our bar doesn't open; their own behaviour (or nothing) applies    |
| `findInPage` throws or the view is destroyed | Bar shows `0/0`; never throws into the UI                         |
| Esc                                          | Bar closes, last match stays selected, focus goes back            |

## Work items

1. **Spike (half a day).** Bare bar in the renderer calling `findInPage` over IPC. Check: does it match its own input,
   does it steal focus, do closed `<details>` open, do preview iframes get searched. Pick in-renderer bar or overlay
   view from the result.
2. **Protocol.** Add `findStart`, `findNext`, `findStop` to `invokeChannels` and `findResult`, `findOpen` to
   `pushChannels` in `packages/protocol/src/host-api/ipc-channels.ts`, with types in `ipc.ts`.
3. **Main.** `FindController` in `apps/desktop/src/main/find.ts`, handlers in `apps/desktop/src/main/ipc/`, targets
   routed between the window and the active browser tab.
4. **Browser tab shortcuts.** `before-input-event` on the browser view in `browser.ts` for Cmd+F, Cmd+G, Esc.
5. **Bar UI.** `features/find/` with the bar, a `useFind` hook (query, counter, open state, request ids) and the
   Cmd+F listener in `app.tsx` that skips Monaco and terminals.
6. **Re-target on view change.** Re-run the query when the thread, tab or browser page in front changes.
7. **Tests.** Unit test `useFind`'s stale-result dropping and the keyboard handling (target inside Monaco is skipped).
8. **Verify by hand.** Long thread, a diff with Monaco focused, a preview iframe, the browser tab, and a query that
   appears in the composer.

## Open questions

- **Older turns.** The transcript only renders the latest turns and loads more on scroll (`TURNS_SHOWN`,
  `transcript-view.tsx`), so find misses earlier ones. Should the bar show "Earlier messages not searched · Load all"
  when some are hidden? Recommended for v1.1.
- **Terminals.** Add `@xterm/addon-search` behind the same bar later, or leave terminals to their own search?
- **Shortcut on Windows/Linux.** Ctrl+F could clash with a terminal's own key use; terminals are skipped, so likely
  fine.
