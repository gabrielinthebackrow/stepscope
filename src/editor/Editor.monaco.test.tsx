// The real EditorPane on real Monaco (jsdom can run it): what the glyphs show after the text is replaced.
import { act, render } from "@testing-library/react";
import { loader } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import "@/monaco";
import { fixtures } from "@/trace/fixtures";
import { readSourceFile, writeTextFileAtomic } from "@/fs";
import { resetApp, startFixtureRun } from "@/test-support";
import { useApp, type RunInfo } from "@/store";
import { activateTab, discardTrace, goTo, newTab, requestQuit, run } from "@/controller";
import { EditorPane } from "./Editor";
import { setEditorFontSize } from "./font";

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
    expect(await requestQuit()).toBe(true);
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
    expect(await requestQuit()).toBe(true);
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

describe("a caught and an uncaught exception on one line look different (review sol4 major 12, Q10)", () => {
  // Monaco keeps its models across tests: start each one without the models of the others.
  beforeEach(async () => {
    for (const model of ((await loader.init()) as typeof Monaco).editor.getModels()) model.dispose();
  });

  test("the caught step shows the dashed underline alone, the uncaught origin comes back when the step changes", async () => {
    await startFixtureRun("exception"); // line 2 raises twice: step 7 (caught) and step 15 (uncaught, the origin of the run's error)
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
    const model = monaco.editor.getModels()[0] as Monaco.editor.ITextModel;
    const errors = (): number[] => monaco.editor.getModelMarkers({ resource: model.uri, owner: "stepscope" }).map((m) => m.startLineNumber).sort();
    const dashed = (): number[] =>
      model.getAllDecorations().filter((d) => d.options.inlineClassName === "exception-caught").map((d) => d.range.startLineNumber).sort();
    await vi.waitFor(() => expect(errors()).toEqual([2]));
    expect(dashed()).toEqual([]);
    await act(() => goTo(7)); // caught, on the line of the uncaught origin
    await vi.waitFor(() => expect(dashed()).toEqual([2]));
    expect(errors()).toEqual([]);
    await act(() => goTo(9)); // the same exception passing through line 6: each marker on its own line
    await vi.waitFor(() => expect(dashed()).toEqual([6]));
    expect(errors()).toEqual([2]);
    await act(() => goTo(15)); // uncaught
    await vi.waitFor(() => expect(dashed()).toEqual([]));
    expect(errors()).toEqual([2]);
  });
});

describe("the hover of a caught exception is its text, not Markdown (ED1)", () => {
  const NAME = "exception-markdown";
  const TEXT = "TypeError: Point.__init__() takes 2 args *x* `y`";
  beforeEach(async () => {
    for (const model of ((await loader.init()) as typeof Monaco).editor.getModels()) model.dispose();
    const base = structuredClone(fixtures.find((f) => f.name === "exception")) as (typeof fixtures)[number];
    base.name = NAME;
    for (const row of base.exceptions) Object.assign(row, { type: "TypeError", message: "Point.__init__() takes 2 args *x* `y`" });
    fixtures.push(base);
  });
  afterEach(() => {
    fixtures.splice(0, fixtures.length, ...fixtures.filter((f) => f.name !== NAME));
  });

  test("the value is a fence its own text cannot close, around exactly the text", async () => {
    await startFixtureRun(NAME);
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
    const model = monaco.editor.getModels()[0] as Monaco.editor.ITextModel;
    await act(() => goTo(9)); // caught: the dashed underline with a hover
    const hover = (): unknown => model.getAllDecorations().find((d) => d.options.inlineClassName === "exception-caught")?.options.hoverMessage;
    await vi.waitFor(() => expect(hover()).toMatchObject({ value: expect.stringContaining("TypeError") }));
    const { value } = hover() as { value: string };
    const [open, ...rest] = value.split("\n");
    const close = rest.pop() as string;
    const fence = close;
    expect(fence).toMatch(/^`{3,}$/);
    expect(open).toBe(`${fence}text`); // a `text` fence: Monaco does not color the message as Python
    expect(rest.join("\n")).toBe(TEXT);
    const longest = Math.max(0, ...(TEXT.match(/`+/g) ?? []).map((run) => run.length));
    expect(fence.length).toBeGreaterThan(longest);
  });

  test("a message with 200,000 separate backticks still gets its hover", async () => {
    const message = "a`".repeat(200_000);
    for (const row of (fixtures.find((f) => f.name === NAME) as (typeof fixtures)[number]).exceptions) Object.assign(row, { message });
    await startFixtureRun(NAME);
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
    const model = monaco.editor.getModels()[0] as Monaco.editor.ITextModel;
    await act(() => goTo(9));
    const hover = (): unknown => model.getAllDecorations().find((d) => d.options.inlineClassName === "exception-caught")?.options.hoverMessage;
    await vi.waitFor(() => expect(hover()).toMatchObject({ value: expect.stringContaining(message) }));
  });
});

