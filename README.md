<img src="apps/desktop/resources/icon.png" alt="n8n Loop logo" width="96">

# n8n Loop

An open-source agent workspace for engineering work.

**[Download for Mac](https://github.com/n8n-io/loop-releases/releases/latest/download/Loop-mac.dmg)**

<sub>Apple Silicon · macOS 12 or later · Research preview from n8n Labs</sub>

![n8n Loop running agents side by side, with worktrees in the sidebar and design options in the thread](docs/assets/screenshot.jpg)

> **Research preview.** Loop is an early release from n8n Labs. Expect rough edges, and tell us what breaks.

## What it is

n8n Loop is a Mac app where you run coding agents side by side, review every change they make, and hand recurring work to bots. It started as one engineer's tool at n8n and spread on its own. Today 60+ people here use it every day, across engineering, design, product and support.

## Why n8n Loop?

Honest answer is, we don't know yet. We are still experimenting with it and finding our way along the way. One thing we know is that this Loop is clicking for a lot of people within n8n and we built it because we didn't think existing ADEs were solving what we needed. We wanted an experience that helped us make decisions faster, reduce our cognitive load, package our work better and have more visual and collaborative ways of building products.

We want to build an enjoyable ADE experience that encapsulates where we think product development is going - a collaborative surface where you and your team mates work together along with all of your agents and bots. We want software factories to be an extension of our teams, built by us, evolve with our needs, trusted by us and based on our workflows. Step one of that journey is building n8n Loop and thats where we are.

Building a product is easy today with AI, building a good one is still hard.

## Features

- **SoTA harness.** Higher pass rate, lower costs and faster than Claude Code, Codex and Antigravity on Terminal Bench 4.1.
- **Any model, any provider. **Anthropic _(plan or API)_, OpenAI (plan or API), Gemini, a local model or 1000s of providers or models from our catalog.
- **Visual way of building.** Agents render interactive diagrams, architecture maps, and clickable prototypes from your real components right in the thread, so you make product decisions by looking at the work, not reading walls of text.
- **Work with the context.** Drop comments straight into prototype, diagram, files and the agent updates it in place.

- **Code review guide.** Package and review changes as a structured walkthrough instead of raw git hunks, or have an agent check a branch before you commit.
- **Worktree management.** Worktrees are first class citizen in Loop, you can create threads and subthreads under each and keep work organized.
- **Autonomous bots.** Bots can run on triggers or routines, communicate with other bots or communicate with your threads.
- **Impeccable memory.** Near SOTA in memory benchmarks. Long threads are observed and compressed so agents don't lose the plot, while long-term memory keeps your preferences, project conventions, and searchable past threads across sessions.
- **Connected to your stack.** Plug in MCP servers (Linear, Slack, Notion, Google Workspace, and more), and turn repeatable multi-step workflows into reusable skills.

## Install

1. Download the [latest Mac installer](https://github.com/n8n-io/loop-releases/releases/latest/download/Loop-mac.dmg).
2. Open it and drag **n8n Loop** into Applications.
3. Open it from Applications. Loop keeps itself up to date from then on.

## Getting started

1. Open Loop and follow the short setup:
2. Pick a style
3. Connect a model provider
4. Connect apps like Linear or Slack
5. Import from existing ADEs
6. You're good to Loop away!

## Good to know

- **macOS only** for now.
- **Bring your own provider (chatgpt and claude subscriptions are available)**
- **No hosted or team version** yet.
- **Usage data.** Loop collects usage data to help us improve it. It never includes personal data, prompts, code, file paths or secrets. Turn it off in **Settings → Editor → Privacy**.

## Feedback and contributing

Try it and tell us what you think. Open an issue for bugs, ideas and anything that gets in your way.

## License

Apache 2.0.

Built by n8n Labs.
