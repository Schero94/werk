# Architecture & Operations Runbook (Large Fixture)

This document is a large multi-section fixture created for testing Source Control file opening, diff rendering, word-wrap stability, and tab switching without layout jitter.

## 1. System Overview

The platform is composed of a desktop client, a local host bridge, a sandboxed tool runner, and an optional cloud relay for remote workspaces. Each component communicates over typed JSON-RPC messages defined in the shared protocol package.

### 1.1 Core Design Principles

1. **Predictable rendering**: Avoid mounting unmeasured editors or flashing unfolded content before diff folding completes.
2. **Zero hidden-tab corruption**: Inactive tabs hidden with `display: none` must never trigger zero-width word-wrap reflows that inflate container height.
3. **Incremental warm-up**: Preload heavy editor bundles on pointer hover so the first click feels instantaneous.
4. **Deterministic state transitions**: Keep file diff payloads referentially stable when refreshed with identical content so mounted viewers do not unnecessarily tear down or re-layout.

### 1.2 Request Lifecycle

When a user clicks a modified or untracked file in the Source Control panel:

- The panel invokes `openFileTab(path, { diff: stage, base })` and sets that tab active.
- `FileView` checks whether a diff payload is already cached or triggers `getFileDiff` over the desktop IPC bridge.
- While the IPC response is in flight, the surface container stays mounted with its background color so there is no white flash or abrupt collapse.
- Once the diff arrives, `DiffViewer` mounts Monaco with `visibility: hidden`, computes the diff in the web worker, folds unchanged regions, fits the container height to the folded content, calls `layout()`, and reveals the host on the next animation frame.

## 2. Deployment Checklist

### 2.1 Pre-Release Verification

- [ ] Run `pnpm --filter @n8n-loop/desktop exec tsc --noEmit -p tsconfig.web.json`
- [ ] Run `pnpm --filter @n8n-loop/desktop exec tsc --noEmit -p tsconfig.node.json`
- [ ] Run `pnpm --filter @n8n-loop/desktop test`
- [ ] Run `pnpm exec oxlint` on all modified files
- [ ] Verify cold open, warm open, and repeat tab switching in the live Electron app
- [ ] Confirm screenshots match expected folded diff state and scroll position

### 2.2 Rollback Procedure

If a regression appears after shipping:

1. Identify the last known good release tag in GitHub Releases.
2. Check whether the issue is confined to renderer assets or includes main-process IPC changes.
3. Revert the offending commit on `main` and cut a patch release rather than force-pushing.
4. Verify auto-update manifests point to the patched build artifact before announcing recovery.

## 3. Troubleshooting Matrix

| Symptom                                             | Likely Cause                                                           | Diagnostic Signal                              | Resolution                                                         |
| --------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| Height jumps to 16,000px+ when switching tabs       | `automaticLayout: true` on a `display: none` tab with `wordWrap: 'on'` | `host.style.height` spikes while tab is hidden | Replace with `ResizeObserver` that ignores `clientWidth === 0`     |
| Unfolded file flashes from line 1 before collapsing | Monaco paints before `onDidUpdateDiff` finishes folding                | First visible frame shows `h=400` and line 1   | Keep host hidden until `onDidUpdateDiff` folds, fits, and lays out |
| ~400ms blank delay on first diff open               | Lazy Monaco chunk not loaded until click                               | Network/chunk load starts at `t=0` click       | Preload `./diff-viewer` on row `onPointerEnter`                    |
| Flicker during background git refresh               | `setDiff` replaces state with structurally identical object            | Unnecessary effect re-run in `DiffViewer`      | Preserve previous diff object when fields are unchanged            |

## 4. Service Level Objectives

### 4.1 Interactive Latency Targets

- **Tab switch (already open)**: < 35ms to final settled frame, 0 intermediate height changes.
- **Warm diff open (chunk loaded)**: < 120ms to first visible painted frame, already folded.
- **Cold diff open (with hover preload)**: < 150ms from click to folded diff.
- **Cold diff open (without hover)**: < 500ms, with no unfolded intermediate flash.

### 4.2 Reliability & Observability

All renderer performance measurements should capture both DOM height and visible `.view-line` count across animation frames so layout shifts are caught objectively rather than relying on visual guesswork alone.

## 5. Long-Form Notes & Wrap Stress Section

This paragraph intentionally contains long prose lines to exercise Monaco's word-wrapping behavior across narrow and wide viewports, ensuring that switching between Source Control tabs, resizing the sidebars, and collapsing or expanding unchanged diff regions never causes horizontal overflow, vertical height explosions, or visual jitter when returning to an already-mounted tab.

Another long paragraph follows with technical details about how ResizeObserver interacts with CSS `display: none` containers in Chromium: when an element transitions to `display: none`, its content box reports `0x0`, and if a layout callback blindly forwards `{ width: 0, height }` to Monaco, the editor re-wraps every single line into 1-character columns, dramatically inflating `getContentHeight()` and writing a huge inline pixel height onto the host element.

When the user switches back to that tab, the browser first paints the element using that stale inline height before the next layout pass can measure the restored container width and shrink it back down. Guarding both `fit()` and the `ResizeObserver` callback on `clientWidth > 0` eliminates the entire class of hidden-tab height explosions in a few lines of code.

## 6. Appendix: Sample Environment Variables

```bash
# Development server & Electron flags
ELECTRON_RENDERER_URL=http://localhost:5174
NODE_ENV=development
LOOP_LOG_LEVEL=info
LOOP_REMOTE_DEBUGGING_PORT=9222

# Sandbox configuration
LOOP_SANDBOX_MODE=seatbelt
LOOP_WORKSPACE_ROOT=/Users/riqwan/Projects/rokura
```

## 7. Appendix: Incident Postmortem Template

### Summary

Briefly describe what happened, who was affected, and how long the impact lasted.

### Timeline (UTC)

- **00:00** — First alert triggered or user report received.
- **00:05** — Investigation began; reproduction confirmed locally.
- **00:20** — Root cause isolated and verified with frame-by-frame measurements.
- **00:45** — Fix implemented, tested, and verified in live Electron build.

### Root Cause

Explain the underlying mechanism clearly so future engineers can prevent similar failures in related components.

### Action Items

1. Add regression checks for hidden-tab layout stability.
2. Document Monaco sizing invariants in the component header.
3. Audit other lazy-loaded Monaco viewers (`FileEditor`, `CompareEditor`) for the same pattern.
