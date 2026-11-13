/**
 * Checks a canvas before the user sees it, so the agent fixes what's broken first. Some checks read the HTML and run
 * anywhere; the rest need the page drawn, which only the desktop app can do (a hidden window, see `PageInspector`).
 */

/** What drawing a page found: script errors, and problems a person would see. */
export interface PageInspection {
  errors: string[];
  issues: string[];
}

/** Draws a page out of sight and runs `script` in it; null when it can't. Only the desktop app has one. */
export type PageInspector = (opts: {
  url: string;
  width: number;
  script: string;
}) => Promise<PageInspection | null>;

/** Most boxes a first view should show; more goes behind steps or a second picture. */
const MAX_BOXES = 9;

/** What app UI is made of: controls and layout chrome. */
const UI_MARKUP =
  /<(?:button|input|select|textarea|form|nav|aside|header|dialog)\b|\b(?:class|id)\s*=\s*["'][^"']*\b(?:sidebar|navbar|toolbar|topbar|titlebar|composer|modal|dialog|tabs?|menu|btn|button|input|chat|message|avatar|app-shell|window)\b/gi;

/** The kit's explaining parts: diagrams, charts, sequences, boxes, findings. */
const KIT_MARKUP =
  /canvas\.(?:diagram|chart|sequence|compare|steps)\s*\(|class\s*=\s*["'][^"']*\b(?:node|finding|mermaid|group|steps)\b|<pre[^>]*class\s*=\s*["'][^"']*mermaid|<table\b|<svg\b/i;

/** UI elements a canvas can hold before it reads as a mockup. */
const MAX_UI_MARKUP = 6;

/**
 * A mockup of an app screen rather than an explanation: lots of controls and
 * chrome and none of the kit's explaining parts. That belongs in show_preview.
 */
export function looksLikeAppUi(html: string): boolean {
  if (KIT_MARKUP.test(html)) return false;

  return (html.match(UI_MARKUP)?.length ?? 0) > MAX_UI_MARKUP;
}

/** Problems visible in the HTML itself. */
export function checkSource(html: string): string[] {
  const issues: string[] = [];
  if (!/<h1[\s>]/i.test(html))
    issues.push('No h1: start with a title that names what the picture shows.');
  if (!/class\s*=\s*["'][^"']*\blead\b/i.test(html))
    issues.push(
      'No p.lead: say the one thing to take away in a line under the title.',
    );

  const raw = new Set<string>();
  const colour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^)]*\)/gi;
  const contexts = [
    ...[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m =>
      // Only values: selectors like #add or #bad aren't colours.
      [...m[1]!.matchAll(/:\s*([^;{}]+)/g)].map(d => d[1]).join(' '),
    ),
    ...[
      ...html.matchAll(/\b(?:style|fill|stroke|color)\s*=\s*"([^"]*)"/gi),
    ].map(m => m[1]!),
    ...[
      ...html.matchAll(/\b(?:style|fill|stroke|color)\s*=\s*'([^']*)'/gi),
    ].map(m => m[1]!),
    ...[...html.matchAll(/^\s*(?:style|classDef|linkStyle)\b.*$/gim)].map(
      m => m[0],
    ),
  ];

  for (const text of contexts)
    for (const m of text.matchAll(colour)) raw.add(m[0]);
  if (raw.size)
    issues.push(
      `Raw colours (${[...raw].slice(0, 4).join(', ')}${raw.size > 4 ? ', …' : ''}) won't follow the user's design system; use the kit's variables, e.g. var(--color-primary) or var(--zone-2).`,
    );

  return issues;
}

