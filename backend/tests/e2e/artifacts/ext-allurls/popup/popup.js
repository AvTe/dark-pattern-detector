// Popup controller. Security: all dynamic text is inserted with text nodes / textContent (never innerHTML).
import { api } from "../lib/api.js";
import { loadRuleset } from "../lib/rules.js";
import { getSettings, saveSettings, getInstallId, normalizeBaseUrl } from "../lib/settings.js";
import { CATEGORIES, categoryLabel } from "../lib/categories.js";

const $ = (sel) => document.querySelector(sel);
const PICK_KEY = "dpdPendingPick";
const FEEDBACK_KEY = "dpdFeedbackDone"; // local: page url|category|selector -> { type, message, ts }
const FEEDBACK_TTL_MS = 24 * 60 * 60 * 1000; // matches the server's 24 h duplicate window
// Stable across rescans (server detection ids change on every popup open; timer text changes every second).
const doneKey = (d) => `${ctx.scan ? ctx.scan.url : ""}|${d.category}|${d.selector}`;
const PICK_MAX_AGE_MS = 60 * 60 * 1000;

const RISK_LABEL = { none: "No risk", low: "Low risk", medium: "Medium risk", high: "High risk" };
const FEEDBACK_DONE_MSG = {
  correct: "Thanks — marked as correct.",
  incorrect: "Thanks — marked as not a dark pattern.",
  wrong_category: "Thanks — category correction sent.",
};

const ctx = {
  settings: null,
  installId: null,
  tab: null,
  restricted: false,
  ruleset: null,
  rulesetSource: null,
  online: false,
  scan: null,
  scanError: null,
  items: [],
  serverIds: {}, // client_id -> server detection id
  syncState: "idle", // idle | syncing | done | error
  syncError: null,
  ui: {}, // client_id -> per-item UI state
  feedbackDone: {},
  pick: null,
  reportEl: null,
};

// ---------------------------------------------------------------------------
// DOM helper (text children only — never parses HTML)
// ---------------------------------------------------------------------------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function svgIcon(paths, size = 16) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}
const ICON = {
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  lock: ["M7 11V8a5 5 0 0 1 10 0v3", "M5.5 11h13v9.5h-13z"],
  alert: ["M12 8v5", "M12 16.5v.5", "M10.3 3.9L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  plus: ["M12 5v14", "M5 12h14"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  refresh: ["M20 11a8 8 0 1 0-2.3 5.7", "M20 5v6h-6"],
};

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
const systemLight = window.matchMedia("(prefers-color-scheme: light)");

function effectiveTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" || t === "dark" ? t : systemLight.matches ? "light" : "dark";
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.setAttribute("data-theme", theme);
  else root.removeAttribute("data-theme");
  try {
    localStorage.setItem("dpdTheme", theme);
  } catch {
    /* ignore */
  }
  const eff = effectiveTheme();
  root.setAttribute("data-effective-theme", eff);
  const btn = $("#theme-btn");
  const label = eff === "dark" ? "Switch to light theme" : "Switch to dark theme";
  btn.setAttribute("aria-label", label);
  btn.title = label;
  for (const r of document.querySelectorAll('input[name="theme"]')) r.checked = r.value === theme;
}

// ---------------------------------------------------------------------------
// Header status
// ---------------------------------------------------------------------------
function setStatus() {
  const dot = $("#status-dot");
  const text = $("#status-text");
  dot.dataset.state = ctx.online ? "online" : "offline";
  const v = ctx.ruleset ? `Rules v${ctx.ruleset.version}` : "No rules";
  const src = ctx.rulesetSource && ctx.rulesetSource !== "server" ? ` (${ctx.rulesetSource})` : "";
  text.textContent = `${ctx.online ? "Connected" : "Offline"} · ${v}${src}`;
  $("#status").title = ctx.online ? `Backend: ${ctx.settings.apiBaseUrl}` : `Backend unreachable: ${ctx.settings.apiBaseUrl}`;
}

// ---------------------------------------------------------------------------
// Tab helpers
// ---------------------------------------------------------------------------
function isRestrictedUrl(url) {
  if (!url) return false; // unknown: try injecting, report failure if it doesn't work
  let u;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (!["http:", "https:", "file:"].includes(u.protocol)) return true;
  if (u.hostname === "chromewebstore.google.com") return true;
  if (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore")) return true;
  if (u.hostname === "microsoftedge.microsoft.com" && u.pathname.startsWith("/addons")) return true;
  return false;
}

async function ensureInjected(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: "dpd:ping" });
    if (r && r.ok) return;
  } catch {
    /* not injected yet */
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ["lib/scoring.js", "content/content.js"] });
}

