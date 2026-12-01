/* Theme bootstrap — load as a classic (blocking) script in <head> to avoid a flash.
   Preference is "system" | "light" | "dark", stored in localStorage under "dpd-theme"
   (override with <html data-theme-key="...">). <html data-default-theme="light"> sets the
   fallback used when nothing is stored (default: "system").
   "system" removes data-theme so tokens.css follows prefers-color-scheme.
   Exposes window.dpdTheme = { get(), set(pref), resolved(), onChange(fn) }. */
(function () {
  var root = document.documentElement;
  var KEY = root.getAttribute("data-theme-key") || "dpd-theme";
  var FALLBACK = root.getAttribute("data-default-theme") || "system";
  var listeners = [];
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

  function read() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" || v === "system" ? v : FALLBACK;
    } catch (e) {
      return FALLBACK;
    }
  }

  function resolved() {
    var p = read();
    if (p !== "system") return p;
    return media && media.matches ? "light" : "dark";
  }

  function apply(pref) {
    if (pref === "light" || pref === "dark") root.setAttribute("data-theme", pref);
    else root.removeAttribute("data-theme");
  }

  function emit() {
    for (var i = 0; i < listeners.length; i++) listeners[i](read(), resolved());
  }

  apply(read());
  if (media && media.addEventListener) media.addEventListener("change", emit);

  window.dpdTheme = {
    get: read,
    resolved: resolved,
    set: function (pref) {
      try {
        localStorage.setItem(KEY, pref === "light" || pref === "dark" ? pref : "system");
      } catch (e) {}
      apply(pref);
      emit();
    },
    /* Cycle system -> light -> dark -> system */
    cycle: function () {
      var order = ["system", "light", "dark"];
      var next = order[(order.indexOf(read()) + 1) % order.length];
      this.set(next);
      return next;
    },
    onChange: function (fn) {
      listeners.push(fn);
    },
  };
})();
