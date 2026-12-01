// Visual / design QA: fonts, token contrast (dark + light), overflow, category colour consistency, extra screenshots.
//   node design.e2e.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { launch, openPopup, readPopup, readOverlay, adminKey, BASE, SHOTS, ART, sleep, poll } from "./harness.mjs";

const results = [];
function check(id, name, ok, detail = "") {
  results.push({ id, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${name}${detail ? "  -- " + detail : ""}`);
}

// WCAG contrast of the resolved token colours, computed in-page (handles any CSS colour syntax).
const CONTRAST_FN = (pairs) => {
  const probe = document.createElement("span");
  document.body.appendChild(probe);
  const rgb = (v) => {
    probe.style.color = "";
    probe.style.color = v;
    const m = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
    return m;
  };
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const [fg, bg] of pairs) {
    const a = lum(rgb(cs.getPropertyValue(fg).trim())), b = lum(rgb(cs.getPropertyValue(bg).trim()));
    out[`${fg} on ${bg}`] = Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
  }
  probe.remove();
  return out;
};
const PAIRS = [["--text", "--bg"], ["--text", "--surface"], ["--text-muted", "--bg"], ["--text-muted", "--surface"], ["--accent-contrast", "--accent"], ["--accent", "--surface"],
  ["--cat-fake_urgency", "--surface"], ["--cat-scarcity", "--surface"], ["--cat-confirmshaming", "--surface"], ["--cat-hidden_costs", "--surface"], ["--cat-forced_action", "--surface"], ["--danger", "--surface"], ["--success", "--surface"]];

const { ctx, extId } = await launch();
try {
  const page = await ctx.newPage();
  await page.goto(BASE + "/demo/product.html");
  await sleep(1500);
  const popup = await openPopup(ctx, extId, page);

  // ---- E1 popup font
  const f = await popup.evaluate(async () => {
    await document.fonts.ready;
    const els = [...document.querySelectorAll("h1, .det-text, .chip-btn, .kpi-num, .det-reason")];
    return { families: [...new Set(els.map((e) => getComputedStyle(e).fontFamily))], loaded: [...document.fonts].filter((x) => x.status === "loaded").map((x) => x.family), check: document.fonts.check("14px Manrope") };
  });
  check("E1b", "popup text uses bundled Manrope (computed + loaded)", f.families.every((x) => /^"?Manrope/.test(x)) && f.loaded.includes("Manrope"), JSON.stringify(f));
  // demo
  const df = await page.evaluate(async () => { await document.fonts.ready; return { body: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].filter((x) => x.status === "loaded").map((x) => x.family) }; });
  check("E1c", "demo store uses Manrope", /Manrope/.test(df.body) && df.loaded.includes("Manrope"), JSON.stringify(df));
  // overlay font (inside closed shadow root): read the CSS shipped in content.js
  const contentSrc = fs.readFileSync(path.join(ART, "..", "..", "..", "..", "extension", "content", "content.js"), "utf8");
  const overlayFont = (contentSrc.match(/\.layer \{[^}]*font-family:\s*([^;]+);/) || [])[1];
  check("E1d", "on-page overlay/tooltip font is Manrope", /Manrope/.test(overlayFont || ""), `overlay font-family: ${overlayFont}`);

  // ---- E2 contrast both themes (popup)
  for (const theme of ["dark", "light"]) {
    await popup.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const c = await popup.evaluate(CONTRAST_FN, PAIRS);
    const low = Object.entries(c).filter(([k, v]) => (/--text|accent-contrast/.test(k.split(" on ")[0]) ? v < 4.5 : v < 3));
    check("E2", `popup ${theme}: token contrast (text >= 4.5, UI/category >= 3)`, !low.length, JSON.stringify(c));
    // overflow / clipping
    const ov = await popup.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => {
      const cs = getComputedStyle(e);
      return !e.classList.contains("sr-only") && e.scrollWidth > e.clientWidth + 1 && !["auto", "scroll"].includes(cs.overflowX) && cs.textOverflow !== "ellipsis" && e.clientWidth > 0 && cs.display !== "inline";
    }).map((e) => `${e.tagName.toLowerCase()}.${e.className} ${e.scrollWidth}>${e.clientWidth}`));
    check("E3", `popup ${theme}: no horizontally overflowing/clipped elements`, !ov.length, ov.slice(0, 6).join(" | "));
    const bodyW = await popup.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: document.documentElement.clientWidth }));
    check("E3b", `popup ${theme}: no horizontal scrollbar at 380px`, bodyW.sw <= bodyW.w, JSON.stringify(bodyW));
  }
  await popup.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  // ---- E4 category colours consistent: popup token vs overlay hard-coded vs admin token
  const popupCats = await popup.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
    const cs = getComputedStyle(document.documentElement);
    return Object.fromEntries(["fake_urgency", "scarcity", "confirmshaming", "hidden_costs", "forced_action"].map((c) => [c, cs.getPropertyValue(`--cat-${c}`).trim().toLowerCase()]));
  });
  const overlayCats = Object.fromEntries([...contentSrc.matchAll(/(\w+): \{ label: "[^"]+", color: "(#[0-9a-f]+)"/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const b = await chromium.launch();
  const ap = await b.newPage({ colorScheme: "dark" });
  await ap.goto(BASE + "/admin/");
  await sleep(500);
  const adminCats = await ap.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
    const cs = getComputedStyle(document.documentElement);
    return Object.fromEntries(["fake_urgency", "scarcity", "confirmshaming", "hidden_costs", "forced_action"].map((c) => [c, cs.getPropertyValue(`--cat-${c}`).trim().toLowerCase()]));
  });
  // admin contrast in both themes
  for (const theme of ["dark", "light"]) {
    await ap.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const c = await ap.evaluate(CONTRAST_FN, PAIRS);
    const low = Object.entries(c).filter(([k, v]) => (/--text|accent-contrast/.test(k.split(" on ")[0]) ? v < 4.5 : v < 3));
    check("E2b", `admin ${theme}: token contrast (text >= 4.5, UI/category >= 3)`, !low.length, JSON.stringify(c));
  }
  await b.close();
  const same = Object.keys(popupCats).every((k) => popupCats[k] === overlayCats[k] && popupCats[k] === adminCats[k]);
  check("E4", "category colours identical in popup, page overlay and admin (dark)", same, JSON.stringify({ popupCats, overlayCats, adminCats }));

  // ---- extra screenshots
  await popup.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  const r = await readPopup(popup);
  await page.bringToFront();
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(500);
  await page.screenshot({ path: path.join(SHOTS, "page-highlights-product.png") });
  await popup.bringToFront();
  for (const theme of ["dark", "light"]) {
    await popup.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await popup.evaluate(() => document.querySelector(".det-list")?.scrollIntoView());
    await sleep(200);
    await popup.screenshot({ path: path.join(SHOTS, `extension-popup-detections-${theme}.png`) });
    await popup.evaluate(() => document.querySelector("#main").scrollTo?.(0, 0) || window.scrollTo(0, 0));
  }
  // explain panel
  const it = r.items[0];
  await popup.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await popup.click(`li.det[data-id="${it.id}"] button[data-focus="explain"]`);
  await poll(popup, (id) => [...document.querySelectorAll(`li.det[data-id="${id}"] .panel`)].some((x) => /AI explanation/.test(x.textContent) || x.classList.contains("error")), 25000, it.id).catch(() => {});
  await popup.evaluate((id) => document.querySelector(`li.det[data-id="${id}"]`).scrollIntoView(), it.id);
  await popup.screenshot({ path: path.join(SHOTS, "extension-explain-ai.png") });
  // settings
  await popup.click("#settings-btn");
  await sleep(300);
  await popup.screenshot({ path: path.join(SHOTS, "extension-settings-dark.png") });
  await popup.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await popup.screenshot({ path: path.join(SHOTS, "extension-settings-light.png") });
  await popup.close();
} catch (e) {
  check("FATAL", "script error", false, e.stack);
} finally {
  fs.writeFileSync(path.join(ART, "design-results.json"), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
  await ctx.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}
