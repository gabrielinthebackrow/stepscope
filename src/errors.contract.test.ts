import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import en from "./i18n/en.json";
import it from "./i18n/it.json";

/** Every code the Rust sources send: `coded("<code>"` (the helper) and `"code":"<code>"` (inline coded texts). */
function rustCodes(): string[] {
  const dir = join(import.meta.dirname, "../src-tauri/src");
  const found = new Set<string>();
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".rs"))) {
    const text = readFileSync(join(dir, name), "utf8");
    for (const m of text.matchAll(/\bcoded\(\s*"([a-z][a-z0-9_]*)"/g)) found.add(m[1] as string);
    for (const m of text.matchAll(/"code"\s*:\s*"([a-z][a-z0-9_]*)"/g)) found.add(m[1] as string);
  }
  return [...found].sort();
}

/** `codes.<code>` and `codes.<code>.<reason>` keys of a language file. */
function keysOf(codes: Record<string, unknown>): string[] {
  return Object.entries(codes)
    .flatMap(([k, v]) => (typeof v === "object" && v !== null ? Object.keys(v).map((r) => `${k}.${r}`) : [k]))
    .sort();
}

test("the Rust sources send at least one coded error", () => {
  expect(rustCodes()).toContain("save_failed");
});

test.each([
  ["en", en],
  ["it", it],
])("every code the Rust sources send has codes.<code> in %s", (_lang, file) => {
  const have = Object.keys(file.codes);
  expect(rustCodes().filter((c) => !have.includes(c))).toEqual([]);
});

test("both languages have the same codes and reasons", () => {
  expect(keysOf(it.codes)).toEqual(keysOf(en.codes));
});
