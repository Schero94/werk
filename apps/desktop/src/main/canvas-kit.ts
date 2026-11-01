/**
 * The design kit every canvas page is wrapped in: the app's tokens, a few classes and helpers, so the agent writes plain
 * HTML that looks like Rokura. Token values mirror renderer/src/styles/themes/n8n.css (the app's one theme); keep them in
 * step when it changes. The kit's reference for the agent is KIT_REFERENCE, in the tool's system prompt section.
 */

const KIT_CSS = `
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
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; background: var(--color-canvas); color: var(--color-body); font: 13px/1.5 var(--font-sans); position: relative; }
h1 { font-size: 18px; color: var(--color-ink); margin: 0 0 4px; font-weight: 600; }
h2 { font-size: 11px; margin: 0 0 8px; color: var(--color-muted); font-weight: 500; text-transform: uppercase; letter-spacing: .05em; }
h3 { font-size: 13px; margin: 0 0 4px; color: var(--color-ink); font-weight: 600; }
p { margin: 0 0 8px; } p.lead { color: var(--color-muted); margin: 0 0 20px; }
code, .mono { font-family: var(--font-mono); font-size: 12px; }
pre { font-family: var(--font-mono); font-size: 12px; background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-control); padding: 10px 12px; overflow: auto; margin: 0; }
.muted { color: var(--color-muted); }

.row { display: flex; gap: 16px; align-items: stretch; } .row > * { flex: 1; min-width: 0; }
.col { display: flex; flex-direction: column; gap: 12px; }
.grid-2, .grid-3 { display: grid; gap: 16px; } .grid-2 { grid-template-columns: repeat(2, 1fr); } .grid-3 { grid-template-columns: repeat(3, 1fr); }
.card { background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-card); padding: 14px; }
.group { border: 1px dashed var(--color-hairline-strong); border-radius: var(--radius-card); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.group > .title { font-size: 11px; color: var(--color-muted); text-transform: uppercase; letter-spacing: .05em; }

.node { background: var(--color-surface); border: 1px solid var(--color-hairline); border-radius: var(--radius-control); padding: 8px 10px; cursor: pointer; transition: opacity .15s, border-color .15s, box-shadow .15s; position: relative; z-index: 1; }
.node b { display: block; font-weight: 600; color: var(--color-ink); } .node small { color: var(--color-muted); display: block; }
.node .path { font-family: var(--font-mono); font-size: 11px; color: var(--color-muted-soft); }
.node.hot { border-color: var(--color-ink); box-shadow: 0 0 0 1px var(--color-ink); } .node.dim { opacity: .3; }
.node.bad { border-color: var(--color-danger); } .node.new { border-color: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }

.badge { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--color-surface-card); color: var(--color-muted); }
.badge.new { background: var(--color-primary); color: var(--color-on-primary); }
.badge.bad { background: var(--color-error-soft); color: var(--color-error-ink); }
.badge.warn { background: var(--color-warning-soft); color: var(--color-warning-ink); }
.finding { border-left: 3px solid var(--color-danger); padding: 6px 10px; background: var(--color-surface); border-radius: 0 6px 6px 0; }
.finding.ok { border-color: var(--color-primary); } .finding.note { border-color: var(--color-hairline-strong); }

table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--color-hairline); }
th { font-weight: 500; color: var(--color-muted); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }

.bar { height: 8px; border-radius: var(--radius-pill); background: var(--color-surface-card); overflow: hidden; }
.bar > i { display: block; height: 100%; background: var(--color-primary); }

.steps { display: flex; flex-direction: column; gap: 6px; }
.steps [data-step] { opacity: .35; transition: opacity .2s; } .steps [data-step].on { opacity: 1; }
.player { display: flex; gap: 8px; align-items: center; margin: 8px 0; }
button { font: inherit; color: var(--color-ink); background: var(--color-surface); border: 1px solid var(--color-hairline-strong); border-radius: var(--radius-control); padding: 3px 10px; cursor: pointer; }
button:hover { background: var(--color-surface-card); }

svg.wires { position: absolute; inset: 0; width: 100%; pointer-events: none; overflow: visible; z-index: 0; color: var(--color-muted-soft); }
svg.wires path { fill: none; stroke: currentColor; stroke-width: 1.3; }
svg.wires path.issue { stroke: var(--color-danger); stroke-dasharray: 4 3; }
svg.wires path.hot { stroke: var(--color-ink); stroke-width: 2; }
svg.wires text { fill: var(--color-muted); font-size: 10px; paint-order: stroke; stroke: var(--color-canvas); stroke-width: 3px; }
svg.wires path.dashed { stroke-dasharray: 4 3; }

/* Flowcharts: rows of nodes, top to bottom (or left to right with .flow.lr). */
.flow { display: flex; flex-direction: column; gap: 44px; align-items: center; }
.flow.lr { flex-direction: row; gap: 64px; }
.flow-row { display: flex; gap: 28px; justify-content: center; align-items: center; flex-wrap: wrap; }
.flow.lr .flow-row { flex-direction: column; gap: 20px; }
.flow .node { min-width: 120px; max-width: 240px; text-align: center; }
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
`;

