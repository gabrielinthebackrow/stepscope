// Source files that are not UTF-8 are never rewritten with loss (review sol3 point 3): Open, Reload and the
// comparison with the disk read the raw bytes through the real src/fs.ts, and refuse what the editor cannot keep.
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as ctl from "./controller";
import "./i18n";
import { useApp } from "./store";
import { command } from "./trace/client";

// The real file reader on a fake disk of bytes.
const disk = new Map<string, Uint8Array>();
const bytesOf = (path: string): Uint8Array => {
  const bytes = disk.get(path);
  if (!bytes) throw "failed to open file at path: " + path + " with error: No such file or directory (os error 2)";
  return bytes;
};
vi.mock("@/fs", async (original) => original());
vi.mock("@tauri-apps/plugin-fs", () => ({
  readFile: vi.fn(async (p: string) => bytesOf(p)),
}));

const latin1 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "latin1"));
const utf8 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "utf8"));

const writes = (): unknown[][] => vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "write_text_file_atomic");
const tabs = () => useApp.getState().tabs;

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  // not resetApp(): it resets the file reader mock, and here the reader is the real one on the fake disk
  useApp.setState({ ...useApp.getInitialState(), layout: new Map() }, true);
  vi.clearAllMocks();
});

const LATIN1 = '# coding: latin-1\nprint("caf\xe9")\n';
const CP1252 = '# coding: cp1252\nprint("caff\xe8")\n';

describe("Open", () => {
  test.each([
    ["Latin-1", LATIN1],
    ["CP1252", CP1252],
  ])("a %s file is refused with an explanation and no tab", async (_name, source) => {
    disk.set("/p/old.py", latin1(source));
    const before = tabs().length;
    await ctl.openPath("/p/old.py");
    expect(tabs()).toHaveLength(before);
    expect(useApp.getState().error).toMatch(/UTF-8/);
    expect(useApp.getState().error).toContain("/p/old.py");
    expect(writes()).toEqual([]);
  });

  test("invalid UTF-8 bytes with no declaration are refused too", async () => {
    disk.set("/p/bad.py", latin1('print("caf\xe9")\n'));
    await ctl.openPath("/p/bad.py");
    expect(tabs().some((t) => t.path === "/p/bad.py")).toBe(false);
    expect(useApp.getState().error).toMatch(/UTF-8/);
  });

  test("valid UTF-8 under another declaration is refused: Python would read it differently", async () => {
    disk.set("/p/mixed.py", utf8('# coding: latin-1\nprint("caf\u00e9")\n'));
    await ctl.openPath("/p/mixed.py");
    expect(tabs().some((t) => t.path === "/p/mixed.py")).toBe(false);
    expect(useApp.getState().error).toMatch(/UTF-8/);
  });

  test.each([
    ["no declaration", 'print("caff\u00e8")\n'],
    ["utf-8", '# -*- coding: utf-8 -*-\nprint("caff\u00e8")\n'],
    ["utf_8 on the second line after a shebang", '#!/usr/bin/env python\n# vim: set fileencoding=utf_8 :\nprint("caff\u00e8")\n'],
    ["a declaration after the second line, which Python ignores", 'x = 1\n# coding: latin-1\nprint("caff\u00e8")\n'],
  ])("UTF-8 with accents opens and saves exactly (%s)", async (_name, source) => {
    disk.set("/p/ok.py", utf8(source));
    await ctl.openPath("/p/ok.py");
    const tab = tabs().find((t) => t.path === "/p/ok.py");
    expect(tab?.text).toBe(source);
    expect(useApp.getState().error).toBeNull();
    ctl.editTab(tab?.id ?? "", source + "# edited\n");
    await ctl.saveTab(tab?.id ?? "");
    expect(writes()).toEqual([["write_text_file_atomic", { path: "/p/ok.py", text: source + "# edited\n" }]]);
  });

  test("a UTF-8 byte order mark is not part of the text (Monaco keeps it out too)", async () => {
    disk.set("/p/bom.py", Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8("x = 1\n")]));
    await ctl.openPath("/p/bom.py");
    expect(tabs().find((t) => t.path === "/p/bom.py")).toMatchObject({ text: "x = 1\n", disk: "x = 1\n", dirty: false });
  });
});

describe("Reload and the comparison with the disk", () => {
  async function openedUtf8(): Promise<string> {
    disk.set("/p/main.py", utf8('print("caff\u00e8")\n'));
    await ctl.openPath("/p/main.py");
    return tabs().find((t) => t.path === "/p/main.py")?.id ?? "";
  }

  test("Reload of a file that became Latin-1 keeps the buffer and reports", async () => {
    const id = await openedUtf8();
    disk.set("/p/main.py", latin1(CP1252));
    await ctl.reloadTab(id);
    expect(tabs().find((t) => t.id === id)?.text).toBe('print("caff\u00e8")\n');
    expect(useApp.getState().error).toMatch(/UTF-8/);
  });

  test("Save over a file that became Latin-1 writes nothing and holds for the user", async () => {
    const id = await openedUtf8();
    ctl.editTab(id, "x = 2\n");
    disk.set("/p/main.py", latin1(CP1252));
    await ctl.saveTab(id);
    expect(writes()).toEqual([]);
    expect(useApp.getState().conflict).toBe(id);
    expect(tabs().find((t) => t.id === id)).toMatchObject({ text: "x = 2\n", dirty: true });
  });
});
