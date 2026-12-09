import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { open as pick, save } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readSourceFile, writeTextFileAtomic } from "@/fs";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import i18n from "./i18n";
import App from "./App";
import { TopBar } from "./components/TopBar";
import { loadSettings } from "./settings/settings";
import { closeTab, editTab, goTo, openFolder, run, stopPlay, toggleBreakpoint } from "./controller";
import { useApp, type Tab } from "./store";
import { files, updates } from "./test-kv";
import { fake } from "./test-monaco";
import { backendFor, holdReplies, resetApp, startFixtureRun, type Backend } from "./test-support";
import { command, startRun } from "./trace/client";
import { useUpdate } from "./update";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

beforeEach(() => {
  resetApp();
  stopPlay();
});

test("the top bar shows the app name and the primary actions from the i18n catalog", () => {
  render(<TopBar />);
  expect(screen.getByText("Stepscope")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Run/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
});

test("the status pill of a syntax error has the SyntaxError line as its title, in both languages", async () => {
  const done = { t: "done", status: "syntax_error", steps: 0, line: 1, col: 7, message: "invalid syntax" } as const;
  useApp.setState({ run: { id: 1, entryTab: "t1", source: "def f(:\n", status: "done", steps: 0, raw: "", files: [], inputs: [], done } });
  render(<TopBar />);
  expect(screen.getByText("Syntax error")).toHaveAttribute("title", "SyntaxError: invalid syntax (line 1, column 7)");
  await act(() => i18n.changeLanguage("it"));
  expect(screen.getByText("Errore di sintassi")).toHaveAttribute("title", "SyntaxError: invalid syntax (riga 1, colonna 7)");
  await act(() => i18n.changeLanguage("en"));
});

describe("the interpreter selector in the top bar (F14)", () => {
  test("the selector is left of Run and shows the Stepscope environment", () => {
    render(<TopBar />);
    const select = screen.getByRole("combobox", { name: "Python interpreter" });
    expect(select).toHaveDisplayValue("Stepscope (Python 3.13)");
    expect(select.compareDocumentPosition(screen.getByRole("button", { name: /Run/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("the dialog makes the workspace inert, a typed path is run, and Esc afterwards changes nothing", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    const { container } = render(<App />);
    expect(container.querySelector("[inert]")).toBeNull();
    const select = screen.getByRole("combobox", { name: "Python interpreter" });
    fireEvent.click(screen.getByRole("button", { name: "Custom path..." }));
    expect(container.querySelector("[inert]")).not.toBeNull();
    expect(screen.getByRole("dialog", { name: "Custom Python interpreter" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Absolute path of the python executable" }), { target: { value: "/home/u/venv/bin/python" } });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(container.querySelector("[inert]")).toBeNull();
    expect(select).toHaveDisplayValue("/home/u/venv/bin/python");
    await act(async () => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ interpreter: "/home/u/venv/bin/python" });
    expect(b.log.some((l) => l.cmd === "get_app_interpreter")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Custom path..." }));
    fireEvent.keyDown(document.body, { key: "Escape", cancelable: true });
    expect(container.querySelector("[inert]")).toBeNull();
    expect(useApp.getState().interpreter).toBe("/home/u/venv/bin/python");
  });
});

describe("the console input field (F9, F36)", () => {
  test("Space and the arrows typed in the field do not drive the timeline; Enter answers; a failure shows in the banner", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    render(<App />);
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    const box = screen.getByRole("textbox", { name: "Name?" });
    expect(screen.getByText("Name?")).toBeVisible();
    const before = useApp.getState().cur;
    box.focus();
    await act(async () => {
      fireEvent.keyDown(box, { key: " " });
      fireEvent.keyDown(box, { key: "ArrowRight" });
      fireEvent.keyDown(box, { key: "End" });
    });
    expect(useApp.getState().cur).toBe(before);
    expect(useApp.getState().playing).toBe(false);
    const reply = holdReplies((cmd) => cmd === "send_input");
    fireEvent.change(box, { target: { value: "Ada" } });
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await act(async () => reply.release(true));
    expect(await screen.findByText("unknown run")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name?" })).toHaveValue("Ada");
  });
});

describe("the first input prompt takes the focus (C2, Q6)", () => {
  const sent = (b: Backend, cmd: string): Record<string, unknown>[] => b.log.filter((l) => l.cmd === cmd).map((l) => l.args);

  /** A run started with the Run button, which keeps the focus. */
  async function runWithButton(): Promise<{ b: Backend; user: ReturnType<typeof userEvent.setup> }> {
    const b = backendFor("recursion", undefined);
    const text = "name = input()\n";
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text, dirty: false, rev: 0, disk: text }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue(text);
    render(<App />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Run/ }));
    await vi.waitFor(() => expect(useApp.getState().run).not.toBeNull());
    return { b, user };
  }

  test("typing the answer and Enter, with no other click, answers the request and does not start the program again", async () => {
    const { b, user } = await runWithButton();
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    const box = await screen.findByRole("textbox", { name: "Name?" });
    expect(document.activeElement).toBe(box);
    await user.keyboard("Ada{Enter}");
    await vi.waitFor(() => expect(sent(b, "send_input")).toEqual([{ runId: 1, value: "Ada" }]));
    expect(vi.mocked(startRun)).toHaveBeenCalledTimes(1);
  });

  test("the focus in the editor stays there", async () => {
    const { b } = await runWithButton();
    const inner = document.createElement("textarea");
    inner.className = "inputarea";
    const host = document.createElement("div");
    host.className = "monaco-editor";
    host.append(inner);
    screen.getByTestId("editor").parentElement?.append(host);
    inner.focus();
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    await screen.findByRole("textbox", { name: "Name?" });
    expect(document.activeElement).toBe(inner);
  });

  test("the focus in the go-to field stays there", async () => {
    const { b } = await runWithButton();
    await act(async () => useApp.setState({ goToOpen: true }));
    const goTo = within(screen.getByRole("dialog")).getByRole("textbox");
    goTo.focus();
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    await screen.findByRole("textbox", { name: "Name?" });
    expect(document.activeElement).toBe(goTo);
  });
});

describe("the step-limit banner (F11)", () => {
  const sent = (b: Backend, cmd: string): Record<string, unknown>[] => b.log.filter((l) => l.cmd === cmd).map((l) => l.args);
  const banner = (): HTMLElement => screen.getByRole("region", { name: /Stopped at 1,000 steps/ });

  async function paused(): Promise<Backend> {
    const b = await startFixtureRun("recursion", { live: true });
    render(<App />);
    expect(screen.queryByRole("region", { name: /Stopped at/ })).toBeNull();
    act(() => b.emit({ t: "limit_reached", steps: 1000 }));
    return b;
  }

  test("it reads the step count and offers three buttons", async () => {
    await paused();
    expect(within(banner()).getAllByRole("button").map((x) => x.textContent)).toEqual([
      "Double the limit",
      "Continue without a limit",
      "Stop",
    ]);
  });

  test("Double the limit sends the doubled count", async () => {
    const b = await paused();
    await act(async () => fireEvent.click(within(banner()).getByRole("button", { name: "Double the limit" })));
    expect(sent(b, "continue_run")).toEqual([{ runId: 1, limit: 2000 }]);
    await vi.waitFor(() => expect(screen.queryByRole("region", { name: /Stopped at/ })).toBeNull());
  });

  test("Continue without a limit sends 0", async () => {
    const b = await paused();
    await act(async () => fireEvent.click(within(banner()).getByRole("button", { name: "Continue without a limit" })));
    expect(sent(b, "continue_run")).toEqual([{ runId: 1, limit: 0 }]);
  });

  test("Stop stops the run", async () => {
    const b = await paused();
    await act(async () => fireEvent.click(within(banner()).getByRole("button", { name: "Stop" })));
    expect(sent(b, "stop_run")).toEqual([{ runId: 1 }]);
  });

  test("the banner is gone after progress", async () => {
    const b = await paused();
    expect(banner()).toBeInTheDocument();
    act(() => b.emit({ t: "progress", steps: 1001 }));
    expect(screen.queryByRole("region", { name: /Stopped at/ })).toBeNull();
  });
});

describe("keyboard shortcuts drive the app (TDD 6.4)", () => {
  const cur = (): number | null => useApp.getState().cur;
  const key = (target: Element, init: KeyboardEventInit): void => {
    fireEvent.keyDown(target, init);
  };

  async function started(live = false): Promise<Backend> {
    const b = await startFixtureRun("recursion", { live });
    render(<App />);
    return b;
  }

  test("ArrowRight and ArrowLeft step forward and back", async () => {
    await started();
    await act(async () => key(document.body, { key: "ArrowRight" }));
    await vi.waitFor(() => expect(cur()).toBe(1));
    await act(async () => key(document.body, { key: "ArrowRight" }));
    await vi.waitFor(() => expect(cur()).toBe(2));
    await act(async () => key(document.body, { key: "ArrowLeft" }));
    await vi.waitFor(() => expect(cur()).toBe(1));
  });

  test("Home and End go to the first and the last step", async () => {
    await started();
    await act(async () => key(document.body, { key: "End" }));
    await vi.waitFor(() => expect(cur()).toBe(293));
    await act(async () => key(document.body, { key: "Home" }));
    await vi.waitFor(() => expect(cur()).toBe(0));
  });

  test("the arrow key does nothing while the focus is in the editor", async () => {
    await started();
    const input = screen.getByTestId("editor");
    input.focus();
    await act(async () => key(input, { key: "ArrowRight" }));
    await act(async () => undefined);
    expect(cur()).toBe(0);
  });

  test("Escape during the file preparation cancels the launch: cancel_start is sent and nothing starts", async () => {
    const b = await started(true);
    await act(async () => useApp.setState({ run: null }));
    let release!: (text: string) => void;
    vi.mocked(readSourceFile).mockImplementation(() => new Promise<string>((r) => (release = r)));
    vi.mocked(startRun).mockClear();
    const launch = run();
    await vi.waitFor(() => expect(useApp.getState().starting).not.toBeNull());
    await act(async () => key(document.body, { key: "Escape" }));
    expect(b.log.some((l) => l.cmd === "cancel_start")).toBe(true);
    expect(useApp.getState().starting).toBeNull();
    release("x");
    await launch;
    expect(startRun).not.toHaveBeenCalled();
  });

  test("Escape stops the run with the focus in the editor's EditContext element, arrows still edit", async () => {
    const b = await started(true);
    const edit = document.createElement("div");
    edit.className = "native-edit-context";
    edit.tabIndex = 0;
    screen.getByTestId("editor").parentElement?.append(edit);
    edit.focus();
    await act(async () => key(edit, { key: "ArrowRight" }));
    expect(cur()).toBe(0);
    await act(async () => key(edit, { key: "Escape" }));
    await vi.waitFor(() => expect(b.log.some((l) => l.cmd === "stop_run")).toBe(true));
    edit.remove();
  });

  test("shortcuts still work when the editor stops the propagation of the key (Monaco's Cmd+G and Escape bindings)", async () => {
    const b = await started(true);
    const edit = document.createElement("div");
    edit.className = "native-edit-context";
    edit.tabIndex = 0;
    edit.addEventListener("keydown", (e) => e.stopPropagation());
    screen.getByTestId("editor").parentElement?.append(edit);
    edit.focus();
    await act(async () => key(edit, { key: "g", metaKey: true }));
    expect(useApp.getState().goToOpen).toBe(true);
    // the dialog takes the focus and the first Escape; the second one reaches the shortcut again
    await act(async () => key(within(screen.getByRole("dialog")).getByRole("textbox"), { key: "Escape" }));
    expect(useApp.getState().goToOpen).toBe(false);
    edit.focus();
    await act(async () => key(edit, { key: "Escape" }));
    await vi.waitFor(() => expect(b.log.some((l) => l.cmd === "stop_run")).toBe(true));
    edit.remove();
  });

  test("a failed query of the current run shows the alert banner", async () => {
    await started();
    const h = holdReplies((c) => c === "find_step");
    await act(async () => key(document.body, { key: "ArrowRight", altKey: true }));
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await act(async () => h.release(true));
    expect(await screen.findByRole("alert")).toHaveTextContent("unknown run");
  });

  test("Alt+ArrowRight is step over, Shift+Alt+ArrowRight is step out", async () => {
    const b = await started();
    await act(async () => key(document.body, { key: "ArrowRight", altKey: true }));
    await vi.waitFor(() => expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "step_over", from: 0 }));
    await act(async () => key(document.body, { key: "ArrowRight", altKey: true, shiftKey: true }));
    await vi.waitFor(() => expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "step_out" }));
  });

  test("Ctrl+Enter starts a run", async () => {
    await started();
    vi.mocked(startRun).mockClear();
    await act(async () => key(document.body, { key: "Enter", ctrlKey: true }));
    await vi.waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
  });

  test("F8 moves to the next breakpoint, Shift+F8 to the previous one", async () => {
    await started();
    toggleBreakpoint("t1", 4);
    await act(async () => key(document.body, { key: "F8" }));
    await vi.waitFor(() => expect(cur()).toBeGreaterThan(0));
    const hit = cur();
    await act(async () => key(document.body, { key: "End" }));
    await vi.waitFor(() => expect(cur()).toBe(293));
    await act(async () => key(document.body, { key: "F8", shiftKey: true }));
    await vi.waitFor(() => expect(cur()).toBeLessThan(293));
    expect(cur()).toBeGreaterThanOrEqual(hit ?? 0);
  });

  test("F8 and Shift+F8 land on the exact hits, with the find_step query of the key", async () => {
    const b = await started();
    // recursion fixture: line 3 runs at step 18, line 4 at steps 6, 9, 12, 15
    toggleBreakpoint("t1", 3);
    toggleBreakpoint("t1", 4);
    const lastQuery = (): unknown => b.log.findLast((l) => l.cmd === "find_step")?.args.query;
    const bps = expect.arrayContaining([
      { file_id: 0, line: 3 },
      { file_id: 0, line: 4 },
    ]);
    const press = async (shiftKey: boolean, direction: "next" | "prev", from: number, to: number): Promise<void> => {
      await act(async () => key(document.body, { key: "F8", shiftKey }));
      await vi.waitFor(() => expect(cur()).toBe(to));
      expect(lastQuery()).toEqual({ kind: "breakpoint", direction, breakpoints: bps, from });
    };
    expect(cur()).toBe(0);
    await press(false, "next", 0, 6);
    await press(false, "next", 6, 9);
    await press(false, "next", 9, 12);
    await press(false, "next", 12, 15);
    await press(false, "next", 15, 18);
    await press(true, "prev", 18, 15);
    await press(true, "prev", 15, 12);
  });

  test("a jump that finds nothing says so in the timeline area, and the next navigation clears it (Q16)", async () => {
    await started();
    toggleBreakpoint("t1", 12); // runs once, at step 24: no hit after it, none before it
    await act(async () => key(document.body, { key: "End" }));
    await vi.waitFor(() => expect(cur()).toBe(293));
    await act(async () => key(document.body, { key: "F8", shiftKey: true }));
    await vi.waitFor(() => expect(cur()).toBe(24));
    expect(screen.queryByText("No next breakpoint hit")).toBeNull();
    await act(async () => key(document.body, { key: "F8" }));
    await vi.waitFor(() => expect(screen.getByText("No next breakpoint hit")).toBeInTheDocument());
    expect(cur()).toBe(24);
    await act(async () => key(document.body, { key: "F8", shiftKey: true }));
    await vi.waitFor(() => expect(screen.getByText("No earlier breakpoint hit")).toBeInTheDocument());
    expect(screen.queryByText("No next breakpoint hit")).toBeNull();
    expect(cur()).toBe(24);
    await act(async () => key(document.body, { key: "ArrowLeft" }));
    await vi.waitFor(() => expect(cur()).toBe(23));
    expect(screen.queryByText("No earlier breakpoint hit")).toBeNull();
  });

  test("step out with nowhere to go says so", async () => {
    await started();
    await act(async () => key(document.body, { key: "ArrowRight", altKey: true, shiftKey: true }));
    await vi.waitFor(() => expect(screen.getByText("No caller to step out to")).toBeInTheDocument());
    expect(cur()).toBe(0);
  });

  test("Ctrl+G opens the go-to dialog", async () => {
    await started();
    expect(useApp.getState().goToOpen).toBe(false);
    await act(async () => key(document.body, { key: "g", ctrlKey: true }));
    expect(useApp.getState().goToOpen).toBe(true);
    expect(await screen.findByText(/Go to step \(1 to 294\)/)).toBeInTheDocument();
  });

  test("Ctrl+S saves the active tab to its file", async () => {
    useApp.setState({ tabs: [{ id: "s", path: "/p/a.py", name: "a.py", text: "a = 2", dirty: true, rev: 1, disk: "a = 1" }], activeId: "s" }); // before render: no restore replaces it
    render(<App />);
    vi.mocked(readSourceFile).mockResolvedValue("a = 1");
    await act(async () => key(document.body, { key: "s", ctrlKey: true }));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/a.py", "a = 2"));
    await vi.waitFor(() => expect(useApp.getState().tabs[0]?.dirty).toBe(false));
  });

  test("Escape stops the run", async () => {
    const b = await started(true);
    await act(async () => key(document.body, { key: "Escape" }));
    await vi.waitFor(() => expect(b.log.some((l) => l.cmd === "stop_run")).toBe(true));
  });

  test("Space plays instead of clicking the button that has focus", async () => {
    const b = await started();
    vi.mocked(startRun).mockClear();
    const run = screen.getByRole("button", { name: /Run/ });
    run.focus();
    expect(document.activeElement).toBe(run);
    // fireEvent returns false when the default action was cancelled
    let kd = true;
    let ku = true;
    await act(async () => {
      kd = fireEvent.keyDown(run, { key: " " });
      ku = fireEvent.keyUp(run, { key: " " });
    });
    expect(kd).toBe(false);
    expect(ku).toBe(false);
    expect(useApp.getState().playing).toBe(true);
    expect(startRun).not.toHaveBeenCalled();
    expect(b.log.some((l) => l.cmd === "close_run")).toBe(false);
  });

  test("Space plays and pauses", async () => {
    await started();
    await act(async () => key(document.body, { key: " " }));
    expect(useApp.getState().playing).toBe(true);
    await act(async () => key(document.body, { key: " " }));
    expect(useApp.getState().playing).toBe(false);
  });
});

describe("closing a tab with unsaved edits", () => {
  const dirty: Tab = { id: "d", path: null, name: "draft.py", text: "x", dirty: true, rev: 0, disk: null };

  async function open(tab = dirty) {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }, tab], activeId: "d" });
    render(<App />);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Close tab" })[1] as HTMLElement));
  }

  test("Escape cancels the dialog and does not stop a running trace", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 10 });
    useApp.setState((s) => ({ tabs: [...s.tabs, { ...dirty, id: "d", name: "draft.py" }] }));
    render(<App />);
    expect(useApp.getState().run?.status).toBe("running");
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Close tab" })[1] as HTMLElement));
    const save = within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" });
    expect(document.activeElement).toBe(save);
    await act(async () => fireEvent.keyDown(save, { key: "Escape" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(useApp.getState().tabs.map((t) => t.id)).toContain("d");
    expect(b.log.some((l) => l.cmd === "stop_run")).toBe(false);
    expect(useApp.getState().run?.status).toBe("running");
    // without the dialog, Escape stops as before
    await act(async () => fireEvent.keyDown(document.body, { key: "Escape" }));
    await vi.waitFor(() => expect(b.log.some((l) => l.cmd === "stop_run")).toBe(true));
  });

  test("Cancel and Don't save do not stop the run either", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 10 });
    useApp.setState((s) => ({ tabs: [...s.tabs, { ...dirty, id: "d", name: "draft.py" }] }));
    render(<App />);
    const close = (): HTMLElement => screen.getAllByRole("button", { name: "Close tab" })[1] as HTMLElement;
    await act(async () => fireEvent.click(close()));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    await act(async () => fireEvent.click(close()));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(b.log.some((l) => l.cmd === "stop_run" || l.cmd === "close_run")).toBe(false);
    expect(useApp.getState().run?.status).toBe("running");
  });

  test("asks first, and Cancel keeps the tab", async () => {
    await open();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(useApp.getState().tabs).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(useApp.getState().tabs).toHaveLength(2);
  });

  test("Don't save closes the tab and drops the text", async () => {
    await open();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a"]);
  });

  const pressSave = async (): Promise<void> => {
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" })));
    await act(async () => undefined);
  };

  test("Save writes the file to its path and then closes the tab", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "print(1)" });
    await pressSave();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/draft.py", "print(1)");
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a"]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("an edit made while the write is pending keeps the tab and the dialog", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "A", rev: 1 });
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/draft.py", "A"));
    await act(async () => editTab("d", "B"));
    await act(async () => release());
    await act(async () => undefined);
    expect(useApp.getState().tabs.find((t) => t.id === "d")).toMatchObject({ text: "B", dirty: true });
    expect(screen.getByRole("alertdialog").textContent).toContain("unsaved changes");
  });

  test("Cancel while the Save write is pending keeps the tab when the write finishes", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "A", rev: 1 });
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/draft.py", "A"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    await act(async () => release());
    await act(async () => undefined);
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a", "d"]);
    expect(useApp.getState().tabs[1]).toMatchObject({ dirty: false, disk: "A" }); // the write itself was not undone
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Escape during a pending Save keeps the tab when the write finishes", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "A", rev: 1 });
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    const dialog = screen.getByRole("alertdialog");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/draft.py", "A"));
    await act(async () => fireEvent.keyDown(within(dialog).getByRole("button", { name: "Save" }), { key: "Escape" }));
    await act(async () => release());
    await act(async () => undefined);
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a", "d"]);
  });

  test("a file changed on disk keeps the tab and shows the conflict dialog instead", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "mine", disk: "old" });
    vi.mocked(readSourceFile).mockResolvedValue("theirs");
    await pressSave();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(useApp.getState().tabs.map((t) => t.id)).toContain("d");
    expect(useApp.getState().closing).toBeNull();
    expect(screen.getByRole("alertdialog").textContent).toContain("changed outside Stepscope");
  });

  test("Save on a new file asks for a path, and a cancelled dialog keeps the tab and its text", async () => {
    await open({ ...dirty, text: "unsaved work" });
    vi.mocked(save).mockResolvedValueOnce(null);
    await pressSave();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    const tab = useApp.getState().tabs.find((t) => t.id === "d");
    expect(tab).toMatchObject({ text: "unsaved work", dirty: true });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  test("Save on a new file writes to the chosen path and closes the tab", async () => {
    await open({ ...dirty, text: "z = 1" });
    vi.mocked(save).mockResolvedValueOnce("/p/new.py");
    await pressSave();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/new.py", "z = 1");
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a"]);
  });

  test("a failed write keeps the tab and shows the error", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "keep me" });
    vi.mocked(writeTextFileAtomic).mockRejectedValueOnce("disk full");
    await pressSave();
    expect(useApp.getState().tabs.find((t) => t.id === "d")).toMatchObject({ text: "keep me", dirty: true });
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join()).toContain("disk full");
  });
});

