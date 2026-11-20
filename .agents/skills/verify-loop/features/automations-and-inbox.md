# Automations and Inbox

## Sub-features

- Automations page: New, project filter ("All projects"), the list.
- New automation form: name, instructions, model, approval policy, network, schedule (Weekdays, Hours, Minutes),
  project, two switches, Create automation.
- Automation page: "On schedule" switch, Run now, More, Edit, Instructions and settings, Runs list.
- Inbox: unread count on the sidebar button, rows grouped by day, reading pane with Open thread and Archive, Mark all
  as read.

## How to get to it (user POV)

Sidebar "Automations" → "New" → fill in name and what the agent should do → "Create automation". On its page,
"Run now" starts a run; the result shows under Runs and in the Inbox.

## Driving it with loopctl

```sh
pnpm loopctl click button Automations --task t
pnpm loopctl click button New --task t
pnpm loopctl insert "Proof brief" --task t        # the name field is focused when the form opens
pnpm loopctl type textbox "What the agent should do" "Say hello" --task t
pnpm loopctl click button "Create automation" --task t
pnpm loopctl model .agents/skills/verify-loop/scripts/automation-passed.json --task t
pnpm loopctl click button "Run now" --task t
pnpm loopctl wait-settle --timeout 30000 --task t
pnpm loopctl snapshot --root main --task t
pnpm loopctl click button "/^Inbox/" --task t
pnpm loopctl snapshot --root main --task t
```

End state on the automation page: heading "Proof brief", "Every weekday at 8:00 AM · next …", and a run row
"Today, HH:MM · Run now passed: hello from the automation. 0s". Inbox: sidebar button "Inbox 1", heading
"Inbox", a row "Proof brief HH:MM Done passed: hello from the automation." and buttons "Open thread", "Archive".

## Gotchas

- "Create automation" stays disabled until name and instructions are filled.
- The form's two switches have no name; use refs.
- Load the model script before "Run now": the run starts at once.
- The Inbox shows `Done` for a finished run whatever its message says; the verdict lives in the summary text.
- Scheduled runs aren't waited for; use "Run now".
- The sidebar's Recent shows one row per automation (its latest run, button named after the automation); archiving
  that run brings the previous one back. All runs stay in the Inbox and the Runs list.
