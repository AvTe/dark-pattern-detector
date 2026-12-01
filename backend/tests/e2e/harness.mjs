// Shared helpers for driving the REAL unpacked extension with Playwright.
//
// How the popup is driven: Playwright cannot click the toolbar icon, so the popup page
// (chrome-extension://<id>/popup/popup.html) is opened in its own tab. popup.js picks its target with
// chrome.tabs.query({active:true, currentWindow:true}); a tiny init script rewrites ONLY that query to
// return the demo tab whose id is passed in the URL hash (#qa-tab=<id>). Everything else (injection via
// chrome.scripting, messaging, storage, API calls) is the unmodified extension code.
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../../..");
export const EXT = path.join(ROOT, "extension");
export const BASE = process.env.DPD_BASE || "http://localhost:8000";
export const SHOTS = path.join(ROOT, "docs", "screenshots");
export const ART = path.join(HERE, "artifacts");
fs.mkdirSync(ART, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

export function adminKey() {
  if (process.env.ADMIN_API_KEY) return process.env.ADMIN_API_KEY;
  const env = fs.readFileSync(path.join(ROOT, "backend", ".env"), "utf8");
  const m = env.match(/^ADMIN_API_KEY=(.*)$/m);
  return m ? m[1].trim() : "";
}

export async function api(p, { method = "GET", body, admin = false } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (admin) headers["X-Admin-Key"] = adminKey();
  const res = await fetch(BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

const SHIM = `
(() => {
  if (location.protocol !== "chrome-extension:") return;
  const m = location.hash.match(/qa-tab=(\\d+)/);
  if (!m || !globalThis.chrome || !chrome.tabs) return;
  const target = Number(m[1]);
  const orig = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (q) => {
    if (q && q.active && q.currentWindow) {
      try { return [await chrome.tabs.get(target)]; } catch { return []; }
    }
    return orig(q);
  };
})();`;

export async function launch({ extPath = EXT, colorScheme = "dark", headless = true } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dpd-qa-"));
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    headless,
    channel: "chromium",
    colorScheme,
    viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });
  await ctx.addInitScript(SHIM);
  // Extension id (no service worker in this extension) -> read it from chrome://extensions.
  const p = await ctx.newPage();
  await p.goto("chrome://extensions/");
  const info = await p.evaluate(() => new Promise((r) => chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true }, r)));
  await p.close();
  const ext = info.find((e) => e.name === "Dark Pattern Detector");
  if (!ext) throw new Error("Extension not loaded: " + JSON.stringify(info.map((e) => e.name)));
  return { ctx, extId: ext.id, extInfo: ext, userDataDir };
}

/** Tab id of a page (via the extension's own chrome.tabs API). */
export async function tabIdOf(ctx, extId, page) {
  const helper = await ctx.newPage();
  await helper.goto(`chrome-extension://${extId}/rules/default.json`).catch(() => {});
  // Use popup.html origin for chrome.* access (json page has no chrome.tabs? it does: same origin).
  const url = page.url();
  // tab.url is only visible for hosts the extension has permission for (no "tabs" permission);
  // for other pages tag the tab with a unique title marker to find it.
  const marker = "qa-" + Math.random().toString(36).slice(2);
  let oldTitle = null;
  if (!url.startsWith("http://localhost") && !url.startsWith("http://127.0.0.1")) {
    oldTitle = await page.evaluate((m) => { const t = document.title; document.title = m; return t; }, marker).catch(() => null);
  }
  const id = await helper.evaluate(async ({ u, m }) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url === u) || tabs.find((x) => x.url && x.url.split("#")[0] === u.split("#")[0]) || tabs.find((x) => x.title === m);
    if (t) return t.id;
    // No permission to see url/title: newest tab whose url is hidden from us.
    const hidden = tabs.filter((x) => !x.url).sort((a, b) => b.id - a.id);
    return hidden.length ? hidden[0].id : null;
  }, { u: url, m: marker });
  if (oldTitle !== null) await page.evaluate((t) => { document.title = t; }, oldTitle).catch(() => {});
  await helper.close();
  return id;
}

/** Opens the real popup page targeting `page`'s tab. Returns the popup Page once rendering settled. */
export async function openPopup(ctx, extId, page, { width = 380, height = 600, waitSync = true } = {}) {
  const tabId = await tabIdOf(ctx, extId, page);
  if (tabId == null) throw new Error("tab id not found for " + page.url());
  const popup = await ctx.newPage();
  popup.__consoleErrors = [];
  popup.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") popup.__consoleErrors.push(`[${m.type()}] ${m.text()}`);
  });
  popup.on("pageerror", (e) => popup.__consoleErrors.push("[pageerror] " + e.message));
  await popup.setViewportSize({ width, height });
  await popup.goto(`chrome-extension://${extId}/popup/popup.html#qa-tab=${tabId}`);
  await poll(popup, () => document.querySelector("#main")?.getAttribute("aria-busy") === "false", 30000);
  if (waitSync) {
    // wait until feedback buttons are no longer in the "Registering scan" state
    await poll(popup, () => ![...document.querySelectorAll(".chip-btn")].some((b) => (b.title || "").startsWith("Registering")), 15000).catch(() => {});
  }
  return popup;
}

