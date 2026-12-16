// Set the theme before the first paint. A file, not an inline script, so the
// Content Security Policy needs no 'unsafe-inline' for scripts.
try {
  var t = localStorage.getItem("lorescope.theme");
  if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  document.documentElement.dataset.theme = t;
} catch (e) {}
