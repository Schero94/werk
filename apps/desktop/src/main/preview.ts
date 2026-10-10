import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { type ExtraTools, fail, ok, toolFromDef } from "@rokura/core";
import { protocol } from "electron";
import { build, type Message, type Plugin } from "esbuild";
import { z } from "zod";
import { PREVIEW_SCHEME, previewId, RENDER_COMPONENT } from "../shared/preview";

/** What a preview renders: inline code, or a component from the repo. */
export interface PreviewSource {
  code?: string;
  /** Absolute path of the module to import the component from. */
  entry?: string;
  exportName: string;
  props: Record<string, unknown>;
  /** Where the inline module sits, so its relative imports and packages resolve from there. */
  resolveDir: string;
}

const NS = "rokura-preview";
const ASSETS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".woff", ".woff2", ".ttf", ".otf"];

/**
 * React from the app's own install, for code in a folder that has none. Packages the folder has are found first, so a
 * repo's components and the preview share one copy of React.
 */
function fallbackNodePaths(): string[] {
  const require = createRequire(__filename);
  const dirs = new Set<string>();
  for (const pkg of ["react", "react-dom"]) {
    try {
      dirs.add(dirname(dirname(require.resolve(`${pkg}/package.json`))));
    } catch {
      // Not installed alongside the app: the folder's own React is the only option.
    }
  }
  return [...dirs];
}

/** The module that mounts the component, with an error boundary so a crash shows instead of a blank frame. */
function mountModule(source: PreviewSource): string {
  const target = source.code !== undefined ? `${NS}:inline` : source.entry!;
  return `import * as React from "react";
import { createRoot } from "react-dom/client";
import * as mod from ${JSON.stringify(target)};

const name = ${JSON.stringify(source.exportName)};
const Component = mod[name];
if (typeof Component !== "function" && !(Component && typeof Component === "object")) {
  throw new Error(name === "default" ? "The module has no default export to render." : 'The module has no export named "' + name + '".');
}

class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { window.__rokuraReport?.(error); }
  render() {
    if (!this.state.error) return this.props.children;
    const e = this.state.error;
    return React.createElement("pre", { style: { color: "#b42318", whiteSpace: "pre-wrap", font: "12px ui-monospace, monospace", margin: 0 } }, String(e?.stack ?? e));
  }
}

createRoot(document.getElementById("root")).render(
  React.createElement(Boundary, null, React.createElement(Component, ${JSON.stringify(source.props)})),
);
`;
}

function formatMessage(m: Message): string {
  const loc = m.location;
  if (!loc) return m.text;
  const file = loc.file === `${NS}:inline` ? "inline code" : loc.file;
  return `${file}:${loc.line}:${loc.column}: ${m.text}${loc.lineText ? `\n    ${loc.lineText.trim()}` : ""}`;
}

/** Bundles the preview into `outDir` as index.js, plus index.css when it imports styles. */
export async function buildPreview(
  source: PreviewSource,
  outDir: string,
): Promise<{ ok: true; warnings: string[] } | { ok: false; errors: string[] }> {
  const virtual: Plugin = {
    name: "rokura-preview",
    setup(b) {
      b.onResolve({ filter: new RegExp(`^${NS}:`) }, (args) => ({
        path: args.path.slice(NS.length + 1),
        namespace: NS,
      }));
      b.onLoad({ filter: /.*/, namespace: NS }, (args) =>
        args.path === "inline"
          ? { contents: source.code, loader: "tsx", resolveDir: source.resolveDir }
          : { contents: mountModule(source), loader: "js", resolveDir: source.resolveDir },
      );
    },
  };
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  try {
    const result = await build({
      entryPoints: [`${NS}:mount`],
      plugins: [virtual],
      bundle: true,
      write: true,
      outdir: outDir,
      entryNames: "index",
      format: "iife",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      absWorkingDir: source.resolveDir,
      nodePaths: fallbackNodePaths(),
      loader: Object.fromEntries(ASSETS.map((ext) => [ext, "dataurl" as const])),
      define: { "process.env.NODE_ENV": '"development"', global: "globalThis" },
      logLevel: "silent",
    });
    return { ok: true, warnings: result.warnings.map(formatMessage) };
  } catch (err) {
    const errors = (err as { errors?: Message[] }).errors;
    return { ok: false, errors: errors?.length ? errors.map(formatMessage) : [(err as Error).message] };
  }
}

