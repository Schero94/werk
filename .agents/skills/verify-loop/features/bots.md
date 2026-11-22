# Bots

Bots replaced Automations: there is no Automations page, flag or IPC any more.

## Sub-features

- Bots page: Hire box ("Describe a job…" → Set up), the list of bots.
- Bot settings: name, job, "How it acts" (policy, "Also works in" folders), "On its own" (routines), apps and their
  access, bot-only rules, Activity, Earlier runs (for bots moved from automations).
- A bot's conversation: one long thread, header chip "Settings", routines as quiet "Routine · …" lines.
- Migration: at launch, an old `data/automations.json` becomes bots (one per automation, routine on the same
  schedule, folders from its project) and is renamed `automations.moved-<ms>.json`.

## Driving it with loopctl

```sh
pnpm loopctl call saveBot '[null,{...BotInput}]' --task t      # quicker than the form
pnpm loopctl click button "/^Bots/" --task t
```

Handoffs: `scripts/bot-handoff.json` (Mira asks Scout, Scout answers, the answer comes back as a new message).

Migration: `cleanup --keep-data`, write `data/automations.json` (`{automations:[{id,name,prompt,projectId,policy,
mcpServers:null,schedule,enabled,attachments:[]}],runs:[]}` with a seeded project's id), `launch`, then read
`data/bots.json`. Relaunching must not add bots again.

## Gotchas

- Bot rows in the sidebar open settings only on hover; open the conversation, then the header chip "Settings".
- `launch --fresh` can leave bots from an earlier run in bots.json.
