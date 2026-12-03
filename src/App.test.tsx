import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "./i18n";
import App from "./App";
import { TopBar } from "./components/TopBar";
import { stopPlay, toggleBreakpoint } from "./controller";
import { useApp, type Tab } from "./store";
import { holdReplies, resetApp, startFixtureRun, type Backend } from "./test-support";
import { startRun } from "./trace/client";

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

describe("keyboard shortcuts drive the app (TDD 6.4)", () => {
  const cur = (): number | null => useApp.getState().cur;
  const key = (target: Element, init: KeyboardEventInit): void => {
    fireEvent.keyDown(target, init);
  };

  async function started(): Promise<Backend> {
    const b = await startFixtureRun("recursion");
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

  test("Escape stops the run with the focus in the editor's EditContext element, arrows still edit", async () => {
    const b = await started();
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
    const b = await started();
    const edit = document.createElement("div");
    edit.className = "native-edit-context";
    edit.tabIndex = 0;
    edit.addEventListener("keydown", (e) => e.stopPropagation());
    screen.getByTestId("editor").parentElement?.append(edit);
    edit.focus();
    await act(async () => key(edit, { key: "g", metaKey: true }));
    expect(useApp.getState().goToOpen).toBe(true);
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

  test("Ctrl+G opens the go-to dialog", async () => {
    await started();
    expect(useApp.getState().goToOpen).toBe(false);
    await act(async () => key(document.body, { key: "g", ctrlKey: true }));
    expect(useApp.getState().goToOpen).toBe(true);
    expect(await screen.findByText(/Go to step \(1 to 294\)/)).toBeInTheDocument();
  });

  test("Escape stops the run", async () => {
    const b = await started();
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
  const dirty: Tab = { id: "d", path: null, name: "draft.py", text: "x", dirty: true };

  async function open(tab = dirty) {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "", dirty: false }, tab], activeId: "d" });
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
    expect(writeTextFile).toHaveBeenCalledWith("/p/draft.py", "print(1)");
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a"]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("Save on a new file asks for a path, and a cancelled dialog keeps the tab and its text", async () => {
    await open({ ...dirty, text: "unsaved work" });
    vi.mocked(save).mockResolvedValueOnce(null);
    await pressSave();
    expect(writeTextFile).not.toHaveBeenCalled();
    const tab = useApp.getState().tabs.find((t) => t.id === "d");
    expect(tab).toMatchObject({ text: "unsaved work", dirty: true });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  test("Save on a new file writes to the chosen path and closes the tab", async () => {
    await open({ ...dirty, text: "z = 1" });
    vi.mocked(save).mockResolvedValueOnce("/p/new.py");
    await pressSave();
    expect(writeTextFile).toHaveBeenCalledWith("/p/new.py", "z = 1");
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["a"]);
  });

  test("a failed write keeps the tab and shows the error", async () => {
    await open({ ...dirty, path: "/p/draft.py", text: "keep me" });
    vi.mocked(writeTextFile).mockRejectedValueOnce("disk full");
    await pressSave();
    expect(useApp.getState().tabs.find((t) => t.id === "d")).toMatchObject({ text: "keep me", dirty: true });
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join()).toContain("disk full");
  });
});