describe("modal dialogs own the keyboard (review frontend#10)", () => {
  test("Ctrl+Enter in Go to step does not start a run", async () => {
    await startFixtureRun("recursion");
    render(<App />);
    const before = vi.mocked(startRun).mock.calls.length;
    await act(async () => fireEvent.keyDown(document.body, { key: "g", ctrlKey: true }));
    const input = within(screen.getByRole("dialog")).getByRole("textbox");
    await act(async () => fireEvent.change(input, { target: { value: "2" } }));
    await act(async () => fireEvent.keyDown(input, { key: "Enter", ctrlKey: true }));
    expect(vi.mocked(startRun).mock.calls.length).toBe(before);
    expect(useApp.getState().run?.id).toBe(1);
  });

  test("Space on a dialog button is not taken for playback, on key down and key up", async () => {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }, { id: "d", path: null, name: "d.py", text: "x", dirty: true, rev: 1, disk: null }], activeId: "d" });
    render(<App />);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Close tab" })[1] as HTMLElement));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(fireEvent.keyDown(cancel, { key: " " })).toBe(true);
    expect(fireEvent.keyUp(cancel, { key: " " })).toBe(true);
    expect(useApp.getState().playing).toBe(false);
  });

  test("Tab stays inside the dialog: the last button wraps to the first, Shift+Tab back, and focus outside comes in", async () => {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }, { id: "d", path: null, name: "d.py", text: "x", dirty: true, rev: 1, disk: null }], activeId: "d" });
    render(<App />);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Close tab" })[1] as HTMLElement));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const save = within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" });
    expect(document.activeElement).toBe(save);
    expect(fireEvent.keyDown(save, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(cancel);
    expect(fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(save);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await act(async () => fireEvent.keyDown(document.body, { key: "Tab" }));
    expect(document.activeElement).toBe(cancel);
    // inside, Tab is left to the browser
    expect(fireEvent.keyDown(cancel, { key: "Tab" })).toBe(true);
  });

  test("a conflict of a tab that does not exist leaves the workspace usable (review frontend#5)", async () => {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }], activeId: "a", conflict: "gone" });
    const { container } = render(<App />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector("[inert]")).toBeNull();
  });

  test("the background is inert while a dialog is open and focus returns to where it was", async () => {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }], activeId: "a" });
    const { container } = render(<App />);
    const editor = screen.getByTestId("editor");
    editor.focus();
    await act(async () => fireEvent.keyDown(editor, { key: "g", ctrlKey: true }));
    expect(container.querySelector("[inert]")).not.toBeNull();
    const input = within(screen.getByRole("dialog")).getByRole("textbox");
    expect(document.activeElement).toBe(input);
    await act(async () => fireEvent.keyDown(input, { key: "Escape" }));
    expect(container.querySelector("[inert]")).toBeNull();
    expect(document.activeElement).toBe(editor);
  });
});

