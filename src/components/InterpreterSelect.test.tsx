import { act, fireEvent, render, screen } from "@testing-library/react";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "../i18n";
import { run } from "@/controller";
import { useApp } from "@/store";
import { backendFor, resetApp } from "@/test-support";
import { startRun } from "@/trace/client";
import { InterpreterDialog } from "./InterpreterDialog";
import { InterpreterSelect } from "./InterpreterSelect";

beforeEach(() => resetApp());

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
const chooseCustom = (): void => choose("Custom path...");
const type = (value: string): void => void fireEvent.change(field(), { target: { value } });

describe("the interpreter selector (F14)", () => {
  test("shows the Stepscope environment selected, and offers the custom path", () => {
    mount();
    expect(select()).toHaveDisplayValue("Stepscope (Python 3.13)");
    expect([...select().options].map((o) => o.text)).toEqual(["Stepscope (Python 3.13)", "Custom path..."]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Custom path... opens the dialog; a typed absolute path and OK set the interpreter, the select shows it, and Run sends it", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    mount();
    choose("Custom path...");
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
    choose("Custom path...");
    expect(field()).toHaveValue(PATH);
    type("/other/python");
    fireEvent.keyDown(document.body, { key: "Escape", cancelable: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useApp.getState().interpreter).toBe(PATH);
    choose("Custom path...");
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
