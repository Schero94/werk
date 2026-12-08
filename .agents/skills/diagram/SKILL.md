---
name: diagram
description: Draw how this codebase fits together (architecture, data flow, a request's path, dependency problems) as an interactive canvas instead of ASCII. Use when the user asks to draw, map, visualize or explain the structure of the harness or any part of it.
---

# Diagramming the codebase

1. Explore first. For anything spanning many files, give a subagent the questions: layers and their key modules
   (path, `wc -l`, one-line role), who calls whom with a short label, backwards or cyclic deps, and one concrete
   flow traced as file:function steps. Check what you rely on before drawing it.
2. Load the built-in canvas skill, then call `show_page` (via `call_tool` in the `display` namespace) with `html`; the page appears inside your reply. Use
   `canvas.diagram` for structure or a process, `canvas.sequence` for calls over time, `canvas.chart` for numbers.
   For architecture: one `groups` entry per layer, a node per module with its name, a short `note` and its `path`,
   edges for calls (with `issue: true` for cycles and backwards deps), and `steps` for the traced flow. For current
   vs proposed, use `canvas.compare` with kind `"new"` for what's added.
3. Use `show_page` with `dir` only when the page needs the project's real components (see the preview skill).
4. Put the explanation and the two or three things worth acting on in your reply, around the picture, not on it.
