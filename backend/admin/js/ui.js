// DOM + formatting helpers. All dynamic strings go through textContent (never innerHTML).
import { icon } from "/design-system/icons.js";

export { icon };

export const CATEGORIES = [
  { id: "fake_urgency", label: "Fake Urgency" },
  { id: "scarcity", label: "Scarcity" },
  { id: "confirmshaming", label: "Confirmshaming" },
  { id: "hidden_costs", label: "Hidden Costs" },
  { id: "forced_action", label: "Forced Action" },
];
export const LABELS = [...CATEGORIES, { id: "none", label: "Not a dark pattern" }];
export const FEEDBACK_TYPES = [
  { id: "correct", label: "Correct" },
  { id: "incorrect", label: "Incorrect" },
  { id: "wrong_category", label: "Wrong category" },
  { id: "missed", label: "Missed pattern" },
];

export function labelOf(id) {
  if (id === null || id === undefined || id === "") return "—";
  const found = LABELS.find((c) => c.id === id) || FEEDBACK_TYPES.find((t) => t.id === id);
  return found ? found.label : String(id);
}

/**
 * h("div", { class: "x", onclick: fn, dataset: {a: 1} }, "text", childNode, [more])
 * Strings become text nodes; null/false children are skipped.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.append(c);
    else el.append(document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/* ---------- formatting ---------- */
const nf = new Intl.NumberFormat();
export const fmtNum = (n) => (typeof n === "number" && Number.isFinite(n) ? nf.format(n) : "—");
export const fmtPct = (n, digits = 0) => (typeof n === "number" && Number.isFinite(n) ? `${(n * 100).toFixed(digits)}%` : "—");
export const fmtScore = (n) => (typeof n === "number" && Number.isFinite(n) ? n.toFixed(2) : "—");

