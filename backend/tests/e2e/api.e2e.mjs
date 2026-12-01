// Black-box API checks against the live stack (CONTRACT section 4), incl. error paths.
// All rows created here use install_id "qa-api-<run>" and are deleted from Postgres at the end.
//   node api.e2e.mjs
import fs from "node:fs";
import path from "node:path";
import { api, BASE, ART, docker, adminKey, sleep } from "./harness.mjs";
import { chromium } from "playwright";

const RUN = "qa-api-" + Date.now().toString(36);
const results = [];
function check(id, name, ok, detail = "") {
  results.push({ id, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${name}${detail ? "  -- " + detail : ""}`);
}
const raw = async (p, init = {}) => {
  const r = await fetch(BASE + p, init);
  let d = null;
  try { d = await r.json(); } catch { d = null; }
  return { status: r.status, data: d, headers: r.headers };
};
const fb = (body) => api("/api/feedback", { method: "POST", body: { url: "http://qa.test/page", install_id: RUN, ruleset_version: 1, ...body } });

try {
  // ---- public
  let r = await api("/api/health");
  check("B1", "GET /api/health", r.status === 200 && r.data.status === "ok" && r.data.db === "ok", JSON.stringify(r.data));
  r = await api("/api/rulesets/active");
  check("B2", "GET /api/rulesets/active -> ruleset doc", r.status === 200 && Number.isInteger(r.data.version) && typeof r.data.threshold === "number" && Array.isArray(r.data.rules) && r.data.rules.every((x) => x.id && x.category && x.pattern && typeof x.weight === "number" && "enabled" in x && x.source), `v${r.data?.version} rules=${r.data?.rules?.length}`);
  const ACTIVE = r.data.version;

  r = await api("/api/scans", { method: "POST", body: { url: "http://qa.test/page?x=1", page_title: "QA", ruleset_version: ACTIVE, install_id: RUN, detections: [{ client_id: "d1", category: "scarcity", text: "Only 3 left", selector: "p", confidence: 0.8, reason: "r", rule_ids: ["scarcity.only_n_left"] }] } });
  check("B3", "POST /api/scans -> 201 with server ids", r.status === 201 && r.data.scan_id && r.data.detections[0].client_id === "d1" && r.data.detections[0].id, JSON.stringify(r.data));
  const DET = r.data.detections[0].id;
  r = await api("/api/scans", { method: "POST", body: { page_title: "x", ruleset_version: 1, install_id: RUN, detections: [] } });
  check("B3b", "POST /api/scans missing url -> 422", r.status === 422, JSON.stringify(r.data).slice(0, 120));
  r = await api("/api/scans", { method: "POST", body: { url: "http://qa.test", page_title: "x", ruleset_version: 1, install_id: RUN, detections: [{ client_id: "d1", category: "bogus", text: "abc", selector: "p", confidence: 0.5, reason: "r", rule_ids: [] }] } });
  check("B3c", "POST /api/scans bad category -> 422", r.status === 422);
  r = await api("/api/scans", { method: "POST", body: { url: "http://qa.test", page_title: "x", ruleset_version: 1, install_id: RUN, detections: [{ client_id: "d1", category: "scarcity", text: "abc", selector: "p", confidence: 7, reason: "r", rule_ids: [] }] } });
  check("B3d", "POST /api/scans confidence > 1 -> 422", r.status === 422, `${r.status}`);
  r = await api("/api/scans", { method: "POST", body: { url: "javascript:alert(1)", page_title: "x", ruleset_version: 1, install_id: RUN, detections: [] } });
  check("B3e", "POST /api/scans non-http url (javascript:) -> 422 [hardening; admin only links http(s) so not exploitable]", r.status === 422, `${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);

  // feedback happy path + validation
  r = await fb({ detection_id: DET, type: "correct", category: "scarcity", text: "Only 3 left", selector: "p" });
  check("B4", "POST /api/feedback correct -> 201 pending + validation flags", r.status === 201 && r.data.status === "pending" && r.data.validation.detection_exists === true && r.data.validation.text_matches_detection === true, JSON.stringify(r.data?.validation));
  r = await fb({ detection_id: DET, type: "correct", category: "scarcity", text: "Only 3 left" });
  check("B5", "duplicate feedback -> 409 with detail", r.status === 409 && typeof r.data.detail === "string", JSON.stringify(r.data));
  r = await fb({ type: "correct", text: "Only 3 left" });
  check("B6a", "correct without category -> 422 readable detail", r.status === 422 && typeof r.data.detail === "string", JSON.stringify(r.data));
  r = await fb({ detection_id: DET, type: "wrong_category", category: "scarcity", text: "Only 3 left" });
  check("B6b", "wrong_category without suggested -> 422", r.status === 422, JSON.stringify(r.data));
  r = await fb({ detection_id: DET, type: "wrong_category", category: "scarcity", suggested_category: "scarcity", text: "Only 3 left" });
  check("B6c", "wrong_category suggested == category -> 422", r.status === 422, JSON.stringify(r.data));
  r = await fb({ type: "missed", text: "ab", suggested_category: "scarcity" });
  check("B6d", "text < 3 chars -> 422", r.status === 422, JSON.stringify(r.data));
  r = await fb({ type: "missed", text: "x".repeat(501), suggested_category: "scarcity" });
  check("B6e", "text > 500 chars -> 422", r.status === 422, `${r.status}`);
  r = await fb({ type: "nonsense", text: "hello there", category: "scarcity" });
  check("B6f", "invalid type -> 422", r.status === 422);
  r = await fb({ type: "missed", text: "hello there", suggested_category: "none" });
  check("B6g", "missed with suggested_category 'none' -> 422 (not a category)", r.status === 422, `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  r = await fb({ type: "missed", text: "   QA   missed   phrase   ", suggested_category: "scarcity", comment: "c" });
  check("B7", "missed -> 201, text normalised", r.status === 201 && r.data.text === "QA missed phrase" && r.data.category === null, JSON.stringify(r.data?.text));
  r = await fb({ type: "missed", text: "qa MISSED phrase", suggested_category: "scarcity" });
  check("B7b", "missed duplicate (same text, case-insensitive) -> 409", r.status === 409, `${r.status}`);
  r = await fb({ detection_id: "00000000-0000-0000-0000-000000000000", type: "incorrect", category: "scarcity", text: "Unknown det text" });
  check("B8", "unknown detection_id -> accepted with soft flag", r.status === 201 && r.data.validation.detection_exists === false && r.data.validation.unknown_detection_id, JSON.stringify(r.data?.validation));
  r = await fb({ type: "missed", text: '<img src=x onerror="window.__xss=1">Hurry', suggested_category: "fake_urgency" });
  check("B9", "HTML in text is stored as plain text (no server-side crash)", r.status === 201, `${r.status}`);
  const XSS_ID = r.data?.id;
  // stored-XSS probe: admin renders feedback text as text
  {
    const b = await chromium.launch();
    const pg = await b.newPage();
    await pg.goto(BASE + "/admin/");
    await pg.fill("#admin-key", adminKey());
    await pg.click("#login-submit");
    await sleep(800);
    await pg.goto(BASE + "/admin/#/feedback");
    await sleep(1500);
    const row = pg.locator("#view tr.is-clickable").filter({ hasText: "onerror" }).first();
    const visible = await row.count();
    if (visible) { await row.click(); await sleep(800); }
    const res = await pg.evaluate(() => ({ xss: window.__xss === 1, imgs: document.querySelectorAll('#view img[src="x"], .drawer img[src="x"]').length }));
    check("B9b", "admin feedback list + drawer render HTML text inertly (no stored XSS)", visible && !res.xss && res.imgs === 0, JSON.stringify({ visible, ...res }));
    await b.close();
  }


  // rate limit: 30/hour per install
  let last = null, count429 = 0, n = 0;
  for (let i = 0; i < 32; i++) {
    const x = await fb({ type: "missed", text: `rate limit probe ${i}`, suggested_category: "scarcity" });
    if (x.status === 201) n++;
    if (x.status === 429) { count429++; last = x; }
  }
  check("B10", "rate limit: > 30 feedback per install per hour -> 429", count429 > 0 && last.data.detail, `${n} accepted before limit (plus earlier rows), ${count429}x 429: ${last?.data?.detail}`);

  r = await api("/api/explain", { method: "POST", body: { category: "scarcity", text: "Only 3 left", reason: "Low stock claim" } });
  check("B11", "POST /api/explain -> explanation (Groq configured)", r.status === 200 && r.data.explanation?.length > 40, (r.data?.explanation || JSON.stringify(r.data)).slice(0, 140));
  r = await api("/api/explain", { method: "POST", body: { category: "nope", text: "", reason: "" } });
  check("B11b", "POST /api/explain invalid body -> 422", r.status === 422, `${r.status}`);

  // ---- admin auth
  const ADMIN_GET = ["/api/admin/stats", "/api/scans", "/api/feedback", "/api/admin/dataset", "/api/admin/rulesets", `/api/admin/rulesets/${ACTIVE}`, "/api/admin/evaluations"];
  for (const p of ADMIN_GET) {
    const a = await raw(p);
    const b = await raw(p, { headers: { "X-Admin-Key": "wrong" } });
    check("B12", `${p} without/with wrong key -> 401`, a.status === 401 && b.status === 401 && a.data?.detail, `${a.status}/${b.status}`);
  }
  for (const [m, p] of [["POST", "/api/admin/rulesets/build"], ["POST", `/api/admin/rulesets/${ACTIVE}/evaluate`], ["POST", `/api/admin/rulesets/${ACTIVE}/activate`], ["PATCH", "/api/admin/feedback/x"]]) {
    const a = await raw(p, { method: m, headers: { "Content-Type": "application/json" }, body: "{}" });
    check("B12b", `${m} ${p} without key -> 401`, a.status === 401, `${a.status}`);
  }

  // ---- admin reads, pagination, filters
  r = await api("/api/scans?limit=2&offset=0", { admin: true });
  const r2 = await api("/api/scans?limit=2&offset=2", { admin: true });
  check("B13", "GET /api/scans pagination (limit/offset, distinct pages, items include detections)", r.status === 200 && r.data.items.length === 2 && r2.data.items.length === 2 && r.data.items[0].id !== r2.data.items[0].id && Array.isArray(r.data.items[0].detections) && r.data.total === r2.data.total, `total=${r.data.total}`);
  r = await api("/api/scans?domain=qa.test", { admin: true });
  check("B13b", "GET /api/scans?domain filter", r.status === 200 && r.data.items.length >= 1 && r.data.items.every((s) => s.domain === "qa.test"), `n=${r.data.items.length}`);
  r = await api("/api/scans?limit=0", { admin: true });
  const r3 = await api("/api/scans?limit=100000", { admin: true });
  const r4 = await api("/api/scans?offset=-1", { admin: true });
  check("B13c", "GET /api/scans bad paging params -> 422", r.status === 422 && r3.status === 422 && r4.status === 422, `limit=0:${r.status} limit=1e5:${r3.status} offset=-1:${r4.status}`);
  r = await api("/api/scans?domain=%27%20OR%201%3D1--", { admin: true });
  check("B13d", "GET /api/scans injection-like domain -> 200 empty", r.status === 200 && r.data.total === 0);
  r = await api(`/api/feedback?status=pending&type=missed&limit=200`, { admin: true });
  check("B14", "GET /api/feedback filters status+type", r.status === 200 && r.data.items.every((f) => f.status === "pending" && f.type === "missed") && r.data.items.every((f) => typeof f.consensus === "number"), `n=${r.data.items.length}`);
  r = await api(`/api/feedback?category=scarcity&limit=200`, { admin: true });
  check("B14b", "GET /api/feedback?category filter", r.status === 200 && r.data.items.every((f) => f.category === "scarcity" || f.suggested_category === "scarcity"), `n=${r.data.items.length} cats=${[...new Set(r.data.items.map((f) => f.category + "/" + f.suggested_category))].join(",")}`);
  r = await api(`/api/feedback?status=bogus`, { admin: true });
  check("B14c", "GET /api/feedback?status=bogus -> 422", r.status === 422, `${r.status}`);
  r = await api(`/api/admin/dataset?label=none&source=seed&limit=5`, { admin: true });
  check("B15", "GET /api/admin/dataset filters + counts_by_label", r.status === 200 && r.data.items.every((d) => d.label === "none" && d.source === "seed") && r.data.counts_by_label && typeof r.data.total === "number", JSON.stringify(r.data.counts_by_label));
  r = await api(`/api/admin/rulesets`, { admin: true });
  check("B16", "GET /api/admin/rulesets list fields", r.status === 200 && r.data.every((v) => "version" in v && "status" in v && "rule_count" in v && "parent_version" in v && "changelog" in v && "created_at" in v && "latest_evaluation" in v), r.data.map((v) => `v${v.version}:${v.status}`).join(","));
  r = await api(`/api/admin/rulesets/999`, { admin: true });
  check("B16b", "GET /api/admin/rulesets/999 -> 404", r.status === 404 && r.data.detail, JSON.stringify(r.data));
  r = await api(`/api/admin/rulesets/999/evaluate`, { method: "POST", admin: true });
  const r5 = await api(`/api/admin/rulesets/999/activate`, { method: "POST", admin: true });
  check("B16c", "evaluate/activate unknown version -> 404", r.status === 404 && r5.status === 404, `${r.status}/${r5.status}`);
  r = await api(`/api/admin/rulesets/${ACTIVE}/activate`, { method: "POST", admin: true });
  check("B16d", "activate the already-active version -> no error, still active", r.status === 200 && (await api("/api/rulesets/active")).data.version === ACTIVE, `${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
  r = await api(`/api/admin/evaluations`, { admin: true });
  const ts = r.data.map((e) => e.created_at);
  check("B17", "GET /api/admin/evaluations ordered by created_at with per-category metrics", r.status === 200 && ts.every((t, i) => i === 0 || ts[i - 1] <= t) && r.data.every((e) => e.metrics && e.metrics.scarcity && "f1" in e.metrics.scarcity), `n=${r.data.length}`);

  // PATCH errors
  r = await api(`/api/admin/feedback/does-not-exist`, { method: "PATCH", admin: true, body: { status: "approved" } });
  check("B18", "PATCH unknown feedback -> 404", r.status === 404, `${r.status}`);
  r = await api(`/api/admin/feedback/${XSS_ID}`, { method: "PATCH", admin: true, body: { status: "maybe" } });
  check("B18b", "PATCH invalid status -> 422", r.status === 422, `${r.status}`);
  r = await api(`/api/admin/feedback/${XSS_ID}`, { method: "PATCH", admin: true, body: { status: "approved", label: "bogus" } });
  check("B18c", "PATCH invalid label -> 422", r.status === 422, `${r.status}`);
  r = await api(`/api/admin/feedback/${XSS_ID}`, { method: "PATCH", admin: true, body: { status: "rejected", admin_note: "qa" } });
  check("B18d", "PATCH reject -> 200, status rejected, reviewed_at set", r.status === 200 && r.data.status === "rejected" && r.data.reviewed_at, `${r.status}`);

  // CORS
  const pre = await raw("/api/feedback", { method: "OPTIONS", headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
  check("B19", "CORS preflight from chrome-extension:// allowed", pre.status === 200 && /chrome-extension/.test(pre.headers.get("access-control-allow-origin") || ""), `${pre.status} ${pre.headers.get("access-control-allow-origin")}`);
  const evil = await raw("/api/feedback", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  check("B19b", "CORS preflight from arbitrary web origin not allowed", !evil.headers.get("access-control-allow-origin"), `${evil.status} ${evil.headers.get("access-control-allow-origin")}`);

  // static serving
  for (const p of ["/admin/", "/demo/", "/demo/index.html", "/docs", "/design-system/tokens.css", "/design-system/fonts/Manrope-Variable.woff2"]) {
    const s = await fetch(BASE + p);
    check("B20", `GET ${p} served`, s.status === 200, `${s.status}`);
  }
  const nf = await fetch(BASE + "/api/nope");
  check("B20b", "unknown /api route -> 404 JSON", nf.status === 404);
} catch (e) {
  check("FATAL", "script error", false, e.stack);
} finally {
  // cleanup: remove everything created with this run's install id
  try {
    docker(`exec -T db psql -U darkpattern -d darkpattern -c "delete from feedback where install_id='${RUN}'; delete from detections where scan_id in (select id from scans where install_id='${RUN}'); delete from scans where install_id='${RUN}';"`);
    console.log("cleanup ok for", RUN);
  } catch (e) {
    console.log("cleanup failed", e.message);
  }
  fs.writeFileSync(path.join(ART, "api-results.json"), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}
