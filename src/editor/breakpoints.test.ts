// Real Monaco (jsdom can create an editor): the stickiness and the change events are Monaco's behavior,
// which the fake of test-monaco.tsx cannot show.
import { loader } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import "@/monaco";
import { breakpointDecorations, replacedAll } from "./breakpoints";

let monaco: typeof Monaco;
let host: HTMLDivElement;
let editor: Monaco.editor.IStandaloneCodeEditor;

beforeEach(async () => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  monaco = await loader.init();
  host = document.createElement("div");
  document.body.append(host);
  editor = monaco.editor.create(host, { value: "a = 1\nb = 2\nc = 3\nd = 4\n", language: "python", glyphMargin: true });
});
afterEach(() => {
  editor.dispose();
  host.remove();
});

const lines = (c: Monaco.editor.IEditorDecorationsCollection): number[] => c.getRanges().map((r) => r.startLineNumber);

describe("breakpoint decorations follow the code", () => {
  test("Enter at column 1 of the breakpoint line moves the breakpoint down with its code, still one range", () => {
    const c = editor.createDecorationsCollection(breakpointDecorations(monaco, [3]));
    editor.setPosition({ lineNumber: 3, column: 1 });
    editor.focus();
    editor.trigger("test", "type", { text: "\n" });
    expect(editor.getModel()?.getLineContent(4)).toBe("c = 3");
    expect(lines(c)).toEqual([4]);
    expect(c.getRanges()[0]?.endLineNumber).toBe(4);
  });

  test("pasting several lines at column 1 moves the breakpoint by that many lines", () => {
    const c = editor.createDecorationsCollection(breakpointDecorations(monaco, [2]));
    editor.setPosition({ lineNumber: 2, column: 1 });
    editor.focus();
    editor.trigger("test", "type", { text: "x\ny\nz\n" });
    expect(lines(c)).toEqual([5]);
  });

  test("deleting a line above moves it up", () => {
    const c = editor.createDecorationsCollection(breakpointDecorations(monaco, [3]));
    editor.executeEdits("test", [{ range: new monaco.Range(1, 1, 2, 1), text: "" }]);
    expect(lines(c)).toEqual([2]);
  });
});

describe("a whole-text replacement is not movement", () => {
  const events = (): Monaco.editor.IModelContentChangedEvent[] => {
    const seen: Monaco.editor.IModelContentChangedEvent[] = [];
    editor.onDidChangeModelContent((e) => seen.push(e));
    return seen;
  };

  test("the replacement @monaco-editor/react does for a new value is recognized, typing is not", () => {
    const seen = events();
    const model = editor.getModel() as Monaco.editor.ITextModel;
    editor.executeEdits("", [{ range: model.getFullModelRange(), text: "new\ntext\n", forceMoveMarkers: true }]);
    expect(replacedAll(model, seen[0] as Monaco.editor.IModelContentChangedEvent)).toBe(true);
    editor.setPosition({ lineNumber: 1, column: 1 });
    editor.focus();
    editor.trigger("test", "type", { text: "\n" });
    expect(replacedAll(model, seen[1] as Monaco.editor.IModelContentChangedEvent)).toBe(false);
  });

  test("a reload collapses the decorations, which is why the lines are kept instead", () => {
    const c = editor.createDecorationsCollection(breakpointDecorations(monaco, [3, 4]));
    const model = editor.getModel() as Monaco.editor.ITextModel;
    editor.executeEdits("", [{ range: model.getFullModelRange(), text: "p\nq\nr\ns\nt\n", forceMoveMarkers: true }]);
    expect(lines(c)).not.toEqual([3, 4]);
  });
});
