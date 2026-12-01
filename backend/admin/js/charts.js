// Hand-written SVG/HTML charts. Each chart re-renders on container resize.
import { h, clear, fmtNum, fmtDay, parseDay } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, style) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (style) Object.assign(el.style, style);
  return el;
}

function tooltipFor(host) {
  let tip = host.querySelector(":scope > .chart-tip");
  if (!tip) {
    tip = h("div", { class: "chart-tip", role: "presentation" });
    host.append(tip);
  }
  return {
    show(x, y, title, rows) {
      clear(tip);
      tip.append(h("div", { class: "chart-tip-title" }, title));
      for (const r of rows) {
        tip.append(h("div", { class: "chart-tip-row" },
          r.color ? h("span", { class: "dot", style: { "--c": r.color } }) : null,
          h("span", { class: "muted" }, r.label),
          h("strong", { class: "num" }, r.value)));
      }
      tip.classList.add("is-visible");
      const hostW = host.clientWidth;
      const tw = tip.offsetWidth;
      const left = Math.min(Math.max(x - tw / 2, 0), hostW - tw);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(y - tip.offsetHeight - 10, 0)}px`;
    },
    hide() { tip.classList.remove("is-visible"); },
  };
}

function observe(host, draw) {
  let lastW = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.floor(host.clientWidth);
    if (w && w !== lastW) { lastW = w; draw(w); }
  });
  ro.observe(host);
  return () => ro.disconnect();
}

function niceMax(v) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

/**
 * Horizontal bar list (HTML). rows: [{ id, label, value, cls }]
 * Category identity is always carried by the text label, color is secondary.
 */
export function barList(rows, { total, formatValue = fmtNum } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = total ?? rows.reduce((a, r) => a + r.value, 0);
  return h("ul", { class: "barlist" }, rows.map((r) =>
    h("li", { class: `barlist-row ${r.cls || ""}` },
      h("div", { class: "barlist-meta" },
        h("span", { class: "barlist-label" }, r.cls ? h("span", { class: "dot" }) : null, r.label),
        h("span", { class: "barlist-value num" }, formatValue(r.value),
          sum > 0 ? h("span", { class: "subtle" }, ` · ${Math.round((r.value / sum) * 100)}%`) : null)
      ),
      h("div", { class: "barlist-track", role: "presentation" },
        h("div", { class: "barlist-fill", style: { width: r.value > 0 ? `max(4px, ${(r.value / max) * 100}%)` : "0" } }))
    )
  ));
}

/** Daily column chart. days: [{date:"YYYY-MM-DD", count}] */
export function columnChart(host, days, { height = 200, unit = "items" } = {}) {
  host.classList.add("chart");
  const tip = tooltipFor(host);
  const data = days.map((d) => ({ date: parseDay(d.date), count: Number(d.count) || 0 }));
  return observe(host, (W) => {
    host.querySelector("svg")?.remove();
    const padL = 28, padR = 4, padT = 8, padB = 24;
    const iw = W - padL - padR, ih = height - padT - padB;
    const max = niceMax(Math.max(...data.map((d) => d.count), 0));
    const svg = s("svg", { width: W, height, viewBox: `0 0 ${W} ${height}`, role: "img", "aria-label": `Bar chart of ${unit} per day` });
    // grid
    for (const t of [0, 0.5, 1]) {
      const y = padT + ih - ih * t;
      svg.append(s("line", { x1: padL, x2: W - padR, y1: y, y2: y }, { stroke: "var(--border)", strokeWidth: 1 }));
      const lbl = s("text", { x: padL - 8, y: y + 4, "text-anchor": "end" }, { fill: "var(--text-subtle)", fontSize: "11px" });
      lbl.textContent = fmtNum(Math.round(max * t));
      svg.append(lbl);
    }
    const slot = iw / Math.max(data.length, 1);
    const bw = Math.max(4, Math.min(22, slot * 0.46));
    data.forEach((d, i) => {
      const cx = padL + slot * i + slot / 2;
      const bh = d.count > 0 ? Math.max(3, (d.count / max) * ih) : 0;
      const y = padT + ih - bh;
      if (bh > 0) {
        const r = Math.min(4, bw / 2);
        // rounded top, square base
        svg.append(s("path", {
          d: `M${cx - bw / 2},${padT + ih} V${y + r} Q${cx - bw / 2},${y} ${cx - bw / 2 + r},${y} H${cx + bw / 2 - r} Q${cx + bw / 2},${y} ${cx + bw / 2},${y + r} V${padT + ih} Z`,
        }, { fill: "var(--accent)" }));
      } else {
        svg.append(s("line", { x1: cx - bw / 2, x2: cx + bw / 2, y1: padT + ih, y2: padT + ih }, { stroke: "var(--border-strong)", strokeWidth: 2, strokeLinecap: "round" }));
      }
      const every = slot < 34 ? (slot < 20 ? 4 : 2) : 1;
      if ((data.length - 1 - i) % every === 0) {
        const t = s("text", { x: cx, y: height - 6, "text-anchor": "middle" }, { fill: "var(--text-subtle)", fontSize: "11px" });
        t.textContent = fmtDay(d.date);
        svg.append(t);
      }
      // hit target spanning full slot height
      const hit = s("rect", { x: padL + slot * i, y: padT, width: slot, height: ih, fill: "transparent" });
      hit.addEventListener("mouseenter", () => tip.show(cx, y, fmtDay(d.date), [{ label: unit, value: fmtNum(d.count) }]));
      hit.addEventListener("mouseleave", () => tip.hide());
      svg.append(hit);
    });
    host.prepend(svg);
  });
}

/**
 * Line chart over ordinal x (ruleset versions). Values in [0,1].
 * points: [{ x: "v1", values: { f1: .8, precision: .7 } }]
 * series: [{ key, label, color, dash?, width? }]
 */
export function lineChart(host, points, series, { height = 220, formatValue = (v) => v.toFixed(2), compact = false } = {}) {
  host.classList.add("chart");
  const tip = tooltipFor(host);
  return observe(host, (W) => {
    host.querySelector("svg")?.remove();
    const padL = compact ? 8 : 34, padR = compact ? 8 : 16, padT = 12, padB = compact ? 22 : 26;
    const iw = W - padL - padR, ih = height - padT - padB;
    const n = points.length;
    const xAt = (i) => (n <= 1 ? padL + iw / 2 : padL + (iw * i) / (n - 1));
    const yAt = (v) => padT + ih - ih * Math.max(0, Math.min(1, v));
    const svg = s("svg", { width: W, height, viewBox: `0 0 ${W} ${height}`, role: "img", "aria-label": "Line chart of evaluation metrics per ruleset version" });

    for (const t of compact ? [0, 1] : [0, 0.25, 0.5, 0.75, 1]) {
      const y = yAt(t);
      svg.append(s("line", { x1: padL, x2: W - padR, y1: y, y2: y }, { stroke: "var(--border)", strokeWidth: 1, strokeDasharray: t === 0 ? "" : "2 4" }));
      if (!compact) {
        const lbl = s("text", { x: padL - 8, y: y + 4, "text-anchor": "end" }, { fill: "var(--text-subtle)", fontSize: "11px" });
        lbl.textContent = t.toFixed(t === 0 || t === 1 ? 0 : 2);
        svg.append(lbl);
      }
    }
    points.forEach((p, i) => {
      const t = s("text", { x: xAt(i), y: height - 6, "text-anchor": n <= 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, { fill: "var(--text-subtle)", fontSize: "11px" });
      t.textContent = p.x;
      if (n <= 8 || i % Math.ceil(n / 8) === 0 || i === n - 1) svg.append(t);
    });

    for (const ser of series) {
      const pts = points.map((p, i) => [xAt(i), yAt(p.values[ser.key] ?? 0)]);
      if (pts.length > 1) {
        svg.append(s("polyline", { points: pts.map((q) => q.join(",")).join(" "), fill: "none" }, {
          stroke: ser.color, strokeWidth: ser.width || 2, strokeLinejoin: "round", strokeLinecap: "round", strokeDasharray: ser.dash || "",
        }));
      }
      pts.forEach(([x, y]) => svg.append(s("circle", { cx: x, cy: y, r: compact ? 3 : 4 }, { fill: ser.color, stroke: "var(--surface)", strokeWidth: 2 })));
    }

    // crosshair + tooltip
    const cross = s("line", { y1: padT, y2: padT + ih, x1: 0, x2: 0 }, { stroke: "var(--border-strong)", strokeWidth: 1, opacity: 0 });
    svg.append(cross);
    const hit = s("rect", { x: padL - 10, y: 0, width: iw + 20, height, fill: "transparent" });
    hit.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      let idx = 0, best = Infinity;
      points.forEach((_, i) => { const d = Math.abs(xAt(i) - mx); if (d < best) { best = d; idx = i; } });
      const p = points[idx];
      cross.setAttribute("x1", xAt(idx)); cross.setAttribute("x2", xAt(idx)); cross.style.opacity = 1;
      const topY = Math.min(...series.map((ser) => yAt(p.values[ser.key] ?? 0)));
      tip.show(xAt(idx), topY, p.title || p.x, series.map((ser) => ({ label: ser.label, value: formatValue(p.values[ser.key] ?? 0), color: ser.color })));
    });
    hit.addEventListener("mouseleave", () => { cross.style.opacity = 0; tip.hide(); });
    svg.append(hit);
    host.prepend(svg);
  });
}

export function legend(series) {
  return h("div", { class: "legend" }, series.map((ser) =>
    h("span", { class: "legend-item" },
      h("span", { class: `legend-swatch${ser.dash ? " is-dashed" : ""}`, style: { "--c": ser.color } }),
      ser.label)));
}
