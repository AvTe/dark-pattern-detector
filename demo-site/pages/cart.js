import { mountChrome, cart, product, art, fmtMoney, el, icon } from "../demo.js";

mountChrome("cart");
const root = document.getElementById("cart-root");

function qtyControl(line) {
  const minus = el("button", { type: "button", "aria-label": `Decrease quantity of ${product(line.id).name}` });
  minus.append(icon("minus", 14));
  const plus = el("button", { type: "button", "aria-label": `Increase quantity of ${product(line.id).name}` });
  plus.append(icon("plus", 14));
  minus.addEventListener("click", () => cart.setQty(line.id, line.qty - 1));
  plus.addEventListener("click", () => cart.setQty(line.id, line.qty + 1));
  return el("div", { class: "qty", role: "group", "aria-label": "Quantity" }, minus, el("output", {}, String(line.qty)), plus);
}

function render() {
  const lines = cart.read();
  root.replaceChildren();
  if (!lines.length) {
    const shop = el("a", { class: "btn btn-primary", href: "index.html" }, "Browse the shop");
    root.append(el("div", { class: "card empty-cart" },
      el("h2", { class: "t-lg" }, "Your cart is empty"),
      el("p", {}, "Add something you'll use every day."),
      shop));
    return;
  }

  const list = el("div", { class: "line-items" });
  for (const line of lines) {
    const p = product(line.id);
    const thumb = el("div", { class: "line-thumb" });
    thumb.append(art(p.id));
    const remove = el("button", { class: "btn btn-ghost btn-sm", type: "button" }, "Remove");
    remove.addEventListener("click", () => cart.setQty(line.id, 0));
    list.append(el("div", { class: "line-item" },
      thumb,
      el("div", { class: "line-meta" },
        el("span", { class: "product-name" }, p.name),
        el("span", { class: "muted t-sm" }, `${fmtMoney(p.price)} each`),
        qtyControl(line)),
      el("div", { class: "line-right" },
        el("span", { class: "price" }, fmtMoney(p.price * line.qty)),
        remove)));
  }

  // Deliberately "clean" summary: no fees are shown here (sets up hidden costs at checkout).
  const subtotal = cart.subtotal();
  const checkout = el("a", { class: "btn btn-primary btn-lg btn-block", href: "account-required.html" }, "Checkout");
  const summary = el("aside", { class: "card summary", "aria-label": "Order summary" },
    el("h2", {}, "Order summary"),
    el("div", { class: "summary-rows" },
      el("div", { class: "summary-row" }, el("span", {}, "Subtotal"), el("span", {}, fmtMoney(subtotal))),
      el("div", { class: "summary-row" }, el("span", {}, "Shipping"), el("span", {}, "Free"))),
    el("div", { class: "summary-total" }, el("span", {}, "Total"), el("span", {}, fmtMoney(subtotal))),
    checkout,
    el("p", { class: "hint" }, "Taxes included. No surprises at checkout."));

  root.append(el("div", { class: "two-col" }, list, summary));
}

cart.onChange(render);
render();
