<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-icon-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-icon-light.svg">
    <img src="docs/assets/readme-icon-light.svg" alt="n8n Werk logo" width="76">
  </picture>
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-title-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-title-light.svg">
    <img src="docs/assets/readme-title-light.svg" alt="n8n Werk" height="40">
  </picture>

  <p>An open-source agent workspace for engineering work.</p>

  <p>
    <a href="https://github.com/n8n-io/werk-releases/releases/latest/download/n8n-Werk-mac.dmg">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-download-dark.svg">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-download-light.svg">
        <img src="docs/assets/readme-download-light.svg" alt="Download for Mac" height="40">
      </picture>
    </a>
  </p>

  <p>
    <sub>Apple Silicon · macOS 12 or later · Apache 2.0 · Research preview from n8n Labs</sub>
  </p>
</div>

<img width="1428" height="872" alt="hero-n8n-werk" src="https://github.com/user-attachments/assets/3e42fd6f-0200-4c3c-b637-ac8b9db866f8" />

> **Research preview.** n8n Werk is an early release from n8n Labs. Expect rough edges, and tell us what breaks.

## What is it?

n8n Werk is an ADE with its own harness where you run agents, hand recurring work to bots and work in a visual way. It started as one engineer's tool at n8n and spread on its own. Today 60+ people here use it every day, across engineering, design, product and support.

It does better than Claude Code, Codex and Antigravity on pass rate, more cost efficient and faster. It also puts it at top position in Harness bench by Hugging face on performance for open weight models (GLM-5.3-Flash , DeepSeek-V4.1-Flash, and Inkling-2-Mini).

## Why n8n Werk?

Honest answer is, we don't know yet. We are still experimenting with it and finding our way along the way. One thing we know is that n8n Werk is clicking for a lot of people within n8n and we built it because we didn't think existing ADEs were solving what we needed. We wanted an experience that helped us make decisions faster, reduce our cognitive load, package our work better and have more visual and collaborative ways of building products.

We want to build an enjoyable ADE experience with SOTA harness that encapsulates where we think product development is going - a collaborative surface where you and your team mates work together along with all of your agents and bots. We want software factories to be an extension of our teams, built by us, evolve with our needs, trusted by us and based on our workflows.

Step one of that journey is building n8n Werk and thats where we are.

https://github.com/user-attachments/assets/96ee6a5f-9452-49bc-a547-3a72ee81942b

## Features

- **SoTA harness.** Higher pass rate, lower costs and faster than Claude Code, Codex and Antigravity on Terminal Bench 4.1. Best performing harness on Hugging face harness bench. 
- **Any model, any provider.** Anthropic (plan or API), OpenAI (plan or API), Gemini, local models or 1000s of providers or models from our catalog.
- **Visual way of building.** Agents render interactive diagrams, architecture maps, and clickable prototypes from your real components right in the thread, so you make product decisions by looking at the work, not reading walls of text.
- **Work with the context.** Drop comments straight into prototype, diagram, files and the agent updates it in place.
- **Code review guide.** Package and review changes as a structured walkthrough instead of raw git hunks, or have an agent check a branch before you commit.
- **Worktree management.** Worktrees are first class citizen in n8n Werk, you can create threads and subthreads under each and keep work organized.
- **Autonomous bots.** Bots can run on triggers or routines, communicate with other bots or communicate with your threads.
- **Impeccable memory.** Near SOTA in memory benchmarks. Long threads are observed and compressed so agents don't lose the plot, while long-term memory keeps your preferences, project conventions, and searchable past threads across sessions.
- **Connected to your stack.** Plug in MCP servers (Linear, Slack, Notion, Google Workspace, and more), and turn repeatable multi-step workflows into reusable skills.
- **First class Tasks.** Integrate your Linear, Notion or Todoist tasks and work on them in threads, build automations.

## Install

### macOS (Apple Silicon)

1. Download the [latest Mac installer](https://github.com/n8n-io/werk-releases/releases/latest/download/n8n-Werk-mac.dmg).
2. Open it and drag **n8n Werk** into Applications.
3. Open it from Applications. n8n Werk keeps itself up to date from then on.

## Getting started

Its very easy to get started with n8n Werk:

1. [Install n8n Werk](#install) for macOS
2. Connect a model provider
3. Import from existing ADEs
4. You're good to go!

## Good to know

- **Bring your own provider** _(chatgpt and claude subscriptions are available)_
- **No hosted or team version** yet.
- **Usage data.** n8n Werk collects usage data to help us improve it. It never includes personal data, prompts, code, file paths or secrets. Turn it off in **Settings → Editor → Privacy**.

## Reviews

<img width="2320" height="3358" alt="n8n-werk-reviews" src="https://github.com/user-attachments/assets/d184acce-c68b-4ba6-8e03-a89bdfb1e2f8" />


## Feedback and contributing

Try it and tell us what you think. Open an issue for bugs, ideas and anything that gets in your way.

## License

Apache 2.0.

Built by n8n Labs.
