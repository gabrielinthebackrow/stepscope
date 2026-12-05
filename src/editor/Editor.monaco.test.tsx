// The real EditorPane on real Monaco (jsdom can run it): what the glyphs show after the text is replaced.
import { act, render } from "@testing-library/react";
import { loader } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import "@/monaco";
import { readSourceFile, writeTextFileAtomic } from "@/fs";
import { resetApp, startFixtureRun } from "@/test-support";
import { useApp, type RunInfo } from "@/store";
import { activateTab, discardTrace, newTab, requestQuit, run } from "@/controller";
import { EditorPane } from "./Editor";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
});
beforeEach(resetApp);

const TEXT = "a = 1\nb = 2\nc = 3\nd = 4\ne = 5\nf = 6\n";
const tab = (text: string) => ({ id: "t1", path: "/p/main.py", name: "main.py", text, dirty: false, rev: 0, disk: text });

async function mount(): Promise<{ glyphs: () => number[] }> {
  useApp.setState({ tabs: [tab(TEXT)], activeId: "t1", breakpoints: { t1: [3, 4] } });
  render(<EditorPane />);
  const monaco: typeof Monaco = await loader.init();
  await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
  const model = monaco.editor.getModels()[0] as Monaco.editor.ITextModel;
  const glyphs = (): number[] =>
    model
      .getAllDecorations()
      .filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint")
      .map((d) => d.range.startLineNumber)
      .sort();
  await vi.waitFor(() => expect(glyphs()).toEqual([3, 4]));
  return { glyphs };
}

const reload = (text: string): Promise<void> =>
  act(async () => useApp.setState({ tabs: [tab(text)] }));

describe("reload from disk keeps the breakpoint glyphs and the store in agreement (review frontend#6)", () => {
  const NEW = "p = 1\nq = 2\nr = 3\ns = 4\nt = 5\nu = 6\nv = 7\nw = 8\n";

  test("writable editor: the glyphs stay on the stored lines", async () => {
    const { glyphs } = await mount();
    await reload(NEW);
    await vi.waitFor(() => expect(glyphs()).toEqual([3, 4]));
    expect(useApp.getState().breakpoints.t1).toEqual([3, 4]);
    // one more edit does not lose them
    await act(async () => useApp.setState({ tabs: [tab(NEW + "x = 9\n")] }));
    await vi.waitFor(() => expect(useApp.getState().breakpoints.t1).toEqual([3, 4]));
  });

  test("read-only editor (a trace exists): setValue does not destroy the glyphs", async () => {
    const { glyphs } = await mount();
    const run = { id: 1, entryTab: "t1", source: TEXT, status: "running", steps: 0, done: null, raw: "", files: [], inputs: [] } as RunInfo;
    await act(async () => useApp.setState({ run }));
    await reload(NEW);
    await vi.waitFor(() => expect(glyphs()).toEqual([3, 4]));
    expect(useApp.getState().breakpoints.t1).toEqual([3, 4]);
  });

  test("a shorter text clamps the lines in the store and the glyphs alike", async () => {
    const { glyphs } = await mount();
    await reload("only\n");
    await vi.waitFor(() => expect(useApp.getState().breakpoints.t1).toEqual([2]));
    expect(glyphs()).toEqual([2]);
  });
});

describe("a programmatic text update belongs to no tab (review frontend#1, critical)", () => {
  const A = "print('hello')\n";
  const B = "b = 2\nc = 3\n";
  const saved = (id: string, path: string, text: string) => ({ id, path, name: path.split("/").pop() as string, text, dirty: false, rev: 0, disk: text });
  // Monaco keeps its models across tests: start each one without the models of the others.
  beforeEach(async () => {
    for (const model of ((await loader.init()) as typeof Monaco).editor.getModels()) model.dispose();
  });
  const running = { id: 1, entryTab: "t1", source: A, status: "running", steps: 0, done: null, raw: "", files: [], inputs: [], exceptions: [] } as RunInfo;

  async function mountSaved(): Promise<typeof Monaco> {
    useApp.setState({ tabs: [saved("t1", "/p/main.py", A)], activeId: "t1", run: running });
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
    return monaco;
  }
  const textOf = (id: string): string | undefined => useApp.getState().tabs.find((t) => t.id === id)?.text;
  const dirty = (): string[] => useApp.getState().tabs.filter((t) => t.dirty).map((t) => t.id);

  test("a blank tab opened over a run, then switching between buffers, leaves every tab clean and unchanged", async () => {
    const monaco = await mountSaved();
    await act(async () => newTab());
    const blank = useApp.getState().activeId;
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(2));
    await act(async () => useApp.setState({ tabs: [...useApp.getState().tabs, saved("t3", "/p/b.py", B)] }));
    for (const id of ["t3", "t1", blank, "t3", "t1"]) {
      await act(async () => activateTab(id));
      await act(async () => undefined);
    }
    expect(dirty()).toEqual([]);
    expect(textOf("t1")).toBe(A);
    expect(textOf(blank)).toBe("");
    expect(textOf("t3")).toBe(B);
    expect(requestQuit()).toBe(true);
  });

  test("a tab read from a file with a byte order mark and shown read-only stays clean", async () => {
    const { decodeSource } = await vi.importActual<typeof import("@/fs")>("@/fs");
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from(B, "utf8")]);
    const monaco = await mountSaved();
    const text = decodeSource(bom, "/p/bom.py");
    await act(async () => useApp.setState({ tabs: [...useApp.getState().tabs, saved("t3", "/p/bom.py", text)] }));
    for (const id of ["t3", "t1", "t3"]) {
      await act(async () => activateTab(id));
      await act(async () => undefined);
    }
    await vi.waitFor(() => expect(monaco.editor.getEditors()[0]?.getModel()?.uri.toString()).toBe(monaco.Uri.parse("t3").toString()));
    expect(dirty()).toEqual([]);
    expect(textOf("t3")).toBe(B);
    expect(requestQuit()).toBe(true);
  });

  test("a real edit dirties only its own tab", async () => {
    const monaco = await mountSaved();
    await act(async () => newTab());
    const blank = useApp.getState().activeId;
    await act(async () => useApp.setState({ run: null }));
    await vi.waitFor(() => expect(monaco.editor.getEditors()[0]?.getModel()?.uri.toString()).toBe(monaco.Uri.parse(blank).toString()));
    const editor = monaco.editor.getEditors()[0] as Monaco.editor.IStandaloneCodeEditor;
    await act(async () => {
      editor.executeEdits("test", [{ range: new monaco.Range(1, 1, 1, 1), text: "z = 0" }]);
    });
    await vi.waitFor(() => expect(textOf(blank)).toBe("z = 0"));
    expect(dirty()).toEqual([blank]);
    expect(textOf("t1")).toBe(A);
  });
});

