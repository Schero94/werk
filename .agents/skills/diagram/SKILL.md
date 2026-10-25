---
name: diagram
description: Draw how this codebase fits together (architecture, data flow, a request's path, dependency problems) as an interactive canvas instead of ASCII. Use when the user asks to draw, map, visualize or explain the structure of the harness or any part of it.
---

# Diagramming the codebase

1. Explore first. For anything spanning many files, give a subagent the questions: layers and their key modules
   (path, `wc -l`, one-line role), who calls whom with a short label, backwards or cyclic deps, and one concrete
   flow traced as file:function steps. Check what you rely on before drawing it.
2. Call `show_canvas` with HTML on the design kit (its reference is in the system prompt). Use `canvas.flowchart` for
   a process, `canvas.sequence` for calls over time, `canvas.chart` for numbers. For architecture: `.group` per layer,
   `.node` per module with an id, name, note and `.path`, `canvas.connect()` for calls (with `issue: true` for cycles
   and backwards deps), a `.steps` list with a `.player` for the traced flow, and `.finding` blocks for problems.
   For current vs proposed, put both side by side in a `.grid-2` with `.node.new` for what's added.
3. Use `show_preview` only when the page needs the project's real components (see the preview skill).
4. Reply briefly: what the canvas shows and the two or three things worth acting on. Don't restate its contents.
