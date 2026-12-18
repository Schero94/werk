# n8n Loop

An open-source agent workspace for engineering work.

Download for Mac · Research preview from n8n Labs

<!-- placeholder: GIF or screenshot -->

> **Research preview.** Loop is an early release from n8n Labs. Expect rough edges, and tell us what breaks.

## What it is

n8n Loop is a Mac app where you run coding agents side by side, review every change they make, and hand recurring work to bots. It started as one engineer's tool at n8n and spread on its own. Today 60+ people here use it every day, across engineering, design, product and support.

## Why n8n Loop?

Honest answer is, we don't know yet. We are still experimenting with it and finding our way along the way. One thing we know is that this Loop is clicking for a lot of people within n8n and we built it because we didn't think existing ADEs were solving what we needed. We wanted an experience that helped us make decisions faster, reduce our cognitive load when we're working, package our work better and have more visual ways of building products.

As we collaboratively built Loop in n8n, it is clear that we want to build an enjoyable ADE experience that encapsulates where we think product development is going - a collaborative surface where you and your team mates work together along with all of your agents and bots. We want software factories to be an extension of our teams, built by us, trusted by us and based on our workflows. Step one of that journey is building n8n Loop and thats where we are.

Building a product is easy today with AI, building a good one is still hard.

## Features

- **The agent is yours.** Loop runs its own agent loop, built on the Vercel AI SDK and tuned per model family, from prompt caching to how each model reads your files. It's open source, so you can read and change it.
- **Agents side by side.** Each task runs in its own git worktree, so agents don't step on each other.
- **Review every change.** Read the diff as a guide, or ask an agent to check it before you commit.
- **Bots that keep working.** Give a bot a job and a trigger. It picks up issues and opens the PR.
- **Script mode and subagents.** The agent can batch work into one small script instead of dozens of tool calls, and hand parts of a task to subagents.
- **Memory for long tasks.** Long conversations are observed and compressed so work keeps going, and each project keeps its own long-term memory.
- **You decide what runs.** Approval policies from read-only to fully automatic. Commands run in a macOS sandbox that limits writes to your workspace.
- **Any model, your keys.** Anthropic, OpenAI, Google (including Vertex) or any OpenAI-compatible endpoint, such as a model running on your Mac.
- **Know what it costs.** See the cost of every message.
- **Brings in your setup.** Your projects, skills and MCP servers work out of the box.

## Install

Lorem ipsum dolor sit amet, consectetur adipiscing elit.

    # Lorem ipsum: install command

## Getting started

1. Lorem ipsum: open Loop and add your model keys.
2. Lorem ipsum: open a project.
3. Lorem ipsum: describe your first task.

## Good to know

- **macOS only** for now.
- **Bring your own model keys.** Loop doesn't include model access.
- **No hosted or team version** yet.
- **Usage data.** Loop collects usage data to help us improve it. Lorem ipsum (how to turn it off). <!-- wording to be cleared by Legal -->

## Feedback and contributing

Try it over the holidays and tell us what you think. Open an issue for bugs, ideas and anything that gets in your way.

Lorem ipsum (contributing guide, CONTRIBUTING.md to come).

## License

Apache 2.0. Built by n8n Labs.
