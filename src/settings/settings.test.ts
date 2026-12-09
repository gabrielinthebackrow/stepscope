import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS, loadSettings, sanitize, saveSettings, splitArgs } from "@/settings/settings";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import { coreMock, files, updates } from "@/test-kv";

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
  it("saveSettings sends the fields of the patch in one update", async () => {
    await saveSettings({ limit: 500, theme: "dark" });
    expect(updates).toEqual([{ name: "settings", set: { limit: 500, theme: "dark" }, remove: [] }]);
  });

  it("a save sends only its own fields and reads nothing: the merge into the file is Rust's (tests/kv.rs)", async () => {
    await loadSettings(); // this window loads
    files.set("settings", { theme: "dark", args: { "/p/a.py": "1 2" } }); // another window saves
    vi.mocked(coreMock.invoke).mockClear();
    await saveSettings({ interpreter: "/usr/bin/python3" });
    expect(vi.mocked(coreMock.invoke).mock.calls).toEqual([["kv_update", { name: "settings", set: { interpreter: "/usr/bin/python3" }, remove: [] }]]);
    expect(files.get("settings")).toEqual({ theme: "dark", args: { "/p/a.py": "1 2" }, interpreter: "/usr/bin/python3" });
  });

  it("saveSettings sends the lines of the named files as a merge, an empty line as null (SD3)", async () => {
    files.set("settings", { args: { "/p/a.py": "1", "/p/b.py": "2" } }); // saved by another window
    await saveSettings({}, { "/p/c.py": "3", "/p/b.py": "" });
    expect(updates).toEqual([{ name: "settings", set: {}, remove: [], merge: { args: { "/p/c.py": "3", "/p/b.py": null } } }]);
    expect(files.get("settings")).toEqual({ args: { "/p/a.py": "1", "/p/c.py": "3" } });
  });

  it("loadSettings puts the stored values in the app store", async () => {
    files.set("settings", { limit: 500, preview: -1 });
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
    await s.update({ limit: 7 });
    expect(JSON.parse(localStorage.getItem("stepscope.settings") ?? "{}")).toEqual({ limit: 7 });
    expect(await s.read()).toEqual({ limit: 7 });
  });

  it("an update changes the named fields and keeps the others", async () => {
    const s = await browserStorage();
    await s.update({ a: 1, b: 2, c: 3 });
    await s.update({ b: 4 }, ["a"]);
    expect(await s.read()).toEqual({ b: 4, c: 3 });
  });

  it("a corrupt localStorage entry reads as empty", async () => {
    localStorage.setItem("stepscope.settings", "{oops");
    expect(await (await browserStorage()).read()).toEqual({});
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
