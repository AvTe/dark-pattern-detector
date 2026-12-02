// Renders an HTML file to PDF with headless Chromium (Playwright).
// Usage: node render.mjs <in.html> <out.pdf> <header.html|-> <footer.html|-> <margins "t,r,b,l">
// Playwright is resolved from backend/tests/e2e/node_modules (already used by the QA suites).
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../backend/tests/e2e/package.json"));
const { chromium } = require("playwright");

const [input, output, headerFile, footerFile, margins = "0,0,0,0"] = process.argv.slice(2);
const [top, right, bottom, left] = margins.split(",");
const readOpt = (f) => (f && f !== "-" ? fs.readFileSync(f, "utf8") : null);
const header = readOpt(headerFile);
const footer = readOpt(footerFile);

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.resolve(input)).href, { waitUntil: "load" });
await page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => (i.onload = i.onerror = r)))));
});
await page.pdf({
  path: output,
  format: "A4",
  printBackground: true,
  displayHeaderFooter: Boolean(header || footer),
  headerTemplate: header || "<span></span>",
  footerTemplate: footer || "<span></span>",
  margin: { top, right, bottom, left },
  outline: true,
  tagged: true,
});
await browser.close();