function sendToTab(msg) {
  return chrome.tabs.sendMessage(ctx.tab.id, msg);
}

// ---------------------------------------------------------------------------
// Risk
// ---------------------------------------------------------------------------
function riskLevel(items) {
  if (!items.length) return "none";
  const total = items.reduce((s, d) => s + d.confidence, 0);
  const strong = items.filter((d) => d.confidence >= 0.75).length;
  const cats = new Set(items.map((d) => d.category)).size;
  if (total >= 3 || strong >= 3 || cats >= 3) return "high";
  if (total >= 1.2 || strong >= 1) return "medium";
  return "low";
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function itemState(id) {
  return (ctx.ui[id] ||= { busy: false, wrongOpen: false, fbError: null, explain: null, explainOpen: false });
}

function renderLoading() {
  const main = $("#main");
  main.setAttribute("aria-busy", "true");
  main.replaceChildren(
    h(
      "div",
      { class: "state", role: "status" },
      h("div", { class: "spinner", "aria-hidden": "true" }),
      h("h2", {}, "Scanning this page…"),
      h("p", {}, "Checking visible text against the detection rules.")
    )
  );
}

function stateBlock(icon, title, body, extra) {
  return h(
    "div",
    { class: "state" },
    h("div", { class: "state-icon" + (icon === "check" ? " ok" : "") }, svgIcon(ICON[icon], 18)),
    h("h2", {}, title),
    body ? h("p", {}, body) : null,
    extra || null
  );
}

function renderMain() {
  const main = $("#main");
  main.setAttribute("aria-busy", "false");
  const nodes = [];
  if (ctx.pick) nodes.push(ctx.reportEl || (ctx.reportEl = renderReportForm()));

  if (ctx.restricted) {
    nodes.push(
      stateBlock(
        "lock",
        "Can't scan this page",
        "Chrome doesn't allow extensions on browser pages or the Chrome Web Store. Open a regular website to scan it."
      )
    );
  } else if (ctx.scanError) {
    nodes.push(
      stateBlock(
        "alert",
        "Couldn't scan this page",
        ctx.scanError,
        h("button", { type: "button", class: "btn btn-secondary", onclick: () => location.reload() }, "Try again")
      )
    );
  } else if (ctx.scan) {
    nodes.push(renderSummary());
    const notice = renderNotice();
    if (notice) nodes.push(notice);
    nodes.push(
      h(
        "div",
        { class: "section-head" },
        h("h2", { class: "section-title" }, "Detections"),
        h(
          "div",
          { class: "section-actions" },
          h(
            "button",
            {
              type: "button",
              class: "icon-btn",
              id: "rescan-btn",
              onclick: rescan,
              disabled: ctx.rescanning || null,
              "aria-label": ctx.rescanning ? "Scanning page" : "Rescan page",
              title: "Rescan — picks up popups or products that loaded after the first scan",
            },
            svgIcon(ICON.refresh, 14)
          ),
          h(
            "button",
            { type: "button", class: "btn btn-ghost", id: "report-btn", onclick: startPick },
            svgIcon(ICON.plus, 14),
            "Report missed pattern"
          )
        )
      )
    );
    if (ctx.items.length) {
      nodes.push(h("ol", { class: "det-list", "aria-label": "Detected patterns" }, ctx.items.map(renderItem)));
    } else {
      nodes.push(
        h(
          "div",
          { class: "card" },
          stateBlock("check", "No dark patterns found on this page", "Spotted one we missed? Use “Report missed pattern” to help improve detection.")
        )
      );
    }
  }
  main.replaceChildren(...nodes);
}

function renderSummary() {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0]));
  for (const d of ctx.items) counts[d.category] = (counts[d.category] || 0) + 1;
  const max = Math.max(1, ...Object.values(counts));
  const level = riskLevel(ctx.items);
  const n = ctx.items.length;
  return h(
    "section",
    { class: "card summary", "aria-label": "Page summary" },
    h(
      "div",
      { class: "summary-top" },
      h("div", {}, h("p", { class: "eyebrow" }, "This page"), h("p", { class: "domain", title: ctx.scan.url }, ctx.scan.domain || ctx.scan.url)),
      h("span", { class: "risk", "data-level": level, "aria-label": `Overall risk: ${level}` }, RISK_LABEL[level])
    ),
    h("div", { class: "kpi" }, h("span", { class: "kpi-num" }, String(n)), h("span", { class: "kpi-label" }, n === 1 ? "pattern detected" : "patterns detected")),
    h(
      "ul",
      { class: "bars", "aria-label": "Detections by category" },
      CATEGORIES.map((c) =>
        h(
          "li",
          { class: counts[c.id] ? "" : "zero", style: { "--c": `var(--cat-${c.id})` } },
          h("span", { class: "name" }, h("span", { class: "swatch", "aria-hidden": "true" }), c.label),
          h("span", { class: "track", "aria-hidden": "true" }, h("span", { class: "fill", style: { width: `${(counts[c.id] / max) * 100}%` } })),
          h("span", { class: "count" }, String(counts[c.id]))
        )
      )
    )
  );
}

