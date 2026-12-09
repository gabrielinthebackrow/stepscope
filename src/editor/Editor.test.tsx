import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import i18n from "@/i18n";
import { discardTrace, goTo } from "@/controller";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { command } from "@/trace/client";
import { fake, TARGET } from "@/test-monaco";
import { useApp, type RunInfo } from "@/store";
import { EditorPane } from "./Editor";
import { setEditorFontSize } from "./font";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
});

beforeEach(() => {
  resetApp();
  act(() => setEditorFontSize(13));
  fake.reset();
});

const tabs = [
  { id: "t1", path: "/project/main.py", name: "main.py", text: "x = 1\n", dirty: false, rev: 0, disk: null },
  { id: "t2", path: "/project/other.py", name: "other.py", text: "y = 2\n", dirty: false, rev: 0, disk: null },
];

async function mount(): Promise<void> {
  render(<EditorPane />);
  await vi.waitFor(() => expect(fake.mounts).toBe(1));
}

const lines = (cls: string): number[] =>
  fake.decorations.filter((d) => d.options.className === cls).map((d) => d.range.startLineNumber);

const inline = (cls: string): number[] =>
  fake.decorations.filter((d) => d.options.inlineClassName === cls).map((d) => d.range.startLineNumber);
const markerLines = (): number[] => fake.markers.map((m) => m.startLineNumber).sort();

describe("python highlighting (F1)", () => {
  test("the pane gives Monaco the python language and a glyph margin for breakpoints and arrows", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.language).toBe("python");
    expect(fake.options.glyphMargin).toBe(true);
  });
});

describe("editor font size (F41)", () => {
  test("the editor mounts with the chosen size and the line height 1.54 times it, and a change goes through updateOptions", async () => {
    setEditorFontSize(16);
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.options).toMatchObject({ fontSize: 16, lineHeight: 25 });
    await act(async () => setEditorFontSize(18));
    expect(fake.updates.at(-1)).toEqual({ fontSize: 18, lineHeight: 28 });
    expect(fake.options).toMatchObject({ fontSize: 18, lineHeight: 28 });
  });

  test("the default is 13 with a line height of 20", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.options).toMatchObject({ fontSize: 13, lineHeight: 20 });
  });
});

describe("read only (F6)", () => {
  test("the editor is writable without a run and read-only while a run exists", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.options.readOnly).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => useApp.setState({ run: { id: 1, files: [], steps: 0, raw: "", inputs: [], status: "running", done: null, entryTab: "t1", source: "" } as RunInfo }));
    expect(fake.options.readOnly).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Read-only");
  });

  test("the entry tab is read-only while its launch is pending, other tabs stay writable (F6)", async () => {
    useApp.setState({ tabs, activeId: "t1", starting: "t1" });
    await mount();
    expect(fake.options.readOnly).toBe(true);
    await act(async () => useApp.setState({ activeId: "t2" }));
    await vi.waitFor(() => expect(fake.options.readOnly).toBe(false));
    await act(async () => useApp.setState({ activeId: "t1", starting: null }));
    await vi.waitFor(() => expect(fake.options.readOnly).toBe(false));
  });

  test("an edit attempt shows the warning, 'Discard trace and edit' clears the run and unlocks the editor", async () => {
    await startFixtureRun("recursion");
    await mount();
    expect(fake.options.readOnly).toBe(true);
    await act(async () => fake.readOnlyEdit?.());
    expect(screen.getByRole("alert").textContent).toContain("Editing invalidates the trace");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Discard trace and edit" })));
    await vi.waitFor(() => expect(useApp.getState().run).toBeNull());
    expect(fake.options.readOnly).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useApp.getState().editWarning).toBe(false);
  });

  test("'Keep trace' dismisses the warning and the editor stays read-only", async () => {
    await startFixtureRun("recursion");
    await mount();
    await act(async () => fake.readOnlyEdit?.());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Keep trace" })));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useApp.getState().run).not.toBeNull();
    expect(fake.options.readOnly).toBe(true);
  });
});

