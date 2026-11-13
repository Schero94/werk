# Keep expanded steps open when a turn finishes

## Problem

While a turn runs, its work shows as activity groups ("Ran 3 commands · Edited 2 files"), tool rows and subagent
cards, each expandable. When the turn ends, `foldTurn` (`apps/desktop/src/renderer/src/features/transcript/group-items.ts:128`)
wraps everything before the last reply in a new `worked` group, rendered by `WorkedGroup` as a `<details>` that starts
closed (`transcript-view.tsx:784`).

So a user reading a command's output or a diff mid-turn sees it vanish the moment the agent finishes:

1. The new "Worked for…" block is closed, hiding everything they had open.
2. Even when they reopen it, what they had expanded is closed again. The rows moved under a new parent element, so
   React unmounts and remounts them, and their open state lives only in the DOM (`<details>` in `ActivityGroup` and
   `ToolRow`) or in local `useState` (`AgentRow`'s `open`), all of which are lost.
3. The content collapsing shrinks the page under the reader, so their scroll position jumps.

## Goal

If the user has expanded anything in the running turn, the finished turn's "Worked for…" block opens with the same
things still expanded and the reader stays where they were. If they expanded nothing, it folds as today.

## Scope

| In                                                                         | Out                                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Activity groups, tool rows, subagent rows expanded during the running turn | Persisting expansion across app restarts or thread switches |
| The "Worked for…" block opening itself when they were                      | Changing how turns are grouped or labelled                  |
| Keeping the reader's scroll position across the fold                       | A setting to turn auto-collapse off entirely                |
| Subagent transcripts (they use the same `TranscriptView`)                  | Collapsing things the user didn't open                      |

## Approach

Lift "what is expanded" out of the DOM into one per-thread store in `TranscriptView`, keyed by ids that survive the
fold, so remounted rows read their state back.

- **Keys.** Tool rows and subagent rows key by their tool call id, which never changes. Activity groups can't use their
  own id: `activity-${firstItem.id}` changes when the fold drops previews from the body and two groups merge. So an
  activity group counts as open when any of its items' ids is in the store, and opening it adds all of them.
- **Store.** `ExpandedContext` holding a `Set<string>` in a ref plus a version counter, provided by `TranscriptView`
  and reset when `threadId` changes. Reading it through context in every row would re-render them all on each change
  (see the note on `CommitRequest`), so rows read it once for their initial state and write on toggle; only the
  `WorkedGroup` needs to know at render time.
- **Opening the fold.** `WorkedGroup` starts open when any item inside it (recursively, activity items and agent call
  ids) is in the store. That only sets its initial `open`; after that the user can close it as usual.
- **Scroll.** When the turn ends and the user isn't following the end, keep the first visible row's offset steady
  across the regroup (measure in `useLayoutEffect` before/after). With the block opening as it was, the height barely
  changes, so this mostly guards the cases in between.

## Failure contract

| Situation                                                   | Behaviour                                                      |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| Nothing expanded during the turn                            | Folds closed, exactly as today                                 |
| User expanded, then closed everything before the turn ended | Folds closed (closing removes ids from the store)              |
| Expanded row was a preview that leaves the fold             | Preview stays outside the block as today; no effect            |
| Two activity groups merge in the fold, one was open         | Merged group opens (any-item match)                            |
| User switches thread and back                               | Store reset; old turns show folded (restarts are out of scope) |
| Older turns loaded by scrolling up                          | Unaffected; they were never expanded in this session           |
| Store lookups fail or ids are missing                       | Falls back to today's closed fold; never throws                |

## Work items

1. **Expansion store.** Add `ExpandedContext` and a `useExpanded(ids)` hook (`[open, setOpen]`) in
   `features/transcript/`; provide it in `TranscriptView`, reset on `threadId`.
2. **ToolRow.** Initialise `<details open>` and `opened` from the store by `item.id`; `onToggle` writes back. Keep the
   lazy mount of heavy results.
3. **ActivityGroup.** Same, keyed by all its items' ids.
4. **AgentRow.** Replace local `open` with the store, keyed by the call id.
5. **WorkedGroup.** Start open when any descendant id is in the store. Make sure `sameGrouped`'s memo doesn't keep a
   stale closed render (the initial state is read on mount, which the fold already causes).
6. **Scroll anchoring.** Hold the reader's position across the end of a turn when they aren't following.
7. **Tests.** Unit test the "any descendant open" helper against `groupItems` output, including the merged-groups case.
   Add a component test: expand a tool row in a running turn, append `turn-end`, assert the worked block and the row
   are open.
8. **Verify by hand** in the app: open a command's output mid-turn, let the turn finish, check nothing moves; repeat
   with nothing opened to confirm it still folds.

## Open questions

- Should opening the fold also apply when the user only scrolled up to read (without expanding anything)? This plan
  says no: only explicit expansion counts.
- Should the block stay open on later visits to the thread in the same session? This plan keeps it until the thread is
  switched away from.