function renderNotice() {
  if (!ctx.online) {
    const src = ctx.rulesetSource === "cache" ? "cached" : "bundled";
    return h(
      "div",
      { class: "notice", role: "status" },
      h("span", {}, `Backend offline — detection is using the ${src} rules (v${ctx.ruleset.version}). Feedback and AI explanations are disabled until ${ctx.settings.apiBaseUrl} is reachable.`)
    );
  }
  if (ctx.syncState === "error") {
    return h(
      "div",
      { class: "notice danger", role: "alert" },
      h("span", {}, `Couldn't register this scan with the server: ${ctx.syncError} Feedback is disabled for now.`)
    );
  }
  return null;
}

function feedbackBlockReason(d) {
  if (!ctx.online) return "Backend offline";
  if (!ctx.serverIds[d.client_id]) return ctx.syncState === "syncing" ? "Registering scan with the server…" : "Scan not registered with the server";
  return null;
}

function renderItem(d) {
  const st = itemState(d.client_id);
  const serverId = ctx.serverIds[d.client_id];
  const done = ctx.feedbackDone[doneKey(d)] || null;
  const blocked = feedbackBlockReason(d);
  const canFeedback = !blocked && !done && !st.busy;
  const pct = Math.round(d.confidence * 100);
  const label = categoryLabel(d.category);

  const fbBtn = (type, text, extra = {}) =>
    h(
      "button",
      {
        type: "button",
        class: "chip-btn" + (done && done.type === type ? " chosen" : ""),
        "data-focus": type,
        disabled: !canFeedback,
        title: blocked || (done ? "Feedback already sent" : null),
        onclick: () => (type === "wrong_category" ? toggleWrong(d) : sendFeedback(d, type)),
        ...extra,
      },
      text
    );

  const explainBtn = h(
    "button",
    {
      type: "button",
      class: "chip-btn ai",
      "data-focus": "explain",
      disabled: !ctx.online || (st.explain && st.explain.status === "loading"),
      title: ctx.online ? "Explain with AI" : "Backend offline",
      "aria-label": st.explainOpen ? "Hide AI explanation" : "Explain with AI",
      "aria-expanded": st.explainOpen ? "true" : "false",
      onclick: () => toggleExplain(d),
    },
    st.explainOpen ? "Hide" : "Explain"
  );

  const panels = [];
  if (st.wrongOpen && canFeedback) panels.push(renderWrongForm(d));
  if (st.busy) panels.push(h("div", { class: "panel", role: "status" }, h("span", { class: "spinner sm", "aria-hidden": "true" }), " Sending feedback…"));
  if (done) panels.push(h("div", { class: "panel success", role: "status" }, done.message));
  if (st.fbError) panels.push(h("div", { class: "panel error", role: "alert" }, st.fbError));
  if (st.explainOpen && st.explain) {
    if (st.explain.status === "loading") {
      panels.push(h("div", { class: "panel", role: "status" }, h("span", { class: "spinner sm", "aria-hidden": "true" }), " Asking AI for an explanation…"));
    } else if (st.explain.status === "error") {
      panels.push(h("div", { class: "panel error", role: "alert" }, st.explain.text));
    } else {
      panels.push(
        h("div", { class: "panel", role: "region", "aria-label": "AI explanation" }, h("p", { class: "panel-title" }, "AI explanation"), h("p", { class: "explain-text" }, st.explain.text))
      );
    }
  }

  return h(
    "li",
    { class: "det", "data-id": d.client_id, style: { "--c": `var(--cat-${d.category})` } },
    h(
      "button",
      { type: "button", class: "det-main", "data-focus": "main", title: "Show on page", onclick: () => focusOnPage(d) },
      h(
        "span",
        { class: "det-row" },
        h("span", { class: "chip" }, h("span", { class: "swatch", "aria-hidden": "true" }), label),
        h(
          "span",
          { class: "conf" },
          h("span", { class: "track", "aria-hidden": "true" }, h("span", { class: "fill", style: { width: `${pct}%` } })),
          h("span", { class: "sr-only" }, "Confidence "),
          `${pct}%`
        )
      ),
      h("span", { class: "det-text" }, `“${d.text}”`),
      h("span", { class: "det-reason" }, d.reason),
      h("span", { class: "sr-only" }, ". Show on page.")
    ),
    h(
      "div",
      { class: "det-actions", role: "group", "aria-label": `Feedback for ${label} detection` },
      fbBtn("correct", "Correct"),
      fbBtn("incorrect", "Incorrect"),
      fbBtn("wrong_category", "Wrong category", { "aria-expanded": st.wrongOpen && canFeedback ? "true" : "false" }),
      explainBtn
    ),
    panels
  );
}

