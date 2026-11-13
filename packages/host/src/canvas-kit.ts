/**
 * The design kit every canvas page is wrapped in: the app's tokens, a few classes and helpers, so the agent writes plain
 * HTML that looks like Rokura. Token values mirror renderer/src/styles/themes/n8n.css, the default when the project has no
 * design system of its own; keep them in step when it changes. A theme (canvas-theme.ts) goes on top of them. Graphs are
 * laid out by Mermaid, served with the font from the app's own files (canvas-assets.ts), so pages never need the network.
 * The kit's reference for the agent is KIT_REFERENCE, in the tool's system prompt section.
 */

import {kitUrl} from '@n8n-loop/protocol/host-api/preview';

const KIT_CSS = `
@font-face { font-family: "Inter Variable"; src: url("${kitUrl('inter.woff2')}") format("woff2"); font-weight: 100 900; font-display: swap; }
:root {
  color-scheme: light;
  --color-canvas: #fafafa; --color-surface: #ffffff; --color-surface-soft: #f8f8f8; --color-surface-card: #f1f1f1;
  --color-selected: #eaeaea; --color-ink: #191919; --color-body: #242424; --color-muted: #676767;
  --color-muted-soft: #868686; --color-hairline: #e0e0e0; --color-hairline-strong: #bfbfbf;
  --color-primary: #ff91ac; --color-on-primary: #191919; --color-danger: #87003c;
  --color-warning-ink: #5a0026; --color-warning-soft: #ffd0d9; --color-error-ink: #87003c; --color-error-soft: #ffe8ec;
  --radius-control: 8px; --radius-card: 12px; --radius-pill: 400px;
  /* Chart series, in order. The brand has one accent, so the rest step through the greys and the deep pink. */
  --series-1: #ff91ac; --series-2: #191919; --series-3: #87003c; --series-4: #868686; --series-5: #ffd0d9; --series-6: #bfbfbf;
  --font-sans: "Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
/* Layout rules (after Linear's system):
   - Spacing is on a 4px grid: 4, 8, 12, 16, 24, 32, 48. Nothing else.
   - Five text sizes: 20 title, 15 lead, 13 body, 12 secondary, 11 only for tiny tags.
   - Weights 400 / 510 / 590; never bold 700. Titles get slightly tight tracking.
   - Three text colours: ink for what matters, body for prose, muted for support. No uppercase labels.
   - One left edge: title, lead, diagram, steps and notes all start at the same x. Prose stops at ~72ch.
   - Groups are separated by space, not lines: 32px between sections, 16px inside one. */
:root { --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px; --s7: 48px; --w-medium: 510; --w-semi: 590; }
* { box-sizing: border-box; }
body { margin: 0; padding: var(--s6) var(--s7); background: var(--color-canvas); color: var(--color-body); font: 13px/1.55 var(--font-sans); position: relative; -webkit-font-smoothing: antialiased; font-feature-settings: "cv11", "ss01"; }
h1 { font-size: 20px; line-height: 1.3; letter-spacing: -.012em; color: var(--color-ink); margin: 0 0 var(--s2); font-weight: var(--w-semi); }
h2 { font-size: 13px; margin: var(--s6) 0 var(--s3); color: var(--color-ink); font-weight: var(--w-semi); }
h1 + h2, h2:first-child { margin-top: 0; }
h3 { font-size: 13px; margin: 0 0 var(--s1); color: var(--color-ink); font-weight: var(--w-medium); }
p { margin: 0 0 var(--s2); max-width: 72ch; } p.lead { font-size: 15px; line-height: 1.5; color: var(--color-muted); margin: 0 0 var(--s6); }
code, .mono { font-family: var(--font-mono); font-size: 12px; }
pre { font-family: var(--font-mono); font-size: 12px; background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-control); padding: 10px 12px; overflow: auto; margin: 0; }
.muted { color: var(--color-muted); }

.row { display: flex; gap: 16px; align-items: stretch; } .row > * { flex: 1; min-width: 0; }
.col { display: flex; flex-direction: column; gap: 12px; }
.grid-2, .grid-3 { display: grid; gap: 16px; } .grid-2 { grid-template-columns: repeat(2, 1fr); } .grid-3 { grid-template-columns: repeat(3, 1fr); }
.card { background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-card); padding: 14px; }
.group { border: 1px dashed var(--color-hairline-strong); border-radius: var(--radius-card); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.group > .title { font-size: 12px; font-weight: var(--w-medium); color: var(--color-muted); }

.node { background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-control); padding: 8px 10px; cursor: pointer; transition: opacity .15s, border-color .15s, box-shadow .15s; position: relative; z-index: 1; }
.node b { display: block; font-weight: 600; color: var(--color-ink); } .node small { color: var(--color-muted); display: block; }
.node .path { font-family: var(--font-mono); font-size: 11px; color: var(--color-muted-soft); }
.node.hot { border-color: var(--color-ink); box-shadow: 0 0 0 1px var(--color-ink); } .node.dim { opacity: .3; }
.node.bad { border-color: var(--color-danger); } .node.new { border-color: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }

.badge { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--color-surface-card); color: var(--color-muted); }
.badge.new { background: var(--color-primary); color: var(--color-on-primary); }
.badge.bad { background: var(--color-error-soft); color: var(--color-error-ink); }
.badge.warn { background: var(--color-warning-soft); color: var(--color-warning-ink); }
.finding { margin-top: var(--s5); max-width: 72ch; border-left: 2px solid var(--color-danger); padding: var(--s1) 0 var(--s1) var(--s3); color: var(--color-body); }
.finding + .finding { margin-top: var(--s3); }
.finding.ok { border-color: var(--color-primary); } .finding.note { border-color: var(--color-hairline-strong); }

table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--color-hairline); }
th { font-weight: var(--w-medium); color: var(--color-muted); font-size: 12px; }

.bar { height: 8px; border-radius: var(--radius-pill); background: var(--color-surface-card); overflow: hidden; }
.bar > i { display: block; height: 100%; background: var(--color-primary); }

.steps { display: flex; flex-direction: column; gap: 6px; }
.steps [data-step] { opacity: .35; transition: opacity .2s; } .steps [data-step].on { opacity: 1; }
.player { display: flex; gap: 8px; align-items: center; margin: 8px 0; }
button { font: inherit; font-size: 12px; font-weight: var(--w-medium); color: var(--color-ink); background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: 6px; height: 24px; padding: 0 var(--s2); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
button:hover { background: var(--color-surface-card); }

svg.wires { position: absolute; inset: 0; width: 100%; pointer-events: none; overflow: visible; z-index: 0; color: var(--color-muted-soft); }
svg.wires path { fill: none; stroke: currentColor; stroke-width: 1.3; }
svg.wires path.issue { stroke: var(--color-danger); stroke-dasharray: 4 3; }
svg.wires path.hot { stroke: var(--color-ink); stroke-width: 2; }
svg.wires text { fill: var(--color-muted); font-size: 10px; paint-order: stroke; stroke: var(--color-canvas); stroke-width: 3px; }
svg.wires path.dashed { stroke-dasharray: 4 3; }
svg.wires path.dim { opacity: .2; }

/* Shapes for hand-made .node boxes. */
.node.on { border-color: var(--color-primary); box-shadow: 0 0 0 2px var(--color-primary); }
.node.start, .node.end { border-radius: var(--radius-pill); background: var(--color-ink); border-color: var(--color-ink); }
.node.start b, .node.end b, .node.start small, .node.end small { color: var(--color-surface); }
.node.decision { background: var(--color-warning-soft); border-color: var(--color-primary); clip-path: polygon(14px 0, calc(100% - 14px) 0, 100% 50%, calc(100% - 14px) 100%, 14px 100%, 0 50%); padding: 8px 22px; }
.node.io { transform: skewX(-10deg); } .node.io > * { transform: skewX(10deg); }
.node.store { border-radius: 50% / 14px; padding-top: 14px; padding-bottom: 12px; }

/* Charts drawn by canvas.chart(). */
.chart { width: 100%; } .chart svg { display: block; width: 100%; overflow: visible; }
.chart .grid line { stroke: var(--color-hairline); } .chart .axis text { fill: var(--color-muted); font-size: 10px; }
.chart .axis-title { fill: var(--color-muted); font-size: 11px; }
.chart .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 11px; color: var(--color-muted); margin-top: 6px; }
.chart .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.chart .tip { position: absolute; pointer-events: none; background: var(--color-ink); color: var(--color-surface); font-size: 11px; padding: 4px 8px; border-radius: 6px; white-space: nowrap; opacity: 0; transition: opacity .1s; z-index: 5; }
.chart .mark { cursor: default; } .chart .mark:hover { opacity: .8; }
.chart .note-line { stroke: var(--color-danger); stroke-dasharray: 3 3; } .chart .note-text { fill: var(--color-danger); font-size: 10px; }

/* Sequence diagrams drawn by canvas.sequence(). */
.seq svg { display: block; width: 100%; overflow: visible; }
.seq .actor rect { fill: var(--color-surface); stroke: var(--color-hairline-strong); }
.seq .actor text { fill: var(--color-ink); font-size: 12px; font-weight: 600; }
.seq .life { stroke: var(--color-hairline-strong); stroke-dasharray: 3 4; }
.seq .msg line, .seq .msg path { stroke: var(--color-ink); fill: none; stroke-width: 1.2; } .seq .msg.reply line { stroke-dasharray: 4 3; stroke: var(--color-muted); }
.seq .msg text { fill: var(--color-body); font-size: 11px; } .seq .msg .num { fill: var(--color-muted-soft); }
.seq .msg.issue line, .seq .msg.issue path { stroke: var(--color-danger); } .seq .msg.issue text { fill: var(--color-danger); }

/* Diagrams laid out by Mermaid: zones are tinted areas, boxes are quiet, one accent marks what's in play. */
:root { --zone-1: var(--color-surface-card); --zone-2: color-mix(in srgb, var(--color-primary) 13%, var(--color-surface)); --zone-3: color-mix(in srgb, var(--series-3) 8%, var(--color-surface)); --zone-4: color-mix(in srgb, var(--color-ink) 8%, var(--color-surface)); }
pre.mermaid { background: none; border: 0; padding: 0; margin: 0; overflow: visible; font-family: var(--font-sans); font-size: 13px; }
pre.mermaid:not(.mm) { color: transparent; min-height: 80px; }
.mm svg { display: block; max-width: 100%; height: auto; margin: 0; }
.mm g.node { cursor: pointer; transition: opacity .2s; }
.mm g.node.dim, .mm g.cluster.dim, .mm .edgeLabel.dim { opacity: .28; }
.mm .flowchart-link { transition: opacity .2s; }
.mm .flowchart-link.dim { opacity: .18; }
.mm .flowchart-link.hot { stroke: var(--color-ink) !important; stroke-width: 2px !important; }
.mm .flowchart-link.issue { stroke: var(--color-danger) !important; stroke-dasharray: 4 3; }
.mm g.node > :is(rect, path, polygon, circle, ellipse) { stroke-width: 1px !important; }
.mm g.node.new > :is(rect, path, polygon, circle, ellipse) { stroke: var(--color-primary) !important; stroke-width: 2px !important; }
.mm g.node.bad > :is(rect, path, polygon, circle, ellipse) { stroke: var(--color-danger) !important; stroke-width: 1.5px !important; }
.mm g.node.hot > :is(rect, path, polygon, circle, ellipse) { stroke: var(--color-ink) !important; stroke-width: 1.5px !important; }
.mm g.node.on > :is(rect, path, polygon, circle, ellipse) { stroke: var(--color-primary) !important; stroke-width: 2px !important; }
.mm g.node > rect { rx: 6px; ry: 6px; }
.mm g.cluster > rect { stroke: none !important; }
/* Label rules also match the container Mermaid measures text in (#dmermaid-…), so boxes are sized for the text as styled. */
:is(.mm, [id^="dmermaid"]) .cluster-label :is(.nodeLabel, p) { font-size: 12px; font-weight: 510; color: var(--color-muted); line-height: 16px; }
:is(.mm, [id^="dmermaid"]) .nodeLabel { line-height: 18px; }
:is(.mm, [id^="dmermaid"]) .nodeLabel b { font-size: 13px; font-weight: 510; color: var(--color-ink); }
:is(.mm, [id^="dmermaid"]) .nodeLabel small { display: block; font-size: 12px; line-height: 16px; color: var(--color-muted); font-weight: 400; }
:is(.mm, [id^="dmermaid"]) :is(.edgeLabel, .edgeLabel p, .edgeLabel span) { background: var(--color-canvas) !important; color: var(--color-muted) !important; font-size: 12px; line-height: 16px; }
:is(.mm, [id^="dmermaid"]) .edgeLabel p { padding: 0 var(--s1); }
.mm circle.dot { fill: var(--color-primary); stroke: var(--color-ink); stroke-width: 1; pointer-events: none; }
svg.wires circle.dot { fill: var(--color-primary); stroke: var(--color-ink); stroke-width: 1; }
.detail { margin-top: var(--s3); min-height: 18px; font-size: 12px; line-height: 18px; color: var(--color-muted); }
.detail b { color: var(--color-ink); font-weight: var(--w-medium); } .detail .path { font-family: var(--font-mono); font-size: 12px; color: var(--color-muted); margin-left: var(--s2); }

/* Steps under a diagram: numbered stops, a caption, and what's in play lit up. */
.walk { display: flex; gap: var(--s4); align-items: center; margin-top: var(--s5); }
.walk .ctl { display: flex; gap: var(--s1); align-items: center; flex-shrink: 0; }
.walk .stops { display: flex; gap: var(--s1); margin: 0 var(--s1); }
.walk .stops button { width: 24px; padding: 0; font-variant-numeric: tabular-nums; color: var(--color-muted); }
.walk .stops button.on { background: var(--color-ink); border-color: var(--color-ink); color: var(--color-surface); }
.walk .cap { font-size: 13px; line-height: 20px; color: var(--color-ink); max-width: 72ch; }
.walk + .finding { margin-top: var(--s6); }

/* Before and after, side by side. */
.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; }
.compare > div > h2 { margin-bottom: 10px; }
`;

