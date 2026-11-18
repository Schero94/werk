# Worktrees

## Sub-features

- Branch row under a project ("main") with a switch-or-create field.
- "New worktree…" dialog: find a branch or name a new one, create from the current branch.
- The new worktree shows as its own row in the sidebar with its threads ("No threads yet").

## How to get to it (user POV)

Click the branch row ("main") under the project; a "Switch or create branch" field appears with "New worktree…".
The dialog asks "Find a branch, or name a new one…"; typing a new name offers "Create <name> from main"; Enter
creates it.

## Driving it with loopctl

```sh
pnpm loopctl click button main --task t
pnpm loopctl click button "New worktree…" --task t
pnpm loopctl snapshot --root dialog --task t
pnpm loopctl insert feature-x --task t
pnpm loopctl wait-for button "Create feature-x from main" --task t
pnpm loopctl press Enter --task t
pnpm loopctl wait-for button feature-x --task t
git -C "$TMPDIR"/loop-verify/*/repos/demo worktree list
```

End state: sidebar `button "feature-x"` with `button "Fold feature-x" (expanded)` and "No threads yet";
`git worktree list` shows the new worktree on branch `feature-x`, under the test instance's `data/worktrees/`.

## Gotchas

- The dialog's textbox is focused when it opens; `insert` types into it without a lookup.
- With a fresh repo the dialog says "No branches yet" until you type.
- Worktrees land in the instance's data folder, so `cleanup` removes them with the rest.
- Moving an existing thread into a worktree is not mapped yet (it's an agent tool, `loop_worktree`, approved on a
  card).
