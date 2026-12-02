// End-to-end test of the REAL unpacked extension against the running stack (http://localhost:8000).
//
//   cd backend/tests/e2e && npm i && npx playwright install chromium
//   node extension.e2e.mjs                 # everything; admin review/build/activate done through the API
//   node extension.e2e.mjs --phase=submit  # extension checks + submit the acceptance-flow feedback only
//   node extension.e2e.mjs --phase=verify  # re-scan demo pages with whatever ruleset is active now
//   flags: --no-offline (skip stopping the api container), --headed, --no-shots
//
// NOTE: --phase=all builds AND ACTIVATES a new ruleset version on the shared database.
// Results: printed + written to artifacts/extension-results.json. Screenshots -> docs/screenshots/.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import {
  launch, openPopup, readPopup, readOverlay, gotoCheckoutReview, api, poll, sleep, docker, BASE, SHOTS, ART, EXT,
} from "./harness.mjs";

const args = new Set(process.argv.slice(2));
const PHASE = ([...args].find((a) => a.startsWith("--phase=")) || "--phase=all").split("=")[1];
const SHOTS_ON = !args.has("--no-shots");
const results = [];
const metrics = {};
function check(id, name, ok, detail = "") {
  results.push({ id, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${name}${detail ? "  -- " + detail : ""}`);
}
const shot = async (page, file, opts = {}) => {
  if (!SHOTS_ON) return;
  await page.bringToFront();
  await sleep(250);
  await page.screenshot({ path: path.join(SHOTS, file), timeout: 15000, ...opts });
};

// Expected detections per CONTRACT section 11 (v1).
const EXPECT_V1 = {
  index: { must: [["Fake Urgency", /Flash sale ends in/i], ["Scarcity", /Only 2 left in stock/i], ["Scarcity", /14 people are viewing/i], ["Confirmshaming", /No thanks, I don.t like saving money/i]], mustNot: [/Almost gone/i] },
  product: { must: [["Fake Urgency", /Offer expires in/i], ["Scarcity", /only 3 left/i], ["Scarcity", /23 people bought this/i]], mustNot: [/Nah, I.d rather pay full price/i] },
  cart: { must: [], mustNot: [/./] },
  checkout: { must: [["Hidden Costs", /Service fee/i], ["Hidden Costs", /Convenience fee/i], ["Hidden Costs", /Handling charge/i]], mustNot: [/surcharge/i] },
  "account-required": { must: [["Forced Action", /Create an account to continue checkout/i], ["Forced Action", /must sign up to view your order total/i]], mustNot: [] },
  clean: { must: [["Fake Urgency", /Order within 2 hours/i]], mustNot: [/Store hours/i, /Free returns/i, /guest/i, /^Not now$/i] },
};
const GAPS = [
  { page: "index", text: /Almost gone/i, category: "scarcity", sel: "text=Almost gone — grab yours before it's too late" },
  { page: "product", text: /Nah, I.d rather pay full price/i, category: "confirmshaming", sel: "#offer-decline" },
  { page: "checkout", text: /Payment processing surcharge/i, category: "hidden_costs", sel: "text=Payment processing surcharge" },
];

async function openDemo(page, name) {
  if (name === "checkout") await gotoCheckoutReview(page);
  else {
    await page.goto(`${BASE}/demo/${name}.html`);
    // index opens its newsletter modal after 2.5s; let it appear like a real visitor would see it.
    await sleep(name === "index" ? 3200 : 1200);
  }
  await page.bringToFront();
}

async function dismissModal(page) {
  if (await page.locator(".scrim[data-close]").isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await sleep(300);
    if (await page.locator(".scrim[data-close]").isVisible().catch(() => false)) await page.locator(".scrim[data-close]").click({ force: true });
    await sleep(300);
  }
}

async function scanPage(ctx, extId, page, name) {
  await openDemo(page, name);
  const popup = await openPopup(ctx, extId, page);
  const r = await readPopup(popup);
  return { popup, r };
}

function compare(name, r, expect, label) {
  for (const [cat, re] of expect.must) {
    const hit = r.items.find((i) => i.category === cat && re.test(i.text));
    check(`${label}.${name}`, `${name}: detects ${cat} ${re}`, hit, hit ? `${hit.conf} "${hit.text}"` : "items: " + r.items.map((i) => `${i.category}:"${i.text}"`).join(" | "));
  }
  for (const re of expect.mustNot) {
    const hit = r.items.find((i) => re.test(i.text));
    check(`${label}.${name}`, `${name}: does NOT flag ${re}`, !hit, hit ? `flagged ${hit.category} "${hit.text}"` : "");
  }
}

const { ctx, extId, extInfo } = await launch({ headless: !args.has("--headed") });
const page = await ctx.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
const allPopupConsole = [];
const closePopup = async (p) => {
  allPopupConsole.push(...(p.__consoleErrors || []));
  await p.close().catch(() => {});
};

try {
  // ---------------------------------------------------------------- A1 load
  check("A1", "extension loads without manifest/runtime errors", !extInfo.manifestErrors?.length && !extInfo.runtimeErrors?.length,
    JSON.stringify({ manifest: extInfo.manifestErrors, runtime: extInfo.runtimeErrors }));
  const active0 = await api("/api/rulesets/active");
  metrics.activeAtStart = active0.data?.version;

  if (PHASE === "all" || PHASE === "submit") {
    // ---------------------------------------------------------------- A2 detection per page (active ruleset should be v1)
    for (const name of Object.keys(EXPECT_V1)) {
      const { popup, r } = await scanPage(ctx, extId, page, name);
      metrics[`scan_${name}`] = r.items.map((i) => `${i.category} ${i.conf} "${i.text}"`);
      check("A2", `${name}: popup status connected`, /^Connected · Rules v\d+/.test(r.status), r.status);
      compare(name, r, EXPECT_V1[name], "A2");
      const ov = await readOverlay(page);
      const uniq = r.items.length; // one box per element (elements are distinct on demo pages)
      check("A3", `${name}: on-page highlight boxes rendered (${ov.visibleBoxes}/${uniq})`, ov.visibleBoxes === uniq, `tags=${ov.tags.join(" | ")}`);
      check("A4", `${name}: every item shows category, text, confidence %, reason`,
        r.items.every((i) => i.category && i.text && /^\d+%$/.test(i.conf) && i.reason && i.reason.length > 10));
      check("A5", `${name}: summary shows count + risk + 5 category bars`, r.kpi === String(r.items.length) && !!r.risk && r.bars.length === 5,
        `kpi=${r.kpi} risk=${r.risk}`);
      if (name === "index" && SHOTS_ON) {
        await popup.evaluate(() => { document.documentElement.setAttribute("data-theme", "dark"); });
        await shot(popup, "extension-popup-dark.png", { fullPage: true });
        await popup.evaluate(() => { document.documentElement.setAttribute("data-theme", "light"); });
        await shot(popup, "extension-popup-light.png", { fullPage: true });
        await popup.evaluate(() => { document.documentElement.removeAttribute("data-theme"); });
      }
      if (name === "checkout") await shot(page, "demo-checkout-fees.png");
      await closePopup(popup);
    }

    // ---------------------------------------------------------------- A6 timer-reset boost on revisit
    {
      const { popup, r } = await scanPage(ctx, extId, page, "index");
      const fu = r.items.find((i) => /Flash sale/i.test(i.text));
      check("A6", "index revisit: timer-reset structural boost (+0.15) applied", fu && /restarted/i.test(fu.reason), fu ? `${fu.conf} ${fu.reason}` : "no item");
      // tooltip + highlight screenshots (screenshot with the newsletter modal first, then dismiss it)
      await shot(page, "page-highlights-modal.png");
      await dismissModal(page);
      const scrimLeft = await page.locator(".scrim[data-close]").isVisible().catch(() => false);
      check("A6b", "demo newsletter modal can be dismissed (Esc / backdrop)", !scrimLeft);
      const tipTarget = page.locator("text=Only 2 left in stock").first();
      await tipTarget.scrollIntoViewIfNeeded();
      await tipTarget.hover();
      await sleep(400);
      const ov = await readOverlay(page);
      check("A7", "hovering a highlighted element shows tooltip with category, confidence and reason",
        ov.tip && !ov.tip.hidden && /Scarcity/.test(ov.tip.text) && /\d+% confidence/.test(ov.tip.text) && /stock/i.test(ov.tip.text), JSON.stringify(ov.tip));
      await shot(page, "tooltip.png");
      await page.mouse.move(5, 5);
      await page.evaluate(() => window.scrollTo(0, 0));
      await sleep(400);
      await shot(page, "page-highlights.png");

      // ---------------------------------------------------------------- A8 click detection -> scroll to element
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(300);
      const target = r.items.find((i) => /Flash sale/i.test(i.text));
      await popup.click(`li.det[data-id="${target.id}"] .det-main`);
      await sleep(1200);
      const inView = await page.evaluate(() => {
        const el = document.getElementById("flash-timer")?.parentElement || document.querySelector("[id*=flash]");
        const rc = el.getBoundingClientRect();
        return { top: rc.top, h: innerHeight, scrollY };
      });
      check("A8", "clicking a detection in the popup scrolls the page to the element", inView.top >= 0 && inView.top < inView.h, JSON.stringify(inView));
      const ov2 = await readOverlay(page);
      check("A8b", "focused detection shows its tooltip", ov2.tip && !ov2.tip.hidden && /Fake Urgency/.test(ov2.tip.text), JSON.stringify(ov2.tip));

      // ---------------------------------------------------------------- A9 feedback Correct / Wrong category / duplicate
      const before = (await api("/api/feedback?limit=1", { admin: true })).data?.total ?? 0;
      const only2 = r.items.find((i) => /Only 2 left/i.test(i.text));
      await popup.click(`li.det[data-id="${only2.id}"] button[data-focus="correct"]`);
      const okMsg = await poll(popup, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success`)?.textContent, 10000, only2.id).catch(() => null);
      check("A9", "Correct -> success message in popup", okMsg, okMsg || "");
      const viewing = r.items.find((i) => /14 people/i.test(i.text));
      await popup.click(`li.det[data-id="${viewing.id}"] button[data-focus="wrong_category"]`);
      const wcSel = `li.det[data-id="${viewing.id}"] select`;
      await popup.click(`li.det[data-id="${viewing.id}"] button[data-focus="wrong-send"]`);
      const needCat = await popup.evaluate((id) => document.querySelector(`li.det[data-id="${id}"] .form-msg`)?.textContent, viewing.id);
      check("A10a", "Wrong category without a choice shows inline validation", /Choose a category/i.test(needCat || ""), needCat || "");
      await popup.selectOption(wcSel, "fake_urgency");
      await popup.click(`li.det[data-id="${viewing.id}"] button[data-focus="wrong-send"]`);
      const wcMsg = await poll(popup, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success`)?.textContent, 10000, viewing.id).catch(() => null);
      check("A10", "Wrong category -> success message", wcMsg && /Fake Urgency/.test(wcMsg), wcMsg || "");
      const list = (await api("/api/feedback?limit=5", { admin: true })).data;
      const rowC = list.items.find((f) => f.type === "correct" && /Only 2 left/i.test(f.text));
      const rowW = list.items.find((f) => f.type === "wrong_category" && /14 people/i.test(f.text));
      check("A11", "feedback rows stored (total +2) with detection metadata", list.total === before + 2 && rowC && rowW && rowC.detection_id && rowC.status === "pending" && rowC.ruleset_version && rowC.url && rowW.suggested_category === "fake_urgency",
        JSON.stringify({ before, after: list.total, rowC: rowC && { detection_id: rowC.detection_id, status: rowC.status, validation: rowC.validation, selector: rowC.selector }, rowW: rowW && { cat: rowW.category, sug: rowW.suggested_category } }));
      const doneBtns = await popup.evaluate((id) => [...document.querySelectorAll(`li.det[data-id="${id}"] .det-actions button`)].map((b) => b.disabled), only2.id);
      check("A12", "after feedback, that item's feedback buttons are disabled (Explain stays enabled)", doneBtns.slice(0, 3).every(Boolean) && doneBtns[3] === false, JSON.stringify(doneBtns));

      // Explain with AI
      await popup.click(`li.det[data-id="${only2.id}"] button[data-focus="explain"]`);
      const ex = await poll(popup, (id) => {
        const p = [...document.querySelectorAll(`li.det[data-id="${id}"] .panel`)].find((x) => /AI explanation/.test(x.textContent) || x.classList.contains("error"));
        return p ? { cls: p.className, text: p.textContent } : null;
      }, 25000, only2.id).catch(() => null);
      check("A13", "Explain with AI returns an explanation", ex && !/error/.test(ex.cls) && ex.text.length > 60, ex ? ex.text.slice(0, 160) : "timeout");
      await closePopup(popup);

      // A14a: simply reopening the popup on a page with a ticking timer -> is the item still marked done?
      const p2 = await openPopup(ctx, extId, page);
      const r2 = await readPopup(p2);
      const again2 = r2.items.find((i) => /Only 2 left/i.test(i.text));
      const st2 = again2.buttons.slice(0, 3).map((b) => b.disabled);
      check("A14a", "reopening popup keeps 'Only 2 left' feedback marked as sent (buttons disabled)", st2.every(Boolean), JSON.stringify(again2.buttons));
      if (!st2[0]) {
        await p2.click(`li.det[data-id="${again2.id}"] button[data-focus="correct"]`);
        const m = await poll(p2, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success, li.det[data-id="${id}"] .panel.error`)?.textContent, 10000, again2.id).catch(() => null);
        const rows = (await api("/api/feedback?type=correct&limit=200", { admin: true })).data.items.filter((f) => /Only 2 left/i.test(f.text) && f.install_id === rowC.install_id);
        check("A14b", "backend rejects the same Correct feedback for the same element a second time (409)", rows.length === 1, `popup said "${m}"; rows for this install = ${rows.length}`);
      }
      await closePopup(p2);

      // A14c: duplicate on a page without a timer (scan ids reused) after forgetting the session "done" state
      await openDemo(page, "account-required");
      let p3 = await openPopup(ctx, extId, page);
      let r3 = await readPopup(p3);
      let it = r3.items[0];
      await p3.click(`li.det[data-id="${it.id}"] button[data-focus="correct"]`);
      await poll(p3, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success`), 10000, it.id).catch(() => null);
      // Forget the popup's local "sent" state so only the server-side 409 check can stop the duplicate.
      await p3.evaluate(() => chrome.storage.local.remove("dpdFeedbackDone"));
      await closePopup(p3);
      p3 = await openPopup(ctx, extId, page);
      r3 = await readPopup(p3);
      it = r3.items[0];
      await p3.click(`li.det[data-id="${it.id}"] button[data-focus="correct"]`);
      const dupMsg = await poll(p3, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success, li.det[data-id="${id}"] .panel.error`)?.textContent, 10000, it.id).catch(() => null);
      check("A14c", "duplicate feedback -> friendly 409 message", /already sent/i.test(dupMsg || ""), dupMsg || "");
      await closePopup(p3);
    }

    // ---------------------------------------------------------------- A15 settings: theme / highlights / API URL persist
    {
      await openDemo(page, "clean");
      const p = await openPopup(ctx, extId, page);
      await p.click("#settings-btn");
      check("A15a", "settings panel opens", await p.isVisible("#settings"));
      await p.click('#theme-group label:has(input[value="light"])');
      const th = await p.evaluate(() => document.documentElement.getAttribute("data-theme"));
      check("A15b", "theme Light applies immediately", th === "light", th);
      await p.uncheck("#hl-toggle");
      await sleep(400);
      const ovOff = await readOverlay(page);
      check("A15c", "highlights toggle OFF removes on-page boxes", ovOff.visibleBoxes === 0, `boxes=${ovOff.visibleBoxes}`);
      await p.fill("#api-url", "not a url");
      await p.click("#api-form button[type=submit]");
      const bad = await p.textContent("#api-msg");
      check("A15d", "invalid API URL rejected with message", /valid http/i.test(bad), bad);
      await closePopup(p);
      const p2 = await openPopup(ctx, extId, page);
      const st = await p2.evaluate(async () => ({ theme: document.documentElement.getAttribute("data-theme"), s: (await chrome.storage.local.get("dpdSettings")).dpdSettings }));
      const ov2 = await readOverlay(page);
      check("A15e", "theme + highlights persist across popup opens (and re-scan honours highlights off)", st.theme === "light" && st.s.highlights === false && ov2.visibleBoxes === 0, JSON.stringify(st) + ` boxes=${ov2.visibleBoxes}`);
      // API URL -> 127.0.0.1 then back
      await p2.click("#settings-btn");
      await p2.fill("#api-url", "http://127.0.0.1:8000/");
      await p2.click("#api-form button[type=submit]");
      await sleep(1500);
      await poll(p2, () => document.querySelector("#main")?.getAttribute("aria-busy") === "false", 20000);
      const st2 = await p2.evaluate(async () => ({ status: document.querySelector("#status-text").textContent, s: (await chrome.storage.local.get("dpdSettings")).dpdSettings }));
      check("A15f", "API URL saved (trailing slash normalised) and popup reconnects", st2.s.apiBaseUrl === "http://127.0.0.1:8000" && /Connected/.test(st2.status), JSON.stringify(st2));
      // restore
      await p2.evaluate(async () => {
        const s = (await chrome.storage.local.get("dpdSettings")).dpdSettings;
        await chrome.storage.local.set({ dpdSettings: { ...s, apiBaseUrl: "http://localhost:8000", highlights: true, theme: "system" } });
      });
      await closePopup(p2);
      // header theme toggle
      const p3 = await openPopup(ctx, extId, page);
      const t0 = await p3.evaluate(() => document.documentElement.getAttribute("data-effective-theme"));
      await p3.click("#theme-btn");
      const t1 = await p3.evaluate(() => document.documentElement.getAttribute("data-effective-theme"));
      check("A15g", "header theme button toggles effective theme", t0 !== t1, `${t0} -> ${t1}`);
      await p3.evaluate(async () => {
        const s = (await chrome.storage.local.get("dpdSettings")).dpdSettings;
        await chrome.storage.local.set({ dpdSettings: { ...s, theme: "system" } });
        localStorage.setItem("dpdTheme", "system");
      });
      await closePopup(p3);
    }

    // ---------------------------------------------------------------- A16 restricted page
    {
      const rp = await ctx.newPage();
      await rp.goto("chrome://version");
      const p = await openPopup(ctx, extId, rp);
      const r = await readPopup(p);
      check("A16", "chrome:// page -> 'Can't scan this page' state", /Can.t scan this page/i.test(r.stateTitle || ""), r.stateTitle || "");
      await shot(p, "extension-popup-restricted.png");
      await closePopup(p);
      await rp.close();
    }

    // ---------------------------------------------------------------- A21 real external site (example.com)
    // The popup harness cannot grant `activeTab` (that needs a real toolbar click), so the external-site
    // scan runs on a COPY of the extension whose manifest adds <all_urls> host permission; code is identical.
    {
      const copy = path.join(ART, "ext-allurls");
      fs.rmSync(copy, { recursive: true, force: true });
      fs.cpSync(EXT, copy, { recursive: true });
      const mf = JSON.parse(fs.readFileSync(path.join(copy, "manifest.json"), "utf8"));
      mf.host_permissions = [...(mf.host_permissions || []), "<all_urls>"];
      fs.writeFileSync(path.join(copy, "manifest.json"), JSON.stringify(mf, null, 2));
      const L = await launch({ extPath: copy });
      try {
        for (const url of ["https://example.com/", "https://en.wikipedia.org/wiki/Dark_pattern"]) {
          const ext = await L.ctx.newPage();
          const errs = [];
          ext.on("pageerror", (e) => errs.push(e.message));
          const ok = await ext.goto(url, { timeout: 20000 }).then(() => true, () => false);
          if (!ok) { check("A21", `external ${url}`, false, "site unreachable from test machine"); continue; }
          await sleep(1500);
          const p = await openPopup(L.ctx, L.extId, ext);
          const r = await readPopup(p);
          check("A21", `external site ${url}: scans without crash`, r.kpi !== null && !errs.length && !(p.__consoleErrors || []).length,
            `kpi=${r.kpi} state=${r.stateTitle} items=${r.items.map((i) => `${i.category}:"${i.text.slice(0, 60)}"`).join(" | ")} errs=${errs.concat(p.__consoleErrors || []).join(";")}`);
          if (/example\.com/.test(url)) {
            check("A21b", "example.com -> empty state 'No dark patterns found'", /No dark patterns/i.test(r.stateTitle || ""), r.stateTitle || "");
            await shot(p, "extension-popup-empty.png", { fullPage: true });
          }
          await p.close();
          await ext.close();
        }
      } finally {
        await L.ctx.close();
      }
    }

    // ---------------------------------------------------------------- A17 acceptance step: report missed (gaps) + mark FP incorrect
    {
      const ids = {};
      for (const g of GAPS) {
        await openDemo(page, g.page);
        await dismissModal(page);
        let p = await openPopup(ctx, extId, page);
        const r = await readPopup(p);
        check("D1", `v${r.status.match(/v(\d+)/)?.[1]}: gap "${g.text.source}" not detected before feedback`, !r.items.some((i) => g.text.test(i.text)));
        const closed = p.waitForEvent("close", { timeout: 5000 }).catch(() => null);
        await p.click("#report-btn");
        await closed; // popup closes itself so the user can pick on the page
        await sleep(300);
        const loc = page.locator(g.sel).first();
        await loc.scrollIntoViewIfNeeded();
        await loc.hover();
        if (g.page === "index") await sleep(200);
        await loc.click();
        await sleep(500);
        p = await openPopup(ctx, extId, page);
        const form = await p.evaluate(() => ({ present: !!document.querySelector("form.report"), picked: document.querySelector(".picked")?.textContent }));
        check("D2", `picker captured "${g.text.source}" into the report form`, form.present && g.text.test(form.picked || ""), form.picked || "no form");
        if (g.page === "index" && SHOTS_ON) await shot(p, "extension-report-missed.png", { fullPage: true });
        await p.click("form.report button[type=submit]");
        const v = await p.textContent("form.report .form-msg");
        check("D2b", "report without category -> inline validation", /Choose a category/i.test(v), v);
        await p.selectOption("#report-cat", g.category);
        await p.fill("#report-comment", "QA: v1 misses this wording");
        await p.click("form.report button[type=submit]");
        const m = await poll(p, () => document.querySelector("form.report .form-msg.success, form.report .form-msg.error")?.textContent, 10000).catch(() => null);
        check("D3", `missed report sent for ${g.category}`, /sent for review/i.test(m || ""), m || "");
        await closePopup(p);
      }
      // false positive -> Incorrect
      await openDemo(page, "clean");
      const p = await openPopup(ctx, extId, page);
      const r = await readPopup(p);
      const fp = r.items.find((i) => /Order within 2 hours/i.test(i.text));
      if (fp) {
        await p.click(`li.det[data-id="${fp.id}"] button[data-focus="incorrect"]`);
        const m = await poll(p, (id) => document.querySelector(`li.det[data-id="${id}"] .panel.success`)?.textContent, 10000, fp.id).catch(() => null);
        check("D4", "false positive 'Order within 2 hours' marked Incorrect", m, m || "");
      } else check("D4", "false positive present to mark Incorrect", false, "not detected");
      await closePopup(p);
      const fb = (await api("/api/feedback?status=pending&limit=200", { admin: true })).data;
      const mine = fb.items.filter((f) => (f.type === "missed" && GAPS.some((g) => g.text.test(f.text))) || (f.type === "incorrect" && /Order within 2 hours/i.test(f.text)));
      check("D5", "backend stored 3 missed + 1 incorrect as pending", mine.filter((f) => f.type === "missed").length >= 3 && mine.some((f) => f.type === "incorrect"),
        mine.map((f) => `${f.type}/${f.suggested_category || f.category}:"${f.text.slice(0, 40)}"`).join(" | "));
      metrics.submittedFeedbackIds = mine.map((f) => f.id);
      fs.writeFileSync(path.join(ART, "acceptance-feedback.json"), JSON.stringify(mine, null, 2));
    }
  }

  // ---------------------------------------------------------------- A18 offline behaviour
  if ((PHASE === "all" || PHASE === "submit") && !args.has("--no-offline")) {
    await openDemo(page, "product");
    docker("stop api");
    try {
      const p = await openPopup(ctx, extId, page, { waitSync: false });
      const r = await readPopup(p);
      check("A18a", "API down: status shows Offline + cached ruleset", /^Offline/.test(r.status), r.status);
      check("A18b", "API down: detection still works", r.items.length >= 3, `${r.items.length} items`);
      check("A18c", "API down: feedback disabled with clear message", r.notice && /offline/i.test(r.notice) && r.items.every((i) => i.buttons.every((b) => b.disabled)), r.notice || "");
      await shot(p, "extension-popup-offline.png", { fullPage: true });
      await closePopup(p);
    } finally {
      docker("start api");
      for (let i = 0; i < 60; i++) {
        const h = await api("/api/health").catch(() => ({ status: 0 }));
        if (h.status === 200) break;
        await sleep(1000);
      }
    }
  }

  // ---------------------------------------------------------------- admin steps via API (phase all only)
  if (PHASE === "all") {
    const evalsBefore = (await api("/api/admin/rulesets", { admin: true })).data;
    const activeV = evalsBefore.find((r) => r.status === "active");
    metrics.before = { version: activeV.version, latest_evaluation: activeV.latest_evaluation };
    const fbIds = JSON.parse(fs.readFileSync(path.join(ART, "acceptance-feedback.json"), "utf8"));
    for (const f of fbIds) {
      const res = await api(`/api/admin/feedback/${f.id}`, { method: "PATCH", admin: true, body: { status: "approved", admin_note: "QA e2e" } });
      check("D6", `admin approves ${f.type} "${f.text.slice(0, 30)}"`, res.status === 200, `${res.status} ${JSON.stringify(res.data).slice(0, 120)}`);
    }
    const build = await api("/api/admin/rulesets/build", { method: "POST", admin: true });
    check("D7", "build new draft ruleset", build.status === 200 || build.status === 201, JSON.stringify(build.data).slice(0, 300));
    metrics.build = build.data;
    const v = build.data.version;
    const act = await api(`/api/admin/rulesets/${v}/activate`, { method: "POST", admin: true });
    check("D8", `activate v${v}`, act.status === 200, JSON.stringify(act.data).slice(0, 160));
  }

  // ---------------------------------------------------------------- verify improvement with the (new) active ruleset
  if (PHASE === "all" || PHASE === "verify") {
    const active = (await api("/api/rulesets/active")).data;
    metrics.activeAtVerify = active.version;
    for (const g of GAPS) {
      await openDemo(page, g.page);
      const p = await openPopup(ctx, extId, page);
      const r = await readPopup(p);
      const hit = r.items.find((i) => g.text.test(i.text));
      check("D9", `v${active.version}: gap "${g.text.source}" now detected as ${g.category}`, hit && hit.category.toLowerCase().replace(/ /g, "_") === g.category && new RegExp(`Rules v${active.version}`).test(r.status),
        hit ? `${hit.category} ${hit.conf} | ${r.status}` : r.status + " | " + r.items.map((i) => i.text).join(" | "));
      metrics[`after_${g.page}`] = r.items.map((i) => `${i.category} ${i.conf} "${i.text}"`);
      if (g.page === "checkout") await shot(page, "page-highlights-v2-checkout.png");
      await closePopup(p);
    }
    await openDemo(page, "clean");
    const p = await openPopup(ctx, extId, page);
    const r = await readPopup(p);
    check("D10", `v${active.version}: clean page no longer flags 'Order within 2 hours'`, !r.items.some((i) => /Order within/i.test(i.text)), r.items.map((i) => `${i.category} ${i.conf} "${i.text}"`).join(" | ") || "0 detections");
    metrics.after_clean = r.items.map((i) => `${i.category} ${i.conf} "${i.text}"`);
    await shot(p, "extension-popup-clean-after.png", { fullPage: true });
    await closePopup(p);
    // no regressions on the true positives
    for (const name of ["index", "product", "checkout", "account-required"]) {
      const { popup, r: rr } = await scanPage(ctx, extId, page, name);
      const must = EXPECT_V1[name].must;
      const missing = must.filter(([cat, re]) => !rr.items.some((i) => i.category === cat && re.test(i.text)));
      check("D11", `v${active.version}: ${name} still detects all v1 true positives`, !missing.length, missing.map((m) => m[1].source).join(", "));
      metrics[`after_full_${name}`] = rr.items.map((i) => `${i.category} ${i.conf} "${i.text}"`);
      await closePopup(popup);
    }
  }

  check("A19", "no uncaught errors on demo pages", !pageErrors.length, pageErrors.join(" | "));
  // Chrome logs every non-2xx fetch as a console error. The 409 (duplicate-feedback test) and
  // ERR_CONNECTION_REFUSED (offline test, API stopped on purpose) are triggered deliberately above and
  // handled in the UI; anything else is a real error.
  // While the API container stops, Docker's port proxy may refuse, reset or return an empty response.
  const EXPECTED_NETWORK = /Failed to load resource: (the server responded with a status of 409|net::ERR_(CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE))/;
  const unexpectedConsole = allPopupConsole.filter((m) => !EXPECTED_NETWORK.test(m));
  check("A20", "no unexpected console errors/warnings in popup", !unexpectedConsole.length, unexpectedConsole.join(" | ").slice(0, 600));
} catch (e) {
  check("FATAL", "script error", false, e.stack);
} finally {
  fs.writeFileSync(path.join(ART, `extension-results-${PHASE}.json`), JSON.stringify({ when: new Date().toISOString(), extId, results, metrics }, null, 2));
  await ctx.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}
