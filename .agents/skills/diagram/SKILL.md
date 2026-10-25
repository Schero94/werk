---
name: diagram
description: Draw how this codebase fits together (architecture, data flow, a request's path, dependency problems) as an interactive diagram instead of ASCII. Use when the user asks to draw, map, visualize or explain the structure of the harness or any part of it.
---

# Diagramming the codebase

1. Explore first. For anything spanning many files, give a subagent the questions: layers and their key modules
   (path, `wc -l`, one-line role), who calls whom with a short label, backwards or cyclic deps, and one concrete
   flow traced as file:function steps. Check what you rely on before drawing it.
2. Default: call `show_diagram` with that data. It renders in the app's theme with a Map (click a node for its
   connections, toggle problem edges), a Flow you can play through, Findings and an Inventory. Groups go top to
   bottom, UI first; keep 4–12 nodes per group, each with a note and path; mark cycles with `issue: true`.
3. Only when the data can't express it (current vs proposed side by side, a chart of real numbers, a custom
   walkthrough), build a page instead:
   - Copy `template/` (index.html, main.tsx, data.ts) into `.rokura/previews/<thread>/<name>/src/` and the preview
     skill's `vite.config.mts` next to `src/`. `data.ts` holds layers, modules, edges, issues, trace and IPC
     inventories; replace them, then change `main.tsx` only where the view needs to.
   - Build and check it as the preview skill says, then `show_preview`. For current vs proposed, build one html per
     version and pass both as pages.
4. Reply briefly: what the diagram shows and the two or three things worth acting on. Don't restate its contents.
