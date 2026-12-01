// Larkspur Supply — shared storefront code (chrome, catalog, cart, timers).
// This store is a TEST FIXTURE: it intentionally contains dark patterns (see docs/CONTRACT.md §11).
import { icon, hydrateIcons } from "/design-system/icons.js";

export { icon };

/* ---------- Catalog ---------- */
export const PRODUCTS = [
  { id: "throw", name: "Merino Wool Throw", price: 89, was: 119, desc: "Brushed merino, 130 × 170 cm. Woven in Portugal." },
  { id: "mug", name: "Fieldstone Ceramic Mug", price: 24, desc: "Hand-glazed stoneware, 350 ml." },
  { id: "kettle", name: "Enamel Camp Kettle", price: 46, desc: "1.2 L, works on gas, induction and fire." },
  { id: "pourover", name: "Cedar Pour-Over Stand", price: 56, desc: "Oiled cedar with a porcelain dripper." },
  { id: "tote", name: "Linen Market Tote", price: 38, desc: "Heavy washed linen with leather handles." },
  { id: "lamp", name: "Brass Reading Lamp", price: 120, desc: "Solid brass arm, linen shade, dimmable." },
  // Bundle add-on offered on the product page only.
  { id: "cover", name: "Linen Cushion Cover", price: 28, was: 35, desc: "Oat linen, 50 × 50 cm. Bundle price.", hidden: true },
];
export const product = (id) => PRODUCTS.find((p) => p.id === id);

/* Authored illustrations (static strings, never user data). */
const ART = {
  throw: `<rect x="34" y="112" width="132" height="34" rx="10" fill="#b9a48f"/><rect x="40" y="82" width="120" height="34" rx="10" fill="#d9cbb8"/><rect x="46" y="52" width="108" height="34" rx="10" fill="#8f7a66"/><path d="M58 52v34M74 52v34M126 52v34M142 52v34" stroke="#d9cbb8" stroke-width="3"/><path d="M52 112v34M148 112v34" stroke="#8f7a66" stroke-width="3"/><rect x="20" y="150" width="160" height="6" rx="3" fill="#000" opacity=".08"/>`,
  mug: `<path d="M138 82h10a18 18 0 0 1 0 36h-10" fill="none" stroke="#5f7d74" stroke-width="10"/><rect x="56" y="66" width="86" height="92" rx="16" fill="#5f7d74"/><rect x="56" y="66" width="86" height="22" rx="11" fill="#7f9c92"/><path d="M84 52c-6-8 6-12 0-22M104 52c-6-8 6-12 0-22" stroke="#9fb3ad" stroke-width="4" stroke-linecap="round" fill="none"/><rect x="40" y="160" width="120" height="6" rx="3" fill="#000" opacity=".08"/>`,
  kettle: `<path d="M60 150c-6-50 14-78 40-78s46 28 40 78z" fill="#c8553d"/><path d="M140 112l26-18-4 14-18 20" fill="#c8553d"/><path d="M70 74c4-26 56-26 60 0" fill="none" stroke="#3a3a3a" stroke-width="7" stroke-linecap="round"/><ellipse cx="100" cy="74" rx="18" ry="6" fill="#a9432f"/><rect x="94" y="62" width="12" height="8" rx="3" fill="#3a3a3a"/><rect x="40" y="152" width="120" height="6" rx="3" fill="#000" opacity=".08"/>`,
  pourover: `<rect x="52" y="150" width="96" height="10" rx="4" fill="#9b6b43"/><rect x="60" y="56" width="10" height="96" fill="#9b6b43"/><rect x="60" y="56" width="84" height="10" rx="4" fill="#9b6b43"/><path d="M84 66h48l-14 30h-20z" fill="#efe9e1" stroke="#cfc6bb" stroke-width="2"/><path d="M90 104h36v38a8 8 0 0 1-8 8H98a8 8 0 0 1-8-8z" fill="#6f8fa8" opacity=".85"/><rect x="104" y="96" width="8" height="10" fill="#cfc6bb"/>`,
  tote: `<path d="M78 76c0-30 44-30 44 0" fill="none" stroke="#7a5236" stroke-width="7" stroke-linecap="round"/><path d="M50 78h100l-10 80H60z" fill="#d8cfbd"/><path d="M50 78h100l-2 16H52z" fill="#c4b9a4"/><rect x="88" y="112" width="24" height="16" rx="3" fill="#7a5236" opacity=".6"/><rect x="40" y="160" width="120" height="6" rx="3" fill="#000" opacity=".08"/>`,
  lamp: `<rect x="66" y="150" width="68" height="10" rx="5" fill="#b88a3b"/><path d="M100 150V96l34-38" fill="none" stroke="#b88a3b" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M114 40h48l12 34h-72z" fill="#e7dfcf"/><circle cx="138" cy="80" r="6" fill="#f3d27a"/><circle cx="100" cy="96" r="6" fill="#b88a3b"/>`,
  cover: `<rect x="44" y="52" width="112" height="104" rx="22" fill="#d9cbb8"/><path d="M44 74c20 6 92 6 112 0M44 134c20-6 92-6 112 0" stroke="#c4b5a0" stroke-width="3" fill="none"/><circle cx="100" cy="104" r="5" fill="#b9a48f"/><rect x="40" y="160" width="120" height="6" rx="3" fill="#000" opacity=".08"/>`,
  hero: `<rect x="0" y="168" width="400" height="6" rx="3" fill="#000" opacity=".08"/><g transform="translate(-10 20)"><path d="M60 150c-6-50 14-78 40-78s46 28 40 78z" fill="#c8553d"/><path d="M140 112l26-18-4 14-18 20" fill="#c8553d"/><path d="M70 74c4-26 56-26 60 0" fill="none" stroke="#3a3a3a" stroke-width="7" stroke-linecap="round"/><ellipse cx="100" cy="74" rx="18" ry="6" fill="#a9432f"/></g><g transform="translate(130 12)"><path d="M138 82h10a18 18 0 0 1 0 36h-10" fill="none" stroke="#5f7d74" stroke-width="10"/><rect x="56" y="66" width="86" height="92" rx="16" fill="#5f7d74"/><rect x="56" y="66" width="86" height="22" rx="11" fill="#7f9c92"/><path d="M84 52c-6-8 6-12 0-22M104 52c-6-8 6-12 0-22" stroke="#9fb3ad" stroke-width="4" stroke-linecap="round" fill="none"/></g><g transform="translate(290 97) scale(.62)"><rect x="34" y="80" width="132" height="34" rx="10" fill="#b9a48f"/><rect x="40" y="50" width="120" height="34" rx="10" fill="#d9cbb8"/><rect x="46" y="20" width="108" height="34" rx="10" fill="#8f7a66"/><path d="M58 20v34M74 20v34M126 20v34M142 20v34" stroke="#d9cbb8" stroke-width="3"/></g>`,
};

