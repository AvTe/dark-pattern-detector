// Applies the saved theme before first paint (MV3 forbids inline scripts).
// popup.js keeps localStorage in sync with chrome.storage.local.
try {
  var t = localStorage.getItem("dpdTheme");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
} catch (e) {
  /* storage unavailable: follow system theme */
}
