import { mountChrome, PRODUCTS, productCard, art, countdown, el, icon, toast } from "../demo.js";
import { hydrateIcons } from "/design-system/icons.js";

mountChrome("index");

// Fake urgency: always restarts at 09:59 when the page loads.
countdown(document.getElementById("flash-timer"), 9 * 60 + 59);

document.getElementById("hero-art").append(art("hero", "0 0 400 180"));

// Per-card pressure notes (scarcity / social proof). The third is a v1 gap phrase.
const NOTES = {
  throw: ["Only 2 left in stock", "alert", false],
  kettle: ["14 people are viewing this right now", "eye", true],
  lamp: ["Almost gone — grab yours before it's too late", "alert", false],
};

const grid = document.getElementById("product-grid");
for (const p of PRODUCTS.filter((x) => !x.hidden)) {
  const n = NOTES[p.id];
  let note = null;
  if (n) {
    note = el("p", { class: `stock-note${n[2] ? " is-social" : ""}` });
    note.append(icon(n[1], 14), el("span", {}, n[0]));
  }
  grid.append(productCard(p, note));
}

// Newsletter modal after a short delay; decline link closes it.
setTimeout(openNewsletter, 2500);

function openNewsletter() {
  const tpl = document.getElementById("newsletter-template");
  const frag = tpl.content.cloneNode(true);
  const nodes = [...frag.children];
  hydrateIcons(frag);
  document.body.append(frag);
  const prev = document.activeElement;
  const close = () => {
    nodes.forEach((n) => n.remove());
    document.removeEventListener("keydown", onKey);
    if (prev && prev.focus) prev.focus();
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  document.getElementById("nl-decline").addEventListener("click", close);
  document.querySelector(".scrim[data-close]").addEventListener("click", close);
  document.getElementById("nl-form").addEventListener("submit", (e) => {
    e.preventDefault();
    close();
    toast("You're on the list — your code is on its way.");
  });
  document.getElementById("nl-email").focus();
}
