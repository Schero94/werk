# Bots (feature flag `bots`)

## Sub-features

- Bots page: Hire box ("Describe a job…" → Set up), the list of bots.
- Bot settings: name, job, "How it acts" (policy, "Also works in" folders), "On its own" (routines), apps and their
  access, bot-only rules, Activity, Earlier runs (for bots moved from automations).
- A bot's conversation: one long thread, header chip "Settings", routines as quiet "Routine · …" lines.
- Automations page with Bots on: "Move it to Bots" / "Move all N to Bots"; "New bot" replaces "New automation".

## Driving it with loopctl

```sh
export N8N_LOOP_FLAGS=user   # honour the user's flag switches; otherwise dev turns every flag on
pnpm loopctl call updateSettings '[{"featureFlags":["bots"]}]' --task t
pnpm loopctl call saveBot '[null,{...BotInput}]' --task t      # quicker than the form
pnpm loopctl click button "/^Bots/" --task t
```

Handoffs: `scripts/bot-handoff.json` (Mira asks Scout, Scout answers, the answer comes back as a new message).

## Gotchas

- Bot rows in the sidebar open settings only on hover; open the conversation, then the header chip "Settings".
- With the flag off the host refuses every bot call ("Bots is off…") and the rail has no Bots button.
- With the flag on the host refuses new automations; seed automations before turning it on.
- `launch --fresh` can leave bots from an earlier run in bots.json.