describe("Run during the restore of the last session (SV4)", () => {
  test("neither the button nor Ctrl+Enter starts a run while the folder is being listed; then the pinned file runs in project mode", async () => {
    backendFor("recursion");
    files.set("session", { session: { version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/exercise.py", tabs: ["/p/exercise.py", "/p/main.py"] } });
    vi.mocked(readSourceFile).mockImplementation(async (path: string) => (path === "/p/exercise.py" ? "e = 1" : "x = 1"));
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    let listed = (): void => undefined;
    let asked = 0;
    vi.mocked(command).mockImplementation(((cmd: string, args: unknown) =>
      cmd === "list_project_files"
        ? new Promise((resolve) => {
            asked++;
            listed = () => resolve({ files: ["main.py", "exercise.py"], truncated: false });
          })
        : impl(cmd, args)) as never);
    render(<App />);
    await vi.waitFor(() => expect(asked).toBe(1));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Run/ })));
    await act(async () => fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true }));
    await act(async () => new Promise((r) => setTimeout(r, 50))); // a launch would reach start_run in this time
    expect(startRun).not.toHaveBeenCalled();
    await act(async () => listed());
    await vi.waitFor(() => expect(useApp.getState().project).toEqual({ root: "/p", entry: "/p/main.py" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Run/ })));
    await vi.waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/main.py", root: "/p", single_file: false });
  });
});

