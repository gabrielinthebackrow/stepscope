export type Theme = "system" | "light" | "dark";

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
}