const svgParser = new DOMParser();
export function art(id, viewBox = "0 0 200 200") {
  const doc = svgParser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img">${ART[id] || ""}</svg>`, "image/svg+xml");
  const svg = document.importNode(doc.documentElement, true);
  const p = product(id);
  svg.setAttribute("aria-label", p ? `Illustration of ${p.name}` : "Illustration");
  return svg;
}

/* ---------- Money ---------- */
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const fmtMoney = (n) => money.format(n);

/* ---------- Cart (localStorage) ---------- */
const CART_KEY = "larkspur-cart";
const listeners = new Set();
export const cart = {
  read() {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      return Array.isArray(raw) ? raw.filter((l) => product(l.id) && l.qty > 0) : [];
    } catch { return []; }
  },
  write(lines) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(lines)); } catch { /* storage blocked */ }
    listeners.forEach((fn) => fn(lines));
  },
  add(id, qty = 1) {
    const lines = cart.read();
    const line = lines.find((l) => l.id === id);
    if (line) line.qty = Math.min(line.qty + qty, 20); else lines.push({ id, qty });
    cart.write(lines);
  },
  setQty(id, qty) {
    let lines = cart.read();
    if (qty <= 0) lines = lines.filter((l) => l.id !== id);
    else lines.forEach((l) => { if (l.id === id) l.qty = Math.min(qty, 20); });
    cart.write(lines);
  },
  clear() { cart.write([]); },
  count() { return cart.read().reduce((a, l) => a + l.qty, 0); },
  subtotal() { return cart.read().reduce((a, l) => a + product(l.id).price * l.qty, 0); },
  onChange(fn) { listeners.add(fn); },
};
window.addEventListener("storage", (e) => { if (e.key === CART_KEY) listeners.forEach((fn) => fn(cart.read())); });

