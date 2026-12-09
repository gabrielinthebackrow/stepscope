import { act, fireEvent, render, screen } from "@testing-library/react";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "../i18n";
import { run } from "@/controller";
import { loadSettings } from "@/settings/settings";
import { useApp } from "@/store";
import { beforeNextUpdate, files, updates } from "@/test-kv";
import { backendFor, resetApp, type Backend } from "@/test-support";
import { useInterpreters } from "@/interpreters";
import { command, startRun } from "@/trace/client";
import type { Interpreter } from "@/trace/types";
import { InterpreterDialog } from "./InterpreterDialog";
import { InterpreterSelect } from "./InterpreterSelect";

beforeEach(() => {
  resetApp();
  useInterpreters.setState(useInterpreters.getInitialState(), true);
});

const PATH = "/home/u/venv/bin/python";
const select = (): HTMLSelectElement => screen.getByRole("combobox", { name: "Python interpreter" });
const field = (): HTMLInputElement => screen.getByRole("textbox", { name: "Absolute path of the python executable" });
const okButton = (): HTMLElement => screen.getByRole("button", { name: "OK" });
const mount = (): void => void render(<><InterpreterSelect /><InterpreterDialog /></>);
/** Picks the option by its label, as the user does. */
function choose(label: string): void {
  const option = [...select().options].find((o) => o.text === label);
  fireEvent.change(select(), { target: { value: option?.value } });
}
const chooseCustom = (): void => void fireEvent.click(screen.getByRole("button", { name: "Custom path..." }));
const refresh = (): void => void fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
const type = (value: string): void => void fireEvent.change(field(), { target: { value } });

describe("the interpreter selector (F14)", () => {
  test("shows the Stepscope environment selected; the custom path and Refresh are buttons, not options (ArrowDown on a select runs the options it passes)", () => {
    mount();
    expect(select()).toHaveDisplayValue("Stepscope (Python 3.13)");
    expect([...select().options].map((o) => o.text)).toEqual(["Stepscope (Python 3.13)"]);
    expect(screen.getByRole("button", { name: "Custom path..." })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Custom path... opens the dialog; a typed absolute path and OK set the interpreter, the select shows it, and Run sends it", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    mount();
    chooseCustom();
    expect(screen.getByRole("dialog", { name: "Custom Python interpreter" })).toBeInTheDocument();
    type(PATH);
    fireEvent.click(okButton());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useApp.getState().interpreter).toBe(PATH);
    expect(select()).toHaveDisplayValue(PATH);
    expect(useApp.getState().interpreterOpen).toBe(false);
    await act(() => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ interpreter: PATH });
    expect(b.log.some((l) => l.cmd === "get_app_interpreter")).toBe(false);
  });

  test("the Stepscope entry puts the app environment back", () => {
    useApp.setState({ interpreter: PATH });
    mount();
    expect(select()).toHaveDisplayValue(PATH);
    choose("Stepscope (Python 3.13)");
    expect(useApp.getState().interpreter).toBeNull();
    expect(select()).toHaveDisplayValue("Stepscope (Python 3.13)");
  });

  test("Esc and Cancel keep the old choice", () => {
    useApp.setState({ interpreter: PATH });
    mount();
    chooseCustom();
    expect(field()).toHaveValue(PATH);
    type("/other/python");
    fireEvent.keyDown(document.body, { key: "Escape", cancelable: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useApp.getState().interpreter).toBe(PATH);
    chooseCustom();
    expect(field()).toHaveValue(PATH); // a new dialog starts from the current choice, not the abandoned text
    type("/other/python");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useApp.getState().interpreter).toBe(PATH);
    expect(select()).toHaveDisplayValue(PATH);
  });

  test("OK stays disabled for an empty or relative path, and Enter does not set it either", () => {
    mount();
    chooseCustom();
    expect(okButton()).toBeDisabled();
    for (const bad of ["python", "venv/bin/python", "./python", "~/python", "   "]) {
      type(bad);
      expect(okButton(), bad).toBeDisabled();
    }
    type("venv/bin/python");
    fireEvent.submit(field());
    expect(useApp.getState().interpreter).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    for (const good of [PATH, "C:\\Python313\\python.exe", "D:/py/python.exe", "\\\\server\\share\\python.exe"]) {
      type(good);
      expect(okButton(), good).toBeEnabled();
    }
  });

  test("Browse puts the picked file in the field; a cancelled picker changes nothing", async () => {
    mount();
    chooseCustom();
    vi.mocked(open).mockResolvedValueOnce(PATH);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Browse..." })));
    expect(field()).toHaveValue(PATH);
    vi.mocked(open).mockResolvedValueOnce(null);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Browse..." })));
    expect(field()).toHaveValue(PATH);
    expect(useApp.getState().interpreter).toBeNull();
  });

  test("Tab stays inside the dialog", () => {
    mount();
    chooseCustom();
    type(PATH);
    const last = okButton();
    last.focus();
    fireEvent.keyDown(last, { key: "Tab", cancelable: true });
    expect(field()).toHaveFocus();
  });
});

