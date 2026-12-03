// Monaco themes derived from the CSS tokens (TDD 6.3).
import type * as Monaco from "monaco-editor";

/** Any CSS color (oklch included) to #rrggbbaa, through a canvas. */
function toHex(css: string): string {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return "#000000";
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = ctx.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b, a].map((n) => n.toString(16).padStart(2, "0")).join("");
}

/** Defines and selects the theme that matches the current color scheme. */
export function applyMonacoTheme(monaco: typeof Monaco): void {
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const s = getComputedStyle(document.documentElement);
  const c = (name: string): string => toHex(s.getPropertyValue(name).trim());
  const name = dark ? "stepscope-dark" : "stepscope-light";
  monaco.editor.defineTheme(name, {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": c("--surface"),
      "editor.foreground": c("--foreground"),
      "editorLineNumber.foreground": c("--muted"),
      "editorLineNumber.activeForeground": c("--foreground"),
      "editorGutter.background": c("--surface"),
      "editor.lineHighlightBackground": "#00000000",
      "editor.selectionBackground": c("--accent-soft"),
      "editorCursor.foreground": c("--accent"),
      "editorWidget.background": c("--surface"),
      "editorWidget.border": c("--border"),
      "editorError.foreground": c("--danger"),
      "scrollbarSlider.background": c("--border"),
    },
  });
  monaco.editor.setTheme(name);
}