describe("breakpoints (F5)", () => {
  test.each(["right", "middle"] as const)("a %s click on the glyph margin does not toggle a breakpoint, a left click does (ED3)", async (button) => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN, false, button));
    expect(useApp.getState().breakpoints).toEqual({});
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints).toEqual({ t1: [3] });
  });

  test("a click on the glyph margin toggles the breakpoint of the active tab only", async () => {
    useApp.setState({ tabs, activeId: "t2" });
    await mount();
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints).toEqual({ t2: [3] });
    expect(lines("")).toEqual([]);
    expect(fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint").map((d) => d.range.startLineNumber)).toEqual([3]);
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints.t2).toEqual([]);
    expect(fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint")).toHaveLength(0);
  });

  test("another tab does not show the breakpoints of the first one", async () => {
    useApp.setState({ tabs, activeId: "t1", breakpoints: { t1: [1, 4] } });
    await mount();
    const bp = () => fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint").map((d) => d.range.startLineNumber);
    expect(bp()).toEqual([1, 4]);
    await act(async () => useApp.setState({ activeId: "t2" }));
    expect(bp()).toEqual([]);
  });
});

describe("breakpoints follow edits (review frontend#6)", () => {
  test("after an edit the breakpoint lines are the tracked decoration ranges", async () => {
    useApp.setState({ tabs, activeId: "t1", breakpoints: { t1: [3] } });
    await mount();
    const glyph = fake.decorations.find((d) => d.options.glyphMarginClassName === "glyph-breakpoint");
    if (!glyph) throw new Error("no breakpoint decoration");
    glyph.range.startLineNumber = glyph.range.endLineNumber = 4; // a line was inserted above: Monaco moved the glyph
    await act(async () => fake.contentChanged?.({ changes: [{ rangeOffset: 5, rangeLength: 0, text: "\n" }] }));
    expect(useApp.getState().breakpoints.t1).toEqual([4]);
    // a click on the moved glyph removes it instead of adding a second one
    await act(async () => fake.click(4, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints.t1).toEqual([]);
  });
});

describe("breakpoints and programmatic changes (review 2)", () => {
  test("a reload replaces the whole text: the collapsed decorations are not written to the store", async () => {
    useApp.setState({ tabs, activeId: "t1", breakpoints: { t1: [3, 4] } });
    await mount();
    for (const d of fake.decorations.filter((x) => x.options.glyphMarginClassName === "glyph-breakpoint")) d.range.startLineNumber = d.range.endLineNumber = 14;
    fake.valueLength = 9;
    await act(async () => fake.contentChanged?.({ changes: [{ rangeOffset: 0, rangeLength: 5, text: "new\ntext\n" }] }));
    expect(useApp.getState().breakpoints.t1).toEqual([3, 4]);
  });

  test("a content change that arrives after a tab switch, before the decorations are rebuilt, is ignored", async () => {
    useApp.setState({ tabs, activeId: "t1", breakpoints: { t1: [3] } });
    await mount();
    await act(async () => {
      useApp.setState({ activeId: "t2" });
      fake.contentChanged?.({ changes: [{ rangeOffset: 0, rangeLength: 0, text: "x" }] });
    });
    expect(useApp.getState().breakpoints).toEqual({ t1: [3] });
  });
});

describe("jump to a line (F21)", () => {
  test("a click on a line jumps to its next execution, Shift+click to the previous, a gutter click does not", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.click(2, TARGET.CONTENT_TEXT));
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "line", direction: "next", line: 2, file_id: 0 });
    const moved = useApp.getState().cur;
    expect(moved).not.toBe(8);
    await act(async () => fake.click(4, TARGET.CONTENT_EMPTY, true));
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 2));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ direction: "prev", line: 4 });
    await act(async () => fake.click(2, TARGET.GUTTER_GLYPH_MARGIN));
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 2);
  });

  test("the jump happens on mouse-up, not on mouse-down (Q17)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const finds = (): number => b.log.filter((l) => l.cmd === "find_step").length;
    const before = finds();
    await act(async () => fake.down(2, TARGET.CONTENT_TEXT));
    await act(async () => undefined);
    expect(finds()).toBe(before);
    await act(async () => fake.up(2, TARGET.CONTENT_TEXT));
    await vi.waitFor(() => expect(finds()).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "line", direction: "next", line: 2 });
  });

  test("a press and release that leave a selection (a drag to copy) does not jump (Q17)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    fake.selectionEmpty = false;
    await act(async () => fake.down(2, TARGET.CONTENT_TEXT));
    await act(async () => fake.up(2, TARGET.CONTENT_TEXT));
    await act(async () => undefined);
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before);
    expect(useApp.getState().cur).toBe(8);
    // the next plain click jumps again
    fake.selectionEmpty = true;
    await act(async () => fake.click(2, TARGET.CONTENT_TEXT));
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 1));
  });

  test("a click on a line number jumps: Monaco's line selection is off while a run exists, and a stale selection does not stop it (Q17)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    expect(fake.options.selectOnLineNumbers).toBe(false);
    await act(() => goTo(8));
    const finds = (): number => b.log.filter((l) => l.cmd === "find_step").length;
    const before = finds();
    await act(async () => fake.click(2, TARGET.GUTTER_LINE_NUMBERS));
    await vi.waitFor(() => expect(finds()).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "line", direction: "next", line: 2 });
    fake.selectionEmpty = false; // text selected earlier and left in place: a line-number press does not touch it
    await act(async () => fake.click(4, TARGET.GUTTER_LINE_NUMBERS));
    await vi.waitFor(() => expect(finds()).toBe(before + 2));
  });

  test("without a run a click on a line number still selects the line", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.options.selectOnLineNumbers).not.toBe(false);
  });

  test("after a run with 0 steps (a syntax error) the editor is editable again and a line number selects the line (ED2)", async () => {
    const run = { id: 1, files: [], steps: 0, raw: "", inputs: [], status: "done", done: null, entryTab: "t1", source: "" } as RunInfo;
    useApp.setState({ tabs, activeId: "t1", run });
    await mount();
    expect(fake.options.readOnly).toBe(false);
    expect(fake.options.selectOnLineNumbers).not.toBe(false);
  });

  test("a Shift+drag that grows the selection does not jump, a Shift+click that leaves it as it was still goes to the previous (ED2)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const finds = (): number => b.log.filter((l) => l.cmd === "find_step").length;
    const before = finds();
    await act(async () => fake.down(4, TARGET.CONTENT_TEXT, true));
    fake.select(); // the drag extends the selection while Shift is held
    await act(async () => fake.up(6, TARGET.CONTENT_TEXT, true));
    await act(async () => undefined);
    expect(finds()).toBe(before);
    expect(useApp.getState().cur).toBe(8);
    // a selection left from before the press is not the press's: Shift+click still jumps
    await act(async () => fake.click(4, TARGET.CONTENT_TEXT, true));
    await vi.waitFor(() => expect(finds()).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ direction: "prev", line: 4 });
  });

  test.each(["right", "middle"] as const)("a %s click does not jump, a left click still does (H11)", async (button) => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const finds = (): number => b.log.filter((l) => l.cmd === "find_step").length;
    const before = finds();
    await act(async () => fake.click(5, TARGET.CONTENT_TEXT, false, button));
    await act(async () => undefined);
    expect(finds()).toBe(before);
    // a left press is not cancelled by the release of another button
    await act(async () => fake.down(5, TARGET.CONTENT_TEXT));
    await act(async () => fake.up(9, TARGET.CONTENT_TEXT, false, button));
    await act(async () => undefined);
    expect(finds()).toBe(before);
    await act(async () => fake.up(5, TARGET.CONTENT_TEXT));
    await vi.waitFor(() => expect(finds()).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ line: 5 });
  });

  test("a press that left the editor does not jump on the next release inside it (H10)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.down(5, TARGET.CONTENT_TEXT));
    await act(async () => fake.leave());
    await act(async () => fake.up(9, TARGET.CONTENT_TEXT));
    await act(async () => undefined);
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before);
  });

  test.each(["pointerup", "blur"])("a press ended by a window %s does not jump on a later release (H10)", async (type) => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.down(5, TARGET.CONTENT_TEXT));
    await act(async () => {
      window.dispatchEvent(new Event(type));
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => fake.up(9, TARGET.CONTENT_TEXT));
    await act(async () => undefined);
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before);
  });

  test("a release inside the editor still jumps when the window pointerup comes first (H10)", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.down(5, TARGET.CONTENT_TEXT));
    await act(async () => {
      window.dispatchEvent(new Event("pointerup")); // the browser fires pointerup before mouseup
      fake.up(5, TARGET.CONTENT_TEXT);
    });
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 1));
  });

  test("the window listeners are removed when the editor is disposed (H10)", async () => {
    await startFixtureRun("recursion");
    const removed = vi.spyOn(window, "removeEventListener");
    await mount();
    await act(async () => fake.dispose());
    expect(removed).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(removed).toHaveBeenCalledWith("blur", expect.any(Function));
    removed.mockRestore();
  });

  test("a release without a press of its own (the press was a gutter click) does not jump", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.click(2, TARGET.GUTTER_GLYPH_MARGIN));
    await act(async () => fake.up(2, TARGET.CONTENT_TEXT));
    await act(async () => undefined);
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before);
  });

  test("a click does nothing without a run", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    await act(async () => fake.click(1, TARGET.CONTENT_TEXT));
    expect(useApp.getState().cur).toBeNull();
  });
});

