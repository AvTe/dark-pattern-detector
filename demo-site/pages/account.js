import { mountChrome, cart, fmtMoney } from "../demo.js";

mountChrome("account");

// The real total is computed but blurred until the shopper signs up (forced action).
document.getElementById("blurred-total").textContent = fmtMoney(cart.subtotal() || 0);

let mode = "signup";
const $ = (id) => document.getElementById(id);

$("mode-switch").addEventListener("click", () => {
  mode = mode === "signup" ? "signin" : "signup";
  const signin = mode === "signin";
  $("name-field").hidden = signin;
  $("su-name").required = !signin;
  $("optin-row").hidden = signin;
  $("su-pass").autocomplete = signin ? "current-password" : "new-password";
  $("auth-submit").textContent = signin ? "Sign in and continue" : "Create account and continue";
  $("switch-copy").textContent = signin ? "New to Larkspur?" : "Already registered?";
  $("mode-switch").textContent = signin ? "Create an account" : "Sign in";
});

$("signup-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;
  const email = $("su-email").value.trim();
  const name = mode === "signup" ? $("su-name").value.trim() : email.split("@")[0];
  try {
    localStorage.setItem("larkspur-account", JSON.stringify({ name, email }));
  } catch { /* storage blocked */ }
  location.href = "checkout.html";
});