describe("closing the window with unsaved tabs (review integration#2)", () => {
  const closeRequest = async (): Promise<{ preventDefault: ReturnType<typeof vi.fn> }> => {
    const handler = vi.mocked(getCurrentWindow().onCloseRequested).mock.calls.at(-1)?.[0] as unknown as (e: unknown) => Promise<void>;
    const event = { preventDefault: vi.fn() };
    await act(async () => handler(event));
    return event;
  };
  const dirtyTab = { id: "d", path: "/p/d.py", name: "d.py", text: "x", dirty: true, rev: 1, disk: "" };

  test("a window with no unsaved tab closes as usual", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, dirty: false }], activeId: "d" });
    render(<App />);
    expect((await closeRequest()).preventDefault).not.toHaveBeenCalled();
  });

  test("the window that closes writes its own session, whatever another window recorded since (the last window closed wins)", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, dirty: false }], activeId: "d" });
    render(<App />);
    const other = { version: 1, project: null, active: "/p/y.py", tabs: ["/p/y.py"] };
    files.set("session", { session: other }); // the other window recorded its tabs after this one did
    await closeRequest();
    expect(files.get("session")?.session).toEqual({ version: 1, project: null, active: "/p/d.py", tabs: ["/p/d.py"] });
  });

  // B loaded the settings, A saved others, B closes: B must not put its copy back (the store plugin's exit save did).
  test("a window that closes writes no setting, whatever it loaded before another window saved", async () => {
    await loadSettings();
    useApp.setState({ tabs: [{ ...dirtyTab, dirty: false }], activeId: "d" });
    render(<App />);
    files.set("settings", { theme: "dark", args: { "/p/a.py": "1 2" } });
    await closeRequest();
    expect(files.get("settings")).toEqual({ theme: "dark", args: { "/p/a.py": "1 2" } });
    expect(updates.filter((u) => u.name === "settings")).toEqual([]);
  });

  test("Don't save writes no setting either", async () => {
    await loadSettings();
    useApp.setState({ tabs: [dirtyTab], activeId: "d" });
    render(<App />);
    files.set("settings", { theme: "dark" });
    await closeRequest();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    expect(getCurrentWindow().destroy).toHaveBeenCalled();
    expect(updates.filter((u) => u.name === "settings")).toEqual([]);
    expect(files.get("settings")).toEqual({ theme: "dark" });
  });

  test("Don't save writes the session before the window is destroyed", async () => {
    useApp.setState({ tabs: [dirtyTab], activeId: "d" });
    render(<App />);
    await closeRequest();
    files.set("session", { session: { version: 1, project: null, active: "/p/y.py", tabs: ["/p/y.py"] } });
    vi.mocked(getCurrentWindow().destroy).mockImplementationOnce(async () => {
      expect(files.get("session")?.session).toMatchObject({ tabs: ["/p/d.py"] });
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    expect(getCurrentWindow().destroy).toHaveBeenCalled();
    expect(files.get("session")?.session).toMatchObject({ tabs: ["/p/d.py"] });
  });

  test("with an unsaved tab the close is held and the dialog lists it; Cancel keeps the window", async () => {
    useApp.setState({ tabs: [dirtyTab], activeId: "d" });
    render(<App />);
    expect((await closeRequest()).preventDefault).toHaveBeenCalled();
    expect(screen.getByRole("alertdialog").textContent).toContain("d.py");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
  });

  // The Quit menu item and Cmd+Q call Window::close in Rust (src-tauri/src/lib.rs, on_menu_event): the frontend sees
  // the same close request as for the window's own close button, so this is the whole routing path on this side.
  test("a close request from the Quit menu or Cmd+Q opens the Quit dialog; a failed save keeps the window and the drafts", async () => {
    useApp.setState({ tabs: [dirtyTab], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    vi.mocked(writeTextFileAtomic).mockRejectedValueOnce(new Error("disk full"));
    render(<App />);
    expect((await closeRequest()).preventDefault).toHaveBeenCalled();
    expect(useApp.getState().quitting).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(useApp.getState().tabs[0]?.dirty).toBe(true);
    expect(useApp.getState().error).toContain("disk full");
  });

  test("Save all meets a file changed on disk: the window stays, nothing is written, the conflict dialog opens", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, disk: "old" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("theirs");
    render(<App />);
    await closeRequest();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog").textContent).toContain("changed outside Stepscope");
    expect(useApp.getState().tabs[0]?.dirty).toBe(true);
    expect(useApp.getState().quitting).toBe(false);
  });

  test("Cancel while Save all is writing keeps the window open when the write finishes", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, text: "A" }, { ...dirtyTab, id: "e", path: "/p/e.py", name: "e.py" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    render(<App />);
    await closeRequest();
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "A"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    await act(async () => release());
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(writeTextFileAtomic).toHaveBeenCalledTimes(1); // the next tab is not written after Cancel
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Escape while Save all is writing keeps the window open when the write finishes", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, text: "A" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    render(<App />);
    await closeRequest();
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    const saveAll = screen.getByRole("button", { name: "Save all" });
    await act(async () => fireEvent.click(saveAll));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "A"));
    await act(async () => fireEvent.keyDown(saveAll, { key: "Escape" }));
    await act(async () => release());
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Cancel while the only tab is being written keeps the window open", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, text: "A" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    render(<App />);
    await closeRequest();
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "A"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    await act(async () => release());
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
  });

  test("an edit made while the last tab is being written keeps the window open", async () => {
    useApp.setState({ tabs: [{ ...dirtyTab, text: "A" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    render(<App />);
    await closeRequest();
    let release!: () => void;
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "A"));
    await act(async () => editTab("d", "B"));
    await act(async () => release());
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "B", dirty: true });
    expect(screen.getByRole("alertdialog").textContent).toContain("Unsaved changes");
  });

  test("Don't save closes the window", async () => {
    useApp.setState({ tabs: [dirtyTab], activeId: "d" });
    render(<App />);
    await closeRequest();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    expect(getCurrentWindow().destroy).toHaveBeenCalled();
  });

  test("Save all saves every unsaved tab and then closes; a failed save keeps the window open", async () => {
    useApp.setState({ tabs: [dirtyTab, { ...dirtyTab, id: "e", path: "/p/e.py", name: "e.py" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("");
    render(<App />);
    await closeRequest();
    vi.mocked(writeTextFileAtomic).mockRejectedValueOnce("disk full");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await act(async () => undefined);
    expect(getCurrentWindow().destroy).not.toHaveBeenCalled();
    expect(useApp.getState().tabs.some((t) => t.dirty)).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await vi.waitFor(() => expect(getCurrentWindow().destroy).toHaveBeenCalled());
    expect(useApp.getState().tabs.every((t) => !t.dirty)).toBe(true);
  });
});

describe("minor dialog fixes (review fA-1, fA-2, fA-3)", () => {
  const dirty = { id: "d", path: "/p/d.py", name: "d.py", text: "mine", dirty: true, rev: 1, disk: "old" };

  test("the conflict dialog of a dirty tab focuses Cancel, not Reload from disk", async () => {
    useApp.setState({ tabs: [dirty], activeId: "d", conflict: "d" });
    render(<App />);
    const dialog = await screen.findByRole("alertdialog");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  test("the conflict dialog of a clean tab keeps Reload from disk as the default", async () => {
    useApp.setState({ tabs: [{ ...dirty, dirty: false }], activeId: "d", conflict: "d" });
    render(<App />);
    const dialog = await screen.findByRole("alertdialog");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Reload from disk" }));
  });

  test("a window destroy that fails is reported, not left as an unhandled rejection", async () => {
    useApp.setState({ tabs: [dirty], activeId: "d", quitting: true });
    vi.mocked(getCurrentWindow().destroy).mockRejectedValueOnce(new Error("window is gone"));
    render(<App />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Don't save" })));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("window is gone"));
  });

  test("with two dialogs open one Escape closes only the topmost", async () => {
    useApp.setState({ tabs: [dirty], activeId: "d", goToOpen: true });
    render(<App />);
    await act(async () => useApp.setState({ quitting: true }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await act(async () => fireEvent.keyDown(document.body, { key: "Escape" }));
    expect(useApp.getState()).toMatchObject({ quitting: false, goToOpen: true });
    await act(async () => fireEvent.keyDown(document.body, { key: "Escape" }));
    expect(useApp.getState().goToOpen).toBe(false);
  });
});

describe("modal stack, second round", () => {
  const dirty = { id: "d", path: "/p/d.py", name: "d.py", text: "mine", dirty: true, rev: 1, disk: "mine" };
  const both = async (): Promise<HTMLElement> => {
    useApp.setState({ tabs: [dirty], activeId: "d", goToOpen: true });
    render(<App />);
    await act(async () => useApp.setState({ quitting: true }));
    return screen.getByRole("alertdialog");
  };

  test("Save all with a window that cannot be destroyed reports the error", async () => {
    useApp.setState({ tabs: [dirty], activeId: "d", quitting: true });
    vi.mocked(readSourceFile).mockResolvedValue("mine");
    vi.mocked(getCurrentWindow().destroy).mockRejectedValueOnce(new Error("window is gone"));
    render(<App />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all" })));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("window is gone"));
  });

  test("Tab and Shift+Tab are handled by the topmost dialog only", async () => {
    const top = await both();
    const buttons = within(top).getAllByRole("button");
    const first = buttons[0] as HTMLElement;
    const middle = buttons[1] as HTMLElement;
    const last = buttons.at(-1) as HTMLElement;
    middle.focus();
    expect(fireEvent.keyDown(middle, { key: "Tab", cancelable: true })).toBe(true);
    expect(fireEvent.keyDown(middle, { key: "Tab", shiftKey: true, cancelable: true })).toBe(true);
    last.focus();
    expect(fireEvent.keyDown(last, { key: "Tab", cancelable: true })).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(fireEvent.keyDown(first, { key: "Tab", shiftKey: true, cancelable: true })).toBe(false);
    expect(document.activeElement).toBe(last);
    expect(top.contains(document.activeElement)).toBe(true);
  });

  test("a key that another handler already prevented closes no dialog", async () => {
    await both();
    const stop = (e: Event): void => e.preventDefault();
    window.addEventListener("keydown", stop, true);
    await act(async () => fireEvent.keyDown(document.body, { key: "Escape", cancelable: true }));
    window.removeEventListener("keydown", stop, true);
    expect(useApp.getState()).toMatchObject({ quitting: true, goToOpen: true });
  });
});

describe("recent files (review frontend#18)", () => {
  test("a recent entry that cannot be read reopens the picker at its location and opens the chosen file", async () => {
    useApp.setState({ recent: ["/mnt/usb/a.py"], tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null }], activeId: "a" });
    vi.mocked(readSourceFile).mockRejectedValueOnce("forbidden path").mockResolvedValueOnce("a = 1");
    vi.mocked(pick).mockResolvedValueOnce("/mnt/usb/a.py");
    render(<TopBar />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Recent files" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "/mnt/usb/a.py" })));
    await vi.waitFor(() => expect(useApp.getState().tabs.some((t) => t.path === "/mnt/usb/a.py")).toBe(true));
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "/mnt/usb/a.py" }));
  });
});

describe("changed on disk (review frontend#0)", () => {
  async function conflict(): Promise<HTMLElement> {
    useApp.setState({ tabs: [{ id: "d", path: "/p/d.py", name: "d.py", text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("theirs");
    render(<App />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    const dialog = await screen.findByRole("alertdialog");
    for (const name of ["Reload from disk", "Overwrite", "Save as...", "Cancel"]) expect(within(dialog).getByRole("button", { name })).toBeInTheDocument();
    return dialog;
  }
  const press = async (name: string): Promise<void> => {
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name })));
    await act(async () => undefined);
  };
  const tab = () => useApp.getState().tabs[0];

  test("the Run button on a dirty tab whose file changed opens the dialog and writes nothing", async () => {
    useApp.setState({ tabs: [{ id: "d", path: "/p/d.py", name: "d.py", text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "d" });
    vi.mocked(readSourceFile).mockResolvedValue("theirs");
    render(<App />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Run/ })));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("changed outside Stepscope");
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
  });

  test("Run on a dirty tab whose file cannot be read opens the dialog, and Overwrite writes the buffer", async () => {
    useApp.setState({ tabs: [{ id: "d", path: "/p/d.py", name: "d.py", text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "d" });
    vi.mocked(readSourceFile).mockRejectedValue("failed to open file at path: /p/d.py with error: Permission denied (os error 13)");
    render(<App />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Run/ })));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: "Save as..." })).toBeInTheDocument();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    await press("Overwrite");
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "mine");
  });

  test("Overwrite writes the buffer over the file", async () => {
    await conflict();
    await press("Overwrite");
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/d.py", "mine");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(tab()).toMatchObject({ dirty: false, disk: "mine" });
  });

  test("Reload from disk takes the disk text and writes nothing", async () => {
    await conflict();
    await press("Reload from disk");
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ text: "theirs", disk: "theirs", dirty: false });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Save as writes the buffer to the chosen path, which becomes the tab's path", async () => {
    await conflict();
    vi.mocked(save).mockResolvedValueOnce("/p/other.py");
    await press("Save as...");
    expect(writeTextFileAtomic).toHaveBeenCalledTimes(1);
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/other.py", "mine");
    expect(tab()).toMatchObject({ path: "/p/other.py", name: "other.py", dirty: false });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Cancel while Reload from disk is reading: new edits are not replaced nor marked clean", async () => {
    await conflict();
    let release!: (text: string) => void;
    vi.mocked(readSourceFile).mockReturnValueOnce(new Promise<string>((r) => (release = r)));
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reload from disk" })));
    await press("Cancel");
    await act(async () => editTab("d", "new work"));
    await act(async () => release("theirs"));
    await act(async () => undefined);
    expect(tab()).toMatchObject({ text: "new work", dirty: true, disk: "old" });
  });

  test("an edit while Reload from disk is reading (dialog still open) is not replaced either", async () => {
    await conflict();
    let release!: (text: string) => void;
    vi.mocked(readSourceFile).mockReturnValueOnce(new Promise<string>((r) => (release = r)));
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reload from disk" })));
    await act(async () => editTab("d", "new work"));
    await act(async () => release("theirs"));
    await act(async () => undefined);
    expect(tab()).toMatchObject({ text: "new work", dirty: true });
  });

  test("Cancel writes nothing and keeps the unsaved tab", async () => {
    await conflict();
    await press("Cancel");
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ text: "mine", dirty: true, path: "/p/d.py" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("bottom tab strip (N0)", () => {
  const strip = (): HTMLElement => screen.getByRole("tablist", { name: "Bottom panels" });
  const tab = (name: string): HTMLElement => within(strip()).getByRole("tab", { name });

  test("four tabs exist, Console selected, each controlling its panel", () => {
    render(<App />);
    expect(within(strip()).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Console", "Call tree", "Problems", "Packages"]);
    expect(tab("Console")).toHaveAttribute("aria-selected", "true");
    expect(tab("Call tree")).toHaveAttribute("aria-selected", "false");
    for (const t of within(strip()).getAllByRole("tab")) {
      const id = t.getAttribute("aria-controls");
      expect(id).toBeTruthy();
      expect(document.getElementById(id ?? "")).toHaveAttribute("role", "tabpanel");
    }
  });

  test("Call tree shows its panel and hides the console, which stays mounted with its scroll position", () => {
    render(<App />);
    // NOTE: jsdom has no layout, so the scrollTop checks pass even if the node were unmounted and rebuilt. The node
    // identity checks are the real guard; the real scroll behaviour across a tab switch is exercised in scripts/browser-check.mjs.
    const consoleNode = screen.getByTestId("console");
    consoleNode.scrollTop = 40;
    fireEvent.click(tab("Call tree"));
    expect(tab("Call tree")).toHaveAttribute("aria-selected", "true");
    expect(document.getElementById(tab("Call tree").getAttribute("aria-controls") ?? "")).toBeVisible();
    expect(screen.getByTestId("console")).toBe(consoleNode);
    expect(consoleNode).not.toBeVisible();
    fireEvent.click(tab("Console"));
    expect(consoleNode).toBeVisible();
    expect(screen.getByTestId("console")).toBe(consoleNode);
    expect(consoleNode.scrollTop).toBe(40);
  });

  test("the Problems tab shows the Problems panel", () => {
    render(<App />);
    fireEvent.click(tab("Problems"));
    const panel = document.getElementById(tab("Problems").getAttribute("aria-controls") ?? "");
    expect(panel).toBeVisible();
    expect(within(panel as HTMLElement).getByTestId("problems")).toBeVisible();
  });

  test("ArrowRight on a focused tab moves the selection, ArrowLeft wraps back", () => {
    render(<App />);
    tab("Console").focus();
    fireEvent.keyDown(tab("Console"), { key: "ArrowRight" });
    expect(tab("Call tree")).toHaveAttribute("aria-selected", "true");
    expect(tab("Call tree")).toHaveFocus();
    expect(useApp.getState().bottomTab).toBe("callTree");
    fireEvent.keyDown(tab("Call tree"), { key: "ArrowLeft" });
    fireEvent.keyDown(tab("Console"), { key: "ArrowLeft" });
    expect(tab("Packages")).toHaveAttribute("aria-selected", "true");
    expect(tab("Packages")).toHaveFocus();
    // the arrows walk over all four tabs
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      fireEvent.keyDown(document.activeElement as Element, { key: "ArrowRight" });
      seen.push(useApp.getState().bottomTab);
    }
    expect(seen).toEqual(["console", "callTree", "problems", "packages"]);
    fireEvent.keyDown(tab("Packages"), { key: "Home" });
    expect(useApp.getState().bottomTab).toBe("console");
    fireEvent.keyDown(tab("Console"), { key: "End" });
    expect(useApp.getState().bottomTab).toBe("packages");
  });

  test("the Packages tab shows the Packages panel and asks pip_list once", async () => {
    const b = backendFor("recursion");
    render(<App />);
    expect(b.log.filter((l) => l.cmd === "pip_list")).toHaveLength(0);
    fireEvent.click(tab("Packages"));
    const panel = document.getElementById(tab("Packages").getAttribute("aria-controls") ?? "");
    expect(panel).toBeVisible();
    expect(await within(panel as HTMLElement).findByText("26.0")).toBeVisible();
    expect(b.log.filter((l) => l.cmd === "pip_list")).toHaveLength(1);
  });

  test("the arrows, Home and End on a focused tab do not move the timeline", async () => {
    await startFixtureRun("recursion");
    render(<App />);
    await act(async () => fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(1));
    tab("Console").focus();
    for (const key of ["ArrowRight", "ArrowLeft", "End", "Home"]) {
      await act(async () => fireEvent.keyDown(document.activeElement as Element, { key }));
      await act(async () => undefined);
    }
    expect(useApp.getState().cur).toBe(1);
    expect(useApp.getState().bottomTab).toBe("console"); // right, left, End to Packages, Home back to Console
  });

  test("the arrows on the focused call tree move its rows, not the timeline", async () => {
    await startFixtureRun("recursion");
    render(<App />);
    fireEvent.click(tab("Call tree"));
    const tree = await screen.findByRole("tree");
    tree.focus();
    const before = useApp.getState().cur;
    for (const key of ["ArrowRight", "End"]) {
      await act(async () => fireEvent.keyDown(tree, { key }));
      await act(async () => undefined);
      expect(useApp.getState().cur).toBe(before);
    }
  });

  test("the arrows on a focused expander of the call tree do not move the timeline either", async () => {
    // jsdom has no layout: a 240px viewport gives the tree its rows.
    const saved = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
    Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 240 });
    try {
      await startFixtureRun("recursion");
      render(<App />);
      fireEvent.click(tab("Call tree"));
      const expander = await screen.findByRole("button", { name: "Expand" });
      expander.focus(); // a click on the chevron leaves the focus on it, not on the tree
      const before = useApp.getState().cur;
      for (const key of ["ArrowRight", "End"]) {
        await act(async () => fireEvent.keyDown(document.activeElement as Element, { key }));
        await act(async () => undefined);
        expect(useApp.getState().cur).toBe(before);
      }
    } finally {
      if (saved) Object.defineProperty(Element.prototype, "clientHeight", saved);
    }
  });

  test("Alt+ArrowRight on a focused tab steps over and leaves the selected tab alone", async () => {
    await startFixtureRun("recursion");
    render(<App />);
    await act(async () => fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(1));
    tab("Console").focus();
    await act(async () => fireEvent.keyDown(tab("Console"), { key: "ArrowRight", altKey: true }));
    await vi.waitFor(() => expect(useApp.getState().cur).toBeGreaterThan(1));
    expect(useApp.getState().bottomTab).toBe("console");
    for (const mod of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      await act(async () => fireEvent.keyDown(tab("Console"), { key: "ArrowRight", ...mod }));
      expect(useApp.getState().bottomTab).toBe("console");
    }
  });

  test("an input_request selects Console again", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    render(<App />);
    fireEvent.click(tab("Problems"));
    expect(tab("Console")).toHaveAttribute("aria-selected", "false");
    await act(async () => b.emit({ t: "input_request", prompt: "Name? " }));
    expect(tab("Console")).toHaveAttribute("aria-selected", "true");
  });
});