const KIT_JS = `(() => {
  // What the render check reads: the page's errors, and a promise that settles once everything is drawn.
  const errors = (window.__canvasErrors = []);
  const report = (e) => { errors.push(String((e && e.message) || e)); };
  addEventListener("error", (e) => report(e.error || e.message));
  addEventListener("unhandledrejection", (e) => report(e.reason));
  let markReady;
  window.__canvasReady = new Promise((r) => (markReady = r));

  const wires = [];
  let svg;
  const el = (s) => (typeof s === "string" ? document.querySelector(s) : s);
  const NS = "http://www.w3.org/2000/svg";

  function layer() {
    if (svg) return svg;
    svg = document.createElementNS(NS, "svg");
    svg.classList.add("wires");
    document.body.prepend(svg);
    return svg;
  }

  function marker(cls) {
    const id = "ah-" + (cls || "base");
    if (!svg.querySelector("#" + id)) {
      let defs = svg.querySelector("defs");
      if (!defs) svg.prepend((defs = document.createElementNS(NS, "defs")));
      defs.insertAdjacentHTML("beforeend", '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" style="fill:' + (cls === "issue" ? "var(--color-danger)" : cls === "hot" ? "var(--color-ink)" : "currentColor") + ';stroke:none"/></marker>');
    }
    return "url(#" + id + ")";
  }

  function draw() {
    if (!svg) return;
    const root = document.body.getBoundingClientRect();
    svg.setAttribute("height", document.body.scrollHeight);
    for (const w of wires) {
      const fa = el(w.from), fb = el(w.to);
      if (!fa || !fb) continue;
      const a = fa.getBoundingClientRect(), b = fb.getBoundingClientRect();
      const acx = a.left + a.width / 2 - root.left, bcx = b.left + b.width / 2 - root.left;
      const acy = a.top + a.height / 2 - root.top, bcy = b.top + b.height / 2 - root.top;
      let d, lx, ly;
      if (b.top < a.bottom && a.top < b.bottom) {
        const right = acx < bcx;
        const x1 = (right ? a.right : a.left) - root.left, x2 = (right ? b.left : b.right) - root.left, mx = (x1 + x2) / 2;
        d = "M" + x1 + "," + acy + " C" + mx + "," + acy + " " + mx + "," + bcy + " " + x2 + "," + bcy;
        lx = mx; ly = (acy + bcy) / 2 - 5;
      } else {
        const down = acy < bcy;
        const y1 = (down ? a.bottom : a.top) - root.top, y2 = (down ? b.top : b.bottom) - root.top, my = (y1 + y2) / 2;
        d = "M" + acx + "," + y1 + " C" + acx + "," + my + " " + bcx + "," + my + " " + bcx + "," + y2;
        lx = (acx + bcx) / 2 + 6; ly = my + 3;
      }
      w.path.setAttribute("d", d);
      w.path.setAttribute("marker-end", marker(w.path.classList.contains("hot") ? "hot" : w.issue ? "issue" : ""));
      if (w.text) { w.text.setAttribute("x", lx); w.text.setAttribute("y", ly); }
    }
  }

  function connect(from, to, opts) {
    opts = opts || {};
    const s = layer();
    const path = document.createElementNS(NS, "path");
    if (opts.issue) path.classList.add("issue");
    if (opts.dashed) path.classList.add("dashed");
    s.appendChild(path);
    let text;
    if (opts.label) { text = document.createElementNS(NS, "text"); text.textContent = opts.label; s.appendChild(text); }
    wires.push({ from, to, path, text, issue: !!opts.issue });
    requestAnimationFrame(draw);
  }

  document.addEventListener("click", (e) => {
    const n = e.target.closest && e.target.closest(".node");
    if (!wires.length || (n && !(n instanceof HTMLElement))) return;
    const nodes = [...document.querySelectorAll(".node")];
    if (!n || n.classList.contains("hot")) {
      nodes.forEach((x) => x.classList.remove("hot", "dim"));
      wires.forEach((w) => w.path.classList.remove("hot"));
    } else {
      const near = new Set([n]);
      wires.forEach((w) => {
        const on = el(w.from) === n || el(w.to) === n;
        w.path.classList.toggle("hot", on);
        if (on) { near.add(el(w.from)); near.add(el(w.to)); }
      });
      nodes.forEach((x) => { x.classList.toggle("hot", x === n); x.classList.toggle("dim", !near.has(x)); });
    }
    draw();
  });

  function players() {
    document.querySelectorAll(".player").forEach((p) => {
      const items = [...document.querySelectorAll(p.dataset.for + " [data-step]")];
      if (!items.length) return;
      let i = 0;
      p.innerHTML = '<button type="button">\u25C0</button><button type="button">\u25B6</button><span class="badge"></span>';
      const show = () => { items.forEach((x, j) => x.classList.toggle("on", j <= i)); p.querySelector("span").textContent = (i + 1) + " / " + items.length; };
      p.children[0].onclick = () => { i = Math.max(0, i - 1); show(); };
      p.children[1].onclick = () => { i = Math.min(items.length - 1, i + 1); show(); };
      show();
    });
  }

  // ---------------------------------------------------------------------------------------------- shared helpers
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const color = (s, i) => s.color || "var(--series-" + ((i % 6) + 1) + ")";
  const svgOf = (w, h, inner) => '<svg xmlns="' + NS + '" viewBox="0 0 ' + w + " " + h + '" height="' + h + '">' + inner + "</svg>";
  const later = [];
  /** Draws now, and again whenever the container's width changes. */
  function responsive(host, render) {
    let last = -1;
    const run = () => { const w = host.clientWidth; if (w && w !== last) { last = w; render(w); draw(); } };
    later.push(run);
    new ResizeObserver(run).observe(host);
    run();
  }
  function niceTicks(min, max, count) {
    if (min === max) { max = min + 1; }
    const span = max - min, raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || mag * 10;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
    for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function formatter(f) {
    if (typeof f === "function") return f;
    const short = (v) => Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(1) + "M" : Math.abs(v) >= 1e3 ? +(v / 1e3).toFixed(1) + "k" : String(+(+v).toFixed(2));
    if (f === "%") return (v) => short(v) + "%";
    if (typeof f === "string") return (v) => short(v) + f;
    return short;
  }
  function tooltip(host) {
    let tip = host.querySelector(".tip");
    if (!tip) { host.style.position = "relative"; tip = document.createElement("div"); tip.className = "tip"; host.appendChild(tip); }
    host.onmousemove = (e) => {
      const m = e.target.closest && e.target.closest("[data-tip]");
      if (!m) { tip.style.opacity = 0; return; }
      const r = host.getBoundingClientRect();
      tip.textContent = m.getAttribute("data-tip");
      tip.style.left = (e.clientX - r.left + 12) + "px"; tip.style.top = (e.clientY - r.top - 28) + "px"; tip.style.opacity = 1;
    };
    host.onmouseleave = () => { tip.style.opacity = 0; };
  }
  function legend(series) {
    return '<div class="legend">' + series.map((s, i) => '<span><i style="background:' + color(s, i) + '"></i>' + esc(s.name) + "</span>").join("") + "</div>";
  }

  // ------------------------------------------------------------------------------------------------------ charts
  /**
   * chart(target, { type: "line" | "area" | "bar" | "stacked" | "hbar" | "scatter" | "donut", labels, series: [{ name, values, color }],
   * xLabel, yLabel, format: "%" | "ms" | fn, height, min, notes: [{ at: label, text }] }).
   */
  function chart(target, o) {
    const host = el(target);
    host.classList.add("chart");
    const series = o.series || [];
    const labels = o.labels || (series[0] ? series[0].values.map((_, i) => i + 1) : []);
    const fmt = formatter(o.format);
    const H = o.height || 260;
    const box = document.createElement("div");
    host.innerHTML = "";
    host.appendChild(box);
    if (series.length > 1 || o.type === "donut") host.insertAdjacentHTML("beforeend", o.type === "donut" ? legend(labels.map((l, i) => ({ name: l + " · " + fmt(series[0].values[i]), color: (series[0].colors || [])[i] }))) : legend(series));
    tooltip(host);
    responsive(host, (W) => {
      if (o.type === "donut") return (box.innerHTML = donut(W, H, labels, series[0], fmt));
      const hbar = o.type === "hbar";
      const L = hbar ? Math.min(160, 12 + 6.5 * Math.max(...labels.map((l) => String(l).length))) : 48, R = 14, T = 12, B = o.xLabel ? 40 : 26;
      const iw = W - L - R, ih = H - T - B;
      const scatter = o.type === "scatter";
      const stacked = o.type === "stacked";
      let vals = [];
      if (stacked) labels.forEach((_, i) => vals.push(series.reduce((t, s) => t + (+s.values[i] || 0), 0)));
      else series.forEach((s) => s.values.forEach((v) => vals.push(scatter ? v[1] : +v)));
      const xs = scatter ? series.flatMap((s) => s.values.map((v) => v[0])) : [];
      const ticks = niceTicks(o.min != null ? o.min : Math.min(0, ...vals), Math.max(...vals), 5);
      const lo = ticks[0], hi = ticks[ticks.length - 1];
      const vpos = (v) => (hbar ? (v - lo) / (hi - lo) * iw : ih - (v - lo) / (hi - lo) * ih);
      const xt = scatter ? niceTicks(Math.min(...xs), Math.max(...xs), 6) : null;
      const band = (hbar ? ih : iw) / Math.max(1, labels.length);
      const xpos = scatter ? (v) => (v - xt[0]) / (xt[xt.length - 1] - xt[0]) * iw : (i) => band * i + band / 2;
      let g = '<g transform="translate(' + L + "," + T + ')"><g class="grid axis">';
      ticks.forEach((t) => {
        const p = vpos(t);
        g += hbar
          ? '<line x1="' + p + '" x2="' + p + '" y1="0" y2="' + ih + '"/><text x="' + p + '" y="' + (ih + 14) + '" text-anchor="middle">' + esc(fmt(t)) + "</text>"
          : '<line x1="0" x2="' + iw + '" y1="' + p + '" y2="' + p + '"/><text x="-8" y="' + (p + 3) + '" text-anchor="end">' + esc(fmt(t)) + "</text>";
      });
      const every = Math.ceil(labels.length / Math.max(1, Math.floor(iw / 64)));
      if (scatter) xt.forEach((t) => (g += '<text x="' + xpos(t) + '" y="' + (ih + 16) + '" text-anchor="middle">' + esc(fmt(t)) + "</text>"));
      else labels.forEach((l, i) => {
        if (hbar) g += '<text x="-8" y="' + (xpos(i) + 3) + '" text-anchor="end">' + esc(l) + "</text>";
        else if (i % every === 0) g += '<text x="' + xpos(i) + '" y="' + (ih + 16) + '" text-anchor="middle">' + esc(l) + "</text>";
      });
      g += "</g>";
      if (o.yLabel) g += '<text class="axis-title" transform="rotate(-90)" x="' + -ih / 2 + '" y="' + (12 - L) + '" text-anchor="middle">' + esc(o.yLabel) + "</text>";
      if (o.xLabel) g += '<text class="axis-title" x="' + iw / 2 + '" y="' + (ih + 34) + '" text-anchor="middle">' + esc(o.xLabel) + "</text>";
      if (o.type === "bar" || hbar || stacked) {
        const base = stacked ? labels.map(() => 0) : null;
        const n = stacked ? 1 : series.length, bw = Math.min(48, band * 0.72 / n);
        series.forEach((s, si) => s.values.forEach((v, i) => {
          v = +v || 0;
          const off = stacked ? 0 : (si - (n - 1) / 2) * bw;
          const from = stacked ? base[i] : Math.max(lo, 0), to = from + (stacked ? v : v - from);
          if (stacked) base[i] += v;
          const a = vpos(from), b = vpos(stacked ? to : v), c = xpos(i) + off - bw / 2;
          const tip = esc((s.name ? s.name + " · " : "") + labels[i] + ": " + fmt(v));
          g += hbar
            ? '<rect class="mark" data-tip="' + tip + '" x="' + Math.min(a, b) + '" y="' + c + '" width="' + Math.abs(b - a) + '" height="' + bw + '" rx="3" fill="' + color(s, si) + '"/>'
            : '<rect class="mark" data-tip="' + tip + '" x="' + c + '" y="' + Math.min(a, b) + '" width="' + bw + '" height="' + Math.abs(b - a) + '" rx="3" fill="' + color(s, si) + '"/>';
        }));
      } else {
        series.forEach((s, si) => {
          const pts = s.values.map((v, i) => scatter ? [xpos(v[0]), vpos(v[1]), v] : [xpos(i), vpos(+v), v]);
          const line = pts.map((p, i) => (i ? "L" : "M") + p[0] + "," + p[1]).join("");
          if (o.type === "area") g += '<path d="' + line + "L" + pts[pts.length - 1][0] + "," + vpos(Math.max(lo, 0)) + "L" + pts[0][0] + "," + vpos(Math.max(lo, 0)) + 'Z" fill="' + color(s, si) + '" opacity=".18"/>';
          if (!scatter) g += '<path d="' + line + '" fill="none" stroke="' + color(s, si) + '" stroke-width="2" stroke-linejoin="round"/>';
          pts.forEach((p, i) => {
            const tip = esc((s.name ? s.name + " · " : "") + (scatter ? fmt(p[2][0]) + ", " + fmt(p[2][1]) : labels[i] + ": " + fmt(p[2])));
            g += '<circle class="mark" data-tip="' + tip + '" cx="' + p[0] + '" cy="' + p[1] + '" r="' + (scatter ? 4 : 3) + '" fill="' + color(s, si) + '" stroke="var(--color-surface)" stroke-width="1.5"/>';
          });
        });
      }
      (o.notes || []).forEach((n) => {
        const i = labels.indexOf(n.at);
        if (i < 0) return;
        const x = xpos(i);
        g += '<line class="note-line" x1="' + x + '" x2="' + x + '" y1="0" y2="' + ih + '"/><text class="note-text" x="' + (x + 4) + '" y="10">' + esc(n.text) + "</text>";
      });
      box.innerHTML = svgOf(W, H, g + "</g>");
    });
  }

  function donut(W, H, labels, s, fmt) {
    const total = s.values.reduce((t, v) => t + (+v || 0), 0) || 1, r = Math.min(H, W) / 2 - 8, cx = W / 2, cy = H / 2;
    let a = -Math.PI / 2, g = "";
    s.values.forEach((v, i) => {
      const sweep = (+v || 0) / total * Math.PI * 2, b = a + sweep, large = sweep > Math.PI ? 1 : 0;
      const p = (ang, rad) => (cx + Math.cos(ang) * rad) + "," + (cy + Math.sin(ang) * rad);
      const fill = (s.colors || [])[i] || "var(--series-" + ((i % 6) + 1) + ")";
      g += '<path class="mark" data-tip="' + esc(labels[i] + ": " + fmt(v) + " (" + Math.round((+v / total) * 100) + "%)") + '" fill="' + fill + '" d="M' + p(a, r) + "A" + r + "," + r + " 0 " + large + " 1 " + p(b - 0.0001, r) + "L" + p(b - 0.0001, r * 0.6) + "A" + r * 0.6 + "," + r * 0.6 + " 0 " + large + " 0 " + p(a, r * 0.6) + 'Z" stroke="var(--color-canvas)" stroke-width="2"/>';
      a = b;
    });
    g += '<text x="' + cx + '" y="' + (cy + 5) + '" text-anchor="middle" style="font-size:16px;font-weight:600;fill:var(--color-ink)">' + esc(s.center != null ? s.center : fmt(total)) + "</text>";
    return svgOf(W, H, g);
  }

  // ----------------------------------------------------------------------------------------- diagrams (Mermaid)
  const domReady = new Promise((r) => addEventListener("DOMContentLoaded", r));
  const loaded = new Promise((r) => addEventListener("load", r));
  let mermaidLoad;
  function loadMermaid() {
    return (mermaidLoad = mermaidLoad || new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "${kitUrl('mermaid.js')}";
      s.onload = () => resolve(window.mermaid);
      s.onerror = () => reject(new Error("The diagram library didn't load."));
      document.head.appendChild(s);
    }));
  }
  /** A token's colour as #rrggbb, whatever CSS it's written in (Mermaid can't read var() or color-mix()). */
  const hex = (() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    return (name) => {
      const probe = document.createElement("i");
      probe.style.color = "var(--" + name + ")";
      document.body.appendChild(probe);
      const css = getComputedStyle(probe).color;
      probe.remove();
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
    };
  })();

  async function renderMermaid() {
    const blocks = [...document.querySelectorAll("pre.mermaid, div.mermaid")];
    if (!blocks.length) return;
    const mermaid = await loadMermaid();
    try { await document.fonts.load('13px "Inter Variable"'); await document.fonts.ready; } catch {}
    const c = (n) => hex("color-" + n);
    const fontFamily = getComputedStyle(document.body).fontFamily;
    mermaid.initialize({
      startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily,
      flowchart: { curve: "linear", padding: 12, nodeSpacing: 40, rankSpacing: 56, diagramPadding: 0, subGraphTitleMargin: { top: 8, bottom: 4 }, htmlLabels: true, useMaxWidth: true, wrappingWidth: 220 },
      sequence: { useMaxWidth: true },
      themeVariables: {
        fontFamily, fontSize: "13px", background: c("canvas"),
        primaryColor: c("surface"), primaryBorderColor: c("hairline-strong"), primaryTextColor: c("ink"), nodeTextColor: c("ink"),
        secondaryColor: c("surface-card"), tertiaryColor: c("surface-card"), lineColor: c("muted-soft"), textColor: c("body"),
        clusterBkg: c("surface-card"), clusterBorder: c("surface-card"), edgeLabelBackground: c("canvas"), titleColor: c("muted"),
        noteBkgColor: c("warning-soft"), noteTextColor: c("ink"), noteBorderColor: c("hairline"),
        actorBkg: c("surface"), actorBorder: c("hairline-strong"), actorTextColor: c("ink"), actorLineColor: c("hairline-strong"),
        signalColor: c("ink"), signalTextColor: c("body"), labelBoxBkgColor: c("surface-card"), labelBoxBorderColor: c("hairline"),
        errorBkgColor: c("error-soft"), errorTextColor: c("error-ink"),
      },
    });
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const src = b.textContent;
      try {
        await mermaid.run({ nodes: [b] });
        b.classList.add("mm");
        wire(b, src);
      } catch (e) {
        report("Diagram " + (i + 1) + " didn't draw: " + ((e && e.message) || e));
        b.classList.add("mm");
      }
    }
  }

  /** Indexes a drawn diagram's boxes and arrows by the ids in its source, tints its zones, and wires clicks. */
  function wire(b, src) {
    const svg = b.querySelector("svg");
    if (!svg) return;
    const ids = b.__ids, meta = b.__meta || {}, nodes = new Map(), edges = [];
    svg.querySelectorAll("g.node").forEach((g) => {
      const m = /-flowchart-(.+)-\\d+$/.exec(g.id);
      if (!m) return;
      const id = ids ? ids.get(m[1]) || m[1] : m[1];
      nodes.set(id, g);
      g.__id = id;
      if (meta[id] && meta[id].kind) g.classList.add(meta[id].kind);
    });
    const raw = new Map([...nodes].map(([id, g]) => [/-flowchart-(.+)-\\d+$/.exec(g.id)[1], id]));
    svg.querySelectorAll("path[data-id^='L_'], path.flowchart-link").forEach((p) => {
      const core = (p.getAttribute("data-id") || "").replace(/^L_/, "").replace(/_\\d+$/, "");
      for (const [a, from] of raw) {
        const rest = core.slice(a.length + 1);
        if (core.startsWith(a + "_") && raw.has(rest)) { edges.push({ from, to: raw.get(rest), path: p, label: svg.querySelector('.edgeLabel [data-id="' + p.getAttribute("data-id") + '"]') }); break; }
      }
    });
    // Back edges were written reversed for layout; give them their real direction again.
    const given = b.__edges || [];
    edges.forEach((x) => {
      if (!given.some((e) => e.from === x.from && e.to === x.to) && given.some((e) => e.from === x.to && e.to === x.from)) {
        [x.from, x.to] = [x.to, x.from]; x.reversed = true;
      }
    });
    (b.__edges || []).forEach((e) => { if (!e.issue) return; edges.filter((x) => x.from === e.from && x.to === e.to).forEach((x) => x.path.classList.add("issue")); });
    // Zones, tinted in the order the source declares them.
    const order = [...src.matchAll(/^\\s*subgraph\\s+([^\\s\\[]+)/gm)].map((m) => m[1]);
    svg.querySelectorAll("g.cluster").forEach((g) => {
      const i = order.findIndex((id) => g.id.endsWith("-" + id) || g.id === id);
      const rect = g.querySelector("rect");
      if (rect) {
        rect.style.fill = "var(--zone-" + (((i < 0 ? 0 : i) % 4) + 1) + ")"; rect.setAttribute("rx", 10); rect.setAttribute("ry", 10);
        // Zone names sit top-left, like a section label, instead of centred.
        const label = g.querySelector(".cluster-label");
        if (label) {
          const m = /translate\\(\\s*([-\\d.]+)[ ,]+([-\\d.]+)/.exec(label.getAttribute("transform") || "");
          if (m) label.setAttribute("transform", "translate(" + (+rect.getAttribute("x") + 12) + ", " + m[2] + ")");
        }
      }
    });
    b.__graph = { nodes, edges, layer: svg };
    const detail = b.parentElement && b.parentElement.querySelector(":scope > .detail");
    svg.addEventListener("click", (e) => {
      const g = e.target.closest("g.node");
      if (!g || g.classList.contains("hot")) { light(b.__graph, [], [], true); if (detail) detail.innerHTML = detail.__hint || ""; return; }
      const near = edges.filter((x) => x.from === g.__id || x.to === g.__id);
      light(b.__graph, [g.__id, ...near.flatMap((x) => [x.from, x.to])], near.map((x) => [x.from, x.to]), false, g.__id);
      const m = meta[g.__id];
      if (detail && m) detail.innerHTML = "<b>" + esc(m.label || m.id) + "</b>" + (m.note ? " \\u2014 " + esc(m.note) : "") + (m.path ? '<span class="path">' + esc(m.path) + "</span>" : "");
    });
  }

  const shape = { start: ['(["', '"])'], end: ['(["', '"])'], decision: ['{"', '"}'], store: ['[("', '")]'], io: ['[/"', '"/]'] };
  const mq = (s) => String(s == null ? "" : s).replace(/&/g, "#amp;").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;");

  /**
   * diagram(target, { direction: "lr" | "tb", groups: [{ id, label, nodes: [ids] }], nodes: [{ id, label, note, path, kind }],
   * edges: [{ from, to, label, dashed, issue }], steps: [{ text, nodes, edges }] }), laid out by Mermaid.
   */
  function diagram(target, o) {
    const host = el(target);
    const nodes = o.nodes || [], edges = o.edges || [], groups = o.groups || [];
    const meta = {}, ids = new Map(), safe = new Map();
    nodes.forEach((n) => (meta[n.id] = n));
    const sid = (id) => {
      if (!safe.has(id)) { const s = "n" + safe.size; safe.set(id, s); ids.set(s, id); }
      return safe.get(id);
    };
    const def = (id) => {
      const n = meta[id] || { id };
      const [a, z] = shape[n.kind] || ['["', '"]'];
      return sid(id) + a + "<b>" + mq(n.label || n.id) + "</b>" + (n.note ? "<small>" + mq(n.note) + "</small>" : "") + z;
    };
    let src = "flowchart " + (o.direction === "tb" ? "TB" : "LR") + "\\n";
    const placed = new Set();
    groups.forEach((g, i) => {
      src += "subgraph z" + i + '["' + mq(g.label || g.id || "") + '"]\\n';
      if (g.direction) src += "  direction " + (g.direction === "tb" ? "TB" : "LR") + "\\n";
      (g.nodes || []).forEach((id) => { placed.add(id); src += "  " + def(id) + "\\n"; });
      src += "end\\n";
    });
    nodes.forEach((n) => { if (!placed.has(n.id)) src += def(n.id) + "\\n"; });
    // An arrow back into an earlier zone is laid out as if it pointed forward (head drawn at
    // the start), so returning to "Your computer" doesn't drag that box past every other zone.
    const zoneOf = new Map();
    groups.forEach((g, i) => (g.nodes || []).forEach((id) => zoneOf.set(id, i)));
    edges.forEach((e) => {
      const back = zoneOf.has(e.from) && zoneOf.has(e.to) && zoneOf.get(e.to) < zoneOf.get(e.from);
      const [a, b] = back ? [e.to, e.from] : [e.from, e.to];
      const arrow = back ? (e.dashed ? "<-.-" : "<--") : (e.dashed ? "-.->" : "-->");
      src += sid(a) + " " + arrow + (e.label ? '|"' + mq(e.label) + '"|' : "") + " " + sid(b) + "\\n";
    });
    host.innerHTML = "";
    const pre = document.createElement("pre");
    pre.className = "mermaid";
    pre.textContent = src;
    pre.__ids = ids; pre.__meta = meta; pre.__edges = edges;
    host.appendChild(pre);
    if (nodes.some((n) => n.note || n.path)) {
      const d = document.createElement("div");
      d.className = "detail";
      d.__hint = d.innerHTML = nodes.some((n) => n.path) ? "Click a box to see where it lives in the code." : "";
      host.appendChild(d);
    }
    if (o.steps && o.steps.length) steps(host, o.steps);
    return host;
  }

  /** compare(target, { before: { title, diagram | html }, after: { title, diagram | html } }): two sides, one picture each. */
  function compare(target, o) {
    const host = el(target);
    host.classList.add("compare");
    host.innerHTML = "";
    [[o.before || {}, "Before"], [o.after || {}, "After"]].forEach(([s, title]) => {
      const side = document.createElement("div");
      side.innerHTML = "<h2>" + esc(s.title || title) + "</h2>";
      const body = document.createElement("div");
      side.appendChild(body);
      host.appendChild(side);
      if (s.diagram) diagram(body, s.diagram); else body.innerHTML = s.html || "";
    });
    return host;
  }

  /** Old name: flowcharts are diagrams now, laid out by Mermaid. */
  function flowchart(target, o) {
    return diagram(target, { direction: o.direction === "lr" ? "lr" : "tb", nodes: o.nodes, edges: o.edges, groups: o.groups, steps: o.steps });
  }

  // ------------------------------------------------------------------------------------------------------- steps
  /** The boxes and arrows inside target: a Mermaid diagram's, else hand-made .node boxes and canvas.connect() arrows. */
  function graphOf(host) {
    const pre = host.matches && host.matches("pre.mermaid") ? host : host.querySelector("pre.mermaid");
    if (pre && pre.__graph) return pre.__graph;
    const nodes = new Map();
    (host === document.body ? document : host).querySelectorAll(".node[id]").forEach((n) => nodes.set(n.id, n));
    const idOf = (s) => (typeof s === "string" ? s.replace(/^#/, "") : s && s.id);
    return { nodes, edges: wires.map((w) => ({ from: idOf(w.from), to: idOf(w.to), path: w.path, label: w.text })), layer: layer() };
  }

  let moving = [];
  /** Lights up the given boxes and arrows, dims the rest, and sends a dot along each arrow; nothing given clears it. */
  function light(g, nodeIds, edgePairs, clear, hot) {
    moving.forEach((m) => { cancelAnimationFrame(m.raf); m.dot.remove(); });
    moving = [];
    const on = new Set(nodeIds);
    const pairs = edgePairs.map((e) => (typeof e === "string" ? e.split(/\\s*-?>\\s*/) : e));
    pairs.forEach(([a, b]) => { on.add(a); on.add(b); });
    const any = !clear && on.size > 0;
    g.nodes.forEach((n, id) => {
      n.classList.toggle("dim", any && !on.has(id));
      n.classList.toggle("on", any && on.has(id) && id !== hot);
      n.classList.toggle("hot", any && id === hot);
    });
    g.edges.forEach((e) => {
      const lit = any && pairs.some(([a, b]) => e.from === a && e.to === b);
      e.path.classList.toggle("hot", lit);
      e.path.classList.toggle("dim", any && !lit);
      if (e.label) e.label.classList && e.label.classList.toggle("dim", any && !lit);
      if (lit && !hot) {
        const dot = document.createElementNS(NS, "circle");
        dot.setAttribute("r", 5);
        dot.classList.add("dot");
        e.path.parentNode.appendChild(dot);
        const len = e.path.getTotalLength(), m = { dot, raf: 0 }, t0 = performance.now();
        const tick = (t) => {
          const k = ((t - t0) % 1600) / 1200;
          const p = e.path.getPointAtLength((e.reversed ? 1 - Math.min(1, k) : Math.min(1, k)) * len);
          dot.setAttribute("cx", p.x); dot.setAttribute("cy", p.y);
          dot.style.opacity = k > 1 ? 0 : 1;
          m.raf = requestAnimationFrame(tick);
        };
        m.raf = requestAnimationFrame(tick);
        moving.push(m);
      }
    });
  }

  /**
   * steps(target, [{ text, nodes: [ids], edges: [[from, to]] }]): numbered stops under a diagram; each lights up its boxes,
   * dims the rest and sends a dot along its arrows, with text as the caption.
   */
  function steps(target, list) {
    const host = el(target);
    const ui = document.createElement("div");
    ui.className = "walk";
    ui.innerHTML = '<div class="ctl"><button type="button" aria-label="Previous">\\u25C0</button><div class="stops"></div><button type="button" aria-label="Next">\\u25B6</button></div><div class="cap"></div>';
    host.appendChild(ui);
    const stops = list.map((_, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = i + 1;
      b.onclick = () => go(i);
      ui.querySelector(".stops").appendChild(b);
      return b;
    });
    let i = 0;
    const go = (j) => {
      i = Math.max(0, Math.min(list.length - 1, j));
      stops.forEach((b, k) => b.classList.toggle("on", k === i));
      ui.querySelector(".cap").innerHTML = list[i].text || "";
      light(graphOf(host), list[i].nodes || [], list[i].edges || []);
    };
    ui.querySelector(".ctl > button:first-child").onclick = () => go(i - 1);
    ui.querySelector(".ctl > button:last-child").onclick = () => go(i + 1);
    rendered.then(() => requestAnimationFrame(() => go(0)));
  }

  // ------------------------------------------------------------------------------------------- sequence diagrams
  /** sequence(target, { actors: ["UI", "Main", ...], messages: [{ from, to, label, reply, issue }] }); from === to is a self-call. */
  function sequence(target, o) {
    const host = el(target);
    host.classList.add("seq");
    responsive(host, (W) => {
      const actors = o.actors || [], msgs = o.messages || [], col = W / actors.length, top = 40, rowH = 36;
      const H = top + 20 + msgs.length * rowH + 10;
      const x = (a) => col * actors.indexOf(a) + col / 2;
      let g = '<defs><marker id="seq-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--color-ink)"/></marker></defs>';
      actors.forEach((a) => {
        const w = Math.min(col - 16, 22 + a.length * 7.5);
        g += '<line class="life" x1="' + x(a) + '" x2="' + x(a) + '" y1="' + top + '" y2="' + H + '"/><g class="actor"><rect x="' + (x(a) - w / 2) + '" y="4" width="' + w + '" height="' + (top - 8) + '" rx="8"/><text x="' + x(a) + '" y="' + (top / 2 + 4) + '" text-anchor="middle">' + esc(a) + "</text></g>";
      });
      msgs.forEach((m, i) => {
        const y = top + 26 + i * rowH, x1 = x(m.from), x2 = x(m.to);
        const cls = "msg" + (m.reply ? " reply" : "") + (m.issue ? " issue" : "");
        const label = '<tspan class="num">' + (i + 1) + ". </tspan>" + esc(m.label);
        g += x1 === x2
          ? '<g class="' + cls + '"><path d="M' + x1 + "," + (y - 6) + " h28 v14 h-26" + '" marker-end="url(#seq-ah)"/><text x="' + (x1 + 34) + '" y="' + (y + 4) + '">' + label + "</text></g>"
          : '<g class="' + cls + '"><line x1="' + x1 + '" x2="' + (x2 + (x2 > x1 ? -2 : 2)) + '" y1="' + y + '" y2="' + y + '" marker-end="url(#seq-ah)"/><text x="' + (x1 + x2) / 2 + '" y="' + (y - 6) + '" text-anchor="middle">' + label + "</text></g>";
      });
      host.innerHTML = svgOf(W, H, g);
    });
  }

  addEventListener("resize", draw);
  addEventListener("load", () => { later.forEach((f) => f()); draw(); });
  addEventListener("DOMContentLoaded", () => {
    players();
    new ResizeObserver(draw).observe(document.body);
  });
  const rendered = domReady.then(renderMermaid).catch(report);
  Promise.all([rendered, loaded])
    .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    .then(() => markReady());
  window.canvas = { connect, chart, diagram, compare, steps, flowchart, sequence, redraw: draw };
})();`;