describe("the same line number in two files keeps both markers (review sol4 minor 6)", () => {
  // The `exception` trace with its uncaught origin (step 15) moved to util.py:2, and the step 17 that propagates it to main.py:2.
  const NAME = "exception-two-files";
  beforeEach(async () => {
    for (const model of ((await loader.init()) as typeof Monaco).editor.getModels()) model.dispose();
    const base = structuredClone(fixtures.find((f) => f.name === "exception")) as (typeof fixtures)[number];
    const util = "def risky(items, i):\n    return items[i]\n";
    base.name = NAME;
    base.files = [base.files[0] as (typeof base.files)[number], { id: 1, path: "/project/util.py", source: util }];
    for (const step of base.steps) {
      if (step.idx === 15) step.file_id = 1;
      if (step.idx === 17) step.line = 2;
    }
    fixtures.push(base);
  });
  afterEach(() => {
    fixtures.splice(0, fixtures.length, ...fixtures.filter((f) => f.name !== NAME));
  });

  test("at the propagation step main.py has its marker on line 2 and util.py keeps the one of the origin", async () => {
    await startFixtureRun(NAME);
    expect(useApp.getState().tabs.map((t) => t.path)).toEqual(["/project/main.py", "/project/util.py"]);
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await vi.waitFor(() => expect(monaco.editor.getModels().length).toBe(1));
    const errors = (id: string): number[] =>
      monaco.editor.getModelMarkers({ resource: monaco.Uri.parse(id), owner: "stepscope" }).map((m) => m.startLineNumber).sort();
    await act(() => goTo(17)); // uncaught, passing through main.py:2 (the origin is util.py:2)
    await vi.waitFor(() => expect(errors("t1")).toEqual([2]));
    await act(async () => activateTab("t2"));
    await vi.waitFor(() => expect(errors("t2")).toEqual([2]));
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
    // The module lives inside the project of the entry: otherwise prepareProject skips it and the write check proves nothing.
    const root = (main.path as string).slice(0, (main.path as string).lastIndexOf("/"));
    const utilPath = `${root}/util.py`;
    useApp.setState({ tabs: [...useApp.getState().tabs, saved("t9", utilPath, MIXED)], project: { root, entry: main.path } });
    render(<EditorPane />);
    const monaco: typeof Monaco = await loader.init();
    await shown(monaco, "t1");
    await act(async () => undefined); // the wrapper registers its change listener after onMount
    await act(async () => activateTab("t9"));
    await shown(monaco, "t9");
    await act(async () => undefined);
    const util = (): { text: string; dirty: boolean } | undefined => useApp.getState().tabs.find((t) => t.id === "t9");
    expect(util()).toMatchObject({ text: MIXED, dirty: false });
    vi.mocked(readSourceFile).mockImplementation(async (p) => (p === utilPath ? MIXED : main.text));
    await act(async () => run());
    expect(util()).toMatchObject({ text: MIXED, dirty: false });
    expect(vi.mocked(writeTextFileAtomic)).not.toHaveBeenCalled();
  });
});

describe("editor font size (F41)", () => {
  afterEach(() => act(() => setEditorFontSize(13)));

  test("a change of size reaches the real editor, with the line height 1.54 times it", async () => {
    await mount();
    const monaco: typeof Monaco = await loader.init();
    const editor = monaco.editor.getEditors()[0] as Monaco.editor.ICodeEditor;
    await act(async () => setEditorFontSize(18));
    await vi.waitFor(() => expect(editor.getOption(monaco.editor.EditorOption.fontSize)).toBe(18));
    expect(editor.getOption(monaco.editor.EditorOption.lineHeight)).toBe(28);
    expect(document.documentElement.style.getPropertyValue("--editor-line-height")).toBe("28px");
  });
});
