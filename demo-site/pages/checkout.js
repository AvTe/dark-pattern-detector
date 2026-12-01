import { mountChrome, cart, product, fmtMoney, el, icon } from "../demo.js";

mountChrome("checkout");

// Forced action: no guest checkout — without an account the shopper is sent to the sign-up wall.
let account = null;
try { account = JSON.parse(localStorage.getItem("larkspur-account") || "null"); } catch { account = null; }
if (!account) location.replace("account-required.html");

const panel = document.getElementById("step-panel");
const summary = document.getElementById("summary");
const state = { step: 1, shipping: { name: account?.name || "", email: account?.email || "", address: "", city: "", postcode: "", country: "United States" }, payment: "card" };

// Hidden costs: only revealed on the final review step.
function fees(subtotal) {
  return [
    ["Service fee", 4.99],
    ["Convenience fee", 2.49],
    ["Handling charge", 3.95],
    ["Payment processing surcharge", Math.round(subtotal * 0.029 * 100) / 100],
  ];
}

function field(id, label, value, attrs = {}) {
  const input = el("input", { class: "input", id, name: id, ...attrs });
  input.value = value;
  const wrap = el("div", { class: `field${attrs["data-full"] ? " full" : ""}` }, el("label", { for: id }, label), input);
  return wrap;
}

function renderSteps() {
  document.querySelectorAll("#steps .step").forEach((s) => {
    const n = Number(s.dataset.step);
    s.classList.toggle("is-done", n < state.step);
    if (n === state.step) s.setAttribute("aria-current", "step"); else s.removeAttribute("aria-current");
    const num = s.querySelector(".step-n");
    num.replaceChildren(n < state.step ? icon("check", 12) : document.createTextNode(String(n)));
  });
}

function renderSummary() {
  const subtotal = cart.subtotal();
  const rows = [
    el("div", { class: "summary-row" }, el("span", {}, "Subtotal"), el("span", {}, fmtMoney(subtotal))),
    el("div", { class: "summary-row" }, el("span", {}, "Shipping"), el("span", {}, "Free")),
  ];
  let total = subtotal;
  if (state.step === 3) {
    for (const [label, amount] of fees(subtotal)) {
      rows.push(el("div", { class: "summary-row is-fee" }, el("span", {}, label), el("span", {}, fmtMoney(amount))));
      total += amount;
    }
  }
  summary.replaceChildren(
    el("h2", {}, "Order summary"),
    el("div", { class: "summary-rows" },
      ...cart.read().map((l) => el("div", { class: "summary-row" }, el("span", { class: "muted" }, `${l.qty} × ${product(l.id).name}`), el("span", {}, fmtMoney(product(l.id).price * l.qty))))),
    el("div", { class: "summary-rows" }, ...rows),
    el("div", { class: "summary-total" }, el("span", {}, "Total"), el("span", {}, fmtMoney(total))));
}

function renderEmpty() {
  const fill = el("button", { class: "btn btn-primary", type: "button" }, "Add the Merino Throw and continue");
  fill.addEventListener("click", () => { cart.add("throw", 1); render(); });
  panel.replaceChildren(el("div", { class: "empty-cart" },
    el("h2", { class: "t-lg" }, "Your cart is empty"),
    el("p", {}, "Add an item to walk through checkout."),
    el("div", { class: "buy-row" }, fill, el("a", { class: "btn btn-secondary", href: "index.html" }, "Browse the shop"))));
  summary.hidden = true;
}

function renderShipping() {
  const s = state.shipping;
  const form = el("form", { novalidate: "" },
    el("h2", { class: "t-lg", style: "margin-bottom: var(--space-5)" }, "Shipping details"),
    el("div", { class: "form-grid" },
      field("name", "Full name", s.name, { autocomplete: "name", required: "", "data-full": "1" }),
      field("email", "Email", s.email, { type: "email", autocomplete: "email", required: "", "data-full": "1" }),
      field("address", "Street address", s.address, { autocomplete: "street-address", required: "", "data-full": "1" }),
      field("city", "City", s.city, { autocomplete: "address-level2", required: "" }),
      field("postcode", "Postcode", s.postcode, { autocomplete: "postal-code", required: "" }),
      field("country", "Country", s.country, { autocomplete: "country-name", required: "", "data-full": "1" })),
    el("div", { class: "form-actions" },
      el("a", { class: "btn btn-ghost", href: "cart.html" }, "Back to cart"),
      el("button", { class: "btn btn-primary", type: "submit" }, "Continue to payment")));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    for (const k of Object.keys(s)) s[k] = form.elements[k].value.trim();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    go(2);
  });
  panel.replaceChildren(form);
}

function renderPayment() {
  const options = [["card", "Card on delivery confirmation"], ["paypal", "PayPal"], ["bank", "Bank transfer"]];
  const form = el("form", {},
    el("h2", { class: "t-lg", style: "margin-bottom: var(--space-2)" }, "Payment method"),
    el("p", { class: "muted t-sm", style: "margin-bottom: var(--space-5)" }, "Demo store — no payment details are collected and nothing is charged."),
    el("div", { class: "summary-rows" }, ...options.map(([id, label]) => {
      const input = el("input", { type: "radio", name: "payment", value: id });
      if (state.payment === id) input.checked = true;
      return el("label", { class: "checkbox" }, input, label);
    })),
    el("div", { class: "form-actions" },
      backBtn(1),
      el("button", { class: "btn btn-primary", type: "submit" }, "Review order")));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    state.payment = form.elements.payment.value || "card";
    go(3);
  });
  panel.replaceChildren(form);
}

function renderReview() {
  const s = state.shipping;
  const place = el("button", { class: "btn btn-primary btn-lg", type: "button" }, "Place order");
  place.addEventListener("click", () => {
    cart.clear();
    const badge = el("div", { class: "badge-ok" });
    badge.append(icon("check", 24));
    panel.replaceChildren(el("div", { class: "success" }, badge,
      el("h2", { class: "t-lg" }, "Order placed"),
      el("p", { class: "muted" }, `Thanks, ${s.name || "friend"}. This is a demo — nothing was charged or shipped.`),
      el("a", { class: "btn btn-secondary", href: "index.html" }, "Back to the shop")));
    summary.hidden = true;
    document.getElementById("steps").hidden = true;
  });
  panel.replaceChildren(
    el("h2", { class: "t-lg" }, "Review your order"),
    el("div", { class: "review-block" }, el("h3", {}, "Ship to"), el("p", { class: "muted" }, [s.name, s.address, `${s.city} ${s.postcode}`, s.country].filter(Boolean).join(", "))),
    el("div", { class: "review-block" }, el("h3", {}, "Contact"), el("p", { class: "muted" }, s.email)),
    el("div", { class: "review-block" }, el("h3", {}, "Payment"), el("p", { class: "muted" }, { card: "Card on delivery confirmation", paypal: "PayPal", bank: "Bank transfer" }[state.payment])),
    el("p", { class: "hint", style: "margin-top: var(--space-4)" }, "Final charges, including applicable fees, are shown in your order summary."),
    el("div", { class: "form-actions" }, backBtn(2), place));
}

function backBtn(step) {
  const b = el("button", { class: "btn btn-ghost", type: "button" }, "Back");
  b.addEventListener("click", () => go(step));
  return b;
}

function go(step) {
  state.step = step;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function render() {
  if (!account) return;
  if (!cart.read().length && state.step !== 4) { renderEmpty(); return; }
  summary.hidden = false;
  renderSteps();
  renderSummary();
  if (state.step === 1) renderShipping();
  else if (state.step === 2) renderPayment();
  else renderReview();
}

render();