/** What the agent is told about the kit; short, since it sits in the system prompt. */
export const KIT_REFERENCE = `The page is wrapped in a kit with the app's design. Write plain HTML with these, call the helpers from a <script> at the end, and add your own <style>, SVG or script for anything they don't cover.
- Text: h1, h2 (small caps label), h3, p.lead (muted intro), .muted, code, pre.
- Layout: .row (equal columns), .col, .grid-2, .grid-3, .card, .group (dashed box, first child .title).
- Boxes: .node with <b>name</b><small>note</small> and optional <span class="path">file:line</span>; .node.new for proposed, .node.bad for a problem; flowchart shapes .node.start, .end, .decision, .io, .store. Give each an id.
- Boxes and arrows: use canvas.diagram, never hand-placed boxes with arrows; it lays the graph out (Mermaid) so arrows don't cross boxes or clip labels. canvas.diagram("#el", { direction: "lr" | "tb", groups: [{ id, label, nodes: [ids] }], nodes: [{ id, label, note, path, kind: "start" | "end" | "decision" | "io" | "store" | "new" | "bad" }], edges: [{ from, to, label, dashed, issue }], steps: [{ text, nodes: [ids], edges: [[from, to]] }] }).
  - groups are places (your computer, the cloud, GitHub; a process, a package), drawn as tinted zones. Show about 7 boxes; put file paths in path, shown when a box is clicked, not in the label.
  - steps walk through it: each lights up its boxes, dims the rest and sends a dot along its arrows, with text as the caption. Use them for anything that happens in order (a request, a sync, a build).
  - You can also write Mermaid yourself in <pre class="mermaid">…</pre> (any diagram type), and canvas.steps("#el", [...]) on its box ids.
- Before and after: canvas.compare("#el", { before: { title, diagram | html }, after: { title, diagram | html } }), one picture per side; mark changes with kind "new" and "bad".
- Charts with axes, legend and hover values: canvas.chart("#el", { type: "line" | "area" | "bar" | "stacked" | "hbar" | "scatter" | "donut", labels: [...], series: [{ name, values: [...] }], xLabel, yLabel, format: "%" | "ms" | fn, height, min, notes: [{ at: label, text }] }). Scatter values are [x, y]; donut takes one series.
- Sequence diagrams: canvas.sequence("#el", { actors: ["UI", "Main"], messages: [{ from, to, label, reply, issue }] }).
- Status and takeaways: .badge (.new .bad .warn), .finding (.ok .note), table, .bar with <i style="width:40%">.
- Steps: a .steps list of [data-step] items plus <div class="player" data-for="#that-list"></div> to play through them.
- Colours as CSS variables: --color-ink, --color-body, --color-muted, --color-surface, --color-surface-card, --color-hairline, --color-primary (the one accent), --color-danger, and --series-1 to --series-6 for your own charts.`;

/** The agent's HTML as a full page with the kit in its head, and a theme's CSS (canvas-theme.ts) over the kit's tokens. */
export function canvasDocument(
  title: string,
  html: string,
  theme = '',
): string {
  const head = `<meta charset="utf-8"><style>${KIT_CSS}${theme}</style><script>${KIT_JS}</script>`;
  if (/<head[\s>]/i.test(html))
    return html.replace(/<head(\s[^>]*)?>/i, m => `${m}${head}`);
  if (/<html[\s>]/i.test(html))
    return html.replace(/<html(\s[^>]*)?>/i, m => `${m}<head>${head}</head>`);
  const escaped = title.replace(
    /[&<>]/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]!,
  );

  return `<!doctype html><html><head>${head}<title>${escaped}</title></head><body>${html}</body></html>`;
}
