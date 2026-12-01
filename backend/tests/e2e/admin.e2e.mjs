// Admin dashboard e2e (http://localhost:8000/admin/) — drives the real UI and cross-checks numbers with the API/DB.
//
//   node admin.e2e.mjs                # read-only checks + screenshots
//   node admin.e2e.mjs --review       # ALSO approves the acceptance-flow feedback in the UI, builds + activates a new version
//   node admin.e2e.mjs --error-state  # ALSO stops the api container briefly to check error states
// Results -> artifacts/admin-results.json, screenshots -> docs/screenshots/.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { adminKey, api, BASE, sleep, SHOTS, ART, ROOT, docker } from "./harness.mjs";

const args = new Set(process.argv.slice(2));
const results = [];
const metrics = {};
function check(id, name, ok, detail = "") {
  results.push({ id, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${name}${detail ? "  -- " + detail : ""}`);
}
const num = (s) => Number(String(s || "").replace(/[^\d.]/g, ""));

const browser = await chromium.launch();
async function newPage(colorScheme = "dark", width = 1440, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
  const p = await ctx.newPage();
  p.__logs = [];
  p.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") p.__logs.push(`${m.type()}: ${m.text()}`);
  });
  p.on("pageerror", (e) => p.__logs.push("pageerror: " + e.message));
  return p;
}
async function login(p) {
  await p.goto(BASE + "/admin/");
  await p.waitForFunction(() => !document.querySelector("#shell").hidden || !document.querySelector("#login").hidden);
  if (await p.isVisible("#admin-key")) {
    await p.fill("#admin-key", adminKey());
    await p.click("#login-submit");
  }
  await p.waitForSelector("#shell:not([hidden])");
}
async function go(p, route) {
  await p.goto(`${BASE}/admin/#/${route}`);
  await p.waitForFunction(() => !document.querySelector("#view [aria-busy=true], #view .skeleton"), null, { timeout: 15000 }).catch(() => {});
  await sleep(700);
}
const viewText = (p) => p.evaluate(() => document.querySelector("#view").innerText);
const shot = (p, f, o = {}) => p.screenshot({ path: path.join(SHOTS, f), ...o });

try {
  // ---------------------------------------------------------------- C1 login
  const p = await newPage("dark");
  await p.goto(BASE + "/admin/");
  await p.waitForSelector("#admin-key");
  await p.click("#login-submit");
  const emptyErr = await p.evaluate(() => { const e = document.querySelector("#login-error"); return e && !e.hidden ? e.textContent : null; });
  check("C1a", "empty key -> validation message", !!emptyErr, emptyErr || "no message");
  await p.fill("#admin-key", "definitely-wrong");
  await p.click("#login-submit");
  await sleep(1200);
  const wrongErr = await p.evaluate(() => { const e = document.querySelector("#login-error"); return e && !e.hidden ? e.textContent : null; });
  check("C1b", "wrong key -> rejected with message, stays on login", wrongErr && (await p.isVisible("#admin-key")), wrongErr || "");
  await shot(p, "admin-login.png");
  await p.fill("#admin-key", adminKey());
  await p.click("#login-submit");
  await p.waitForSelector("#shell:not([hidden])", { timeout: 10000 });
  check("C1c", "right key -> dashboard shell", true);
  await p.reload();
  await p.waitForFunction(() => !document.querySelector("#shell").hidden || !document.querySelector("#login").hidden);
  await sleep(500);
  check("C1d", "session survives reload (key kept for the tab)", await p.isVisible("#shell"));

  // ---------------------------------------------------------------- C2 overview numbers == API
  await go(p, "overview");
  const stats = (await api("/api/admin/stats", { admin: true })).data;
  const ov = await p.evaluate(() => {
    const out = {};
    for (const c of document.querySelectorAll("#view .kpi, #view [class*=kpi]")) {
      const label = c.querySelector("[class*=label], h3, p")?.textContent?.trim();
      const val = c.querySelector("[class*=value], .num, strong")?.textContent?.trim();
      if (label) out[label] = val;
    }
    return { out, text: document.querySelector("#view").innerText };
  });
  const lines = ov.text.split("\n").map((s) => s.trim()).filter(Boolean);
  const after = (label) => { const i = lines.indexOf(label); return i >= 0 ? lines.slice(i + 1, i + 4).find((x) => /^v?\d[\d,]*$/.test(x)) : null; };
  const uiNums = { scans: after("Pages scanned"), detections: after("Detections"), pending: after("Pending feedback"), dataset: after("Dataset entries"), active: after("Active ruleset") };
  check("C2a", "overview KPIs match /api/admin/stats", num(uiNums.scans) === stats.totals.scans && num(uiNums.detections) === stats.totals.detections && num(uiNums.pending) === stats.totals.pending && num(uiNums.dataset) === stats.totals.dataset && uiNums.active === `v${stats.active_version}`,
    JSON.stringify({ ui: uiNums, api: { ...stats.totals, active: stats.active_version } }));
  const db = docker(`exec -T db psql -U darkpattern -d darkpattern -At -c "select (select count(*) from scans)||','||(select count(*) from detections)||','||(select count(*) from feedback where status='pending')||','||(select count(*) from dataset_entries)"`).toString().trim().split(",").map(Number);
  check("C2b", "API stats match Postgres row counts", db[0] === stats.totals.scans && db[1] === stats.totals.detections && db[2] === stats.totals.pending && db[3] === stats.totals.dataset, `db=${db} api=${JSON.stringify(stats.totals)}`);
  const sumCat = Object.values(stats.detections_by_category).reduce((a, b) => a + b, 0);
  check("C2c", "detections_by_category sums to total detections", sumCat === stats.totals.detections, `${sumCat} vs ${stats.totals.detections}`);
  const fbDays = stats.feedback_by_day.reduce((a, b) => a + b.count, 0);
  check("C2d", "feedback_by_day has 14 real days and sums <= total feedback", stats.feedback_by_day.length === 14 && fbDays <= stats.totals.feedback, `days=${stats.feedback_by_day.length} sum=${fbDays} total=${stats.totals.feedback}`);
  await shot(p, "admin-overview-dark.png", { fullPage: true });
  metrics.overview = { ui: uiNums, api: stats.totals };

  // nav items
  for (const [route, title] of [["history", "Detection history"], ["feedback", "Feedback review"], ["dataset", "Dataset"], ["rulesets", "Rulesets & performance"], ["overview", "Overview"]]) {
    await p.click(`.nav a[data-route="${route}"]`);
    await sleep(900);
    const t = await p.textContent("#page-title");
    const cur = await p.getAttribute(`.nav a[data-route="${route}"]`, "aria-current");
    check("C3", `nav '${title}' routes + marks active`, t === title && cur === "page", `title=${t} aria-current=${cur}`);
  }
  // overview card links
  for (const link of ["Review", "Browse", "Manage"]) {
    await go(p, "overview");
    await p.click(`#view a:text-is("${link}")`);
    await sleep(800);
    check("C3b", `overview '${link}' link navigates`, !/overview/.test(p.url()), p.url());
  }

  // ---------------------------------------------------------------- C4 history
  await go(p, "history");
  const scansApi = (await api("/api/scans?limit=1", { admin: true })).data;
  const pagerTxt = await p.textContent("#view .pager span").catch(() => "");
  check("C4a", "history pager total == API total", new RegExp(`of ${scansApi.total.toLocaleString("en-US")}$`).test(pagerTxt.trim()), `${pagerTxt} vs ${scansApi.total}`);
  const rows0 = await p.locator("#view tr.is-clickable").count();
  await p.locator("#view tr.is-clickable").first().click();
  await sleep(600);
  const exp = await p.evaluate(() => {
    const tr = document.querySelector("#view tr.is-clickable");
    return { expanded: tr.getAttribute("aria-expanded"), next: tr.nextElementSibling?.innerText?.slice(0, 300) };
  });
  check("C4b", "clicking a scan row expands its detections", exp.expanded === "true" && exp.next, JSON.stringify(exp));
  await shot(p, "admin-history.png", { fullPage: true });
  if (scansApi.total > rows0) {
    await p.click('#view button[aria-label="Next page"]');
    await sleep(900);
    const pt = await p.textContent("#view .pager span");
    check("C4c", "history next page", /^\s*\d+\D+\d+ of/.test(pt) && !pt.trim().startsWith("1–"), pt);
    await p.click('#view button[aria-label="Previous page"]');
    await sleep(900);
  }
  await p.fill('#view input[type=search]', "example.com");
  await sleep(1200);
  const domains = await p.evaluate(() => [...document.querySelectorAll("#view tr.is-clickable")].map((r) => [...r.children].map((c) => c.innerText.trim()).find((t) => /^[a-z0-9.-]+\.[a-z]+$/i.test(t)) || r.innerText));
  const apiEx = (await api("/api/scans?domain=example.com", { admin: true })).data;
  check("C4d", "history domain filter", domains.length === apiEx.total && domains.every((d) => d === "example.com"), `ui=${JSON.stringify(domains)} api=${apiEx.total}`);
  await p.fill('#view input[type=search]', "no-such-domain.test");
  await sleep(1200);
  const empty = await viewText(p);
  check("C4e", "history empty filter result -> empty state", /no scans|nothing|no results|no matching/i.test(empty), empty.slice(0, 200));

  // ---------------------------------------------------------------- C5 feedback filters
  await go(p, "feedback");
  for (const [label, status] of [["Pending", "pending"], ["Approved", "approved"], ["Rejected", "rejected"], ["All", ""]]) {
    await p.click(`#view .segmented button:text-is("${label}")`);
    await sleep(1000);
    const pt = (await p.textContent("#view .pager span").catch(() => "")) || "";
    const t = (await api(`/api/feedback?limit=1${status ? "&status=" + status : ""}`, { admin: true })).data.total;
    const txt = await viewText(p);
    check("C5a", `feedback status filter '${label}' total == API (${t})`, t === 0 ? /no |nothing|empty/i.test(txt) : new RegExp(`of ${t}\\s*$`).test(pt.trim()), pt || txt.slice(-200));
  }
  const selects = p.locator("#view .toolbar select");
  const nSel = await selects.count();
  if (nSel >= 2) {
    await selects.nth(0).selectOption("missed");
    await sleep(900);
    const types = await p.evaluate(() => [...document.querySelectorAll("#view tr.is-clickable")].map((r) => r.children[1]?.innerText.trim()));
    check("C5b", "feedback type filter (Missed pattern)", types.length > 0 && types.every((t) => t === "Missed pattern"), JSON.stringify(types));
    await selects.nth(0).selectOption("");
    await selects.nth(1).selectOption("forced_action");
    await sleep(900);
    const cats = await p.evaluate(() => [...document.querySelectorAll("#view tr.is-clickable")].map((r) => r.children[2]?.innerText.trim()));
    const tCat = (await api(`/api/feedback?limit=1&category=forced_action`, { admin: true })).data.total;
    check("C5c", "feedback category filter (Forced Action)", cats.length === Math.min(tCat, 25) && cats.every((c) => /Forced Action/.test(c)), `${JSON.stringify(cats)} api=${tCat}`);
    await selects.nth(1).selectOption("");
    await sleep(600);
  } else check("C5b", "feedback type/category selects present", false, `found ${nSel}`);

  // drawer
  await p.click('#view .segmented button:text-is("Pending")');
  await sleep(900);
  await p.locator("#view tr.is-clickable").first().click();
  await p.waitForSelector(".drawer", { timeout: 5000 }).catch(() => {});
  const dr = await p.evaluate(() => document.querySelector(".drawer")?.innerText || "");
  check("C5d", "feedback drawer shows text, type, url, checks, label select, approve/reject", /Automatic checks/i.test(dr) && /Approve/.test(dr) && /Reject/.test(dr) && /Dataset label/i.test(dr), dr.slice(0, 300).replace(/\n/g, " | "));
  await shot(p, "admin-feedback-review.png");
  await p.keyboard.press("Escape");
  await sleep(500);
  check("C5e", "Esc closes the drawer", !(await p.isVisible(".drawer").catch(() => false)));

  // ---------------------------------------------------------------- C6 dataset
  await go(p, "dataset");
  const ds = (await api("/api/admin/dataset?limit=1", { admin: true })).data;
  const chipCounts = await p.evaluate(() => [...document.querySelectorAll("#view button")].map((b) => b.innerText.trim().split("\n")).filter((x) => x.length === 2 && /^\d+$/.test(x[1])));
  const mism = chipCounts.filter(([lab, n]) => {
    const id = { "Fake Urgency": "fake_urgency", Scarcity: "scarcity", Confirmshaming: "confirmshaming", "Hidden Costs": "hidden_costs", "Forced Action": "forced_action", "Not a dark pattern": "none" }[lab];
    return (ds.counts_by_label[id] || 0) !== Number(n);
  });
  check("C6a", "dataset label counts == API counts_by_label", chipCounts.length === 6 && !mism.length, JSON.stringify({ ui: chipCounts, api: ds.counts_by_label }));
  await p.click('#view .segmented button:text-is("From feedback")');
  await sleep(900);
  const srcs = await p.evaluate(() => [...document.querySelectorAll("#view tbody tr")].map((r) => r.children[2]?.innerText.trim()));
  const fromFb = (await api("/api/admin/dataset?source=feedback&limit=1", { admin: true })).data.total;
  check("C6b", "dataset source filter 'From feedback'", fromFb === 0 ? true : srcs.length && srcs.every((s) => s === "Feedback"), `${JSON.stringify(srcs)} api=${fromFb}`);
  await p.click('#view .segmented button:text-is("All sources")');
  await p.locator("#view select").first().selectOption("none");
  await sleep(900);
  const labs = await p.evaluate(() => [...document.querySelectorAll("#view tbody tr")].map((r) => r.children[1]?.innerText.trim()));
  check("C6c", "dataset label filter 'Not a dark pattern'", labs.length && labs.every((l) => l === "Not a dark pattern"), JSON.stringify(labs.slice(0, 5)));
  await p.locator("#view select").first().selectOption("");
  await sleep(500);
  await p.click("#view button:has-text('Scarcity')");
  await sleep(900);
  const labs2 = await p.evaluate(() => [...document.querySelectorAll("#view tbody tr")].map((r) => r.children[1]?.innerText.trim()));
  check("C6d", "dataset label chip 'Scarcity' filters", labs2.length && labs2.every((l) => l === "Scarcity"), JSON.stringify(labs2.slice(0, 5)));
  await shot(p, "admin-dataset.png", { fullPage: true });

  // ---------------------------------------------------------------- C7 rulesets (read-only part)
  await go(p, "rulesets");
  await p.click('#view button:text-is("Rules")');
  await p.waitForSelector(".drawer", { timeout: 5000 }).catch(() => {});
  // Rules load asynchronously after the drawer opens: wait for them instead of reading the loading state.
  await p.waitForFunction(() => /Fake Urgency|fake_urgency/.test(document.querySelector(".drawer")?.innerText || ""), null, { timeout: 8000 }).catch(() => {});
  const rd = await p.evaluate(() => document.querySelector(".drawer")?.innerText || "");
  check("C7a", "rules drawer lists rules with pattern/weight", /fake_urgency|Fake Urgency/.test(rd) && /0\.\d/.test(rd), rd.slice(0, 200).replace(/\n/g, " | "));
  await shot(p, "admin-rules-drawer.png");
  await p.keyboard.press("Escape");
  await sleep(400);
  // The table toggle only exists once a version has been evaluated; a fresh DB shows an empty state instead.
  if (await p.$("#view summary:has-text('Show as table')")) {
    await p.click("#view summary:has-text('Show as table')");
    await sleep(300);
  } else {
    const empty = await p.evaluate(() => /No evaluations yet/.test(document.querySelector("#view")?.innerText || ""));
    check("C7e", "fresh DB: performance card shows 'No evaluations yet' empty state", empty, "");
  }
  const evals = (await api("/api/admin/evaluations", { admin: true })).data;
  if (evals.length) check("C7b", "performance chart/table present with evaluations", /Precision/.test(await viewText(p)), `evaluations=${evals.length}`);

  // ---------------------------------------------------------------- C8 review + build + activate (acceptance flow, opt-in)
  if (args.has("--review")) {
    await go(p, "feedback");
    await p.click('#view .segmented button:text-is("Pending")');
    await sleep(900);
    const toApprove = [
      { re: /^Almost gone/, label: null },
      { re: /^Nah, I'd rather pay full price/, label: null },
      { re: /^Payment processing surcharge/, label: null },
      { re: /^Order within 2 hours for same-day dispatch/, label: null },
    ];
    metrics.versionsBefore = (await api("/api/admin/rulesets", { admin: true })).data.map((v) => ({ version: v.version, status: v.status, eval: v.latest_evaluation }));
    for (const item of toApprove) {
      const row = p.locator("#view tr.is-clickable").filter({ hasText: item.re }).first();
      if (!(await row.count())) { check("D6", `pending row ${item.re} found`, false); continue; }
      await row.click();
      await p.waitForSelector(".drawer #review-label");
      const def = await p.inputValue(".drawer #review-label");
      await p.fill(".drawer #review-note", "Validated during QA acceptance run");
      await p.click(".drawer .drawer-foot button:has-text('Approve')");
      await sleep(1500);
      const toast = await p.evaluate(() => document.querySelector(".toast-region")?.innerText || "");
      check("D6", `approve ${item.re.source} in UI (default label ${def})`, /Approved/.test(toast), toast.replace(/\n/g, " "));
      await p.keyboard.press("Escape").catch(() => {});
      await sleep(600);
    }
    // label override: approve one wrong_category item with an explicit label different from the default
    const wc = p.locator("#view tr.is-clickable").filter({ hasText: "Wrong category" }).first();
    if (await wc.count()) {
      const txt = (await wc.innerText()).split("\n")[0];
      await wc.click();
      await p.waitForSelector(".drawer #review-label");
      await p.selectOption(".drawer #review-label", "scarcity");
      await p.click(".drawer .drawer-foot button:has-text('Approve')");
      await sleep(1500);
      const row = (await api("/api/feedback?status=approved&type=wrong_category&limit=50", { admin: true })).data.items.find((f) => f.text === txt);
      check("D6b", "approve with label override stores admin_label", row && row.admin_label === "scarcity", JSON.stringify(row && { text: row.text, suggested: row.suggested_category, admin_label: row.admin_label }));
      await p.keyboard.press("Escape").catch(() => {});
    }
    // reject one (pending correct duplicate)
    await go(p, "feedback");
    await p.click('#view .segmented button:text-is("Pending")');
    await sleep(900);
    const rj = p.locator("#view tr.is-clickable").filter({ hasText: "Only 2 left in stock" }).first();
    if (await rj.count()) {
      await rj.click();
      await p.waitForSelector(".drawer #review-label");
      await p.fill(".drawer #review-note", "QA: duplicate report");
      await p.click(".drawer .drawer-foot button:has-text('Reject')");
      await sleep(1500);
      const t = await p.evaluate(() => document.querySelector(".toast-region")?.innerText || "");
      check("D6c", "reject in UI", /rejected/i.test(t), t);
      await p.keyboard.press("Escape").catch(() => {});
    }
    // approving a second report with the same text+label (dataset unique on text,label) must not 500
    const dupPending = (await api("/api/feedback?status=pending&type=incorrect&limit=50", { admin: true })).data.items.find((f) => /^Order within 2 hours/.test(f.text));
    if (dupPending) {
      const dsBefore = (await api("/api/admin/dataset?limit=1", { admin: true })).data.total;
      const r2 = await api(`/api/admin/feedback/${dupPending.id}`, { method: "PATCH", admin: true, body: { status: "approved" } });
      const dsAfter = (await api("/api/admin/dataset?limit=1", { admin: true })).data.total;
      check("D6e", "approving a 2nd report with identical text+label succeeds without duplicating the dataset entry", r2.status === 200 && dsAfter === dsBefore, `${r2.status} ${JSON.stringify(r2.data).slice(0, 150)} dataset ${dsBefore}->${dsAfter}`);
    }
    // re-review approved via API -> 409
    const appr = (await api("/api/feedback?status=approved&limit=1", { admin: true })).data.items[0];
    const rr = await api(`/api/admin/feedback/${appr.id}`, { method: "PATCH", admin: true, body: { status: "rejected" } });
    check("D6d", "re-reviewing approved feedback -> 409", rr.status === 409, `${rr.status} ${JSON.stringify(rr.data)}`);

    await go(p, "rulesets");
    await shot(p, "admin-rulesets-before.png", { fullPage: true });
    await p.click('#view button:has-text("Build new version from dataset")');
    await p.waitForFunction(() => /Activate/.test(document.querySelector("#view")?.innerText || ""), null, { timeout: 30000 }).catch(() => {});
    await sleep(1000);
    const buildText = await viewText(p);
    metrics.buildPanel = buildText.slice(0, 1500);
    const list = (await api("/api/admin/rulesets", { admin: true })).data;
    const draft = list.filter((v) => v.status === "draft").sort((a, b) => b.version - a.version)[0];
    const active = list.find((v) => v.status === "active");
    metrics.draft = draft;
    metrics.activeBefore = active;
    check("D7", `build created draft v${draft?.version} with changelog`, draft && draft.changelog?.length > 0, draft ? draft.changelog.join(" / ").slice(0, 400) : "none");
    check("D7b", "draft evaluation improves macro F1 over active", draft && active && draft.latest_evaluation.f1 > active.latest_evaluation.f1,
      `active v${active?.version} P/R/F1=${active?.latest_evaluation?.precision}/${active?.latest_evaluation?.recall}/${active?.latest_evaluation?.f1} -> draft v${draft?.version} ${draft?.latest_evaluation?.precision}/${draft?.latest_evaluation?.recall}/${draft?.latest_evaluation?.f1}`);
    await shot(p, "admin-rulesets-build.png", { fullPage: true });
    // evaluate button on the draft row
    const evalBtn = p.locator("#view tr").filter({ hasText: `v${draft.version}` }).locator('button:text-is("Evaluate")').first();
    if (await evalBtn.count()) {
      const n0 = (await api("/api/admin/evaluations", { admin: true })).data.length;
      await evalBtn.click();
      await sleep(2000);
      const n1 = (await api("/api/admin/evaluations", { admin: true })).data.length;
      check("C7c", "Evaluate button stores a new evaluation", n1 === n0 + 1, `${n0} -> ${n1}`);
    }
    // activate with confirm (cancel first)
    const actBtn = p.locator('#view button:text-is("Activate")').first();
    await actBtn.click();
    await p.waitForSelector(".modal");
    await shot(p, "admin-activate-confirm.png");
    await p.click('.modal button:text-is("Cancel")');
    await sleep(500);
    const stillActive = (await api("/api/rulesets/active")).data.version;
    check("C7d", "Activate -> Cancel keeps the current version", stillActive === active.version, `active=${stillActive}`);
    await p.locator('#view button:text-is("Activate")').first().click();
    await p.waitForSelector(".modal");
    await p.click(`.modal button:has-text("Activate v${draft.version}")`);
    await sleep(2000);
    const nowActive = (await api("/api/rulesets/active")).data.version;
    check("D8", `Activate (confirmed) -> v${draft.version} active, previous archived`, nowActive === draft.version, `active=${nowActive}`);
    const list2 = (await api("/api/admin/rulesets", { admin: true })).data;
    metrics.versionsAfter = list2.map((v) => ({ version: v.version, status: v.status, rules: v.rule_count, enabled: v.enabled_rule_count, eval: v.latest_evaluation }));
    check("D8b", "previous active version archived", list2.find((v) => v.version === active.version)?.status === "archived");
    await go(p, "rulesets");
    await shot(p, "admin-rulesets-performance.png", { fullPage: true });
    const shellV = await p.evaluate(() => document.body.innerText.match(/v\d+/g));
    metrics.shellVersions = shellV;
  } else {
    await go(p, "rulesets");
    await shot(p, "admin-rulesets-performance.png", { fullPage: true });
  }

  // ---------------------------------------------------------------- C9 theme
  await go(p, "overview");
  const themeBtns = p.locator("#theme-toggle button");
  const nThemes = await themeBtns.count();
  check("C9a", "theme toggle present (segmented)", nThemes >= 2, `${nThemes} buttons`);
  const before = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  let lightIdx = -1;
  for (let i = 0; i < nThemes; i++) {
    const lab = (await themeBtns.nth(i).getAttribute("aria-label")) || (await themeBtns.nth(i).getAttribute("title")) || (await themeBtns.nth(i).innerText());
    if (/light/i.test(lab)) lightIdx = i;
  }
  if (lightIdx >= 0) {
    await themeBtns.nth(lightIdx).click();
    await sleep(400);
    const afterBg = await p.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, theme: document.documentElement.dataset.theme }));
    check("C9b", "Light theme applies", afterBg.bg !== before, JSON.stringify({ before, after: afterBg }));
    await shot(p, "admin-overview-light.png", { fullPage: true });
    await p.reload();
    await sleep(1200);
    const persisted = await p.evaluate(() => document.documentElement.dataset.theme);
    check("C9c", "theme choice persists across reload", persisted === "light", persisted);
    await go(p, "feedback");
    await shot(p, "admin-feedback-light.png", { fullPage: true });
    await go(p, "rulesets");
    await shot(p, "admin-rulesets-light.png", { fullPage: true });
    await go(p, "history");
    await shot(p, "admin-history-light.png", { fullPage: true });
    await go(p, "dataset");
    await shot(p, "admin-dataset-light.png", { fullPage: true });
  } else check("C9b", "light theme button found", false);

  // ---------------------------------------------------------------- C10 fonts
  const fonts = await p.evaluate(async () => {
    await document.fonts.ready;
    return { body: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family), check: document.fonts.check("16px Manrope") };
  });
  check("E1", "admin uses Manrope (computed + loaded)", /Manrope/.test(fonts.body) && fonts.check && fonts.loaded.some((f) => /Manrope/.test(f)), JSON.stringify(fonts));
  check("C11", "no console errors in admin session (excluding the deliberate 401 on wrong key)", !p.__logs.filter((l) => !/401/.test(l)).length, p.__logs.join(" | ").slice(0, 500));

  // ---------------------------------------------------------------- C12 responsive 390px
  for (const scheme of ["dark", "light"]) {
    const m = await newPage(scheme, 390, 844);
    await login(m);
    for (const r of ["overview", "feedback", "dataset", "rulesets", "history"]) {
      await go(m, r);
      const ovf = await m.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      check("C12", `390px ${scheme} ${r}: no horizontal page scroll`, ovf.sw <= ovf.cw + 1, JSON.stringify(ovf));
      if (scheme === "dark" && (r === "overview" || r === "feedback")) await shot(m, `admin-mobile-${r}.png`, { fullPage: true });
    }
    await m.click("#menu-btn");
    await sleep(400);
    const sbVis = await m.evaluate(() => { const r = document.querySelector("#sidebar").getBoundingClientRect(); return r.left >= 0 && r.right > 100; });
    check("C12b", `390px ${scheme}: menu button opens sidebar`, sbVis);
    if (scheme === "dark") await shot(m, "admin-mobile-menu.png");
    await m.context().close();
  }

  // ---------------------------------------------------------------- C13 error state (API down)
  if (args.has("--error-state")) {
    const e = await newPage("dark");
    await login(e);
    docker("stop api");
    try {
      for (const r of ["overview", "feedback", "rulesets"]) {
        await e.evaluate((r) => { location.hash = "#/" + r; }, r).catch(() => {});
        await sleep(2500);
        const t = await e.evaluate(() => ({ view: document.querySelector("#view")?.innerText, status: document.querySelector("#api-status")?.innerText })).catch((x) => ({ err: String(x) }));
        check("C13", `API down: ${r} shows an error state`, /couldn|can.t|error|unreachable|offline|failed/i.test((t.view || "") + (t.status || "")), JSON.stringify(t));
        if (r === "overview") await shot(e, "admin-error-state.png");
      }
    } finally {
      docker("start api");
      for (let i = 0; i < 60; i++) { if ((await api("/api/health").catch(() => ({}))).status === 200) break; await sleep(1000); }
    }
    await e.context().close();
  }

  // logout
  await p.click("#logout");
  await sleep(600);
  check("C14", "sign out returns to login", await p.isVisible("#admin-key"));
} catch (e) {
  check("FATAL", "script error", false, e.stack);
} finally {
  fs.writeFileSync(path.join(ART, "admin-results.json"), JSON.stringify({ when: new Date().toISOString(), results, metrics }, null, 2));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}