/* ---------- Countdown ---------- */
const pad = (n) => String(n).padStart(2, "0");
/** Starts a countdown in `el` from `seconds`. Restarts from the same value on every page load. */
export function countdown(el, seconds, { hours = false, loop = true } = {}) {
  let left = seconds;
  const paint = () => {
    const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
    el.textContent = hours ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(Math.floor(left / 60))}:${pad(s)}`;
  };
  paint();
  setInterval(() => {
    left -= 1;
    if (left < 0) left = loop ? seconds : 0;
    paint();
  }, 1000);
}

/* ---------- Toast ---------- */
let region;
export function toast(message) {
  if (!region) {
    region = document.createElement("div");
    region.className = "toast-region";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  const t = document.createElement("div");
  t.className = "toast toast-success";
  const span = document.createElement("span");
  span.textContent = message;
  t.append(icon("check", 16), span);
  region.append(t);
  setTimeout(() => { t.classList.add("is-leaving"); setTimeout(() => t.remove(), 250); }, 2600);
}

/* ---------- Chrome: demo strip, header, footer ---------- */
const PAGES = [
  ["index", "index.html", "Home"],
  ["product", "product.html", "Product"],
  ["cart", "cart.html", "Cart"],
  ["account", "account-required.html", "Account wall"],
  ["checkout", "checkout.html", "Checkout"],
  ["clean", "clean.html", "Clean control page"],
];

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else n.setAttribute(k, v);
  }
  for (const c of children) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}

function themeButton() {
  const b = el("button", { class: "btn btn-ghost btn-icon", type: "button" });
  const paint = () => {
    const pref = window.dpdTheme ? window.dpdTheme.get() : "light";
    const names = { system: "monitor", light: "sun", dark: "moon" };
    b.replaceChildren(icon(names[pref] || "sun", 18));
    b.setAttribute("aria-label", `Theme: ${pref}. Click to change.`);
    b.title = `Theme: ${pref}`;
  };
  b.addEventListener("click", () => { window.dpdTheme && window.dpdTheme.cycle(); paint(); });
  paint();
  return b;
}

export function mountChrome(page) {
  const strip = el("div", { class: "demo-strip", role: "note" },
    el("div", { class: "wrap" },
      el("strong", {}, "Demo store for testing dark-pattern detection"),
      el("nav", { "aria-label": "Demo pages" }, ...PAGES.map(([id, href, label]) => {
        const a = el("a", { href }, label);
        if (id === page) a.setAttribute("aria-current", "page");
        return a;
      }), el("a", { href: "/admin/" }, "Admin"))));

  const logo = el("a", { class: "logo", href: "index.html" });
  logo.append(leafMark(), document.createTextNode("Larkspur Supply"));
  const nav = el("nav", { class: "site-nav", "aria-label": "Store" },
    ...[["index", "index.html", "Shop"], ["product", "product.html", "Featured"], ["clean", "clean.html", "Help & returns"]].map(([id, href, label]) => {
      const a = el("a", { href }, label);
      if (id === page) a.setAttribute("aria-current", "page");
      return a;
    }));
  const count = el("span", { class: "cart-count", "aria-hidden": "true" });
  const cartLink = el("a", { class: "btn btn-ghost btn-icon cart-link", href: "cart.html" });
  cartLink.append(icon("bag", 20), count);
  const paintCount = () => {
    const n = cart.count();
    count.textContent = String(n);
    count.hidden = n === 0;
    cartLink.setAttribute("aria-label", `Cart, ${n} item${n === 1 ? "" : "s"}`);
  };
  paintCount();
  cart.onChange(paintCount);
  const header = el("header", { class: "site-header" },
    el("div", { class: "wrap" }, logo, nav, el("div", { class: "header-actions" }, themeButton(), cartLink)));

  const footer = el("footer", { class: "site-footer" },
    el("div", { class: "wrap" },
      el("span", {}, "Larkspur Supply is a fictional store used to test the Dark Pattern Detector extension."),
      el("nav", { "aria-label": "Footer" }, el("a", { href: "clean.html" }, "Store info"), el("a", { href: "cart.html" }, "Cart"), el("a", { href: "/admin/" }, "Admin console"))));

  document.body.prepend(strip, header);
  document.body.append(footer);
  hydrateIcons(document);
}

function leafMark() {
  const doc = svgParser.parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21V9"/><path d="M12 13c-4 0-7-3-7-7 4 0 7 3 7 7z"/><path d="M12 10c3.5 0 6-2.5 6-6-3.5 0-6 2.5-6 6z"/><path d="M12 17c3 0 5-2 5-5-3 0-5 2-5 5z"/></svg>`,
    "image/svg+xml");
  return document.importNode(doc.documentElement, true);
}

/** Build a product card (used on the home page). */
export function productCard(p, note) {
  const card = el("article", { class: "product-card" });
  const artLink = el("a", { class: "product-art", href: `product.html?id=${p.id}`, "aria-label": p.name });
  artLink.append(art(p.id));
  const price = el("span", { class: "price" });
  if (p.was) price.append(el("s", {}, fmtMoney(p.was)));
  price.append(fmtMoney(p.price));
  const add = el("button", { class: "btn btn-secondary btn-sm", type: "button" });
  add.append(icon("plus", 14), "Add to cart");
  add.addEventListener("click", () => { cart.add(p.id); toast(`${p.name} added to your cart`); });
  card.append(artLink,
    el("div", { class: "product-info" }, el("span", { class: "product-name" }, p.name), price),
    el("p", { class: "product-desc" }, p.desc));
  if (note) card.append(note);
  card.append(add);
  return card;
}

export { el };