const VENV: Interpreter = { path: "/p/.venv/bin/python", version: [3, 12, 4], source: "project" };
const CONDA: Interpreter = { path: "/opt/conda/envs/ds/bin/python", version: [3, 11, 9], source: "conda" };
const APP: Interpreter = { path: "/app/python", version: [3, 13, 2], source: "app" };
const calls = (b: Backend): Backend["log"] => b.log.filter((l) => l.cmd === "list_interpreters");
const labels = (): string[] => [...select().options].map((o) => o.text);

/** Answers `list_interpreters` with `answer()` (a throw rejects), keeping the call in the backend log. */
function listing(b: Backend, answer: () => Interpreter[]): void {
  const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
  vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => {
    if (cmd !== "list_interpreters") return impl(cmd, args);
    b.log.push({ cmd, args });
    try {
      return Promise.resolve(answer());
    } catch (e) {
      return Promise.reject(e);
    }
  }) as never);
}
const focus = async (): Promise<void> => void (await act(async () => void fireEvent.focus(select())));

describe("the detected interpreters (U3)", () => {
  test("first focus lists once with the project root; the entries show their versions; Run sends the chosen one; Refresh lists again", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP, VENV, CONDA]);
    useApp.setState({
      project: { root: "/p", entry: null },
      tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }],
      activeId: "t1",
    });
    mount();
    expect(calls(b)).toHaveLength(0);
    await focus();
    expect(calls(b)).toEqual([{ cmd: "list_interpreters", args: { root: "/p" } }]);
    expect(labels()).toEqual([
      "Stepscope (Python 3.13)",
      "project: /p/.venv/bin/python (Python 3.12.4)",
      "conda: /opt/conda/envs/ds/bin/python (Python 3.11.9)",
    ]);
    choose("project: /p/.venv/bin/python (Python 3.12.4)");
    expect(useApp.getState().interpreter).toBe(VENV.path);
    expect(select()).toHaveDisplayValue("project: /p/.venv/bin/python (Python 3.12.4)");
    await act(() => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ interpreter: VENV.path });
    await focus();
    expect(calls(b)).toHaveLength(1);
    refresh();
    await act(async () => undefined);
    expect(calls(b)).toHaveLength(2);
    expect(useApp.getState().interpreter).toBe(VENV.path); // Refresh is an action, not a choice
    choose("Stepscope (Python 3.13)");
    expect(useApp.getState().interpreter).toBeNull();
  });

  test("the Stepscope entry takes its version from the result", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP]);
    mount();
    await focus();
    expect(labels()[0]).toBe("Stepscope (Python 3.13)");
    listing(b, () => [{ ...APP, version: [3, 14, 0] }]);
    refresh();
    await act(async () => undefined);
    expect(labels()[0]).toBe("Stepscope (Python 3.14)");
    expect(labels()).toHaveLength(1);
  });

  test("without a project the root is the folder of the active file, else null", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP]);
    mount();
    await focus();
    expect(calls(b)[0]?.args).toEqual({ root: null });
    useApp.setState({ tabs: [{ id: "t1", path: "/w/sub/a.py", name: "a.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    refresh();
    await act(async () => undefined);
    expect(calls(b)[1]?.args).toEqual({ root: "/w/sub" });
  });

  test("a failed call is reported, Stepscope and Custom path stay, and the next focus tries again", async () => {
    const b = backendFor("recursion");
    let fail = true;
    listing(b, () => {
      if (fail) throw "root must be absolute";
      return [APP, VENV];
    });
    mount();
    await focus();
    expect(useApp.getState().error).toBe("root must be absolute");
    expect(labels()).toEqual(["Stepscope (Python 3.13)"]);
    fail = false;
    await focus();
    expect(calls(b)).toHaveLength(2);
    expect(labels()).toHaveLength(2);
  });

  test("a chosen path that is not in the list stays as the custom entry", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP, VENV]);
    useApp.setState({ interpreter: PATH });
    mount();
    await focus();
    expect(labels()).toEqual(["Stepscope (Python 3.13)", "project: /p/.venv/bin/python (Python 3.12.4)", PATH]);
    expect(select()).toHaveDisplayValue(PATH);
  });
});