/** Runs in the drawn page; resolves to a PageInspection. Kept as plain JS: it runs in the page, not here. */
export const CHECK_SCRIPT = `(async () => {
  await Promise.race([window.__canvasReady, new Promise((r) => setTimeout(r, 8000))]);
  await new Promise((r) => setTimeout(r, 150));
  const issues = [];
  const errors = (window.__canvasErrors || []).slice(0, 5);
  const name = (e) => {
    const t = (e.textContent || "").trim().replace(/\\s+/g, " ");
    return '"' + (t.length > 32 ? t.slice(0, 30) + "…" : t || e.id || e.tagName.toLowerCase()) + '"';
  };
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden"; };
  const boxes = [...document.querySelectorAll(".node, svg g.node")].filter(shown);
  const rect = (e) => e.getBoundingClientRect();

  // Boxes on top of each other.
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.contains(b) || b.contains(a)) continue;
    const r = rect(a), s = rect(b);
    const w = Math.min(r.right, s.right) - Math.max(r.left, s.left), h = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
    if (w > 3 && h > 3 && w * h > 0.08 * Math.min(r.width * r.height, s.width * s.height)) overlaps.push(name(a) + " and " + name(b));
  }
  if (overlaps.length) issues.push("Boxes overlap: " + overlaps.slice(0, 3).join("; ") + ".");

  // Arrows that run through a box they don't connect.
  const through = [];
  const pathsOf = () => {
    const out = [];
    document.querySelectorAll("pre.mermaid").forEach((p) => (p.__graph ? p.__graph.edges : []).forEach((e) => out.push({ path: e.path, ends: [p.__graph.nodes.get(e.from), p.__graph.nodes.get(e.to)] })));
    document.querySelectorAll("svg.wires path").forEach((path) => out.push({ path, ends: null }));
    return out;
  };
  for (const { path, ends } of pathsOf()) {
    const len = path.getTotalLength ? path.getTotalLength() : 0;
    if (!len) continue;
    const m = path.getScreenCTM();
    if (!m) continue;
    const pts = [];
    for (let d = 12; d < len - 12; d += 8) { const p = path.getPointAtLength(d); pts.push([p.x * m.a + p.y * m.c + m.e, p.x * m.b + p.y * m.d + m.f]); }
    const hits = new Set();
    for (const b of boxes) {
      if (ends && ends.includes(b)) continue;
      const r = rect(b);
      const inside = pts.filter(([x, y]) => x > r.left + 3 && x < r.right - 3 && y > r.top + 3 && y < r.bottom - 3).length;
      // A hand-made arrow starts and ends inside its own boxes; only count a box it crosses in the middle.
      if (!ends && (inside === 0 || pts.slice(0, 3).some(([x, y]) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) || pts.slice(-3).some(([x, y]) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom))) continue;
      if (inside > 1) hits.add(name(b));
    }
    if (hits.size) through.push([...hits].join(", "));
  }
  if (through.length) issues.push("Arrows run through boxes they don't connect: " + through.slice(0, 3).join("; ") + ". Let canvas.diagram or Mermaid lay it out.");

  // Text cut off.
  const clipped = [];
  document.querySelectorAll(".node b, .node small, .node .path, th, td, h1, h2, h3, p, .badge, .mm .nodeLabel, .mm .edgeLabel, .walk .cap").forEach((e) => {
    if (!shown(e)) return;
    const box = e.closest("foreignObject");
    if (box) { const fo = rect(box), r = rect(e); if (r.right > fo.right + 2 || r.bottom > fo.bottom + 2) clipped.push(name(e)); return; }
    const s = getComputedStyle(e);
    if ((s.overflow !== "visible" || s.textOverflow === "ellipsis") && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2)) clipped.push(name(e));
  });
  if (clipped.length) issues.push("Text is cut off: " + clipped.slice(0, 4).join(", ") + ".");

  // Wider than the window.
  if (document.documentElement.scrollWidth > innerWidth + 2) issues.push("The page is wider than the window (" + document.documentElement.scrollWidth + "px for " + innerWidth + "px); it scrolls sideways.");

  // Too much in one picture.
  const pictures = [...document.querySelectorAll("pre.mermaid svg")].map((s) => s.querySelectorAll("g.node").length);
  const loose = [...document.querySelectorAll(".node")].filter((n) => n instanceof HTMLElement && shown(n)).length;
  const most = Math.max(0, loose, ...pictures);
  if (most > ${MAX_BOXES}) issues.push("One picture has " + most + " boxes; show about 7 at first and move detail into steps or a second picture.");

  // Text that's hard to read.
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (css) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (e) => { for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c[3] > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
  const low = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let count = 0;
  for (let t = walker.nextNode(); t && count < 400; t = walker.nextNode()) {
    const e = t.parentElement;
    if (!e || !t.textContent.trim() || e.closest("svg:not(:has(foreignObject)), script, style") || !shown(e)) continue;
    count++;
    const fg = rgb(getComputedStyle(e).color), bg = bgOf(e);
    if (e.closest(".mm g.node.dim, .mm .dim, .steps [data-step]:not(.on)")) continue;
    const a = lum(fg) + 0.05, b = lum(bg) + 0.05, ratio = Math.max(a, b) / Math.min(a, b);
    if (ratio < 3) low.add(name(e) + " (" + ratio.toFixed(1) + ":1)");
  }
  if (low.size) issues.push("Hard to read, low contrast: " + [...low].slice(0, 3).join(", ") + ".");

  return { errors, issues };
})()`;
