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

## Moving a thread into a worktree (agent tool `loop_worktree`)

Script: `.n8n-loop/verify/worktree-move.json` (write_file, then create `riqwan/move-test`; then "go back" switches to
main) and `.n8n-loop/verify/worktree-stay.json` (create, user picks Stay here).

```sh
pnpm loopctl model .n8n-loop/verify/worktree-move.json --task t
pnpm loopctl send "make a note and move it" --task t
pnpm loopctl wait-for button "/^Move and bring my/" --task t
pnpm loopctl click button "Move and bring my 1 uncommitted file" --task t   # or press Enter for plain Move
pnpm loopctl wait-settle --task t
git -C "$TMPDIR"/loop-verify/*/repos/demo worktree list
```

End state: a "Moved this thread" card (target, "1 uncommitted file came along" or "Your … stayed behind", branch
line); only the newest move card has the "You can move back from the workspace bar" footer; the file is untracked
in the new worktree under `data/worktrees/`, not in the repo. "Stay here" leaves a "Stayed in your main checkout"
note, folded into "Worked for Ns" once the turn ends, and the model gets "The user rejected this action."

- The pending card has focus, so `press Enter` picks the row under the cursor (the first, "Move").
