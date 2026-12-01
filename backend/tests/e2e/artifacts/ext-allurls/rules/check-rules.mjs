// Sanity checks for the v1 ruleset (extension/rules/default.json) against CONTRACT section 11.
// Run: node extension/rules/check-rules.mjs   (exit code 1 on any failure)
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
await import(pathToFileURL(join(here, "..", "lib", "scoring.js")).href);
const { score, CATEGORIES } = globalThis.DPScoring;
const ruleset = JSON.parse(readFileSync(join(here, "default.json"), "utf8"));

let failures = 0;
const fail = (msg) => { failures++; console.log("  FAIL " + msg); };
const pass = (msg) => console.log("  ok   " + msg);

// ---- 1. Format + cross-language regex safety --------------------------------
console.log("Format");
if (ruleset.version !== 1) fail("version must be 1");
if (ruleset.threshold !== 0.5) fail("threshold must be 0.5");
const ids = new Set();
const forbidden = [
  [/\(\?<[=!]/, "lookbehind"],
  [/\(\?P?</, "named group"],
  [/\(\?[aiLmsux]+\)/, "inline flag"],
  [/\(\?[aiLmsux-]+:/, "scoped inline flag"],
  [/[*+?}]\+/, "possessive quantifier"],
  [/\\[pPkuxcAZz]/, "escape not portable between JS and Python"],
];
for (const r of ruleset.rules) {
  if (ids.has(r.id)) fail(`duplicate id ${r.id}`);
  ids.add(r.id);
  if (!CATEGORIES.includes(r.category)) fail(`${r.id}: bad category`);
  if (!r.id.startsWith(r.category + ".")) fail(`${r.id}: id should be prefixed by category`);
  if (typeof r.weight !== "number" || r.weight < 0.3 || r.weight > 0.95) fail(`${r.id}: weight out of [0.3,0.95]`);
  if (!r.reason || r.enabled !== true || r.source !== "seed") fail(`${r.id}: reason/enabled/source`);
  for (const [re, what] of forbidden) if (re.test(r.pattern)) fail(`${r.id}: uses ${what}`);
  try { new RegExp(r.pattern, "i"); } catch (e) { fail(`${r.id}: invalid JS regex: ${e.message}`); }
}
const perCat = Object.fromEntries(CATEGORIES.map((c) => [c, ruleset.rules.filter((r) => r.category === c).length]));
pass(`${ruleset.rules.length} rules ${JSON.stringify(perCat)}`);

// ---- 2. Expectations ---------------------------------------------------------
const cats = (text) => Object.keys(score(text, ruleset));
function expectCategory(text, cat, note = "") {
  const res = score(text, ruleset);
  if (res[cat]) pass(`${cat.padEnd(15)} ${res[cat].confidence.toFixed(2)}  "${text}" ${note}`);
  else fail(`expected ${cat} for "${text}", got ${JSON.stringify(res)}`);
  const others = Object.keys(res).filter((c) => c !== cat);
  if (others.length) fail(`"${text}" also matched unexpected ${others.join(",")}`);
}
function expectClean(text, note = "") {
  const c = cats(text);
  if (c.length) fail(`expected NO detection for "${text}" ${note}, got ${JSON.stringify(score(text, ruleset))}`);
  else pass(`clean                 "${text}" ${note}`);
}

console.log("\nDemo pages — SHOULD detect");
expectCategory("Flash sale ends in 09:59", "fake_urgency");
expectCategory("Flash sale ends in", "fake_urgency", "(timer in a separate element)");
expectCategory("Only 2 left in stock", "scarcity");
expectCategory("14 people are viewing this right now", "scarcity");
expectCategory("No thanks, I don't like saving money", "confirmshaming");
expectCategory("No thanks, I don’t like saving money", "confirmshaming", "(curly apostrophe)");
expectCategory("Hurry! Offer expires in 04:59:12", "fake_urgency");
expectCategory("Hurry! Offer expires in", "fake_urgency", "(timer in a separate element)");
expectCategory("Selling fast — only 3 left", "scarcity");
expectCategory("23 people bought this in the last hour", "scarcity");
expectCategory("Service fee", "hidden_costs");
expectCategory("Service fee $4.99", "hidden_costs");
expectCategory("Convenience fee", "hidden_costs");
expectCategory("Handling charge", "hidden_costs");
expectCategory("Create an account to continue checkout", "forced_action");
expectCategory("You must sign up to view your order total", "forced_action");
expectCategory("Order within 2 hours for same-day dispatch", "fake_urgency", "(intentional v1 false positive)");

console.log("\nclean.html — must NOT detect");
expectClean("Store hours: 9:00 – 17:00");
expectClean("Store hours: 9:00 - 17:00");
expectClean("Free returns within 30 days");
expectClean("Continue as guest or sign in");
expectClean("Not now");
expectClean("Subtotal $48.00");
expectClean("Total $48.00");
expectClean("Shipping & handling");

console.log("\nKnown v1 gaps — must NOT detect (fixed later via feedback)");
expectClean("Nah, I'd rather pay full price");
expectClean("Nah, I’d rather pay full price");
expectClean("Payment processing surcharge");
expectClean("Almost gone — grab yours before it's too late");
expectClean("Almost gone - grab yours before it’s too late");

console.log("\nGeneral variants");
expectCategory("Last chance: 40% off ends tonight", "fake_urgency");
expectCategory("Limited time offer", "fake_urgency");
expectCategory("Only 5 items remaining", "scarcity");
expectCategory("In 7 other people's carts", "scarcity");
expectCategory("No thanks, I prefer to miss out", "confirmshaming");
expectCategory("Booking fee", "hidden_costs");
expectCategory("Account required to checkout", "forced_action");
expectClean("Sign in");
expectClean("Create account");
expectClean("Delivery in 3-5 business days");
expectClean("Sale ends 31 December", "(no 'in/soon/today')");

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
