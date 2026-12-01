import { api } from "../api.js";
import { h, clear, icon, fmtNum, fmtScore, CATEGORIES, FEEDBACK_TYPES, emptyState, errorState, itemsOf } from "../ui.js";
import { barList, columnChart, lineChart, legend } from "../charts.js";
import { latestPerVersion, METRIC_SERIES } from "./shared.js";

export function render(root) {
  const disposers = [];
  let alive = true;

  function skeleton() {
    clear(root).append(
      h("section", { class: "card kpis" }, Array.from({ length: 5 }, () =>
        h("div", { class: "kpi" }, h("span", { class: "skeleton", style: { width: "50%" } }), h("span", { class: "skeleton skeleton-lg" })))),
      h("div", { class: "grid" },
        h("section", { class: "card span-8" }, h("span", { class: "skeleton skeleton-block" })),
        h("section", { class: "card span-4" }, h("span", { class: "skeleton skeleton-block" })))
    );
  }

  async function load() {
    skeleton();
    let stats, evals;
    try {
      [stats, evals] = await Promise.all([api.stats(), api.evaluations().catch(() => [])]);
    } catch (e) {
      if (!alive) return;
      clear(root).append(h("section", { class: "card" }, errorState(e, load)));
      return;
    }
    if (!alive) return;
    draw(stats, itemsOf(evals));
  }

  function draw(stats, evals) {
    disposers.splice(0).forEach((d) => d());
    const t = stats.totals || {};
    const perVersion = latestPerVersion(evals);
    const activeEval = perVersion.find((e) => e.ruleset_version === stats.active_version);

    const kpis = h("section", { class: "card kpis", "aria-label": "Key figures" },
      kpi("Pages scanned", fmtNum(t.scans), "Reported by the extension"),
      kpi("Detections", fmtNum(t.detections), t.scans ? `${(t.detections / t.scans).toFixed(1)} per scan on average` : "No scans yet"),
      kpi("Pending feedback", fmtNum(t.pending), `${fmtNum(t.feedback)} received · ${fmtNum(t.approved)} approved`, t.pending ? { href: "#/feedback", label: "Review" } : null),
      kpi("Dataset entries", fmtNum(t.dataset), "Seed + approved feedback", { href: "#/dataset", label: "Browse" }),
      kpi("Active ruleset", stats.active_version != null ? `v${stats.active_version}` : "—",
        activeEval ? `Macro F1 ${fmtScore(activeEval.f1)} on ${fmtNum(activeEval.dataset_size)} examples` : "Not evaluated yet",
        { href: "#/rulesets", label: "Manage" })
    );

    // Feedback per day
    const days = Array.isArray(stats.feedback_by_day) ? stats.feedback_by_day : [];
    const dayTotal = days.reduce((a, d) => a + (Number(d.count) || 0), 0);
    const chartHost = h("div", { class: "chart-host" });
    const feedbackCard = h("section", { class: "card span-8" },
      h("div", { class: "card-head" },
        h("div", {}, h("h2", { class: "card-title" }, "Feedback received"), h("p", { class: "card-sub" }, "Last 14 days, all types")),
        h("div", { class: "stat-inline" }, h("span", { class: "stat-inline-num num" }, fmtNum(dayTotal)), h("span", { class: "muted t-xs" }, "in 14 days"))),
      days.length && dayTotal > 0 ? chartHost : emptyState({ iconName: "inbox", title: "No feedback in the last 14 days", text: "Feedback appears here when users mark detections as correct, incorrect or report a missed pattern from the extension." })
    );
    if (days.length && dayTotal > 0) disposers.push(columnChart(chartHost, days, { unit: "feedback" }));

    // Detections by category
    const byCat = stats.detections_by_category || {};
    const catRows = CATEGORIES.map((c) => ({ id: c.id, label: c.label, value: Number(byCat[c.id]) || 0, cls: `cat-${c.id}` }));
    const catTotal = catRows.reduce((a, r) => a + r.value, 0);
    const catCard = h("section", { class: "card span-4" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", { class: "card-title" }, "Detections by category"), h("p", { class: "card-sub" }, `${fmtNum(catTotal)} total`))),
      catTotal > 0 ? barList(catRows) : emptyState({ iconName: "search", title: "No detections yet", text: "Scan a page with the extension to see categories here." })
    );

    // Quality across versions
    const qualityHost = h("div", { class: "chart-host" });
    const qualityCard = h("section", { class: "card span-5" },
      h("div", { class: "card-head" },
        h("div", {}, h("h2", { class: "card-title" }, "Detection quality"), h("p", { class: "card-sub" }, "Macro scores per ruleset version (latest evaluation)")),
        h("a", { class: "btn btn-ghost btn-sm", href: "#/rulesets" }, "Details", icon("chevron-right", 14))),
      perVersion.length ? [qualityHost, legend(METRIC_SERIES)] : emptyState({ iconName: "trend", title: "No evaluations yet", text: "Evaluate a ruleset version to start tracking precision, recall and F1." })
    );
    if (perVersion.length) {
      disposers.push(lineChart(qualityHost, perVersion.map((e) => ({ x: `v${e.ruleset_version}`, title: `Ruleset v${e.ruleset_version}`, values: { f1: e.f1, precision: e.precision, recall: e.recall } })), METRIC_SERIES, { height: 180 }));
    }

    // Top domains
    const domains = Array.isArray(stats.top_domains) ? stats.top_domains : [];
    const domCard = h("section", { class: "card span-4" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", { class: "card-title" }, "Top domains"), h("p", { class: "card-sub" }, "Pages scanned · detections"))),
      domains.length
        ? h("ol", { class: "rank-list" }, domains.map((d, i) =>
            h("li", {},
              h("span", { class: "rank num subtle" }, String(i + 1).padStart(2, "0")),
              h("a", { class: "truncate", href: `#/history?domain=${encodeURIComponent(d.domain)}` }, d.domain),
              h("span", { class: "num rank-val" }, fmtNum(d.count), h("span", { class: "subtle" }, ` · ${fmtNum(d.detections ?? 0)}`)))))
        : emptyState({ iconName: "overview", title: "No domains yet", text: "Domains appear after the first scan." })
    );

    // Feedback by type
    const byType = stats.feedback_by_type || {};
    const typeRows = FEEDBACK_TYPES.map((tp) => ({ id: tp.id, label: tp.label, value: Number(byType[tp.id]) || 0 }));
    const typeTotal = typeRows.reduce((a, r) => a + r.value, 0);
    const typeCard = h("section", { class: "card span-3" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", { class: "card-title" }, "Feedback by type"), h("p", { class: "card-sub" }, `${fmtNum(typeTotal)} total`))),
      typeTotal > 0 ? barList(typeRows) : emptyState({ iconName: "inbox", title: "Nothing yet", text: "" })
    );

    clear(root).append(
      kpis,
      h("div", { class: "grid" }, feedbackCard, catCard, qualityCard, domCard, typeCard),
      pipelineCard()
    );
  }

  load();
  return () => { alive = false; disposers.forEach((d) => d()); };
}

function kpi(label, value, sub, link) {
  return h("div", { class: "kpi" },
    h("div", { class: "kpi-label" }, h("span", {}, label), link ? h("a", { class: "kpi-link", href: link.href }, link.label, icon("arrow-right", 12)) : null),
    h("div", { class: "kpi-value num" }, value),
    h("div", { class: "kpi-sub" }, sub));
}

function pipelineCard() {
  const steps = [
    ["inbox", "Users report", "Correct, incorrect, wrong category or missed — sent from the extension popup."],
    ["shield", "Auto-validated", "Required fields, duplicates (24h) and rate limits are enforced; consensus and detection matches are recorded."],
    ["check", "You review", "Pending items are approved with a label or rejected. Only approved feedback becomes a dataset entry."],
    ["layers", "Build a draft", "Rule weights are re-tuned on the dataset, noisy rules disabled and missed phrases mined into new rules."],
    ["trend", "Evaluate & activate", "The draft is scored against the active version. Activate it and extensions fetch it on their next scan."],
  ];
  return h("section", { class: "card pipeline", "aria-label": "How feedback improves detection" },
    h("div", { class: "card-head" }, h("div", {}, h("h2", { class: "card-title" }, "How feedback improves detection"), h("p", { class: "card-sub" }, "Nothing reaches the extension without an admin decision."))),
    h("ol", { class: "pipeline-steps" }, steps.map(([ic, title, text], i) =>
      h("li", {},
        h("div", { class: "pipeline-icon" }, icon(ic, 16)),
        h("div", {}, h("p", { class: "pipeline-title" }, h("span", { class: "subtle num" }, `${i + 1} `), title), h("p", { class: "pipeline-text" }, text)))))
  );
}
