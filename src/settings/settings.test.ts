import { load } from "@tauri-apps/plugin-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS, loadSettings, sanitize, saveSettings, splitArgs } from "@/settings/settings";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";

beforeEach(resetApp);

describe("sanitize", () => {
  it("an empty interpreter path is none", () => {
    expect(sanitize({ interpreter: "" }).interpreter).toBeNull();
    expect(sanitize({ customInterpreter: "" }).customInterpreter).toBeNull();
    expect(sanitize({ interpreter: "/usr/bin/python3" }).interpreter).toBe("/usr/bin/python3");
  });

  it("the app state starts from the defaults", () => {
    expect(useApp.getInitialState()).toMatchObject(DEFAULTS);
  });

  it("falls back to the defaults for bad numbers and strings", () => {
    expect(sanitize({ limit: -5, preview: 1.5, primitives: "x", editorFontSize: 99 })).toEqual(DEFAULTS);
  });

  it("does not coerce a string to a number", () => {
    expect(sanitize({ limit: "7" }).limit).toBe(10_000);
  });

  it("keeps the values inside the Q2 bounds", () => {
    const ok = { limit: 0, preview: 10_000, editorFontSize: 10 };
    expect(sanitize(ok)).toMatchObject(ok);
    expect(sanitize({ preview: 0 }).preview).toBe(DEFAULTS.preview);
    expect(sanitize({ preview: 10_001 }).preview).toBe(DEFAULTS.preview);
    expect(sanitize({ editorFontSize: 9 }).editorFontSize).toBe(13);
    expect(sanitize({ editorFontSize: 24 }).editorFontSize).toBe(24);
  });

  it("falls back per field and ignores a non-object", () => {
    expect(sanitize({ limit: 500, theme: "pink", language: "it", showStdlib: "yes" })).toEqual({ ...DEFAULTS, limit: 500, language: "it" });
    expect(sanitize(null)).toEqual(DEFAULTS);
    expect(sanitize("x")).toEqual(DEFAULTS);
  });

  it("keeps only string arguments of string paths and a string or null interpreter", () => {
    expect(sanitize({ args: { "/a.py": "1 2", "/b.py": 3 }, interpreter: 4, customInterpreter: "/usr/bin/python3" })).toEqual({
      ...DEFAULTS,
      args: { "/a.py": "1 2" },
      customInterpreter: "/usr/bin/python3",
    });
    expect(sanitize({ args: [1] }).args).toEqual({});
  });

  it("drops an argument line with an unclosed quote and keeps the other lines and settings", () => {
    const got = sanitize({ limit: 500, args: { "/a.py": 'x "y', "/b.py": 'a "b c"', "/c.py": "" } });
    expect(got.args).toEqual({ "/b.py": 'a "b c"', "/c.py": "" });
    expect(got.limit).toBe(500);
  });
});

describe("persistence in Tauri", () => {
  it("saveSettings sets each key of the patch and saves", async () => {
    const store = await load("settings.json");
    await saveSettings({ limit: 500 });
    expect(store.set).toHaveBeenCalledWith("limit", 500);
    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it("loadSettings puts the stored values in the app store", async () => {
    const store = await load("settings.json");
    await store.set("limit", 500);
    await store.set("preview", -1);
    await loadSettings();
    expect(useApp.getState().limit).toBe(500);
    expect(useApp.getState().preview).toBe(DEFAULTS.preview);
    expect(useApp.getState().theme).toBe("system");
  });

  it("an empty store gives the defaults", async () => {
    expect(await loadSettings()).toEqual(DEFAULTS);
    expect(useApp.getState().limit).toBe(10_000);
  });
});

describe("storage outside Tauri", () => {
  async function browserStorage() {
    vi.resetModules();
    vi.doMock("@/trace/client", () => ({ inTauri: false }));
    return (await import("@/settings/settings")).storage("settings");
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => vi.doUnmock("@/trace/client"));

  it("keeps the values in localStorage under stepscope.settings", async () => {
    const s = await browserStorage();
    await s.set("limit", 7);
    await s.save();
    expect(JSON.parse(localStorage.getItem("stepscope.settings") ?? "{}")).toEqual({ limit: 7 });
    expect(await s.get("limit")).toBe(7);
    expect(await s.get("none")).toBeUndefined();
  });

  it("remove deletes one key and keeps the others", async () => {
    const s = await browserStorage();
    await s.set("a", 1);
    await s.set("b", 2);
    await s.remove("a");
    expect(await s.get("a")).toBeUndefined();
    expect(await s.get("b")).toBe(2);
  });

  it("a corrupt localStorage entry reads as empty", async () => {
    localStorage.setItem("stepscope.settings", "{oops");
    expect(await (await browserStorage()).get("limit")).toBeUndefined();
  });
});

describe("splitArgs", () => {
  it("splits on spaces and groups with double quotes", () => {
    expect(splitArgs('a "b c" d')).toEqual(["a", "b c", "d"]);
    expect(splitArgs("  a \t b  ")).toEqual(["a", "b"]);
    expect(splitArgs("")).toEqual([]);
    expect(splitArgs("   ")).toEqual([]);
  });

  it("keeps an empty quoted argument and joins quotes inside a word", () => {
    expect(splitArgs('a "" b')).toEqual(["a", "", "b"]);
    expect(splitArgs('x"y z"w')).toEqual(["xy zw"]);
  });

  it("keeps backslashes as they are (Windows paths)", () => {
    expect(splitArgs('C:\\data\\in.txt "C:\\my dir\\x"')).toEqual(["C:\\data\\in.txt", "C:\\my dir\\x"]);
  });

  it("an unclosed quote is an error", () => {
    expect(() => splitArgs('"x')).toThrow(/quote/);
    expect(() => splitArgs('a "b c')).toThrow(/quote/);
  });
});