function renderWrongForm(d) {
  const id = `wc-${d.client_id}`;
  const select = h(
    "select",
    { class: "select", id, "data-focus": "wrong-select" },
    h("option", { value: "" }, "Choose the right category…"),
    CATEGORIES.filter((c) => c.id !== d.category).map((c) => h("option", { value: c.id }, c.label))
  );
  const msg = h("p", { class: "form-msg error", role: "alert" });
  return h(
    "form",
    {
      class: "panel",
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        if (!select.value) {
          msg.textContent = "Choose a category first.";
          select.focus();
          return;
        }
        sendFeedback(d, "wrong_category", select.value);
      },
    },
    h("label", { class: "label", for: id }, "What category is it really?"),
    h(
      "div",
      { class: "row" },
      select,
      h("button", { type: "submit", class: "btn btn-primary", "data-focus": "wrong-send" }, "Send"),
      h(
        "button",
        { type: "button", class: "icon-btn", "aria-label": "Cancel", title: "Cancel", onclick: () => toggleWrong(d) },
        svgIcon(ICON.close, 14)
      )
    ),
    msg
  );
}

/** Re-render one item in place, keeping keyboard focus on the equivalent control. */
function updateItem(d, preferFocus) {
  const old = document.querySelector(`li.det[data-id="${CSS.escape(d.client_id)}"]`);
  if (!old) return;
  const active = document.activeElement;
  const focusKey = preferFocus || (old.contains(active) && active.dataset ? active.dataset.focus : null);
  const fresh = renderItem(d);
  old.replaceWith(fresh);
  if (focusKey) {
    const target = fresh.querySelector(`[data-focus="${focusKey}"]:not(:disabled)`) || fresh.querySelector(".det-main");
    target.focus();
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function focusOnPage(d) {
  if (!ctx.tab) return;
  sendToTab({ type: "dpd:focus", client_id: d.client_id }).catch(() => {});
}

function toggleWrong(d) {
  const st = itemState(d.client_id);
  st.wrongOpen = !st.wrongOpen;
  st.fbError = null;
  updateItem(d, st.wrongOpen ? "wrong-select" : "wrong_category");
}

async function sendFeedback(d, type, suggested = null) {
  const st = itemState(d.client_id);
  const serverId = ctx.serverIds[d.client_id];
  if (!serverId) return;
  st.busy = true;
  st.fbError = null;
  updateItem(d, "main");
  try {
    await api.postFeedback({
      detection_id: serverId,
      type,
      category: d.category,
      suggested_category: suggested,
      url: ctx.scan.url,
      text: d.text,
      selector: d.selector,
      comment: null,
      install_id: ctx.installId,
      ruleset_version: ctx.ruleset.version,
    });
    const message =
      type === "wrong_category" ? `Thanks — suggested “${categoryLabel(suggested)}” instead.` : FEEDBACK_DONE_MSG[type];
    await markDone(d, type, message);
  } catch (e) {
    if (e.status === 409) await markDone(d, type, e.message);
    else st.fbError = e.message || "Something went wrong.";
  } finally {
    st.busy = false;
    if (ctx.feedbackDone[doneKey(d)]) st.wrongOpen = false;
    updateItem(d, "main");
  }
}

async function markDone(d, type, message) {
  ctx.feedbackDone[doneKey(d)] = { type, message, ts: Date.now() };
  try {
    await chrome.storage.local.set({ [FEEDBACK_KEY]: ctx.feedbackDone });
  } catch {
    /* session storage unavailable */
  }
}

async function toggleExplain(d) {
  const st = itemState(d.client_id);
  if (st.explainOpen && st.explain && st.explain.status !== "loading") {
    st.explainOpen = false;
    updateItem(d, "explain");
    return;
  }
  st.explainOpen = true;
  if (st.explain && st.explain.status === "done") {
    updateItem(d, "explain");
    return;
  }
  st.explain = { status: "loading" };
  updateItem(d, "main");
  try {
    const r = await api.explain({ category: d.category, text: d.text, reason: d.reason });
    st.explain = { status: "done", text: (r && r.explanation) || "The server returned no explanation." };
  } catch (e) {
    st.explain = { status: "error", text: e.message || "Couldn't get an explanation." };
  }
  updateItem(d, "explain");
}

async function startPick() {
  if (!ctx.tab || ctx.restricted) return;
  try {
    await ensureInjected(ctx.tab.id);
    await sendToTab({ type: "dpd:pick" });
    window.close(); // let the user pick on the page; the report form appears on next open
  } catch (e) {
    ctx.scanError = `Couldn't start the element picker: ${e.message || e}`;
    renderMain();
  }
}

// ---------------------------------------------------------------------------
// Missed-pattern report form
// ---------------------------------------------------------------------------
async function loadPendingPick() {
  try {
    const { [PICK_KEY]: pick } = await chrome.storage.local.get(PICK_KEY);
    if (pick && typeof pick.text === "string" && Date.now() - (pick.ts || 0) < PICK_MAX_AGE_MS) return pick;
    if (pick) await chrome.storage.local.remove(PICK_KEY);
  } catch {
    /* ignore */
  }
  return null;
}

async function discardPick() {
  await chrome.storage.local.remove(PICK_KEY).catch(() => {});
  ctx.pick = null;
  ctx.reportEl = null;
  renderMain();
  const btn = $("#report-btn");
  if (btn) btn.focus();
}

function renderReportForm() {
  const pick = ctx.pick;
  const select = h(
    "select",
    { class: "select", id: "report-cat", required: true },
    h("option", { value: "" }, "Choose a category…"),
    CATEGORIES.map((c) => h("option", { value: c.id }, c.label))
  );
  const comment = h("textarea", { class: "textarea", id: "report-comment", maxlength: "500", rows: "2", placeholder: "What makes this deceptive?" });
  const msg = h("p", { class: "form-msg", role: "status" });
  const submit = h("button", { type: "submit", class: "btn btn-primary", disabled: !ctx.online }, "Send report");
  const discard = h("button", { type: "button", class: "btn btn-secondary", onclick: discardPick }, "Discard");
  if (!ctx.online) msg.textContent = "Backend offline — the report can be sent once the server is reachable.";

  let pickedHost = "";
  try {
    const u = new URL(pick.url);
    pickedHost = u.host + u.pathname;
  } catch {
    pickedHost = pick.url || "";
  }

  const form = h(
    "form",
    { class: "card report", "aria-labelledby": "report-title", novalidate: true },
    h(
      "div",
      { class: "report-head" },
      h("h2", { id: "report-title" }, "Report missed pattern"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Discard report", title: "Discard", onclick: discardPick }, svgIcon(ICON.close, 14))
    ),
    h("blockquote", { class: "picked", title: pick.text }, pick.text),
    h("p", { class: "hint", style: { "margin-top": "-6px", "margin-bottom": "10px" } }, `Picked on ${pickedHost}`),
    h("div", { class: "field-block" }, h("label", { class: "label", for: "report-cat" }, "Category"), select),
    h(
      "div",
      { class: "field-block" },
      h("label", { class: "label", for: "report-comment" }, "Comment ", h("span", { class: "opt" }, "(optional)")),
      comment
    ),
    h("div", { class: "row end" }, discard, submit),
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "form-msg";
    if (!select.value) {
      msg.className = "form-msg error";
      msg.textContent = "Choose a category for this pattern.";
      select.focus();
      return;
    }
    if (pick.text.length < 3) {
      msg.className = "form-msg error";
      msg.textContent = "The picked element has too little text. Discard and pick a larger element.";
      return;
    }
    submit.disabled = true;
    submit.textContent = "Sending…";
    try {
      await api.postFeedback({
        detection_id: null,
        type: "missed",
        category: null,
        suggested_category: select.value,
        url: pick.url,
        text: pick.text,
        selector: pick.selector || null,
        comment: comment.value.trim() || null,
        install_id: ctx.installId,
        ruleset_version: ctx.ruleset ? ctx.ruleset.version : 1,
      });
      await chrome.storage.local.remove(PICK_KEY).catch(() => {});
      msg.className = "form-msg success";
      msg.textContent = "Thanks — your report was sent for review.";
      select.disabled = true;
      comment.disabled = true;
      submit.textContent = "Sent";
      discard.textContent = "Close";
      discard.focus();
    } catch (err) {
      msg.className = "form-msg error";
      msg.textContent = err.message || "Couldn't send the report.";
      submit.disabled = false;
      submit.textContent = "Send report";
      if (err.status === 409) {
        await chrome.storage.local.remove(PICK_KEY).catch(() => {});
        submit.disabled = true;
      }
    }
  });
  return form;
}

// ---------------------------------------------------------------------------
// Scan sync (POST /api/scans) — reuses server ids when the same detections were already sent this session
// ---------------------------------------------------------------------------
const detKey = (d) => `${d.category}|${d.selector}|${d.text}`;

async function syncScan() {
  if (!ctx.online || !ctx.scan) return;
  const sessKey = `dpdScan:${ctx.tab.id}`;
  let cached = null;
  try {
    cached = (await chrome.storage.session.get(sessKey))[sessKey] || null;
  } catch {
    cached = null;
  }
  const sameContext = cached && cached.url === ctx.scan.url && cached.version === ctx.ruleset.version && cached.apiBaseUrl === ctx.settings.apiBaseUrl;
  if (sameContext && ctx.items.every((d) => cached.ids[detKey(d)])) {
    for (const d of ctx.items) ctx.serverIds[d.client_id] = cached.ids[detKey(d)];
    ctx.syncState = "done";
    renderMain();
    return;
  }

  ctx.syncState = "syncing";
  renderMain();
  try {
    const res = await api.postScan({
      url: ctx.scan.url,
      page_title: ctx.scan.page_title,
      ruleset_version: ctx.ruleset.version,
      install_id: ctx.installId,
      detections: ctx.items.map((d) => ({
        client_id: d.client_id,
        category: d.category,
        text: d.text,
        selector: d.selector,
        confidence: d.confidence,
        reason: d.reason,
        rule_ids: d.rule_ids,
      })),
    });
    const byClient = Object.fromEntries(((res && res.detections) || []).map((x) => [x.client_id, x.id]));
    const ids = {};
    for (const d of ctx.items) {
      if (byClient[d.client_id]) {
        ctx.serverIds[d.client_id] = byClient[d.client_id];
        ids[detKey(d)] = byClient[d.client_id];
      }
    }
    ctx.syncState = "done";
    try {
      await chrome.storage.session.set({
        [sessKey]: { url: ctx.scan.url, version: ctx.ruleset.version, apiBaseUrl: ctx.settings.apiBaseUrl, scan_id: res && res.scan_id, ids },
      });
    } catch {
      /* ignore */
    }
  } catch (e) {
    ctx.syncState = "error";
    ctx.syncError = e.message || String(e);
  }
  renderMain();
}

// ---------------------------------------------------------------------------
// Settings panel
// ---------------------------------------------------------------------------
function openSettings(open) {
  $("#settings").hidden = !open;
  $("#main").hidden = open;
  $("#settings-btn").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    $("#api-url").value = ctx.settings.apiBaseUrl;
    $("#hl-toggle").checked = !!ctx.settings.highlights;
    $("#install-id").textContent = ctx.installId ? `Install ID · ${ctx.installId}` : "";
    $("#settings-title").setAttribute("tabindex", "-1");
    $("#settings-title").focus();
  } else {
    $("#settings-btn").focus();
  }
}

function bindChrome() {
  $("#theme-btn").addEventListener("click", async () => {
    const next = effectiveTheme() === "dark" ? "light" : "dark";
    ctx.settings = await saveSettings({ theme: next });
    applyTheme(next);
  });
  $("#settings-btn").addEventListener("click", () => openSettings($("#settings").hidden));
  $("#settings-done").addEventListener("click", () => openSettings(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#settings").hidden) {
      e.preventDefault();
      openSettings(false);
    }
  });

  $("#api-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#api-msg");
    const url = normalizeBaseUrl($("#api-url").value);
    if (!url) {
      msg.textContent = "Enter a valid http(s) URL, e.g. http://localhost:8000";
      msg.style.color = "var(--danger)";
      $("#api-url").focus();
      return;
    }
    ctx.settings = await saveSettings({ apiBaseUrl: url });
    msg.style.color = "";
    msg.textContent = "Saved — reconnecting…";
    setTimeout(() => location.reload(), 250);
  });

  for (const r of document.querySelectorAll('input[name="theme"]')) {
    r.addEventListener("change", async () => {
      if (!r.checked) return;
      ctx.settings = await saveSettings({ theme: r.value });
      applyTheme(r.value);
    });
  }

  $("#hl-toggle").addEventListener("change", async (e) => {
    ctx.settings = await saveSettings({ highlights: e.target.checked });
    if (ctx.tab && !ctx.restricted && ctx.scan) sendToTab({ type: "dpd:highlights", enabled: e.target.checked }).catch(() => {});
  });

  systemLight.addEventListener("change", () => applyTheme(ctx.settings ? ctx.settings.theme : "system"));
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  bindChrome();
  ctx.settings = await getSettings();
  applyTheme(ctx.settings.theme);
  renderLoading();

  const [installId, tabs, pick, fbStore] = await Promise.all([
    getInstallId(),
    chrome.tabs.query({ active: true, currentWindow: true }),
    loadPendingPick(),
    chrome.storage.local.get(FEEDBACK_KEY).catch(() => ({})),
  ]);
  ctx.installId = installId;
  ctx.tab = tabs[0] || null;
  ctx.pick = pick;
  const cutoff = Date.now() - FEEDBACK_TTL_MS;
  ctx.feedbackDone = Object.fromEntries(
    Object.entries((fbStore && fbStore[FEEDBACK_KEY]) || {}).filter(([, v]) => v && v.ts > cutoff)
  );

  const rules = await loadRuleset();
  ctx.ruleset = rules.ruleset;
  ctx.rulesetSource = rules.source;
  ctx.online = rules.online;
  setStatus();

  if (!ctx.tab || isRestrictedUrl(ctx.tab.url)) {
    ctx.restricted = true;
    renderMain();
    return;
  }

  await scanTab();
}