const KIT_JS = `(() => {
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
    if (!wires.length) return;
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

  // -------------------------------------------------------------------------------------------------- flowcharts
  /**
   * flowchart(target, { direction: "tb" | "lr", nodes: [{ id, label, note, kind: "start" | "end" | "decision" | "io" | "store" | "new" | "bad", row }],
   * edges: [{ from, to, label, issue, dashed }] }). Rows come from the edges when not given.
   */
  function flowchart(target, o) {
    const host = el(target);
    const nodes = o.nodes || [], edges = o.edges || [];
    // Each node's row is its longest path from a start; edges that loop back are found first and left out.
    const rank = {}, fixed = new Set(), back = new Set(), onPath = new Set(), done = new Set();
    nodes.forEach((n) => { if (n.row != null) { rank[n.id] = n.row; fixed.add(n.id); } });
    const incoming = {};
    edges.forEach((e) => (incoming[e.to] = (incoming[e.to] || 0) + 1));
    const order = nodes.map((n) => n.id);
    const findBack = (id) => {
      onPath.add(id);
      edges.forEach((e, i) => {
        if (e.from !== id) return;
        if (onPath.has(e.to)) back.add(i);
        else if (!done.has(e.to)) findBack(e.to);
      });
      onPath.delete(id);
      done.add(id);
    };
    order.filter((id) => !incoming[id]).concat(order).forEach((id) => { if (!done.has(id)) findBack(id); });
    order.forEach((id) => { if (!fixed.has(id)) rank[id] = 0; });
    for (let pass = 0; pass < nodes.length; pass++) {
      let moved = false;
      edges.forEach((e, i) => {
        if (back.has(i) || fixed.has(e.to) || rank[e.from] == null) return;
        if (rank[e.to] < rank[e.from] + 1) { rank[e.to] = rank[e.from] + 1; moved = true; }
      });
      if (!moved) break;
    }
    const rows = [];
    nodes.forEach((n) => (rows[rank[n.id]] = rows[rank[n.id]] || []).push(n));
    host.innerHTML = '<div class="flow' + (o.direction === "lr" ? " lr" : "") + '">' + rows.filter(Boolean).map((r) => '<div class="flow-row">' + r.map((n) =>
      '<div class="node ' + esc(n.kind || "") + '" id="' + esc(n.id) + '"><b>' + esc(n.label || n.id) + "</b>" + (n.note ? "<small>" + esc(n.note) + "</small>" : "") + (n.path ? '<span class="path">' + esc(n.path) + "</span>" : "") + "</div>").join("") + "</div>").join("") + "</div>";
    edges.forEach((e, i) => connect("#" + CSS.escape(e.from), "#" + CSS.escape(e.to), { label: e.label, issue: e.issue, dashed: e.dashed || back.has(i) }));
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
  window.canvas = { connect, chart, flowchart, sequence, redraw: draw };
})();`;

/** What the agent is told about the kit; short, since it sits in the system prompt. */
export const KIT_REFERENCE = `The page is wrapped in a kit with the app's design. Write plain HTML with these, call the helpers from a <script> at the end, and add your own <style>, SVG or script for anything they don't cover.
- Text: h1, h2 (small caps label), h3, p.lead (muted intro), .muted, code, pre.
- Layout: .row (equal columns), .col, .grid-2, .grid-3, .card, .group (dashed box, first child .title).
- Boxes: .node with <b>name</b><small>note</small> and optional <span class="path">file:line</span>; .node.new for proposed, .node.bad for a problem; flowchart shapes .node.start, .end, .decision, .io, .store. Give each an id.
- Arrows between any elements: canvas.connect("#from", "#to", { label, issue, dashed }). They follow layout; clicking a node highlights its neighbours.
- Flowcharts laid out for you: canvas.flowchart("#el", { direction: "tb" | "lr", nodes: [{ id, label, note, path, kind: "start" | "end" | "decision" | "io" | "store" | "new" | "bad" }], edges: [{ from, to, label, issue, dashed }] }). Loops are fine; give a node row: n to pin it.
- Charts with axes, legend and hover values: canvas.chart("#el", { type: "line" | "area" | "bar" | "stacked" | "hbar" | "scatter" | "donut", labels: [...], series: [{ name, values: [...] }], xLabel, yLabel, format: "%" | "ms" | fn, height, min, notes: [{ at: label, text }] }). Scatter values are [x, y]; donut takes one series.
- Sequence diagrams: canvas.sequence("#el", { actors: ["UI", "Main"], messages: [{ from, to, label, reply, issue }] }).
- Status and takeaways: .badge (.new .bad .warn), .finding (.ok .note), table, .bar with <i style="width:40%">.
- Steps: a .steps list of [data-step] items plus <div class="player" data-for="#that-list"></div> to play through them.
- Colours as CSS variables: --color-ink, --color-body, --color-muted, --color-surface, --color-surface-card, --color-hairline, --color-primary (the one accent), --color-danger, and --series-1 to --series-6 for your own charts.`;

/** The agent's HTML as a full page with the kit in its head. */
export function canvasDocument(title: string, html: string): string {
  const head = `<meta charset="utf-8"><style>${KIT_CSS}</style><script>${KIT_JS}</script>`;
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