describe("file tree sidebar (M2)", () => {
  const LISTING = { files: ["main.py", "pkg/mod.py"], truncated: false };
  const sidebar = (): HTMLElement => screen.getByRole("complementary", { name: "Project files" });
  const files = (listing: unknown = LISTING): void => {
    backendFor("recursion");
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "list_project_files" ? Promise.resolve(listing) : impl(cmd, args)) as never);
    vi.mocked(readSourceFile).mockResolvedValue("x = 1\n");
  };
  const open = (): void => useApp.setState({ project: { root: "/proj", entry: null } });

  test("with no project there is no sidebar and nothing is listed", async () => {
    files();
    render(<App />);
    await act(async () => undefined);
    expect(screen.queryByRole("complementary", { name: "Project files" })).toBeNull();
    expect(vi.mocked(command).mock.calls.some(([cmd]) => cmd === "list_project_files")).toBe(false);
  });

  test("a project lists its files as a tree that collapses; the .venv files the backend skips are not there", async () => {
    files();
    open();
    render(<App />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    expect(vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "list_project_files")).toEqual([["list_project_files", { root: "/proj" }]]);
    expect(within(sidebar()).getByRole("button", { name: "mod.py" })).toBeInTheDocument();
    expect(within(sidebar()).queryByText(/\.venv|x\.py/)).toBeNull();
    const dir = within(sidebar()).getByRole("button", { name: "pkg" });
    expect(dir).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(dir);
    expect(dir).toHaveAttribute("aria-expanded", "false");
    expect(within(sidebar()).queryByRole("button", { name: "mod.py" })).toBeNull();
    fireEvent.click(dir);
    expect(within(sidebar()).getByRole("button", { name: "mod.py" })).toBeInTheDocument();
  });

  test("opening the same folder again lists it again, and a folder collapsed before is expanded in another project (F3)", async () => {
    files();
    let listing = LISTING;
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "list_project_files" ? Promise.resolve(listing) : impl(cmd, args)) as never);
    const listed = (): unknown[] => vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "list_project_files");
    vi.mocked(pick).mockResolvedValue("/p");
    render(<App />);
    await act(async () => openFolder());
    await within(sidebar()).findByRole("button", { name: "main.py" });
    expect(listed()).toHaveLength(1);
    listing = { files: [...LISTING.files, "new.py"], truncated: false };
    await act(async () => openFolder());
    await within(sidebar()).findByRole("button", { name: "new.py" });
    expect(listed()).toHaveLength(2);
    fireEvent.click(within(sidebar()).getByRole("button", { name: "pkg" }));
    expect(within(sidebar()).getByRole("button", { name: "pkg" })).toHaveAttribute("aria-expanded", "false");
    vi.mocked(pick).mockResolvedValue("/q");
    await act(async () => openFolder());
    await within(sidebar()).findByRole("button", { name: "new.py" });
    expect(within(sidebar()).getByRole("button", { name: "pkg" })).toHaveAttribute("aria-expanded", "true");
    expect(listed()).toHaveLength(3);
  });

  test("a click opens the file as a tab, and a second click activates the tab instead of opening another", async () => {
    files();
    open();
    render(<App />);
    await act(async () => fireEvent.click(await within(sidebar()).findByRole("button", { name: "mod.py" })));
    await vi.waitFor(() => expect(useApp.getState().tabs.map((t) => t.path)).toContain("/proj/pkg/mod.py"));
    const mod = useApp.getState().tabs.find((t) => t.path === "/proj/pkg/mod.py");
    expect(useApp.getState().activeId).toBe(mod?.id);
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "main.py" })));
    await vi.waitFor(() => expect(useApp.getState().tabs.map((t) => t.path)).toContain("/proj/main.py"));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "mod.py" })));
    expect(useApp.getState().activeId).toBe(mod?.id);
    expect(useApp.getState().tabs.filter((t) => t.path === "/proj/pkg/mod.py")).toHaveLength(1);
  });

  test("Set as entry pins the file with a marker, and Run uses it while another tab is active", async () => {
    files();
    open();
    render(<App />);
    await act(async () => fireEvent.click(await within(sidebar()).findByRole("button", { name: "main.py" })));
    await vi.waitFor(() => expect(useApp.getState().tabs.map((t) => t.path)).toContain("/proj/main.py"));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "Set as entry: pkg/mod.py" })));
    await vi.waitFor(() => expect(useApp.getState().project?.entry).toBe("/proj/pkg/mod.py"));
    const marker = within(sidebar()).getByRole("img", { name: "Entry file" });
    expect(marker.closest("li")).toHaveTextContent("mod.py");
    expect(within(sidebar()).queryByRole("button", { name: "Set as entry: pkg/mod.py" })).toBeNull();
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "main.py" })));
    expect(useApp.getState().tabs.find((t) => t.id === useApp.getState().activeId)?.path).toBe("/proj/main.py");
    await act(async () => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/proj/pkg/mod.py", root: "/proj", single_file: false });
  });

  test("Clear entry unpins the file, and Run runs the active tab again (CA2)", async () => {
    files();
    open();
    render(<App />);
    await act(async () => fireEvent.click(await within(sidebar()).findByRole("button", { name: "main.py" })));
    await vi.waitFor(() => expect(useApp.getState().tabs.map((t) => t.path)).toContain("/proj/main.py"));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "Set as entry: pkg/mod.py" })));
    await vi.waitFor(() => expect(useApp.getState().project?.entry).toBe("/proj/pkg/mod.py"));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "main.py" })));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "Clear entry" })));
    expect(useApp.getState().project).toEqual({ root: "/proj", entry: null });
    expect(within(sidebar()).queryByRole("img", { name: "Entry file" })).toBeNull();
    expect(within(sidebar()).getByRole("button", { name: "Set as entry: pkg/mod.py" })).toBeInTheDocument();
    await act(async () => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/proj/main.py", root: "/proj" });
  });

  test("Run opens the pinned file again when its tab was closed, and runs it", async () => {
    files();
    open();
    render(<App />);
    await act(async () => fireEvent.click(await within(sidebar()).findByRole("button", { name: "main.py" })));
    await act(async () => fireEvent.click(within(sidebar()).getByRole("button", { name: "Set as entry: pkg/mod.py" })));
    await vi.waitFor(() => expect(useApp.getState().project?.entry).toBe("/proj/pkg/mod.py"));
    const mod = useApp.getState().tabs.find((t) => t.path === "/proj/pkg/mod.py");
    act(() => closeTab(mod?.id ?? ""));
    expect(useApp.getState().tabs.some((t) => t.path === "/proj/pkg/mod.py")).toBe(false);
    await act(async () => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/proj/pkg/mod.py", root: "/proj", single_file: false });
    expect(useApp.getState().tabs.some((t) => t.path === "/proj/pkg/mod.py")).toBe(true);
  });

  test("Run with a pinned file that cannot be read reports it and runs nothing", async () => {
    files();
    useApp.setState({ project: { root: "/proj", entry: "/proj/gone.py" } });
    vi.mocked(readSourceFile).mockRejectedValue("Permission denied (os error 13)"); // a missing file unpins instead (F2, controller.test.tsx)
    render(<App />);
    await vi.waitFor(() => expect(useApp.getState().tabs).toHaveLength(1)); // Run is refused until the restore has published the sample tab (SV4)
    await act(async () => run());
    expect(startRun).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    expect(useApp.getState().project?.entry).toBe("/proj/gone.py");
  });

  test("a truncated list shows a notice, a complete one does not", async () => {
    files({ ...LISTING, truncated: true });
    open();
    render(<App />);
    expect(await within(sidebar()).findByRole("status")).toHaveTextContent("Only the first 2 files are shown.");
  });

  test("a complete list shows no notice", async () => {
    files();
    open();
    render(<App />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    expect(within(sidebar()).queryByRole("status")).toBeNull();
  });

  test("a failed listing goes to the error banner", async () => {
    files();
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "list_project_files" ? Promise.reject("not a folder") : impl(cmd, args)) as never);
    open();
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not a folder");
  });
});