// Scans the active tab, renders the result and registers it with the server.
async function scanTab() {
  try {
    await ensureInjected(ctx.tab.id);
    const res = await sendToTab({ type: "dpd:scan", ruleset: ctx.ruleset, highlights: ctx.settings.highlights });
    if (!res || !res.ok) throw new Error((res && res.error) || "The page didn't respond.");
    ctx.scan = res;
    ctx.items = [...res.detections].sort(
      (a, b) => b.confidence - a.confidence || CATEGORIES.findIndex((c) => c.id === a.category) - CATEGORIES.findIndex((c) => c.id === b.category)
    );
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/cannot be scripted|cannot access|extensions gallery|chrome:\/\/|Missing host permission/i.test(m)) {
      ctx.restricted = true;
    } else {
      ctx.scanError = m;
    }
    renderMain();
    return;
  }

  renderMain();
  await syncScan();
}

async function rescan() {
  if (ctx.rescanning) return;
  ctx.rescanning = true;
  renderMain();
  // Client ids are reassigned by a new scan: drop per-item UI state and server id mapping.
  ctx.ui = {};
  ctx.serverIds = {};
  ctx.syncState = "idle";
  ctx.scanError = null;
  try {
    await scanTab();
  } finally {
    ctx.rescanning = false;
    renderMain();
  }
}

init().catch((e) => {
  console.error(e);
  const main = $("#main");
  main.setAttribute("aria-busy", "false");
  main.replaceChildren(stateBlock("alert", "Something went wrong", String((e && e.message) || e)));
});
