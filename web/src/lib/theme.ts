export type ThemePref = "auto" | "light" | "dark";
const KEY = "lorescope.theme";

export function themePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

function resolved(pref: ThemePref): "light" | "dark" {
  if (pref !== "auto") return pref;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(pref: ThemePref = themePref()) {
  document.documentElement.dataset.theme = resolved(pref);
}

export function setThemePref(pref: ThemePref) {
  if (pref === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  applyTheme(pref);
}

/** Follows the system setting while the preference is "auto". */
export function watchSystemTheme() {
  window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change", () => {
    if (themePref() === "auto") applyTheme("auto");
  });
}