describe("a read-only tab switch keeps the model, its Undo and its text (review sol4 major 2)", () => {
  const A = "a = 1\nb = 2\n";
  const B = "x = 1\n";
  const saved = (id: string, path: string, text: string) => ({ id, path, name: path.split("/").pop() as string, text, dirty: false, rev: 0, disk: text });
  const textOf = (id: string): string | undefined => useApp.getState().tabs.find((t) => t.id === id)?.text;
  // Monaco keeps its models across tests: start each one without the models of the others.
  beforeEach(async () => {
    for (const model of ((await loader.init()) as typeof Monaco).editor.getModels()) model.dispose();
  });
  const shown = async (monaco: typeof Monaco, id: string): Promise<void> =>
    vi.waitFor(() => expect(monaco.editor.getEditors()[0]?.getModel()?.uri.toString()).toBe(monaco.Uri.parse(id).toString()));

  test("Undo still works after Run, a read-only switch to another tab and back, and a discard of the trace", async () => {
    useApp.setState({ tabs: [saved("t1", "/p/a.py", A), saved("t2", "/p/b.py", B)], activeId: "t1" });
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await shown(monaco, "t1");
    await act(async () => undefined); // the wrapper registers its change listener after onMount
    const editor = monaco.editor.getEditors()[0] as Monaco.editor.IStandaloneCodeEditor;
    await act(async () => {
      editor.executeEdits("test", [{ range: new monaco.Range(1, 5, 1, 6), text: "9" }]);
    });
    await vi.waitFor(() => expect(textOf("t1")).toBe("a = 9\nb = 2\n"));
    const run = { id: 1, entryTab: "t1", source: "a = 9\nb = 2\n", status: "running", steps: 0, done: null, raw: "", files: [], inputs: [], exceptions: [] } as RunInfo;
    await act(async () => useApp.setState({ run }));
    for (const id of ["t2", "t1"]) {
      await act(async () => activateTab(id));
      await shown(monaco, id);
    }
    await act(async () => discardTrace());
    await act(async () => editor.trigger("test", "undo", null));
    await vi.waitFor(() => expect(textOf("t1")).toBe(A));
  });

  test("a CRLF/LF-mixed project tab opened during a trace stays clean, and the next Run does not write it", async () => {
    const MIXED = "a = 1\r\nb = 2\nc = 3\r\n";
    await startFixtureRun("recursion");
    const main = useApp.getState().tabs[0] as ReturnType<typeof saved>;
    useApp.setState({ tabs: [...useApp.getState().tabs, saved("t9", "/p/util.py", MIXED)], project: { root: "/p", entry: main.path } });
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await shown(monaco, "t1");
    await act(async () => undefined); // the wrapper registers its change listener after onMount
    await act(async () => activateTab("t9"));
    await shown(monaco, "t9");
    await act(async () => undefined);
    const util = (): { text: string; dirty: boolean } | undefined => useApp.getState().tabs.find((t) => t.id === "t9");
    expect(util()).toMatchObject({ text: MIXED, dirty: false });
    vi.mocked(readSourceFile).mockImplementation(async (p) => (p === "/p/util.py" ? MIXED : main.text));
    await act(async () => run());
    expect(util()).toMatchObject({ text: MIXED, dirty: false });
    expect(vi.mocked(writeTextFileAtomic)).not.toHaveBeenCalled();
  });
});