describe("the traced source of a file without a tab (M4)", () => {
  test("stepping into util.py shows its source read-only, with the current line on the right line", async () => {
    await startFixtureRun("project");
    const main = useApp.getState().tabs[0];
    useApp.setState({ tabs: main ? [main] : [], activeId: "t1" }); // only main.py is open
    await mount();
    await act(() => goTo(7)); // util.py, line 2
    const trace = useApp.getState().tabs.find((t) => t.trace);
    expect(trace).toBeDefined();
    await vi.waitFor(() => expect(fake.path).toBe(trace?.id));
    expect(fake.options.readOnly).toBe(true);
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
    await act(() => discardTrace());
    expect(useApp.getState().tabs.some((t) => t.trace)).toBe(false);
    await vi.waitFor(() => expect(fake.path).toBe("t1"));
  });
});

describe("current line (F23)", () => {
  test("the current and the previous line are decorated, the previous only when it differs", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    const meta = (i: number) => b.trace.fx.steps[i] as { line: number };
    await act(() => goTo(2));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([meta(2).line]));
    expect(lines("line-prev")).toEqual([meta(1).line === meta(2).line ? [] : meta(1).line].flat());
    expect(fake.decorations.find((d) => d.options.className === "line-current")?.options.glyphMarginClassName).toBe("glyph-current");
    await act(() => goTo(0));
    await vi.waitFor(() => expect(lines("line-prev")).toEqual([]));
    expect(lines("line-current")).toEqual([meta(0).line]);
  });
});

