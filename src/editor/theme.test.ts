import type * as Monaco from "monaco-editor";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyTheme } from "@/theme";
import { applyMonacoTheme } from "./theme";

const TOKENS = ["--surface", "--foreground", "--muted", "--accent-soft", "--accent", "--border", "--danger"];

/** The "color" a fake canvas reads back for a CSS string: its first four characters as bytes. */
const bytes = (css: string): number[] => [0, 1, 2, 3].map((i) => css.charCodeAt(i) || 0);
const hex = (css: string): string => "#" + bytes(css).map((n) => n.toString(16).padStart(2, "0")).join("");

let fill = "";
const realGetContext = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  TOKENS.forEach((t, i) => document.documentElement.style.setProperty(t, ` tk${i}-${t.slice(2)} `));
  HTMLCanvasElement.prototype.getContext = (() => ({
    clearRect: () => undefined,
    fillRect: () => undefined,
    set fillStyle(v: string) {
      fill = v;
    },
    getImageData: () => ({ data: bytes(fill) }),
  })) as never;
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  TOKENS.forEach((t) => document.documentElement.style.removeProperty(t));
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.removeProperty("color-scheme");
});

function apply(dark: boolean): { name: string; def: Monaco.editor.IStandaloneThemeData; selected: string[] } {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: dark && q.includes("dark"), media: q }));
  window.matchMedia = globalThis.matchMedia;
  const defined: { name: string; def: Monaco.editor.IStandaloneThemeData }[] = [];
  const selected: string[] = [];
  applyMonacoTheme({
    editor: {
      defineTheme: (name: string, def: Monaco.editor.IStandaloneThemeData) => defined.push({ name, def }),
      setTheme: (n: string) => selected.push(n),
    },
  } as unknown as typeof Monaco);
  return { name: defined[0]?.name ?? "", def: defined[0]?.def as Monaco.editor.IStandaloneThemeData, selected };
}

test("a dark system gets the stepscope-dark theme on a vs-dark base, and selects it", () => {
  const t = apply(true);
  expect(t.name).toBe("stepscope-dark");
  expect(t.def.base).toBe("vs-dark");
  expect(t.selected).toEqual(["stepscope-dark"]);
});

test("a light system gets the stepscope-light theme on a vs base", () => {
  const t = apply(false);
  expect(t.name).toBe("stepscope-light");
  expect(t.def.base).toBe("vs");
  expect(t.selected).toEqual(["stepscope-light"]);
});

test("the editor colours are read from the CSS tokens", () => {
  const { def } = apply(false);
  const token = (name: string): string => hex(document.documentElement.style.getPropertyValue(name).trim());
  expect(def.colors["editor.background"]).toBe(token("--surface"));
  expect(def.colors["editorGutter.background"]).toBe(token("--surface"));
  expect(def.colors["editor.foreground"]).toBe(token("--foreground"));
  expect(def.colors["editorLineNumber.foreground"]).toBe(token("--muted"));
  expect(def.colors["editor.selectionBackground"]).toBe(token("--accent-soft"));
  expect(def.colors["editorCursor.foreground"]).toBe(token("--accent"));
  expect(def.colors["editorWidget.border"]).toBe(token("--border"));
  expect(def.colors["editorError.foreground"]).toBe(token("--danger"));
  const distinct = new Set([def.colors["editor.background"], def.colors["editor.foreground"], def.colors["editorError.foreground"]]);
  expect(distinct.size).toBe(3);
});

test("changing a token changes the theme", () => {
  document.documentElement.style.setProperty("--surface", "zzzz");
  expect(apply(true).def.colors["editor.background"]).toBe(hex("zzzz"));
});

test("a chosen theme wins over the system: dark on a light system, light on a dark system", () => {
  applyTheme("dark");
  expect(apply(false).selected).toEqual(["stepscope-dark"]);
  applyTheme("light");
  expect(apply(true).selected).toEqual(["stepscope-light"]);
  applyTheme("system");
  expect(apply(true).selected).toEqual(["stepscope-dark"]);
});