describe("the choice is remembered across restarts (F42)", () => {
  test("a custom path is stored with the last custom path, and the Stepscope entry stores null", async () => {
    mount();
    chooseCustom();
    type(PATH);
    fireEvent.click(okButton());
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(files.get("settings")).toMatchObject({ interpreter: PATH, customInterpreter: PATH });
    choose("Stepscope (Python 3.13)");
    await vi.waitFor(() => expect(files.get("settings")).toMatchObject({ interpreter: null }));
    expect(useApp.getState().customInterpreter).toBe(PATH);
  });

  test("the dialog starts from the last custom path when the Stepscope entry is chosen", () => {
    useApp.setState({ customInterpreter: PATH });
    mount();
    chooseCustom();
    expect(field()).toHaveValue(PATH);
  });

  test("a start with a stored interpreter shows it as the custom entry and detects nothing", async () => {
    const b = backendFor("recursion");
    files.set("settings", { interpreter: "/x/python" });
    await loadSettings();
    expect(useApp.getState().interpreter).toBe("/x/python");
    mount();
    expect(select()).toHaveDisplayValue("/x/python");
    expect(b.log.some((l) => l.cmd === "list_interpreters")).toBe(false);
  });

  test("a write that fails keeps the choice and reports the error", async () => {
    beforeNextUpdate(() => Promise.reject(new Error("disk full")));
    useApp.setState({ interpreter: PATH });
    mount();
    choose("Stepscope (Python 3.13)");
    await vi.waitFor(() => expect(useApp.getState().error).toBe("disk full"));
    expect(useApp.getState().interpreter).toBeNull();
  });
});

describe("the last custom path stays in the list (T12)", () => {
  const CUSTOM = "/x/python";

  test("choose custom, Stepscope, a detected one, then the custom entry again: Run receives the custom path", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP, VENV]);
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    mount();
    chooseCustom();
    type(CUSTOM);
    fireEvent.click(okButton());
    choose("Stepscope (Python 3.13)");
    expect(labels()).toContain(CUSTOM);
    await focus();
    choose("project: /p/.venv/bin/python (Python 3.12.4)");
    expect(labels().filter((l) => l === CUSTOM)).toHaveLength(1);
    choose(CUSTOM);
    expect(useApp.getState().interpreter).toBe(CUSTOM);
    await act(() => run());
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ interpreter: CUSTOM });
  });

  test("cancelling the custom dialog keeps the path in the list", () => {
    useApp.setState({ customInterpreter: CUSTOM });
    mount();
    chooseCustom();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useApp.getState().customInterpreter).toBe(CUSTOM);
    expect(labels()).toContain(CUSTOM);
  });

  test("a detected path equal to the custom one is listed once", async () => {
    const b = backendFor("recursion");
    listing(b, () => [APP, { ...VENV, path: CUSTOM }]);
    useApp.setState({ customInterpreter: CUSTOM });
    mount();
    await focus();
    expect(labels().filter((l) => l.includes(CUSTOM))).toEqual([`project: ${CUSTOM} (Python 3.12.4)`]);
  });
});
