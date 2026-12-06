import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import en from "./en.json";
import it from "./it.json";

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
  }, {});
}

const E = flatten(en);
const I = flatten(it);
const placeholders = (s: string): string[] => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1] ?? "").sort();

// i18next plural forms (`badge_one`, `badge_other`) count as one key: each language has the forms its own rules need.
const base = (key: string): string => key.replace(/_(zero|one|two|few|many|other)$/, "");
const baseKeys = (flat: Record<string, string>): string[] => [...new Set(Object.keys(flat).map(base))].sort();

test("en and it have the same keys", () => {
  expect(baseKeys(I)).toEqual(baseKeys(E));
});

test("no translation is empty and placeholders match", () => {
  for (const [k, v] of Object.entries(E)) {
    expect(v.trim(), `en ${k}`).not.toBe("");
    expect(I[k]?.trim(), `it ${k}`).not.toBe("");
    expect(placeholders(I[k] ?? ""), `placeholders of ${k}`).toEqual(placeholders(v));
  }
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

test("every literal t() key used in src exists", () => {
  const used = new Set<string>();
  for (const file of sources(join(import.meta.dirname, ".."))) {
    for (const m of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([\w.]+)"/g)) used.add(m[1] ?? "");
  }
  expect(used.size).toBeGreaterThan(30);
  for (const key of used) expect(baseKeys(E), key).toContain(key);
});

describe("default language (F40)", () => {
  async function languageFor(navigatorLanguage: string): Promise<string> {
    vi.resetModules();
    vi.stubGlobal("navigator", { language: navigatorLanguage });
    const mod = await import("./index");
    return mod.default.language;
  }
  afterEach(() => vi.unstubAllGlobals());

  test.each([
    ["it-IT", "it"],
    ["it", "it"],
    ["IT-ch", "it"],
    ["en-US", "en"],
    ["de-DE", "en"],
    ["fr", "en"],
  ])("navigator.language %s selects %s", async (lang, expected) => {
    expect(await languageFor(lang)).toBe(expected);
  });

  test("Italian strings are used for Italian and English ones otherwise", async () => {
    vi.resetModules();
    vi.stubGlobal("navigator", { language: "it-IT" });
    const it = (await import("./index")).default;
    expect(it.t("top.run")).toBe(I["top.run"]);
    vi.resetModules();
    vi.stubGlobal("navigator", { language: "de-DE" });
    const en = (await import("./index")).default;
    expect(en.t("top.run")).toBe(E["top.run"]);
  });
});
