---
name: preview
description: Build a static, offline preview of desktop renderer components (real components, Tailwind theme, Monaco) with a mocked window.rokura, for show_preview.
---

# Previewing desktop UI

1. Make a folder `.rokura/previews/<thread>/<name>/` and copy `vite.config.mts` from this skill into it.
2. Add `src/index.html` (a `#root` div, `html, body, #root { height: 100% }`, and `<script type="module" src="./main.tsx">`).
3. Add `src/main.tsx`:
   - Set `window.rokura` to a mock with just the calls the components make (see `src/shared/ipc.ts` for names and
     result types). Return promises, with a short `setTimeout` so loading states show.
   - `import "@/styles/index.css"`, call `applyTheme()` from `@/lib/theme`, and render the real components inside
     `<TooltipProvider>`. Wrap in `<div data-sidebar="open" className="group/app flex h-full flex-col">` when using
     the rail or sidebar.
   - Realistic data: a small tsx script can call main-process modules (e.g. `apps/desktop/src/main/github.ts`) and
     write a `fixture.json` next to the config; run it with `pnpm exec tsx <script>` from `apps/desktop`.
4. Build from `apps/desktop`: `pnpm exec vite build --config ../../.rokura/previews/<thread>/<name>/vite.config.mts`.
5. `show_preview` with `dir` set to `.rokura/previews/<thread>/<name>/out`.

Whole app: to preview the real `<App />` (window bar, rail, sidebar, transcript), mock `window.rokura` as a `Proxy`:
known calls return fixtures, `on*` calls store the listener and return an unsubscribe, anything else rejects. Push
`onSessionChanged`/`onWorkspaceChanged` from `openThread`/`newThread` so sidebar clicks navigate. See
`.rokura/previews/71f025d9-62b1-44c2-96cf-57bf45e8de31/structure/src/main.tsx`. For variants, give each page its own
html with a `data-variant` attribute and list them in `build.rollupOptions.input`.

Notes: the preview has no network, so remote images (avatars) fall back to initials. Bare imports in the preview's
own files resolve from the renderer's dependencies through the config's `resolve-from-desktop` plugin.
