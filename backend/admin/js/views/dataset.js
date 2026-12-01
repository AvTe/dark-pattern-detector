import { api } from "../api.js";
import { h, clear, icon, fmtNum, timeEl, catTag, segmented, select, pager, emptyState, errorState, skeletonRows, LABELS, labelOf } from "../ui.js";

const LIMIT = 25;
const state = { label: "", source: "", offset: 0 };

export function render(root) {
  let alive = true;
  const countsHost = h("section", { class: "card label-counts", "aria-label": "Entries by label" });
  const tableHost = h("div", { class: "table-host" });
  const labelSel = select(LABELS, state.label, (v) => { state.label = v; state.offset = 0; load(); }, { ariaLabel: "Label", placeholder: "All labels" });

  clear(root).append(
    countsHost,
    h("section", { class: "card card-flush" },
      h("div", { class: "card-toolbar" },
        h("div", { class: "toolbar" },
          segmented([{ id: "", label: "All sources" }, { id: "seed", label: "Seed" }, { id: "feedback", label: "From feedback" }],
            state.source, (v) => { state.source = v; state.offset = 0; load(); }, "Source"),
          h("div", { class: "toolbar-group" }, labelSel,
            h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Refresh", title: "Refresh", onclick: () => load() }, icon("refresh", 16))))),
      tableHost)
  );

  function drawCounts(counts, total) {
    const entries = LABELS.map((l) => ({ ...l, n: Number(counts?.[l.id]) || 0 }));
    const sum = entries.reduce((a, e) => a + e.n, 0);
    clear(countsHost).append(
      h("div", { class: "card-head" },
        h("div", {}, h("h2", { class: "card-title" }, "Entries by label"),
          h("p", { class: "card-sub" }, `${fmtNum(sum)} labeled examples. Seed entries are curated; feedback entries come only from approved reports.`))),
      h("div", { class: "label-grid" }, entries.map((e) => {
        const b = h("button", { class: `label-cell cat-${e.id}`, "aria-pressed": String(state.label === e.id), type: "button" },
          h("span", { class: "label-cell-name" }, h("span", { class: "dot" }), e.label),
          h("span", { class: "label-cell-num num" }, fmtNum(e.n)),
          h("span", { class: "label-cell-bar" }, h("span", { style: { width: sum ? `${(e.n / sum) * 100}%` : "0%" } })));
        b.addEventListener("click", () => {
          state.label = state.label === e.id ? "" : e.id;
          labelSel.value = state.label;
          state.offset = 0;
          load();
        });
        return b;
      }))
    );
    void total;
  }

  async function load() {
    clear(tableHost).append(skeletonRows(8, 5));
    if (!countsHost.firstChild) countsHost.append(h("span", { class: "skeleton skeleton-block", style: { height: "96px" } }));
    try {
      const res = await api.dataset({ label: state.label, source: state.source, limit: LIMIT, offset: state.offset });
      if (!alive) return;
      const items = res?.items || [];
      const total = res?.total ?? items.length;
      drawCounts(res?.counts_by_label || {}, total);
      if (!items.length) {
        clear(tableHost).append(emptyState({
          iconName: "database",
          title: state.label || state.source ? "No entries match these filters" : "The dataset is empty",
          text: state.label || state.source ? "Clear a filter to see more entries." : "Seed entries load on first server start. Approved feedback adds more.",
        }));
        return;
      }
      clear(tableHost).append(
        h("div", { class: "table-wrap" },
          h("table", { class: "table" },
            h("thead", {}, h("tr", {}, h("th", {}, "Text"), h("th", {}, "Label"), h("th", {}, "Source"), h("th", {}, "Page"), h("th", {}, "Added"))),
            h("tbody", {}, items.map((e) => h("tr", {},
              h("td", { class: "col-text" }, h("span", { class: "clamp" }, e.text)),
              h("td", {}, e.label === "none" ? h("span", { class: "tag" }, labelOf("none")) : catTag(e.label)),
              h("td", {}, h("span", { class: `tag${e.source === "feedback" ? " tag-accent" : ""}` }, e.source === "feedback" ? "Feedback" : "Seed")),
              h("td", { class: "col-url" }, e.url ? h("span", { class: "truncate muted", title: e.url }, hostOf(e.url)) : h("span", { class: "subtle" }, "—")),
              h("td", { class: "col-date" }, timeEl(e.created_at))))))),
        pager({ offset: state.offset, limit: LIMIT, total, onPage: (o) => { state.offset = o; load(); } })
      );
    } catch (e) {
      if (!alive) return;
      clear(tableHost).append(errorState(e, load));
      if (!countsHost.querySelector(".label-grid")) clear(countsHost).append(h("p", { class: "muted t-sm" }, "Label counts unavailable."));
    }
  }

  load();
  return () => { alive = false; };
}

function hostOf(u) {
  try { return new URL(u).host + new URL(u).pathname; } catch { return u; }
}