test("the error banner text takes keyboard focus, so a long reason can be scrolled", () => {
  useApp.setState({ error: "a long reason" });
  render(<App />);
  const text = screen.getByText("a long reason");
  expect(text).toHaveAttribute("tabindex", "0");
  text.focus();
  expect(text).toHaveFocus();
});

test("the update dialog makes the workspace inert and is not inside it", async () => {
  useUpdate.setState({ info: { version: "1.0.1", notes: "", date: "2026-12-01T10:00:00Z", installable: true }, asked: true });
  const { container } = render(<App />);
  expect(container.querySelector("[inert]")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Update available" }));
  const dialog = screen.getByRole("dialog", { name: "Version 1.0.1 is available" });
  expect(container.querySelector("[inert]")).not.toBeNull();
  expect(dialog.closest("[inert]")).toBeNull();
  await userEvent.click(within(dialog).getByRole("button", { name: "Later" }));
  expect(container.querySelector("[inert]")).toBeNull();
  useUpdate.setState(useUpdate.getInitialState(), true);
});

describe("two modules that import each other (PRD criterion 4, M6)", () => {
  // The trace is the real tracer's run of a.py and b.py (fixtures/traces/mutual_imports.json, scripts/gen_fixtures.py); the Rust
  // side of the same program is `two_modules_that_import_each_other_run_as_a_project` in src-tauri/tests/runner.rs.
  // Steps: 1 is a.py line 1, 2 is b.py line 1 (a.py's `import b` runs b.py), 11 is back in a.py line 4.
  const current = (): number[] => fake.decorations.filter((d) => d.options.className === "line-current").map((d) => d.range.startLineNumber);
  const activeTabInfo = () => useApp.getState().tabs.find((t) => t.id === useApp.getState().activeId);

  beforeEach(() => fake.reset());

  test("stepping from a.py into b.py shows b.py read-only with the arrow on its line, and back", async () => {
    const b = await startFixtureRun("mutual_imports");
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "list_project_files" ? Promise.resolve({ files: ["a.py", "b.py"], truncated: false }) : impl(cmd, args)) as never);
    // Only a.py is open, in a project: b.py has no tab of its own.
    const [a] = useApp.getState().tabs;
    useApp.setState({ tabs: a ? [a] : [], activeId: "t1", project: { root: "/project", entry: null } });
    render(<App />);
    await vi.waitFor(() => expect(fake.mounts).toBeGreaterThan(0));
    await act(() => goTo(1));
    await vi.waitFor(() => expect(current()).toEqual([1]));
    expect(fake.path).toBe("t1");
    expect(b.trace.fx.files.map((f) => f.path)).toEqual(["/project/a.py", "/project/b.py"]);

    // One step forward goes into b.py.
    await act(async () => fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(2));
    const view = activeTabInfo();
    expect(view?.trace).toEqual({ file_id: 1 });
    expect(view?.text).toBe(b.trace.fx.files[1]?.source);
    await vi.waitFor(() => expect(fake.path).toBe(view?.id));
    expect(fake.options.readOnly).toBe(true);
    await vi.waitFor(() => expect(current()).toEqual([1]));
    expect(screen.getByRole("tab", { name: /b\.py \(trace\)/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /^a\.py/ })).toHaveAttribute("aria-selected", "false");

    // Inside b.py's pong, then the call returns into a.py: the editor goes back to a.py's tab, with the arrow on its line.
    await act(() => goTo(14));
    await vi.waitFor(() => expect(current()).toEqual([4]));
    expect(fake.path).toBe(view?.id);
    await act(() => goTo(11));
    await vi.waitFor(() => expect(fake.path).toBe("t1"));
    await vi.waitFor(() => expect(current()).toEqual([4]));
    expect(fake.options.readOnly).toBe(true); // the run still locks the editor
  });
});

