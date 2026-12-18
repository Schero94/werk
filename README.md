<p align="center">
  <img src="apps/desktop/resources/icon.svg" alt="n8n Loop" width="72" height="72" />
</p>

<h1 align="center">n8n Loop</h1>

<p align="center">
  <strong>An open-source desktop and CLI agent workspace for code, connected tools, and autonomous bots.</strong>
</p>

<p align="center">
  <a href="https://github.com/n8n-io/loop/releases"><img src="https://img.shields.io/github/v/release/n8n-io/loop?label=download&color=EA4B71" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon)-black" alt="macOS Apple Silicon" />
  <a href="#license"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0 License" /></a>
</p>

---

> **Soft launch preview:** n8n Loop is an open-source project from **n8n Labs** that we're sharing early to gather real-world feedback. Expect rough edges, fast iteration, and breaking changes—[issues](https://github.com/n8n-io/loop/issues) and pull requests are very welcome.

## Why n8n Loop

Most coding agents lock you into one provider, hide what they send to the model, and stop at editing files in a terminal.

**n8n Loop** is an agent workspace you own end to end. The harness runs locally on your machine with whichever model you choose, connects to the tools your team already uses, and shows every tool call, token, cache hit, and dollar it spends.

## Features

- **Your harness, your machine** — Runs locally inside a macOS seatbelt sandbox with four approval policies (`read-only`, `ask`, `auto`, `yolo`). Supports subagents, skills (`AGENTS.md`, learned skills, and Git skill sources), and long-term memory.
- **Bring any model** — Works with Anthropic, OpenAI, Google (Gemini and Vertex AI), OpenRouter, Ollama, and any OpenAI-compatible endpoint. Pick different models per thread, subagent, or background task, with per-model reasoning effort and keychain-encrypted API keys.
- **Built for real engineering workflows** — Isolated Git worktrees per thread, integrated terminals (with theme import from Ghostty, iTerm2, kitty, WezTerm, VS Code, Cursor, Zed, and more), guided code reviews with inline comments, a merge conflict editor, GitHub PR integration, Linear issue linking, and live interactive previews with pinned comments.
- **Connected tools & browser** — Built-in MCP server catalog with OAuth sign-in, plus an embedded browser with persistent sessions.
- **Autonomous bots** — Always-on assistants with their own jobs, scheduled routines, event triggers, and cross-bot handoffs.
- **Full observability** — Live cost and token tracking per message, thread, and day, plus a context inspector showing the exact system prompt, tools, and messages sent to the model.
- **Desktop + CLI** — Use the desktop app or run the same host, threads, settings, and MCP connections from your terminal with the `loop` CLI (including headless/CI one-shot runs).

## What people at n8n are saying

We've been using Loop internally across engineering, product, and leadership before opening it up:

> "I used n8n Loop to finally move all my meeting notes into a database and change the structure. It really did an amazing job. Something I wanted to do for a long time."
> — **Jan Oberhauser**, CEO & Founder

> "I run a guided code review in place with the agent that built it and leave comments directly for it to address. It's very nice!"
> — **Michael Drury**, Senior AI Software Engineer

> "Loop is awesome. It's succinct and makes you feel very efficient. I like that it suggests at most one or two next things, and is right."
> — **Sindhuja Jeyabal**, Senior Product Manager

> "I love it and use it all the time! It's what's shipping the AI gym's new services."
> — **Craig Swift**, Staff Engineer

> "Nice work on Loop, it's awesome! I'll switch to it being my main driver now."
> — **Luka Živković**, AI Software Engineer

> "First of all: sick app."
> — **Mike Repeć**, Senior Core Platform Engineer

> "I like it."
> — **Jaakko Husso**, Senior Software Engineer

## Install

### Desktop App (macOS — Apple Silicon only)

> **Platform support:** n8n Loop currently only supports **macOS on Apple Silicon (M1 or later, macOS 12+)**. Intel Macs, Windows, and Linux are not supported yet.

Download the latest signed and notarized DMG from [GitHub Releases](https://github.com/n8n-io/loop/releases).

### CLI (`loop`)

You can run the `loop` CLI directly against the same local host, threads, and settings as the desktop app:

```sh
# Start an interactive session in the current directory
loop

# Run a single prompt and exit
loop -p "Summarize the recent changes in this repo"

# List or resume threads
loop threads
loop resume <thread-id>

# Manage MCP servers and settings
loop mcp
loop settings
```

## Running from Source

### Prerequisites

- **macOS 12+** on **Apple Silicon** (M1 or later)
- **Node.js** >= 20
- **pnpm** 12 (`corepack enable` will pick up the pinned `pnpm@12.4.2`)

### Setup & Development

```sh
git clone https://github.com/n8n-io/loop.git
cd loop
pnpm install
pnpm desktop
```

### Useful Commands

| Command              | Description                                                       |
| -------------------- | ----------------------------------------------------------------- |
| `pnpm desktop`       | Start the Electron desktop app in development mode                |
| `pnpm desktop:build` | Build the desktop app and its workspace dependencies              |
| `pnpm cli:package`   | Build and package the `loop` CLI                                  |
| `pnpm check`         | Run lint, formatting, knip, boundary checks, typecheck, and tests |
| `pnpm format`        | Auto-format and auto-fix lint issues                              |

## Repository Structure

```text
apps/
  desktop/      Electron desktop application (React, Vite, Tailwind, Monaco, xterm)
  cli/          `loop` command-line interface (interactive, one-shot, and CI modes)
  server/       Self-hostable / cloud host server
  web/          Web client / landing assets
packages/
  core/         Agent harness, model adapters, tool execution, skills, and memory
  host/         Local/remote host runtime, threads, worktrees, bots, triggers, and stores
  mcp/          MCP server catalog, OAuth, and client lifecycle management
  protocol/     Shared IPC and API schemas
  sandbox/      OS-level sandboxing (macOS Seatbelt) and command execution
  config/       Shared TypeScript and build configuration
  telemetry/    Optional, opt-out product analytics and error reporting
```

## Privacy & Telemetry

- Your code, prompts, thread transcripts, and API keys stay on your machine (keys are encrypted using your OS keychain or read from environment variables).
- Anonymous usage and error telemetry is enabled by default in production builds to help us improve Loop during the soft launch. You can opt out at any time in **Settings** or by setting `TELEMETRY_DISABLED=1`.

## Feedback & Contributing

We're launching Loop early specifically to learn from how you use it.

- **Found a bug or rough edge?** [Open an issue](https://github.com/n8n-io/loop/issues/new).
- **Have an idea or workflow you want Loop to support?** Start a discussion or open a feature request.
- **Want to contribute code?** Fork the repo, make your changes, run `pnpm check`, and open a pull request.

## License

n8n Loop is licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