export async function readPopup(popup) {
  return popup.evaluate(() => ({
    status: document.querySelector("#status-text")?.textContent || "",
    stateTitle: document.querySelector(".state h2")?.textContent || null,
    stateBody: document.querySelector(".state p")?.textContent || null,
    notice: document.querySelector(".notice")?.textContent || null,
    risk: document.querySelector(".risk")?.textContent || null,
    kpi: document.querySelector(".kpi-num")?.textContent || null,
    bars: [...document.querySelectorAll(".bars li")].map((li) => [li.querySelector(".name")?.textContent, li.querySelector(".count")?.textContent]),
    items: [...document.querySelectorAll("li.det")].map((li) => ({
      id: li.dataset.id,
      category: li.querySelector(".chip")?.textContent?.trim(),
      text: li.querySelector(".det-text")?.textContent?.replace(/^“|”$/g, ""),
      conf: li.querySelector(".conf")?.textContent?.replace("Confidence ", "").trim(),
      reason: li.querySelector(".det-reason")?.textContent,
      buttons: [...li.querySelectorAll(".det-actions button")].map((b) => ({ text: b.textContent, disabled: b.disabled, title: b.title })),
    })),
  }));
}

/** Overlay boxes/tags/tip inside the extension's CLOSED shadow root, read through CDP (pierce). */
export async function readOverlay(page) {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  await cdp.detach();
  const out = { hostPresent: false, boxes: 0, visibleBoxes: 0, tags: [], tip: null };
  const attr = (n, k) => {
    const a = n.attributes || [];
    for (let i = 0; i < a.length; i += 2) if (a[i] === k) return a[i + 1];
    return null;
  };
  const text = (n) => {
    if (n.nodeType === 3) return n.nodeValue;
    return (n.children || []).map(text).join(" ") + (n.shadowRoots || []).map(text).join(" ");
  };
  const walk = (n, inHost) => {
    if (n.nodeName === "DPD-ROOT") {
      out.hostPresent = true;
      inHost = true;
    }
    if (inHost && n.nodeType === 1) {
      const cls = attr(n, "class") || "";
      const has = (c) => cls.split(/\s+/).includes(c);
      if (has("box")) {
        out.boxes++;
        if (!/display:\s*none/.test(attr(n, "style") || "")) out.visibleBoxes++;
      }
      if (has("tag")) out.tags.push(text(n).replace(/\s+/g, " ").trim());
      if (has("tip")) out.tip = { hidden: attr(n, "hidden") !== null, text: text(n).replace(/\s+/g, " ").trim() };
    }
    for (const c of n.children || []) walk(c, inHost);
    for (const s of n.shadowRoots || []) walk(s, inHost);
  };
  walk(root, false);
  return out;
}

/** waitForFunction replacement usable on CSP-protected extension pages (no eval). */
export async function poll(page, fn, timeout = 10000, arg) {
  const end = Date.now() + timeout;
  for (;;) {
    let v;
    try {
      v = await page.evaluate(fn, arg);
    } catch (e) {
      v = false;
    }
    if (v) return v;
    if (Date.now() > end) throw new Error("poll timeout: " + fn.toString().slice(0, 120));
    await new Promise((r) => setTimeout(r, 150));
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Demo checkout needs an account + a cart line; walk to the final review step. */
export async function gotoCheckoutReview(page) {
  await page.goto(BASE + "/demo/index.html");
  await page.evaluate(() => {
    localStorage.setItem("larkspur-account", JSON.stringify({ name: "QA Tester", email: "qa@example.test" }));
    localStorage.setItem("larkspur-cart", JSON.stringify([{ id: "throw", qty: 1 }]));
  });
  await page.goto(BASE + "/demo/checkout.html");
  await page.waitForSelector("#step-panel form, #step-panel button");
  if (await page.locator("text=Add the Merino Throw and continue").count()) await page.click("text=Add the Merino Throw and continue");
  await page.fill("#address", "1 Test Street").catch(() => {});
  await page.fill("#city", "Springfield").catch(() => {});
  await page.fill("#postcode", "12345").catch(() => {});
  await page.click("text=Continue to payment");
  await page.click("text=Review order");
  await page.waitForSelector("text=Review your order");
}

/** Runs `docker compose <cmd>` from the repo root (Docker CLI may not be on PATH on Windows). */
import { execSync as _execSync } from "node:child_process";
export function docker(cmd) {
  const exe = process.env.DOCKER_BIN || (process.platform === "win32" ? '"C:/Program Files/Docker/Docker/resources/bin/docker.exe"' : "docker");
  return _execSync(`${exe} compose ${cmd}`, { cwd: ROOT, stdio: "pipe" }).toString();
}