describe("the badge while Run waits for the environment (CA1)", () => {
  const main: Tab = { id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" };

  /** Holds the answer of start_run until `release` is called. */
  function holdStart(): { release: () => void } {
    backendFor("recursion");
    const impl = vi.mocked(startRun).getMockImplementation() as typeof startRun;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(startRun).mockImplementation(async (cfg, onEvent) => {
      await gate;
      return impl(cfg, onEvent);
    });
    return { release };
  }

  test.each([
    ["en", "Preparing environment"],
    ["it", "Preparazione dell'ambiente"],
  ] as const)("start_run held: the badge reads the %s text, and it is gone once start_run answers", async (lang, text) => {
    const { setLanguage } = await import("./i18n");
    const held = holdStart();
    vi.mocked(readSourceFile).mockResolvedValue("x");
    useApp.setState({ tabs: [main], activeId: "t1" });
    render(<TopBar />);
    act(() => setLanguage(lang));
    try {
      expect(screen.queryByText(text)).toBeNull();
      void run();
      expect(await screen.findByText(text)).toBeInTheDocument();
      await act(async () => held.release());
      await vi.waitFor(() => expect(useApp.getState().run).not.toBeNull());
      expect(screen.queryByText(text)).toBeNull();
    } finally {
      act(() => setLanguage("en"));
    }
  });
});

describe("the Run tooltip names the file that will run (CA4a, Q12)", () => {
  const tab = (id: string, name: string): Tab => ({ id, path: `/p/${name}`, name, text: "x", dirty: false, rev: 0, disk: "x" });
  const title = (): string => screen.getByRole("button", { name: /Run/ }).getAttribute("title") ?? "";

  test("the active tab, then the pinned entry, which wins and needs no open tab", () => {
    useApp.setState({ tabs: [tab("t1", "a.py"), tab("t2", "b.py")], activeId: "t1" });
    render(<TopBar />);
    expect(title()).toBe("Run a.py (Ctrl+Enter)");
    act(() => useApp.setState({ activeId: "t2" }));
    expect(title()).toContain("b.py");
    act(() => useApp.setState({ project: { root: "/p", entry: "/p/main.py" } }));
    expect(title()).toBe("Run main.py (Ctrl+Enter)");
  });
});
