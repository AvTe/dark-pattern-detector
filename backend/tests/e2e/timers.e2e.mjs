// Standalone countdown detection: bare ticking countdowns (Meesho-style) are flagged as fake urgency,
// static times, count-up clocks and frozen timers are not. Runs the real content script in Chromium.
// Usage: node timers.e2e.mjs
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ext = (p) => readFileSync(path.join(ROOT, "extension", p), "utf8");
const ruleset = JSON.parse(ext("rules/default.json"));

const html = `<!doctype html><meta charset="utf-8"><body>
  <div class="card"><p>Sunscreen SPF 50</p><div class="badge"><span id="t1">00h : 16m : 37s</span></div><p>₹177</p></div>
  <div class="card"><p>Face wash</p><div class="badge"><span id="t2">02:15:09</span></div></div>
  <p id="hours">Store hours: 9:00 – 17:00</p>
  <div class="player"><span id="video">0:45</span></div>
  <div class="badge"><span id="frozen">00h : 05m : 00s</span></div>
  <div class="priceDetail-base-row"><span>Platform Fee<span class="knowMore">Know More</span></span><span>₹23</span></div>
  <script>
    const down = (id, s, fmt) => setInterval(() => { s--; document.getElementById(id).textContent = fmt(s); }, 300);
    const p2 = (n) => String(n).padStart(2, "0");
    down("t1", 16 * 60 + 37, (s) => p2(Math.floor(s / 3600)) + "h : " + p2(Math.floor(s / 60) % 60) + "m : " + p2(s % 60) + "s");
    down("t2", 2 * 3600 + 15 * 60 + 9, (s) => p2(Math.floor(s / 3600)) + ":" + p2(Math.floor(s / 60) % 60) + ":" + p2(s % 60));
    let v = 45; setInterval(() => { v++; document.getElementById("video").textContent = Math.floor(v / 60) + ":" + p2(v % 60); }, 300);
  </script>`;

const chromeStub = `
  window.__dpdListener = null;
  const mem = {};
  window.chrome = {
    runtime: { onMessage: { addListener: (fn) => (window.__dpdListener = fn) } },
    storage: { local: {
      get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in mem).map((k) => [k, mem[k]])),
      set: async (obj) => Object.assign(mem, obj),
    } },
  };`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.addScriptTag({ content: chromeStub });
await page.addScriptTag({ content: ext("lib/scoring.js") });
await page.addScriptTag({ content: ext("content/content.js") });
const result = await page.evaluate(
  (rs) => new Promise((resolve) => window.__dpdListener({ type: "dpd:scan", ruleset: rs, highlights: true }, {}, resolve)),
  ruleset
);
await browser.close();

const found = result.detections.map((d) => `${d.category} ${d.confidence} "${d.text}"`);
console.log(found.join("\n") || "(no detections)");
const has = (t) => result.detections.some((d) => d.category === "fake_urgency" && d.text.includes(t));
const checks = [
  ["Meesho-style h/m/s countdown flagged", has("16m")],
  ["digits-only countdown flagged", has("02:15")],
  ["store hours NOT flagged", !result.detections.some((d) => d.text.includes("Store hours"))],
  ["count-up video time NOT flagged", !result.detections.some((d) => /^\d:\d\d$/.test(d.text))],
  ["frozen timer NOT flagged", !has("05m")],
  ["Myntra-style 'Platform Fee<span>Know More</span>' flagged as hidden cost",
    result.detections.some((d) => d.category === "hidden_costs" && d.text.includes("Platform Fee"))],
];
let fail = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) fail++;
}
process.exit(fail ? 1 : 0);