describe("two trace files (F3)", () => {
  test("only the editor of the file that holds the step is decorated", async () => {
    // project: step 7 is util.py (file 1) line 2, the step before is util.py line 1.
    await startFixtureRun("project");
    await mount();
    await goTo(7);
    await vi.waitFor(() => expect(useApp.getState().activeId).toBe("t2"));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
    expect(lines("line-prev")).toEqual([1]);

    await act(async () => useApp.setState({ activeId: "t1" })); // main.py, same step
    await vi.waitFor(() => expect(lines("line-current")).toEqual([]));
    expect(lines("line-prev")).toEqual([]);

    await act(async () => useApp.setState({ activeId: "t2" }));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
  });
});

describe("exceptions (F38)", () => {
  test("the uncaught exception is marked where it was raised, not on the caller, once the run is done", async () => {
    await startFixtureRun("exception");
    await mount();
    await vi.waitFor(() => expect(fake.markers.length).toBeGreaterThan(0));
    expect(fake.markers).toEqual([
      expect.objectContaining({ severity: 8, startLineNumber: 2, message: "IndexError: list index out of range" }),
    ]);
  });

  test("a caught step is underlined in the caught style, not as the uncaught marker, and only while it is current", async () => {
    await startFixtureRun("exception");
    await mount();
    await vi.waitFor(() => expect(markerLines()).toEqual([2]));
    expect(inline("exception-caught")).toEqual([]);
    await act(() => goTo(9)); // the caught exception passing through the caller at line 6
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([6]));
    expect(markerLines()).toEqual([2]); // the uncaught origin keeps its error marker, the caught step has none
    expect(fake.markers[0]).toMatchObject({ severity: 8, message: "IndexError: list index out of range" });
    await vi.waitFor(() =>
      expect(fake.decorations.find((d) => d.options.inlineClassName === "exception-caught")?.options.hoverMessage?.value).toBe("```text\nIndexError: list index out of range\n```"),
    );
    await act(() => goTo(6));
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([]));
    expect(markerLines()).toEqual([2]);
  });

  test("an uncaught step of a finished run is an error marker, not a caught underline", async () => {
    await startFixtureRun("exception");
    await mount();
    await act(() => goTo(17)); // the uncaught exception passing through the caller at line 9
    await vi.waitFor(() => expect(markerLines()).toEqual([2, 9]));
    expect(inline("exception-caught")).toEqual([]);
  });

  test("a caught=false step is provisional (caught style) while the run is live, and an error marker once it is done", async () => {
    const b = await startFixtureRun("exception", { live: true });
    await mount();
    await act(() => goTo(15)); // the origin of the uncaught IndexError, line 2
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([2]));
    expect(fake.markers).toEqual([]);
    await act(async () => b.emit({ t: "done", status: "exception", steps: b.trace.n }));
    await vi.waitFor(() => expect(markerLines()).toEqual([2]));
    expect(inline("exception-caught")).toEqual([]);
  });

  test("a step read as caught=false while the run is live is read again at done: the tracer has marked it caught since", async () => {
    const b = await startFixtureRun("exception", { live: true });
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    let finished = false;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => {
      const steps = args.steps as number[] | undefined;
      // caught_updates arrive in a later batch: the row of step 9 reads caught=false until the run is over
      if (cmd === "get_exceptions_at" && steps?.[0] === 9) {
        return Promise.resolve([{ step: 9, type: "IndexError", message: "list index out of range", caught: finished, origin: 7 }]);
      }
      return impl(cmd, args);
    }) as never);
    await mount();
    await act(() => goTo(9));
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([6]));
    expect(fake.markers).toEqual([]);
    finished = true;
    await act(async () => b.emit({ t: "done", status: "exception", steps: b.trace.n }));
    await vi.waitFor(() => expect(markerLines()).toEqual([2])); // the uncaught origin only
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([6]));
    expect(markerLines()).toEqual([2]);
  });

  test("the underline of the current step is drawn at once while get_exceptions_at is pending, and stays when it fails", async () => {
    await startFixtureRun("exception");
    await mount();
    await vi.waitFor(() => expect(markerLines()).toEqual([2]));
    const h = holdReplies((c, a) => c === "get_exceptions_at" && (a.steps as number[])[0] === 9);
    await act(() => goTo(9));
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    expect(inline("exception-caught")).toEqual([6]);
    expect(fake.decorations.find((d) => d.options.inlineClassName === "exception-caught")?.options.hoverMessage?.value).toBe("```text\nException\n```");
    await act(async () => h.release(true));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
    expect(inline("exception-caught")).toEqual([6]);
  });

  test("a caught row interleaved in the uncaught propagation keeps the origin marker and the caught step is a caught underline", async () => {
    await startFixtureRun("exception");
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    const row = (step: number, caught: boolean, origin: number) => ({ step, type: "IndexError", message: "list index out of range", caught, origin });
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => {
      const steps = args.steps as number[] | undefined;
      if (cmd === "get_exceptions_at" && steps?.[0] === 19) return Promise.resolve([row(19, false, 15)]);
      if (cmd === "get_exceptions_at" && steps?.[0] === 17) return Promise.resolve([row(17, true, 17)]); // a caught exception between the rows of the uncaught one
      return impl(cmd, args);
    }) as never);
    await mount();
    await act(() => goTo(17));
    await vi.waitFor(() => expect(inline("exception-caught")).toEqual([9]));
    expect(fake.markers).toEqual([expect.objectContaining({ severity: 8, startLineNumber: 2, message: "IndexError: list index out of range" })]);
  });

  test("the final uncaught step marks the origin only, not the caller it unwound to", async () => {
    const b = await startFixtureRun("exception");
    await mount();
    await act(() => goTo(b.trace.n - 1));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(b.trace.n - 1));
    await vi.waitFor(() => expect(fake.markers.length).toBeGreaterThan(0));
    expect(fake.markers).toEqual([
      expect.objectContaining({ startLineNumber: 2, message: "IndexError: list index out of range" }),
    ]);
  });

  test("the lookup of the uncaught line that fails after the run was discarded is not reported", async () => {
    await startFixtureRun("exception");
    const origin = 15; // first row of the uncaught IndexError in the fixture
    const h = holdReplies((c, a) => c === "get_steps" && a.from === origin && a.to === origin + 1);
    await mount();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await act(() => discardTrace());
    await act(async () => h.release(true));
    await act(async () => undefined);
    expect(useApp.getState().error).toBeNull();
    expect(fake.markers).toEqual([]);
  });

  test("the lookup of the uncaught line that fails on the current run is reported", async () => {
    await startFixtureRun("exception");
    const origin = 15; // first row of the uncaught IndexError in the fixture
    const h = holdReplies((c, a) => c === "get_steps" && a.from === origin && a.to === origin + 1);
    await mount();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await act(async () => h.release(true));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
  });

  test("the fallback texts come from the catalog, in both locales", async () => {
    const run = {
      id: 1, entryTab: "t1", source: "x = 1\n", status: "done", steps: 0, raw: "", files: [], inputs: [],
      done: { t: "done", status: "syntax_error", steps: 0, line: 1, col: 3 },
    } as RunInfo;
    useApp.setState({ tabs, activeId: "t1", run });
    await mount();
    await vi.waitFor(() => expect(fake.markers.map((m) => m.message)).toEqual(["SyntaxError"]));
    await i18n.changeLanguage("it");
    await act(async () => useApp.setState({ run: { ...run } }));
    await vi.waitFor(() => expect(fake.markers.map((m) => m.message)).toEqual(["Errore di sintassi"]));
    await i18n.changeLanguage("en");
  });

  test("a run that ends well has no marker", async () => {
    await startFixtureRun("recursion");
    await mount();
    await act(async () => undefined);
    expect(fake.markers).toEqual([]);
  });

  test("a syntax error marks the entry tab only", async () => {
    useApp.setState({
      tabs,
      activeId: "t1",
      run: {
        id: 1,
        entryTab: "t1",
        source: "x = 1\n",
        status: "done",
        steps: 0,
        raw: "",
        inputs: [],
        files: [],
        done: { t: "done", status: "syntax_error", steps: 0, line: 1, col: 3, message: "invalid syntax" },
      } as RunInfo,
    });
    await mount();
    await vi.waitFor(() => expect(fake.markers).toHaveLength(1));
    expect(fake.markers[0]).toMatchObject({ startLineNumber: 1, startColumn: 3, message: "invalid syntax" });
    await act(async () => useApp.setState({ activeId: "t2" }));
    await vi.waitFor(() => expect(fake.markers).toEqual([]));
  });

  describe("a run without steps (syntax error, failed start)", () => {
    const failed = (patch: Partial<RunInfo> = {}): RunInfo =>
      ({
        id: 1,
        entryTab: "t1",
        source: "x = 1\n",
        status: "done",
        steps: 0,
        raw: "",
        files: [],
        done: { t: "done", status: "syntax_error", steps: 0, line: 1, col: 3, message: "invalid syntax" },
        ...patch,
      }) as RunInfo;

    test("the editor stays writable, without the read-only banner, and the error marker stays", async () => {
      useApp.setState({ tabs, activeId: "t1", run: failed() });
      await mount();
      expect(fake.options.readOnly).toBe(false);
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("button", { name: "Discard trace and edit" })).toBeNull();
      await vi.waitFor(() => expect(fake.markers).toHaveLength(1));
      // typing keeps the run (and its status), and the marker goes away only when the text changes
      await act(async () => fireEvent.change(screen.getByTestId("editor"), { target: { value: "x = 1\ny = (\n" } }));
      expect(useApp.getState().run).not.toBeNull();
      expect(useApp.getState().editWarning).toBe(false);
      await vi.waitFor(() => expect(fake.markers).toEqual([]));
    });

    test("a crashed start without steps does not lock the editor either, a run that has not finished does", async () => {
      useApp.setState({ tabs, activeId: "t1", run: failed({ done: { t: "done", status: "crashed", steps: 0 } as never }) });
      await mount();
      expect(fake.options.readOnly).toBe(false);
      await act(async () => useApp.setState({ run: failed({ status: "running", done: null }) }));
      expect(fake.options.readOnly).toBe(true);
      await act(async () => useApp.setState({ run: failed({ steps: 3 }) }));
      expect(fake.options.readOnly).toBe(true);
    });
  });
});

