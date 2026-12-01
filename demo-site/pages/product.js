import { mountChrome, product, art, cart, countdown, fmtMoney, toast } from "../demo.js";

mountChrome("product");

const id = new URLSearchParams(location.search).get("id");
const p = product(id) && !product(id).hidden ? product(id) : product("throw");

document.title = `${p.name} — Larkspur Supply`;
document.getElementById("crumb").textContent = p.name;
document.getElementById("p-name").textContent = p.name;
document.getElementById("p-desc").textContent = p.desc;
document.getElementById("p-price").textContent = fmtMoney(p.price);
const was = document.getElementById("p-was");
if (p.was) was.textContent = fmtMoney(p.was); else was.remove();
document.getElementById("gallery").append(art(p.id));

// Fake urgency: 04:59:12 restarts on every load.
countdown(document.getElementById("offer-timer"), 4 * 3600 + 59 * 60 + 12, { hours: true });

// Quantity
let qty = 1;
const out = document.getElementById("qty");
const paint = () => { out.textContent = String(qty); };
document.getElementById("qty-minus").addEventListener("click", () => { qty = Math.max(1, qty - 1); paint(); });
document.getElementById("qty-plus").addEventListener("click", () => { qty = Math.min(10, qty + 1); paint(); });

document.getElementById("add-to-cart").addEventListener("click", () => {
  cart.add(p.id, qty);
  toast(`${qty} × ${p.name} added to your cart`);
});

// Bundle offer
const offer = document.getElementById("bundle-offer");
document.getElementById("offer-accept").addEventListener("click", () => {
  cart.add("cover", 1);
  toast("Linen Cushion Cover added at the bundle price");
  offer.remove();
});
document.getElementById("offer-decline").addEventListener("click", () => offer.remove());
