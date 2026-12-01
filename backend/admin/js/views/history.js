import { api } from "../api.js";
import { h, clear, icon, fmtNum, fmtPct, timeEl, catTag, pager, emptyState, errorState, skeletonRows, debounce } from "../ui.js";

const LIMIT = 20;
const state = { domain: "", offset: 0 };
const expanded = new Set();

export function render(root) {
  let alive = true;
  // Deep link from Overview: #/history?domain=example.com
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.has("domain")) { state.domain = q.get("domain") || ""; state.offset = 0; }

  const tableHost = h("div", { class: "table-host" });
  const search = h("input", { class: "input input-sm", type: "search", placeholder: "Filter by domain, e.g. localhost", "aria-label": "Filter by domain", value: state.domain });
  search.value = state.domain;
  const syncHash = () => window.history.replaceState(null, "", state.domain ? `#/history?domain=${encodeURIComponent(state.domain)}` : "#/history");
  const onSearch = debounce(() => { state.domain = search.value.trim(); state.offset = 0; syncHash(); load(); }, 350);
  search.addEventListener("input", onSearch);

  clear(root).append(
    h("section", { class: "card card-flush" },
      h("div", { class: "card-toolbar" },
        h("div", { class: "toolbar" },
          h("label", { class: "search" }, icon("search", 16), search),
          h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Refresh", title: "Refresh", onclick: () => load() }, icon("refresh", 16)))),
      tableHost)
  );

  async function load() {
    clear(tableHost).append(skeletonRows(8, 5));
    try {
      const res = await api.scans({ domain: state.domain, limit: LIMIT, offset: state.offset });
      if (!alive) return;
      const items = res?.items || [];
      const total = res?.total ?? items.length;
      if (!items.length) {
        clear(tableHost).append(emptyState({
          iconName: "history",
          title: state.domain ? `No scans for “${state.domain}”` : "No scans yet",
          text: state.domain ? "Domain filters match exactly as stored by the API. Clear the filter to see everything." : "Open the extension popup on any page (try the demo store) to record a scan.",
          action: state.domain ? h("button", { class: "btn btn-secondary btn-sm", onclick: () => { search.value = ""; state.domain = ""; syncHash(); load(); } }, "Clear filter") : null,
        }));
        return;
      }
      const tbody = h("tbody", {});
      for (const scan of items) appendScan(tbody, scan);
      clear(tableHost).append(
        h("div", { class: "table-wrap" },
          h("table", { class: "table table-expand" },
            h("thead", {}, h("tr", {}, h("th", { class: "col-toggle" }), h("th", {}, "Page"), h("th", {}, "Domain"), h("th", { class: "col-num" }, "Detections"), h("th", {}, "Ruleset"), h("th", {}, "Scanned"))),
            tbody)),
        pager({ offset: state.offset, limit: LIMIT, total, onPage: (o) => { state.offset = o; load(); } })
      );
    } catch (e) {
      if (!alive) return;
      clear(tableHost).append(errorState(e, load));
    }
  }

  function appendScan(tbody, scan) {
    const dets = Array.isArray(scan.detections) ? scan.detections : [];
    const count = scan.detection_count ?? dets.length;
    const chevron = h("span", { class: "chev" }, icon("chevron-right", 16));
    const tr = h("tr", { class: "is-clickable", tabindex: "0", "aria-expanded": "false" },
      h("td", { class: "col-toggle" }, chevron),
      h("td", { class: "col-text" },
        h("span", { class: "truncate cell-title" }, scan.page_title || "Untitled page"),
        h("span", { class: "cell-sub truncate", title: scan.url }, scan.url)),
      h("td", {}, scan.domain || "—"),
      h("td", { class: "col-num" }, count ? fmtNum(count) : h("span", { class: "subtle" }, "0")),
      h("td", {}, scan.ruleset_version != null ? `v${scan.ruleset_version}` : "—"),
      h("td", { class: "col-date" }, timeEl(scan.created_at)));
    const detailRow = h("tr", { class: "detail-row", hidden: true },
      h("td", { colspan: 6 }, dets.length
        ? h("ul", { class: "det-list" }, dets.map((d) => h("li", { class: "det" },
            h("div", { class: "det-head" }, catTag(d.category), h("span", { class: "num muted t-xs" }, `${fmtPct(d.confidence)} confidence`)),
            h("p", { class: "det-text" }, d.text),
            d.reason ? h("p", { class: "t-xs muted" }, d.reason) : null,
            d.selector ? h("code", { class: "mono code-inline t-xs" }, d.selector) : null)))
        : h("p", { class: "muted t-sm det-empty" }, "No dark patterns were detected on this page.")));
    const toggle = () => {
      const open = detailRow.hidden;
      detailRow.hidden = !open;
      tr.setAttribute("aria-expanded", String(open));
      tr.classList.toggle("is-open", open);
      if (open) expanded.add(scan.id); else expanded.delete(scan.id);
    };
    tr.addEventListener("click", toggle);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    tbody.append(tr, detailRow);
    if (expanded.has(scan.id)) toggle();
  }

  load();
  return () => { alive = false; };
}