describe("a newer revision of a traced file gets no trace decorations (S4)", () => {
  const above = "# new 1\n# new 2\n";

  test("the arrow is on the trace tab, not on a tab of the same path with other text", async () => {
    await startFixtureRun("project");
    const [main, util] = useApp.getState().tabs;
    useApp.setState({ tabs: [main, { ...util, text: above + util?.text, disk: util?.text }] as never, activeId: "t1" });
    await mount();
    await act(() => goTo(7)); // util.py, line 2: the newer tab is not its source, a trace tab opens
    const trace = useApp.getState().tabs.find((t) => t.trace);
    expect(trace).toBeDefined();
    await act(async () => useApp.setState({ activeId: "t2" })); // the cursor stays on the old step
    await vi.waitFor(() => expect(fake.path).toBe("t2"));
    expect(lines("line-current")).toEqual([]);
    expect(lines("line-prev")).toEqual([]);
    await act(async () => useApp.setState({ activeId: trace?.id }));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
  });

  test("the exception marker is on the trace tab that the problem origin opens, not on the newer tab", async () => {
    await startFixtureRun("exception");
    const [main] = useApp.getState().tabs;
    useApp.setState({ tabs: [{ ...main, text: above + main?.text, disk: main?.text }] as never, activeId: "t1" });
    await mount();
    await act(async () => undefined);
    expect(fake.markers).toEqual([]);
    await act(() => goTo(15)); // what a click on the problem does: go to its origin step
    const trace = useApp.getState().tabs.find((t) => t.trace);
    await vi.waitFor(() => expect(fake.path).toBe(trace?.id));
    await vi.waitFor(() => expect(markerLines()).toEqual([2]));
  });
});
