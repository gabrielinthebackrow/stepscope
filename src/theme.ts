export type Theme = "system" | "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

/** "system" leaves the choice to the `prefers-color-scheme` media query of index.css; the others pin the tokens. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") {
    root.removeAttribute("data-theme");
    root.style.removeProperty("color-scheme");
  } else {
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme;
  }
  listeners.forEach((cb) => cb());
}

/** The theme in effect: the chosen one (attribute) first, then the system media query. */
export function isDark(): boolean {
  const chosen = document.documentElement.getAttribute("data-theme");
  return chosen === null ? window.matchMedia(DARK_QUERY).matches : chosen === "dark";
}

/** Calls `cb` when `applyTheme` runs and when the system scheme changes. Returns the unsubscribe function. */
export function onThemeChange(cb: () => void): () => void {
  const mq = window.matchMedia(DARK_QUERY);
  listeners.add(cb);
  mq.addEventListener("change", cb);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener("change", cb);
  };
}
