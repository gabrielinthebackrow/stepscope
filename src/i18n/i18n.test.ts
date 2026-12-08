import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import App from "@/App";
import { stopPlay } from "@/controller";
import { BOTTOM_TABS, useApp } from "@/store";
import { resetApp, startFixtureRun } from "@/test-support";
import type { RunStatus } from "@/store";
import type { DoneStatus, GeneratorObject } from "@/trace/types";
import { EXPORT_FAILED } from "@/viz/export";
import en from "./en.json";
import i18n from "./index";
import it from "./it.json";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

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

/** The string literals in the first argument of every `t(...)` call: the branches of a ternary (`t(open ? "a.b" : "a.c")`) count, its condition does not; a top-level key counts too. */
function literalKeys(text: string): string[] {
  const keys: string[] = [];
  for (const m of text.matchAll(/\bt\(/g)) {
    let depth = 0;
    let found: string[] = [];
    for (let i = m.index + m[0].length; i < text.length; i++) {
      const c = text[i];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
      else if (c === "?" && depth === 0 && text[i + 1] !== "." && text[i + 1] !== "?" && text[i - 1] !== "?") found = []; // the condition ends here
      else if (c === '"' || c === "'" || c === "`") {
        const end = text.indexOf(c, i + 1);
        if (end < 0) break;
        const literal = text.slice(i + 1, end);
        if (c === '"' && /^[A-Za-z][\w.]*$/.test(literal)) found.push(literal);
        i = end;
      }
    }
    keys.push(...found);
  }
  return keys;
}

const used = new Set(sources(join(import.meta.dirname, "..")).flatMap((file) => literalKeys(readFileSync(file, "utf8"))));

test("every literal t() key used in src exists, the branches of a ternary and the top-level keys included", () => {
  expect(used.size).toBeGreaterThan(30);
  for (const key of ["appName", "callTree.collapse", "callTree.expand", "callTree.interrupted", "callTree.running"]) expect(used, `scan sees ${key}`).toContain(key);
  for (const key of used) expect(baseKeys(E), key).toContain(key);
});

test("a plural key has the forms of its language: one and other, in en and in it", () => {
  const plural = [...new Set(Object.keys(E).filter((k) => /_(one|other)$/.test(k)).map(base))];
  expect(plural.length).toBeGreaterThan(0);
  for (const key of plural) {
    for (const form of ["one", "other"]) {
      expect(E, `en ${key}_${form}`).toHaveProperty([`${key}_${form}`]);
      expect(I, `it ${key}_${form}`).toHaveProperty([`${key}_${form}`]);
    }
  }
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

// The keys that the code builds from a value (`t(`status.done.${status}`)`) are not seen by the literal scan above:
// each family is checked against its type union (a `Record` over the union does not compile when a member is missing).
describe("dynamic key families", () => {
  const members = (record: Record<string, true>): string[] => Object.keys(record);
  const exist = (keys: string[]): void => {
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(baseKeys(E), `en ${key}`).toContain(key);
      expect(baseKeys(I), `it ${key}`).toContain(key);
    }
  };

  test("status.done.<DoneStatus> (TopBar)", () => {
    const done: Record<DoneStatus, true> = { ok: true, exception: true, syntax_error: true, source_changed: true, limit: true, error: true, stopped: true, crashed: true };
    exist(members(done).map((status) => `status.done.${status}`));
  });

  test("status.<RunStatus> (TopBar) for the statuses other than done", () => {
    const running: Record<Exclude<RunStatus, "done">, true> = { running: true, input: true, paused: true };
    exist(members(running).map((status) => `status.${status}`));
  });

  test("viz.genState.<state> (objects)", () => {
    const states: Record<GeneratorObject["state"], true> = { created: true, suspended: true, running: true, finished: true };
    exist(members(states).map((state) => `viz.genState.${state}`));
  });

  test("problems.<Badge> (Problems): the union is read from the source, it is not exported", () => {
    const source = readFileSync(join(import.meta.dirname, "../panels/Problems.tsx"), "utf8");
    const union = /type Badge = ([^;]+);/.exec(source)?.[1] ?? "";
    const badges = [...union.matchAll(/"(\w+)"/g)].map((m) => m[1] ?? "");
    expect(badges.sort()).toEqual(["caught", "propagating", "uncaught"]);
    exist(badges.map((badge) => `problems.${badge}`));
  });

  test("the notice keys of the controller, and the one of the export", () => {
    const notices = ["stepOut", "noBreakpoints", "notYet", ...(["next", "prev"] as const).flatMap((d) => [`${d}Breakpoint`, `${d}Line`])].map((n) => `timeline.notice.${n}`);
    exist([...notices, EXPORT_FAILED]);
    // No notice that nothing sets stays in the catalog, and none is missing here.
    expect(Object.keys(E).filter((k) => k.startsWith("timeline.notice.")).sort()).toEqual([...notices].sort());
  });
});

describe("the App shows no key instead of a text, in either language", () => {
  // jsdom has no layout: give every scroll area a 240px viewport, so that the virtualized lists render rows.
  const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
  beforeAll(() => {
    Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 240 });
    vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });
  afterAll(() => {
    if (clientHeight) Object.defineProperty(Element.prototype, "clientHeight", clientHeight);
  });
  beforeEach(() => {
    resetApp();
    stopPlay();
  });

  const namespaces = new Set(Object.keys(en));
  const known = new Set(baseKeys(E));
  // A dotted text of a namespace, or any key of the catalog (a top-level one such as `appName` has no dot).
  const looksLikeKey = (text: string): boolean => known.has(text) || (/^[a-z]\w*(\.\w+)+$/.test(text) && namespaces.has(text.split(".")[0] ?? ""));

  /** The texts and the labels of the page that are a key: i18next returns the key when a text is missing and there is no fallback. */
  function keysShown(): string[] {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) found.push(n.textContent?.trim() ?? "");
    for (const el of document.body.querySelectorAll("*")) {
      for (const name of ["aria-label", "title", "placeholder", "alt"]) found.push(el.getAttribute(name) ?? "");
    }
    return found.filter(looksLikeKey);
  }

  test.each(["en", "it"])("%s: a run, every bottom tab and the settings dialog", async (lng) => {
    const fallback = i18n.options.fallbackLng;
    i18n.options.fallbackLng = false;
    onTestFinished(async () => {
      i18n.options.fallbackLng = fallback;
      await act(async () => void (await i18n.changeLanguage("en")));
    });
    await act(async () => void (await i18n.changeLanguage(lng)));
    // A live run raises: running, then the propagating problem row; then input, the step limit and the end.
    const backend = await startFixtureRun("exception", { live: true });
    render(createElement(App));
    const shown = (): string[] => keysShown();
    for (const tab of BOTTOM_TABS) {
      await act(async () => useApp.setState({ bottomTab: tab }));
      if (tab === "problems") await vi.waitFor(() => expect(document.querySelector('[data-badge="propagating"]')).not.toBeNull());
      expect(shown(), `${lng} ${tab} while running`).toEqual([]);
    }
    await act(async () => backend.emit({ t: "input_request", prompt: "Name? " }));
    expect(shown(), `${lng} waiting for input`).toEqual([]);
    await act(async () => backend.emit({ t: "limit_reached", steps: backend.trace.n }));
    expect(shown(), `${lng} paused at the limit`).toEqual([]);
    await act(async () => backend.emit({ t: "done", status: "exception", steps: backend.trace.n }));
    await act(async () => useApp.setState({ bottomTab: "problems" }));
    await vi.waitFor(() => expect(document.querySelector('[data-badge="uncaught"]')).not.toBeNull());
    expect(shown(), `${lng} done, Problems`).toEqual([]);
    await act(async () => useApp.setState({ settingsOpen: true }));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(shown(), `${lng} settings`).toEqual([]);
  });
});