/** API timestamps may be naive UTC (no offset) — treat those as UTC. */
export function parseTs(ts) {
  if (!ts) return null;
  let s = String(ts);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
/** "YYYY-MM-DD" → local Date (no UTC shift). */
export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

const dtf = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function fmtDate(ts) {
  const d = parseTs(ts);
  return d ? dtf.format(d) : "—";
}
export function fmtDay(date) {
  return date ? dayFmt.format(date) : "—";
}
export function fmtRelative(ts) {
  const d = parseTs(ts);
  if (!d) return "—";
  const diff = (d.getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return dtf.format(d);
}
export function timeEl(ts, relative = true) {
  const d = parseTs(ts);
  return h("time", { datetime: d ? d.toISOString() : "", title: d ? dtf.format(d) : "" }, relative ? fmtRelative(ts) : fmtDate(ts));
}

/* ---------- small components ---------- */
export function catTag(id) {
  if (!id) return h("span", { class: "subtle" }, "—");
  return h("span", { class: `tag tag-outline cat-${id}` }, h("span", { class: "dot" }), labelOf(id));
}
export function catDot(id) {
  return h("span", { class: `cat-inline cat-${id || "none"}` }, h("span", { class: "dot" }), labelOf(id));
}

const STATUS_TONE = { pending: "warning", approved: "success", rejected: "danger", active: "success", draft: "accent", archived: "" };
export function statusTag(status) {
  const tone = STATUS_TONE[status];
  return h("span", { class: `tag${tone ? ` tag-${tone}` : ""}` }, status ? status[0].toUpperCase() + status.slice(1) : "—");
}

export function emptyState({ iconName = "inbox", title, text, action }) {
  return h("div", { class: "empty-state" },
    h("div", { class: "empty-icon" }, icon(iconName, 20)),
    h("h3", {}, title),
    text ? h("p", {}, text) : null,
    action || null
  );
}

export function errorState(err, retry) {
  return h("div", { class: "empty-state is-error", role: "alert" },
    h("div", { class: "empty-icon" }, icon("alert", 20)),
    h("h3", {}, "Couldn't load this"),
    h("p", {}, err?.detail || err?.message || "Unexpected error."),
    retry ? h("button", { class: "btn btn-secondary btn-sm", onclick: retry }, icon("refresh", 14), "Try again") : null
  );
}

export function skeletonRows(rows = 6, cols = 5) {
  return h("div", { class: "skeleton-table", "aria-busy": "true", "aria-label": "Loading" },
    Array.from({ length: rows }, () =>
      h("div", { class: "skeleton-row" }, Array.from({ length: cols }, (_, i) =>
        h("span", { class: "skeleton", style: { width: `${i === 0 ? 40 + Math.random() * 30 : 30 + Math.random() * 40}%` } })
      ))
    )
  );
}

/* ---------- toasts ---------- */
let region;
export function toast(message, tone = "success", ms = 4200) {
  if (!region) {
    region = h("div", { class: "toast-region", role: "status", "aria-live": "polite" });
    document.body.append(region);
  }
  const t = h("div", { class: `toast toast-${tone}` }, icon(tone === "error" ? "alert" : tone === "info" ? "info" : "check", 16), h("span", {}, message));
  region.append(t);
  setTimeout(() => {
    t.classList.add("is-leaving");
    setTimeout(() => t.remove(), 250);
  }, ms);
}

/* ---------- overlays ---------- */
let openOverlayCount = 0;
function lockScroll(on) {
  openOverlayCount += on ? 1 : -1;
  document.documentElement.style.overflow = openOverlayCount > 0 ? "hidden" : "";
}

/** Confirm dialog → Promise<boolean> */
export function confirmDialog({ title, text, confirmLabel = "Confirm", tone = "primary" }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const scrim = h("div", { class: "scrim" });
    const cancelBtn = h("button", { class: "btn btn-ghost" }, "Cancel");
    const okBtn = h("button", { class: `btn btn-${tone}` }, confirmLabel);
    const modal = h("div", { class: "modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "dlg-title" },
      h("h2", { id: "dlg-title" }, title),
      text ? h("p", {}, text) : null,
      h("div", { class: "modal-actions" }, cancelBtn, okBtn)
    );
    function close(result) {
      scrim.remove(); modal.remove(); lockScroll(false);
      document.removeEventListener("keydown", onKey);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(result);
    }
    function onKey(e) { if (e.key === "Escape") close(false); }
    scrim.addEventListener("click", () => close(false));
    cancelBtn.addEventListener("click", () => close(false));
    okBtn.addEventListener("click", () => close(true));
    document.addEventListener("keydown", onKey);
    document.body.append(scrim, modal);
    lockScroll(true);
    okBtn.focus();
  });
}

/** Side drawer. Returns { body, foot, close, setTitle }. */
export function openDrawer({ title, onClose, wide = false }) {
  const prevFocus = document.activeElement;
  const scrim = h("div", { class: "scrim" });
  const titleEl = h("h2", { id: "drawer-title" }, title);
  const closeBtn = h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Close" }, icon("x", 16));
  const head = h("div", { class: "drawer-head" }, h("div", { class: "drawer-title-wrap" }, titleEl), closeBtn);
  const body = h("div", { class: "drawer-body" });
  const foot = h("div", { class: "drawer-foot" });
  const drawer = h("aside", { class: `drawer${wide ? " drawer-wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-labelledby": "drawer-title" }, head, body, foot);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    scrim.remove(); drawer.remove(); lockScroll(false);
    document.removeEventListener("keydown", onKey);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    onClose && onClose();
  }
  function onKey(e) { if (e.key === "Escape" && !document.querySelector(".modal")) close(); }
  scrim.addEventListener("click", close);
  closeBtn.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  drawer.tabIndex = -1;
  document.body.append(scrim, drawer);
  lockScroll(true);
  drawer.focus();
  return { drawer, head, body, foot, close, titleWrap: head.firstChild, setTitle: (t) => (titleEl.textContent = t) };
}

/* ---------- controls ---------- */
/** Pill segmented control. options: [{id,label}] */
export function segmented(options, value, onChange, ariaLabel) {
  const wrap = h("div", { class: "segmented", role: "group", "aria-label": ariaLabel || "" });
  for (const o of options) {
    const b = h("button", { type: "button", "aria-pressed": String(o.id === value) }, o.icon ? icon(o.icon, 14) : null, o.label);
    if (o.title) b.title = o.title;
    if (o.ariaLabel) b.setAttribute("aria-label", o.ariaLabel);
    b.addEventListener("click", () => {
      wrap.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      onChange(o.id);
    });
    wrap.append(b);
  }
  return wrap;
}

export function select(options, value, onChange, { ariaLabel, size = "sm", placeholder } = {}) {
  const s = h("select", { class: `select${size === "sm" ? " select-sm" : ""}`, "aria-label": ariaLabel || "" });
  if (placeholder !== undefined) s.append(h("option", { value: "" }, placeholder));
  for (const o of options) {
    const opt = h("option", { value: o.id }, o.label);
    if (o.id === value) opt.selected = true;
    s.append(opt);
  }
  if (onChange) s.addEventListener("change", () => onChange(s.value));
  return s;
}

/** Pagination footer. */
export function pager({ offset, limit, total, onPage }) {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  const prev = h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Previous page", disabled: offset <= 0 }, icon("chevron-left", 16));
  const next = h("button", { class: "btn btn-ghost btn-icon btn-sm", "aria-label": "Next page", disabled: offset + limit >= total }, icon("chevron-right", 16));
  prev.addEventListener("click", () => onPage(Math.max(0, offset - limit)));
  next.addEventListener("click", () => onPage(offset + limit));
  return h("div", { class: "pager" },
    h("span", { class: "muted num" }, `${fmtNum(from)}–${fmtNum(to)} of ${fmtNum(total)}`),
    h("div", { class: "pager-btns" }, prev, next)
  );
}

export function setBusy(btn, busy, busyLabel) {
  if (busy) {
    btn.dataset.label = btn.dataset.label || "";
    btn._children = btn._children || [...btn.childNodes];
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    clear(btn).append(h("span", { class: "spinner" }), busyLabel || "Working…");
  } else {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    if (btn._children) { clear(btn).append(...btn._children); btn._children = null; }
  }
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** Normalize list responses: either an array or {items}. */
export function itemsOf(x) {
  if (Array.isArray(x)) return x;
  if (x && Array.isArray(x.items)) return x.items;
  return [];
}