const schema = z.object({
  title: z.string().max(100).optional().describe("Shown above the preview."),
  code: z
    .string()
    .optional()
    .describe(
      "A TSX module whose default export (or `export`) is the component to render. It can import repo files relative to `dir` and installed packages.",
    ),
  entry: z.string().optional().describe("Instead of code: the workspace path of a repo file exporting the component."),
  export: z.string().optional().describe("The export to render (default: default)."),
  props: z.record(z.string(), z.unknown()).optional().describe("Props to render it with, as JSON."),
  dir: z
    .string()
    .optional()
    .describe("Workspace folder inline code sits in, for resolving its imports (default: the workspace root)."),
});

const DESCRIPTION = `Bundle a React component and show it live in the chat, where the user can interact with it. Pass inline code, or entry for a component in the repo. Compile errors come back so you can fix them.
CSS imports are bundled as-is: Tailwind and other PostCSS processing don't run, so style with inline styles or plain CSS. The preview can't make network requests.`;

const SECTION = `${RENDER_COMPONENT} renders a React component live in the chat for the user to try. Use it when seeing or clicking through a component would help more than describing it: a UI you built or changed, or options to compare. Keep previews self-contained: give the props the component needs, and wrap components that need context providers in inline code that supplies them.`;

/** The preview tool for one thread; builds go with the thread's saved files, so they show again when it's reopened. */
export function previewTools({ threadDir }: { threadDir: string }): ExtraTools {
  const tool = toolFromDef({
    description: DESCRIPTION,
    schema,
    async run(input, ctx) {
      if ((input.code === undefined) === (input.entry === undefined)) return fail("Pass either code or entry.");
      const source: PreviewSource = {
        code: input.code,
        entry: input.entry === undefined ? undefined : ctx.sandbox.resolve(input.entry),
        exportName: input.export ?? "default",
        props: input.props ?? {},
        resolveDir: input.dir ? ctx.sandbox.resolve(input.dir) : ctx.sandbox.mounts[0]!.path,
      };
      if (source.entry && !existsSync(source.entry)) return fail(`File not found: ${input.entry}`);
      const id = previewId(ctx.callId ?? `preview-${Date.now()}`);
      const result = await buildPreview(source, join(threadDir, "previews", id));
      if (!result.ok) return fail(`The component didn't compile:\n${result.errors.join("\n")}`);
      const warnings = result.warnings.length ? `\nWarnings:\n${result.warnings.join("\n")}` : "";
      return ok(
        `Rendered the preview in the chat. Runtime errors aren't reported back; ask the user if it looks right.${warnings}`,
        input.title ?? "Rendered preview",
      );
    },
  });
  return {
    tools: { [RENDER_COMPONENT]: tool },
    sections: [{ slot: "app", title: "Previewing components", body: SECTION }],
  };
}

/** Before the app is ready: lets previews load from their own origin, isolated from the app's page. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true } }]);
}

const SEGMENT = /^[A-Za-z0-9_-]+$/;

// Previews post their height and errors to the app; the frame has no other way out.
const REPORTER = `(() => {
  const post = (msg) => parent.postMessage({ source: "rokura-preview", ...msg }, "*");
  window.__rokuraReport = (e) => post({ type: "error", message: String(e?.message ?? e) });
  addEventListener("error", (e) => window.__rokuraReport(e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => window.__rokuraReport(e.reason));
  new ResizeObserver(() => post({ type: "height", height: document.documentElement.scrollHeight })).observe(document.documentElement);
})();`;

// Inlined, so the page loads nothing; nothing may end the element it sits in early.
const inline = (text: string, tag: string) => text.replace(new RegExp(`</${tag}`, "gi"), `<\\/${tag}`);

/** Serves each preview as one self-contained page, under a policy that keeps it from loading or sending anything. */
export function handlePreviews(threadDir: (threadId: string) => string): void {
  protocol.handle(PREVIEW_SCHEME, async (req) => {
    const [, threadId, id] = new URL(req.url).pathname.split("/").map(decodeURIComponent);
    if (!threadId || !id || !SEGMENT.test(threadId) || !SEGMENT.test(id)) return new Response(null, { status: 404 });
    const dir = join(threadDir(threadId), "previews", id);
    const js = await readFile(join(dir, "index.js"), "utf8").catch(() => null);
    if (js === null) return new Response("This preview is no longer available.", { status: 404 });
    const css = await readFile(join(dir, "index.css"), "utf8").catch(() => "");
    const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>html,body{margin:0}body{padding:16px;font-family:system-ui,sans-serif;background:#fff;color:#111}</style>
<style>${inline(css, "style")}</style>
<script>${REPORTER}</script>
</head><body><div id="root"></div><script>${inline(js, "script")}</script></body></html>`;
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:",
      },
    });
  });
}
