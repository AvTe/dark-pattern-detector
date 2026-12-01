// Admin SPA entry: auth gate, hash router, shell chrome (sidebar, top bar, API status, theme).
import { hydrateIcons } from "/design-system/icons.js";
import { api, getKey, setKey, clearKey, ApiError } from "./api.js";
import { h, clear, segmented, toast } from "./ui.js";
import * as overview from "./views/overview.js";
import * as feedback from "./views/feedback.js";
import * as dataset from "./views/dataset.js";
import * as rulesets from "./views/rulesets.js";
import * as historyView from "./views/history.js";

const ROUTES = {
  overview: { view: overview, title: "Overview", sub: "What the extension is finding and how detection quality is trending." },
  feedback: { view: feedback, title: "Feedback review", sub: "Validate what users reported. Only approved feedback reaches the dataset." },
  dataset: { view: dataset, title: "Dataset", sub: "Labeled examples used to tune and evaluate rulesets." },
  rulesets: { view: rulesets, title: "Rulesets & performance", sub: "Build, evaluate and activate ruleset versions." },
  history: { view: historyView, title: "Detection history", sub: "Every scan the extension reported, with its detections." },
};

const $ = (id) => document.getElementById(id);
let cleanup = null;
let healthTimer = null;

/* ---------- auth ---------- */
function showLogin(message) {
  $("shell").hidden = true;
  $("login").hidden = false;
  const err = $("login-error");
  err.hidden = !message;
  err.textContent = message || "";
  $("admin-key").setAttribute("aria-invalid", message ? "true" : "false");
  setTimeout(() => $("admin-key").focus(), 0);
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
}

function showShell() {
  $("login").hidden = true;
  $("shell").hidden = false;
  startHealth();
  route();
}

async function tryKey(key) {
  const btn = $("login-submit");
  btn.disabled = true;
  const label = btn.textContent;
  clear(btn).append(h("span", { class: "spinner" }), "Checking…");
  try {
    await api.stats(key);
    setKey(key);
    $("admin-key").value = "";
    showShell();
  } catch (e) {
    showLogin(e instanceof ApiError && e.status === 401 ? "That key was rejected by the server." : e.detail || e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

$("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const key = $("admin-key").value.trim();
  if (!key) return showLogin("Enter the admin key.");
  tryKey(key);
});

window.addEventListener("auth:required", () => {
  clearKey();
  showLogin("Your session expired or the key is no longer valid. Sign in again.");
});

$("logout").addEventListener("click", () => {
  clearKey();
  if (cleanup) { cleanup(); cleanup = null; }
  clear($("view"));
  showLogin("");
  toast("Signed out.", "info");
});

/* ---------- router ---------- */
function currentRoute() {
  const name = (location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] || "overview");
  return ROUTES[name] ? name : "overview";
}

function route() {
  if ($("shell").hidden) return;
  const name = currentRoute();
  const r = ROUTES[name];
  document.querySelectorAll(".nav-item[data-route]").forEach((a) => {
    if (a.dataset.route === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  $("page-title").textContent = r.title;
  $("page-sub").textContent = r.sub;
  document.title = `${r.title} · Detector Admin`;
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  const view = clear($("view"));
  view.scrollTop = 0;
  window.scrollTo(0, 0);
  cleanup = r.view.render(view, { refreshShell }) || null;
  closeSidebar();
}
window.addEventListener("hashchange", route);

/* ---------- shell data ---------- */
export async function refreshShell() {
  try {
    const stats = await api.stats();
    const pending = stats?.totals?.pending ?? 0;
    const badge = $("nav-pending");
    badge.hidden = !pending;
    badge.textContent = String(pending);
    setActiveVersion(stats?.active_version);
  } catch { /* status handled elsewhere */ }
}

let activeVersion = null;
function setActiveVersion(v) {
  activeVersion = v ?? null;
  paintStatus(lastHealthOk);
}

let lastHealthOk = null;
function paintStatus(ok) {
  const el = $("api-status");
  el.classList.toggle("is-ok", ok === true);
  el.classList.toggle("is-down", ok === false);
  const label = el.querySelector(".api-status-label");
  if (ok === null) label.textContent = "Checking API…";
  else if (!ok) label.textContent = "API offline";
  else label.textContent = activeVersion != null ? `API online · v${activeVersion} active` : "API online";
}

async function checkHealth() {
  try {
    const res = await api.health();
    lastHealthOk = res?.status === "ok";
  } catch {
    lastHealthOk = false;
  }
  paintStatus(lastHealthOk);
}

function startHealth() {
  checkHealth();
  refreshShell();
  if (healthTimer) clearInterval(healthTimer);
  healthTimer = setInterval(() => { checkHealth(); refreshShell(); }, 30000);
}

// Any request that can't reach the server re-checks health right away, so the
// top-bar status doesn't keep saying "online" until the next 30 s poll.
window.addEventListener("api:unreachable", () => { if (lastHealthOk !== false) checkHealth(); });

/* ---------- sidebar (mobile) ---------- */
function openSidebar() {
  $("sidebar").classList.add("is-open");
  $("sidebar-scrim").hidden = false;
  $("menu-btn").setAttribute("aria-expanded", "true");
}
function closeSidebar() {
  $("sidebar").classList.remove("is-open");
  $("sidebar-scrim").hidden = true;
  $("menu-btn").setAttribute("aria-expanded", "false");
}
$("menu-btn").addEventListener("click", openSidebar);
$("sidebar-close").addEventListener("click", closeSidebar);
$("sidebar-scrim").addEventListener("click", closeSidebar);

/* ---------- theme ---------- */
function mountTheme() {
  const host = $("theme-toggle");
  const t = window.dpdTheme;
  host.append(segmented(
    [
      { id: "system", label: "", icon: "monitor", ariaLabel: "System theme", title: "System" },
      { id: "light", label: "", icon: "sun", ariaLabel: "Light theme", title: "Light" },
      { id: "dark", label: "", icon: "moon", ariaLabel: "Dark theme", title: "Dark" },
    ],
    t ? t.get() : "system",
    (v) => t && t.set(v),
    "Theme"
  ));
  host.firstChild.classList.add("segmented-icons");
}

/* ---------- boot ---------- */
hydrateIcons(document);
mountTheme();
if (getKey()) {
  // Validate stored key silently; 401 → login screen.
  api.stats().then(showShell).catch((e) => {
    if (e instanceof ApiError && e.status === 401) return; // auth:required handler shows login
    showShell(); // API down: still show shell; views render their own error states
  });
} else {
  showLogin("");
}
