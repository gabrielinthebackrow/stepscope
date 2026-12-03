// The real EditorPane on real Monaco (jsdom can run it): what the glyphs show after the text is replaced.
import { act, render } from "@testing-library/react";
import { loader } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import "@/monaco";
import { resetApp } from "@/test-support";
import { useApp, type RunInfo } from "@/store";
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
    const run = { id: 1, entryTab: "t1", source: TEXT, status: "running", steps: 0, done: null, raw: "", files: [], exceptions: [] } as RunInfo;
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
