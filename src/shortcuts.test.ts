import { describe, expect, test } from "vitest";
import { SHORTCUTS, SHORTCUT_ACTIONS, focusContext, resolveShortcut, type FocusContext, type KeyInfo } from "./shortcuts";

const key = (k: string, mods: Partial<KeyInfo> = {}): KeyInfo => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("resolveShortcut", () => {
  test("every shortcut of TDD 6.4 outside the editor", () => {
    const cases: [KeyInfo, string][] = [
      [key("Enter", { ctrlKey: true }), "run"],
      [key("Enter", { metaKey: true }), "run"],
      [key("Escape"), "stop"],
      [key("ArrowRight"), "stepForward"],
      [key("ArrowLeft"), "stepBack"],
      [key("ArrowRight", { altKey: true }), "stepOver"],
      [key("ArrowRight", { altKey: true, shiftKey: true }), "stepOut"],
      [key("Home"), "first"],
      [key("End"), "last"],
      [key(" "), "playPause"],
      [key("F8"), "nextBreakpoint"],
      [key("F8", { shiftKey: true }), "prevBreakpoint"],
      [key("g", { ctrlKey: true }), "goTo"],
      [key("g", { metaKey: true }), "goTo"],
      [key("s", { ctrlKey: true }), "save"],
      [key("s", { metaKey: true }), "save"],
    ];
    for (const [e, action] of cases) expect(resolveShortcut(e, "other"), e.key).toBe(action);
  });

  test("arrows, Home, End and Space leave the editor and text fields alone", () => {
    for (const focus of ["editor", "input"] as FocusContext[]) {
      for (const k of ["ArrowRight", "ArrowLeft", "Home", "End", " "]) {
        expect(resolveShortcut(key(k), focus), `${focus} ${k}`).toBeNull();
      }
    }
  });

  test("modifier shortcuts still work in the editor", () => {
    expect(resolveShortcut(key("Enter", { ctrlKey: true }), "editor")).toBe("run");
    expect(resolveShortcut(key("g", { ctrlKey: true }), "editor")).toBe("goTo");
    expect(resolveShortcut(key("s", { ctrlKey: true }), "editor")).toBe("save");
    expect(resolveShortcut(key("ArrowRight", { altKey: true }), "editor")).toBe("stepOver");
    expect(resolveShortcut(key("F8"), "editor")).toBe("nextBreakpoint");
    expect(resolveShortcut(key("Escape"), "editor")).toBe("stop");
  });

  test("Escape in a text field is not Stop, Space plays even when a button has focus", () => {
    expect(resolveShortcut(key("Escape"), "input")).toBeNull();
    expect(resolveShortcut(key(" "), "button")).toBe("playPause");
    expect(resolveShortcut(key("ArrowRight"), "button")).toBe("stepForward");
  });

  test("unrelated keys and combinations are ignored", () => {
    expect(resolveShortcut(key("a"), "other")).toBeNull();
    expect(resolveShortcut(key("ArrowRight", { ctrlKey: true }), "other")).toBeNull();
    expect(resolveShortcut(key("ArrowLeft", { altKey: true }), "other")).toBeNull();
    expect(resolveShortcut(key("Enter", { ctrlKey: true, shiftKey: true }), "other")).toBeNull();
  });
});

describe("focusContext", () => {
  test("classifies the focused element", () => {
    const monaco = document.createElement("div");
    monaco.className = "monaco-editor";
    const area = document.createElement("textarea");
    area.className = "inputarea";
    const find = document.createElement("input");
    monaco.append(area, find);
    expect(focusContext(area)).toBe("editor");
    // Chromium webviews focus a div (EditContext) instead of the textarea
    const edit = document.createElement("div");
    edit.className = "native-edit-context";
    edit.tabIndex = 0;
    monaco.append(edit);
    expect(focusContext(edit)).toBe("editor");
    expect(resolveShortcut(key("Escape"), focusContext(edit))).toBe("stop");
    expect(resolveShortcut(key("ArrowRight"), focusContext(edit))).toBeNull();
    expect(focusContext(find)).toBe("input");
    expect(focusContext(document.createElement("input"))).toBe("input");
    expect(focusContext(document.createElement("button"))).toBe("button");
    const tab = document.createElement("button");
    tab.setAttribute("role", "tab");
    expect(focusContext(tab)).toBe("tab");
    for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) expect(resolveShortcut(key(k), "tab")).toBeNull();
    expect(resolveShortcut(key("Escape"), "tab")).toBe("stop");
    const tree = document.createElement("div");
    tree.setAttribute("role", "tree");
    expect(focusContext(tree)).toBe("tree");
    const expander = document.createElement("button");
    tree.append(expander);
    expect(focusContext(expander)).toBe("tree");
    for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) expect(resolveShortcut(key(k), "tree")).toBeNull();
    expect(resolveShortcut({ ...key("ArrowRight"), altKey: true }, "tree")).toBe("stepOver");
    expect(resolveShortcut(key("Escape"), "tree")).toBe("stop");
    expect(focusContext(document.createElement("div"))).toBe("other");
    expect(focusContext(null)).toBe("other");
  });
});

describe("SHORTCUTS (the list of the settings dialog)", () => {
  test("every action has exactly one row, with a label key and a key text", () => {
    expect(SHORTCUTS.map((r) => r.action).sort()).toEqual([...SHORTCUT_ACTIONS].sort());
    for (const r of SHORTCUTS) {
      expect(r.label, r.action).toBe(`shortcuts.${r.action}`);
      expect(r.keys, r.action).not.toBe("");
    }
  });
});
