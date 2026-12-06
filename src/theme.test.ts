import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyTheme } from "@/theme";

const css = readFileSync(join(import.meta.dirname, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const root = document.documentElement;

beforeEach(() => {
  // The system says light.
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  root.removeAttribute("data-theme");
  root.style.removeProperty("color-scheme");
});

test("applyTheme('dark') sets data-theme and color-scheme while the system says light", () => {
  applyTheme("dark");
  expect(root.getAttribute("data-theme")).toBe("dark");
  expect(root.style.colorScheme).toBe("dark");
  applyTheme("light");
  expect(root.getAttribute("data-theme")).toBe("light");
  expect(root.style.colorScheme).toBe("light");
});

test("applyTheme('system') removes data-theme and color-scheme, so the media query decides", () => {
  applyTheme("dark");
  applyTheme("system");
  expect(root.hasAttribute("data-theme")).toBe(false);
  expect(root.style.colorScheme).toBe("");
});

/** The declarations of the first block whose selector list contains `selector`, as a token -> value map. */
function tokens(selector: string): Record<string, string> {
  const block = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.split(",").some((s) => s.trim() === selector));
  if (!block) throw new Error(`no CSS block for ${selector}`);
  return Object.fromEntries([...block[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

/** oklch(L C H) -> linear-light sRGB -> relative luminance (WCAG 2.x). */
function luminance(value: string): number {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (!m) throw new Error(`not an opaque oklch color: ${value}`);
  const [L, C, h] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, c)));
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const PAIRS = [
  ["--foreground", "--background"],
  ["--muted", "--surface"],
  ["--accent-fg", "--accent"],
] as const;

test.each([
  ["light", ':root[data-theme="light"]'],
  ["dark", ':root[data-theme="dark"]'],
])("%s tokens: text pairs have a contrast ratio of at least 4.5 (N9)", (_name, selector) => {
  const t = tokens(selector);
  for (const [fg, bg] of PAIRS) expect(contrast(t[fg]!, t[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
});

test("with no data-theme the media query gives the same dark tokens as data-theme=dark", () => {
  expect(tokens(":root:not([data-theme])")).toEqual(tokens(':root[data-theme="dark"]'));
});
