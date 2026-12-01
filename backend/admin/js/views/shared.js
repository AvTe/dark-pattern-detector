// Pieces shared across views: evaluation helpers, comparison table, rules drawer.
import { api } from "../api.js";
import { h, clear, fmtScore, fmtNum, fmtDate, CATEGORIES, catTag, openDrawer, errorState, emptyState, itemsOf } from "../ui.js";

export const METRIC_SERIES = [
  { key: "f1", label: "F1", color: "var(--accent)", width: 2.5 },
  { key: "precision", label: "Precision", color: "var(--text-muted)", width: 1.5 },
  { key: "recall", label: "Recall", color: "var(--text-muted)", width: 1.5, dash: "4 4" },
];

/** Latest evaluation per ruleset version, sorted by version ascending. */
export function latestPerVersion(evals) {
  const by = new Map();
  for (const e of itemsOf(evals)) {
    if (e == null || e.ruleset_version == null) continue;
    const prev = by.get(e.ruleset_version);
    if (!prev || String(e.created_at) >= String(prev.created_at)) by.set(e.ruleset_version, e);
  }
  return [...by.values()].sort((a, b) => a.ruleset_version - b.ruleset_version);
}

function delta(a, b) {
  if (typeof a !== "number" || typeof b !== "number") return h("span", { class: "subtle" }, "—");
  const d = b - a;
  const txt = `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(2)}`;
  return h("span", { class: `delta num ${d > 0.004 ? "is-up" : d < -0.004 ? "is-down" : ""}` }, txt);
}

/**
 * Per-category P/R/F1 comparison. base = active evaluation (may be null), next = candidate.
 */
export function comparisonTable(base, next, { baseLabel, nextLabel }) {
  if (!base) return metricsTable(next);
  const row = (label, b, n, strong = false) => h("tr", { class: strong ? "is-total" : "" },
    h("td", {}, label),
    ...["precision", "recall", "f1"].map((k) => h("td", { class: "col-num muted" }, fmtScore(b?.[k]))),
    ...["precision", "recall", "f1"].map((k) => h("td", { class: "col-num" }, fmtScore(n?.[k]))),
    h("td", { class: "col-num" }, delta(b?.f1, n?.f1))
  );
  return h("div", { class: "table-wrap" },
    h("table", { class: "table table-compare" },
      h("thead", {},
        h("tr", {}, h("th", {}), h("th", { colspan: 3, class: "th-group" }, baseLabel), h("th", { colspan: 3, class: "th-group" }, nextLabel), h("th", {})),
        h("tr", {}, h("th", {}, "Category"), ...["P", "R", "F1", "P", "R", "F1"].map((x) => h("th", { class: "col-num" }, x)), h("th", { class: "col-num" }, "Δ F1"))),
      h("tbody", {},
        CATEGORIES.map((c) => row(catTag(c.id), base?.metrics?.[c.id], next?.metrics?.[c.id])),
        row(h("strong", {}, "Macro average"), base, next, true)
      )
    ),
  );
}

/** Single evaluation: per-category TP/FP/FN + P/R/F1. */
export function metricsTable(ev) {
  const cells = (m) => [
    ...["tp", "fp", "fn"].map((k) => h("td", { class: "col-num muted" }, m?.[k] ?? "—")),
    ...["precision", "recall", "f1"].map((k) => h("td", { class: "col-num" }, fmtScore(m?.[k]))),
  ];
  return h("div", { class: "table-wrap" },
    h("table", { class: "table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Category"), ...["TP", "FP", "FN", "Precision", "Recall", "F1"].map((x) => h("th", { class: "col-num" }, x)))),
      h("tbody", {},
        CATEGORIES.map((c) => h("tr", {}, h("td", {}, catTag(c.id)), ...cells(ev?.metrics?.[c.id]))),
        h("tr", { class: "is-total" }, h("td", {}, h("strong", {}, "Macro average")),
          h("td", {}), h("td", {}), h("td", {}),
          ...["precision", "recall", "f1"].map((k) => h("td", { class: "col-num" }, fmtScore(ev?.[k])))))));
}

export function evalSummary(e) {
  if (!e) return null;
  return h("p", { class: "muted t-xs" }, `Evaluated ${fmtDate(e.created_at)} on ${fmtNum(e.dataset_size)} dataset entries`);
}

/** Drawer listing every rule of a ruleset version. */
export function openRulesDrawer(version) {
  const d = openDrawer({ title: `Ruleset v${version}`, wide: true });
  d.foot.remove();
  const load = async () => {
    clear(d.body).append(h("span", { class: "skeleton skeleton-block" }));
    try {
      const doc = await api.ruleset(version);
      const rules = Array.isArray(doc?.rules) ? doc.rules : [];
      const enabled = rules.filter((r) => r.enabled !== false).length;
      clear(d.body).append(
        h("p", { class: "muted t-sm" }, `${fmtNum(rules.length)} rules · ${fmtNum(enabled)} enabled · threshold ${fmtScore(doc?.threshold)}. Patterns are case-insensitive regular expressions.`),
        rules.length
          ? h("ul", { class: "rule-list" }, rules.map((r) =>
              h("li", { class: `rule${r.enabled === false ? " is-disabled" : ""}` },
                h("div", { class: "rule-head" },
                  catTag(r.category),
                  h("span", { class: "mono t-xs muted truncate" }, r.id),
                  h("span", { class: "rule-weight num", title: "Weight" }, fmtScore(r.weight))),
                h("code", { class: "rule-pattern mono" }, r.pattern),
                h("p", { class: "t-sm muted" }, r.reason || ""),
                h("div", { class: "rule-meta" },
                  h("span", { class: "tag" }, r.enabled === false ? "Disabled" : "Enabled"),
                  h("span", { class: "tag" }, `Source: ${r.source || "—"}`)))))
          : emptyState({ iconName: "layers", title: "No rules in this version" })
      );
    } catch (e) {
      clear(d.body).append(errorState(e, load));
    }
  };
  load();
  return d;
}
