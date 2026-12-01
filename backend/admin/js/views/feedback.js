import { api } from "../api.js";
import {
  h, clear, icon, fmtNum, fmtDate, timeEl, labelOf, catTag, statusTag, segmented, select, pager,
  emptyState, errorState, skeletonRows, openDrawer, toast, setBusy, CATEGORIES, LABELS, FEEDBACK_TYPES,
} from "../ui.js";

const LIMIT = 25;
// Filters persist while navigating between views.
const state = { status: "pending", type: "", category: "", offset: 0 };

export function defaultLabel(fb) {
  if (fb.type === "correct") return fb.category || "";
  if (fb.type === "incorrect") return "none";
  return fb.suggested_category || "";
}

const VALIDATION_LABELS = {
  detection_exists: "Linked detection exists",
  text_matches_detection: "Text matches the detection",
  consensus: "Matching reports (same text + type)",
};

export function render(root, ctx) {
  let alive = true;
  let items = [];

  const tableHost = h("div", { class: "table-host" });
  const filters = h("div", { class: "toolbar" },
    segmented(
      [{ id: "pending", label: "Pending" }, { id: "approved", label: "Approved" }, { id: "rejected", label: "Rejected" }, { id: "", label: "All" }],
      state.status, (v) => { state.status = v; state.offset = 0; load(); }, "Status"),
    h("div", { class: "toolbar-group" },
      select(FEEDBACK_TYPES, state.type, (v) => { state.type = v; state.offset = 0; load(); }, { ariaLabel: "Type", placeholder: "All types" }),
      select(CATEGORIES, state.category, (v) => { state.category = v; state.offset = 0; load(); }, { ariaLabel: "Detected category", placeholder: "All categories" }),
      h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Refresh", title: "Refresh", onclick: () => load() }, icon("refresh", 16)))
  );

  clear(root).append(
    h("div", { class: "callout" }, icon("info", 16),
      h("p", {}, h("strong", {}, "Only approved feedback enters the dataset. "),
        "Every report starts as pending after automatic checks (required fields, duplicates, rate limits). Approving stores the text with the label you choose; rejecting keeps it for audit but never trains on it.")),
    h("section", { class: "card card-flush" }, h("div", { class: "card-toolbar" }, filters), tableHost)
  );

  async function load() {
    clear(tableHost).append(skeletonRows(8, 6));
    try {
      const res = await api.feedback({ status: state.status, type: state.type, category: state.category, limit: LIMIT, offset: state.offset });
      if (!alive) return;
      items = res?.items || [];
      const total = res?.total ?? items.length;
      if (!items.length && state.offset > 0 && total > 0) { state.offset = Math.max(0, total - LIMIT); return load(); }
      drawTable(items, total);
    } catch (e) {
      if (!alive) return;
      clear(tableHost).append(errorState(e, load));
    }
  }

  function drawTable(rows, total) {
    if (!rows.length) {
      const filtered = state.type || state.category;
      clear(tableHost).append(emptyState({
        iconName: state.status === "pending" && !filtered ? "check" : "inbox",
        title: state.status === "pending" && !filtered ? "You're all caught up" : "No feedback matches these filters",
        text: state.status === "pending" && !filtered
          ? "New reports from the extension will appear here for review."
          : "Try a different status, type or category.",
      }));
      return;
    }
    const tbody = h("tbody", {}, rows.map((fb) => {
      const tr = h("tr", { class: "is-clickable", tabindex: "0" },
        h("td", { class: "col-text" }, h("span", { class: "clamp" }, fb.text || "—"), h("span", { class: "cell-sub truncate" }, fb.domain || "")),
        h("td", {}, h("span", { class: "tag" }, labelOf(fb.type))),
        h("td", {}, categoryCell(fb)),
        h("td", { class: "col-num" }, fmtNum(fb.consensus ?? fb.validation?.consensus ?? 1)),
        h("td", {}, statusTag(fb.status)),
        h("td", { class: "col-date" }, timeEl(fb.created_at)));
      const open = () => openDetail(fb, tr);
      tr.addEventListener("click", open);
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
      return tr;
    }));
    clear(tableHost).append(
      h("div", { class: "table-wrap" },
        h("table", { class: "table" },
          h("thead", {}, h("tr", {},
            h("th", {}, "Reported text"), h("th", {}, "Type"), h("th", {}, "Category"),
            h("th", { class: "col-num", title: "Reports with the same normalized text and type" }, "Consensus"),
            h("th", {}, "Status"), h("th", {}, "Received"))),
          tbody)),
      pager({ offset: state.offset, limit: LIMIT, total, onPage: (o) => { state.offset = o; load(); } })
    );
  }

  function categoryCell(fb) {
    if (fb.type === "wrong_category") {
      return h("span", { class: "cat-change" }, catTag(fb.category), icon("arrow-right", 12), catTag(fb.suggested_category));
    }
    if (fb.type === "missed") return catTag(fb.suggested_category);
    return catTag(fb.category);
  }

  function openDetail(fb, tr) {
    tr.classList.add("is-active");
    const d = openDrawer({ title: "Feedback", onClose: () => tr.classList.remove("is-active") });
    d.titleWrap.append(statusTag(fb.status));

    const v = fb.validation || {};
    const vRows = Object.keys({ ...VALIDATION_LABELS, ...v }).filter((k) => k in v).map((k) => {
      const val = v[k];
      const isBool = typeof val === "boolean";
      return h("li", { class: `check-item ${isBool ? (val ? "is-pass" : "is-fail") : ""}` },
        isBool ? icon(val ? "check" : "x", 14) : icon("info", 14),
        h("span", {}, VALIDATION_LABELS[k] || k.replace(/_/g, " ")),
        h("span", { class: "num muted" }, isBool ? (val ? "Yes" : "No") : val === null || val === undefined ? "n/a" : String(val)));
    });

    const urlNode = fb.url
      ? (/^https?:\/\//i.test(fb.url)
          ? h("a", { class: "link", href: fb.url, target: "_blank", rel: "noopener noreferrer" }, fb.url)
          : h("span", {}, fb.url))
      : "—";

    d.body.append(
      h("blockquote", { class: "quote" }, fb.text || "—"),
      h("dl", { class: "dl" },
        h("dt", {}, "Type"), h("dd", {}, labelOf(fb.type)),
        h("dt", {}, "Detected as"), h("dd", {}, catTag(fb.category)),
        h("dt", {}, "Suggested"), h("dd", {}, catTag(fb.suggested_category)),
        h("dt", {}, "Page"), h("dd", {}, urlNode),
        h("dt", {}, "Selector"), h("dd", {}, fb.selector ? h("code", { class: "mono code-inline" }, fb.selector) : "—"),
        h("dt", {}, "User comment"), h("dd", {}, fb.comment || "—"),
        h("dt", {}, "Consensus"), h("dd", {}, `${fmtNum(fb.consensus ?? v.consensus ?? 1)} matching report(s)`),
        h("dt", {}, "Ruleset"), h("dd", {}, fb.ruleset_version != null ? `v${fb.ruleset_version}` : "—"),
        h("dt", {}, "Received"), h("dd", {}, fmtDate(fb.created_at)),
        fb.reviewed_at ? [h("dt", {}, "Reviewed"), h("dd", {}, fmtDate(fb.reviewed_at))] : null,
        fb.admin_label ? [h("dt", {}, "Dataset label"), h("dd", {}, catTag(fb.admin_label))] : null,
        fb.admin_note ? [h("dt", {}, "Admin note"), h("dd", {}, fb.admin_note)] : null,
        h("dt", {}, "Install"), h("dd", { class: "mono t-xs muted" }, fb.install_id || "—"),
      ),
      h("section", { class: "drawer-section" },
        h("h3", { class: "eyebrow" }, "Automatic checks"),
        vRows.length ? h("ul", { class: "check-list" }, vRows) : h("p", { class: "muted t-sm" }, "No validation data recorded."))
    );

    if (fb.status === "approved") {
      d.body.append(h("div", { class: "callout" }, icon("check", 16),
        h("p", {}, "Approved and stored in the dataset. Approved items can't be reviewed again.")));
      d.foot.append(h("button", { class: "btn btn-secondary", onclick: d.close }, "Close"));
      return;
    }

    const fallback = defaultLabel(fb);
    const labelSel = select(LABELS, fallback, null, { ariaLabel: "Dataset label", size: "md" });
    labelSel.id = "review-label";
    const note = h("textarea", { class: "textarea", id: "review-note", maxlength: "1000", placeholder: "Optional — why you approved or rejected this" });
    note.value = fb.admin_note || "";
    const hint = h("p", { class: "hint" });
    const paintHint = () => {
      hint.textContent = `Default for “${labelOf(fb.type)}” is ${labelOf(fallback || "none")}. Approving adds this text to the dataset as ${labelOf(labelSel.value)}.`;
    };
    labelSel.addEventListener("change", paintHint);
    paintHint();

    d.body.append(h("section", { class: "drawer-section" },
      h("h3", { class: "eyebrow" }, fb.status === "rejected" ? "Reconsider" : "Your decision"),
      h("div", { class: "field" }, h("label", { for: "review-label" }, "Dataset label"), labelSel, hint),
      h("div", { class: "field" }, h("label", { for: "review-note" }, "Admin note"), note)));

    const rejectBtn = h("button", { class: "btn btn-danger" }, icon("x", 16), "Reject");
    const approveBtn = h("button", { class: "btn btn-primary" }, icon("check", 16), "Approve");
    if (fb.status === "rejected") rejectBtn.disabled = true;

    async function submit(status, btn) {
      const body = { status };
      if (status === "approved") body.label = labelSel.value;
      const n = note.value.trim();
      if (n) body.admin_note = n;
      rejectBtn.disabled = true; approveBtn.disabled = true;
      setBusy(btn, true, status === "approved" ? "Approving…" : "Rejecting…");
      try {
        await api.reviewFeedback(fb.id, body);
        toast(status === "approved" ? `Approved — added to the dataset as ${labelOf(labelSel.value)}.` : "Feedback rejected. It won't be used for training.", "success");
        d.close();
        ctx?.refreshShell?.();
        load();
      } catch (e) {
        toast(e.detail || e.message, "error", 6000);
        setBusy(btn, false);
        rejectBtn.disabled = fb.status === "rejected";
        approveBtn.disabled = false;
      }
    }
    rejectBtn.addEventListener("click", () => submit("rejected", rejectBtn));
    approveBtn.addEventListener("click", () => submit("approved", approveBtn));
    d.foot.append(rejectBtn, approveBtn);
  }

  load();
  return () => { alive = false; };
}
