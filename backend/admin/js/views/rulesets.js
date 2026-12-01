import { api } from "../api.js";
import {
  h, clear, icon, fmtNum, fmtScore, fmtDate, timeEl, statusTag, emptyState, errorState, skeletonRows,
  toast, setBusy, confirmDialog, itemsOf,
} from "../ui.js";
import { lineChart, legend } from "../charts.js";
import { latestPerVersion, METRIC_SERIES, comparisonTable, openRulesDrawer } from "./shared.js";

// Last build/evaluate result survives navigation within the session.
let panel = null; // { kind: "build"|"evaluate", version, parent, changelog, next, base, baseLabel }

export function render(root, ctx) {
  let alive = true;
  let disposeChart = null;
  let versions = [];
  let evals = [];

  const buildBtn = h("button", { class: "btn btn-primary" }, icon("sparkle", 16), "Build new version from dataset");
  const panelHost = h("div", {});
  const versionsHost = h("div", { class: "table-host" });
  const perfHost = h("div", {});

  clear(root).append(
    h("section", { class: "card build-card" },
      h("div", { class: "build-copy" },
        h("h2", { class: "card-title" }, "Improve detection"),
        h("p", { class: "muted t-sm" }, "Creates a draft from the active ruleset: rule weights are re-tuned against the dataset, rules with repeated false positives are disabled, and approved missed patterns become new rules. The draft is evaluated next to the active version — nothing changes for users until you activate it.")),
      buildBtn),
    panelHost,
    h("section", { class: "card card-flush" },
      h("div", { class: "card-toolbar" },
        h("div", {}, h("h2", { class: "card-title" }, "Versions"), h("p", { class: "card-sub" }, "Scores are macro averages from each version's latest evaluation.")),
        h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Refresh", title: "Refresh", onclick: () => load() }, icon("refresh", 16))),
      versionsHost),
    perfHost
  );

  buildBtn.addEventListener("click", async () => {
    setBusy(buildBtn, true, "Building and evaluating…");
    try {
      const res = await api.build();
      panel = {
        kind: "build",
        version: res.version,
        parent: res.parent_version,
        changelog: res.changelog || [],
        ruleCount: res.rule_count,
        next: res.evaluation,
        base: res.active_evaluation,
        baseLabel: res.parent_version != null ? `Active v${res.parent_version}` : "Active",
      };
      toast(`Draft v${res.version} built and evaluated.`, "success");
      await load();
      panelHost.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      toast(e.detail || e.message, "error", 6000);
    } finally {
      if (alive) setBusy(buildBtn, false);
    }
  });

  async function load() {
    clear(versionsHost).append(skeletonRows(4, 6));
    try {
      const [vs, ev] = await Promise.all([api.rulesets(), api.evaluations()]);
      if (!alive) return;
      versions = itemsOf(vs);
      evals = itemsOf(ev);
      drawPanel();
      drawVersions();
      drawPerformance();
    } catch (e) {
      if (!alive) return;
      clear(versionsHost).append(errorState(e, load));
    }
  }

  function activeVersion() {
    return versions.find((v) => v.status === "active")?.version ?? null;
  }

  function drawPanel() {
    clear(panelHost);
    if (!panel) return;
    const pv = versions.find((v) => v.version === panel.version);
    const isActive = pv?.status === "active";
    const closeBtn = h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Dismiss" }, icon("x", 16));
    closeBtn.addEventListener("click", () => { panel = null; drawPanel(); });
    const actions = h("div", { class: "panel-actions" },
      h("button", { class: "btn btn-secondary btn-sm", onclick: () => openRulesDrawer(panel.version) }, icon("eye", 14), "View rules"),
      !isActive && pv ? activateButton(pv, "btn-sm") : null,
      closeBtn);

    const sizeNote = panel.next && panel.base && panel.next.dataset_size !== panel.base.dataset_size
      ? ` Datasets differ (${fmtNum(panel.base.dataset_size)} vs ${fmtNum(panel.next.dataset_size)} entries) — re-evaluate both for a fair comparison.`
      : panel.next && panel.base ? ` Both scored on the same ${fmtNum(panel.next.dataset_size)} dataset entries.`
      : panel.next ? ` Scored on ${fmtNum(panel.next.dataset_size)} dataset entries.` : "";

    panelHost.append(h("section", { class: "card result-panel", "aria-live": "polite" },
      h("div", { class: "card-head" },
        h("div", {},
          h("h2", { class: "card-title" }, panel.kind === "build" ? `Draft v${panel.version} built${panel.parent != null ? ` from v${panel.parent}` : ""}` : `Evaluation of v${panel.version}`),
          h("p", { class: "card-sub" }, `${panel.kind === "build" ? `${fmtNum(panel.ruleCount)} rules. ` : ""}${panel.base ? `Compared with ${panel.baseLabel}.` : "No earlier version to compare with."}${sizeNote}`)),
        actions),
      panel.kind === "build"
        ? h("div", { class: "changelog" },
            h("h3", { class: "eyebrow" }, `Changelog · ${fmtNum(panel.changelog.length)} change${panel.changelog.length === 1 ? "" : "s"}`),
            panel.changelog.length
              ? h("ul", { class: "changelog-list" }, panel.changelog.map((c) => h("li", {}, String(c))))
              : h("p", { class: "muted t-sm" }, "No changes — the dataset doesn't suggest any adjustments yet. Approve more feedback first."))
        : null,
      h("h3", { class: "eyebrow" }, "Precision · recall · F1 by category"),
      comparisonTable(panel.base, panel.next, { baseLabel: panel.baseLabel, nextLabel: `v${panel.version}` })
    ));
  }

  function activateButton(v, size = "btn-sm") {
    const b = h("button", { class: `btn btn-primary ${size}` }, "Activate");
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const current = activeVersion();
      const f1 = v.latest_evaluation?.f1;
      const ok = await confirmDialog({
        title: `Activate ruleset v${v.version}?`,
        text: `Extensions will download v${v.version} on their next scan${current != null ? ` and v${current} will be archived` : ""}.${typeof f1 === "number" ? ` Its latest macro F1 is ${fmtScore(f1)}.` : " It hasn't been evaluated yet."}`,
        confirmLabel: `Activate v${v.version}`,
      });
      if (!ok) return;
      setBusy(b, true, "Activating…");
      try {
        await api.activate(v.version);
        toast(`Ruleset v${v.version} is now active.`, "success");
        ctx?.refreshShell?.();
        await load();
      } catch (err) {
        toast(err.detail || err.message, "error", 6000);
        if (alive) setBusy(b, false);
      }
    });
    return b;
  }

  function evaluateButton(v) {
    const b = h("button", { class: "btn btn-secondary btn-sm" }, "Evaluate");
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      setBusy(b, true, "Evaluating…");
      try {
        const res = await api.evaluate(v.version);
        const ev = itemsOf(await api.evaluations());
        const perV = latestPerVersion(ev);
        const act = activeVersion();
        // Baseline: active version, or the parent when evaluating the active one.
        const baseVersion = v.version === act ? v.parent_version : act;
        const base = perV.find((x) => x.ruleset_version === baseVersion) || null;
        panel = {
          kind: "evaluate",
          version: v.version,
          next: res,
          base,
          baseLabel: baseVersion != null ? `${baseVersion === act ? "Active " : ""}v${baseVersion}` : "Baseline",
        };
        toast(`v${v.version}: macro F1 ${fmtScore(res?.f1)} on ${fmtNum(res?.dataset_size)} entries.`, "success");
        await load();
        panelHost.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err) {
        toast(err.detail || err.message, "error", 6000);
        if (alive) setBusy(b, false);
      }
    });
    return b;
  }

  function drawVersions() {
    if (!versions.length) {
      clear(versionsHost).append(emptyState({ iconName: "layers", title: "No rulesets yet", text: "The server seeds v1 from extension/rules/default.json on first start." }));
      return;
    }
    const rows = versions.map((v) => {
      const ev = v.latest_evaluation;
      return h("tr", {},
        h("td", {}, h("strong", { class: "num" }, `v${v.version}`)),
        h("td", {}, statusTag(v.status)),
        h("td", { class: "col-num" }, `${fmtNum(v.enabled_rule_count ?? v.rule_count)}`, v.enabled_rule_count != null && v.enabled_rule_count !== v.rule_count ? h("span", { class: "subtle" }, ` / ${fmtNum(v.rule_count)}`) : null),
        h("td", {}, v.parent_version != null ? `v${v.parent_version}` : h("span", { class: "subtle" }, "—")),
        h("td", { class: "col-num" }, ev ? fmtScore(ev.precision) : h("span", { class: "subtle" }, "—")),
        h("td", { class: "col-num" }, ev ? fmtScore(ev.recall) : h("span", { class: "subtle" }, "—")),
        h("td", { class: "col-num" }, ev ? h("strong", {}, fmtScore(ev.f1)) : h("span", { class: "subtle" }, "—")),
        h("td", { class: "col-date" }, timeEl(v.created_at)),
        h("td", { class: "col-actions" }, h("div", { class: "row-actions" },
          h("button", { class: "btn btn-ghost btn-sm", onclick: () => openRulesDrawer(v.version) }, "Rules"),
          evaluateButton(v),
          v.status !== "active" ? activateButton(v) : null)));
    });
    clear(versionsHost).append(h("div", { class: "table-wrap" },
      h("table", { class: "table" },
        h("thead", {}, h("tr", {},
          h("th", {}, "Version"), h("th", {}, "Status"), h("th", { class: "col-num", title: "Enabled / total" }, "Rules"), h("th", {}, "Parent"),
          h("th", { class: "col-num" }, "Precision"), h("th", { class: "col-num" }, "Recall"), h("th", { class: "col-num" }, "F1"),
          h("th", {}, "Created"), h("th", { class: "col-actions" }, h("span", { class: "sr-only" }, "Actions")))),
        h("tbody", {}, rows))));
  }

  function drawPerformance() {
    if (disposeChart) { disposeChart(); disposeChart = null; }
    const perV = latestPerVersion(evals);
    const chartHost = h("div", { class: "chart-host" });
    clear(perfHost).append(h("section", { class: "card" },
      h("div", { class: "card-head" },
        h("div", {}, h("h2", { class: "card-title" }, "Performance across versions"),
          h("p", { class: "card-sub" }, `Macro precision, recall and F1 from each version's latest evaluation · ${fmtNum(evals.length)} evaluation${evals.length === 1 ? "" : "s"} recorded`)),
        perV.length ? legend(METRIC_SERIES) : null),
      perV.length ? chartHost : emptyState({ iconName: "trend", title: "No evaluations yet", text: "Run Evaluate on a version, or build a new one, to plot its scores here." }),
      perV.length ? h("details", { class: "data-table-toggle" },
        h("summary", {}, "Show as table"),
        h("div", { class: "table-wrap" }, h("table", { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Version"), h("th", { class: "col-num" }, "Precision"), h("th", { class: "col-num" }, "Recall"), h("th", { class: "col-num" }, "F1"), h("th", { class: "col-num" }, "Dataset"), h("th", {}, "Evaluated"))),
          h("tbody", {}, perV.map((e) => h("tr", {},
            h("td", {}, `v${e.ruleset_version}`), h("td", { class: "col-num" }, fmtScore(e.precision)), h("td", { class: "col-num" }, fmtScore(e.recall)),
            h("td", { class: "col-num" }, fmtScore(e.f1)), h("td", { class: "col-num" }, fmtNum(e.dataset_size)), h("td", {}, fmtDate(e.created_at)))))))) : null
    ));
    if (perV.length) {
      disposeChart = lineChart(chartHost, perV.map((e) => ({
        x: `v${e.ruleset_version}`, title: `v${e.ruleset_version} · ${fmtNum(e.dataset_size)} entries`,
        values: { f1: e.f1, precision: e.precision, recall: e.recall },
      })), METRIC_SERIES, { height: 240 });
    }
  }

  load();
  return () => { alive = false; if (disposeChart) disposeChart(); };
}
