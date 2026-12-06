import { act, render, screen, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "../i18n";
import { saveTab } from "@/controller";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { backendFor, resetApp } from "@/test-support";
import { FileTree } from "./FileTree";

/** The files `list_project_files` answers: a test changes them as a save would change the folder. */
let onDisk: string[];

function listing(): void {
  backendFor("recursion");
  const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
    cmd === "list_project_files" ? Promise.resolve({ files: [...onDisk], truncated: false }) : impl(cmd, args)) as never);
}
const listCalls = (): number => vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "list_project_files").length;
const sidebar = (): HTMLElement => screen.getByRole("complementary", { name: "Project files" });

beforeEach(() => {
  resetApp();
  onDisk = ["main.py"];
  listing();
  useApp.setState({
    project: { root: "/p", entry: null },
    tabs: [{ id: "t1", path: null, name: "untitled.py", text: "x = 1\n", dirty: true, rev: 1, disk: null }],
    activeId: "t1",
  });
});

describe("the sidebar lists a file saved into the project (F3, CA3)", () => {
  test("a Save As of a new tab into the project lists the file again, and the sidebar shows it", async () => {
    render(<FileTree />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    expect(listCalls()).toBe(1);
    onDisk = ["main.py", "new.py"];
    vi.mocked(save).mockResolvedValueOnce("/p/new.py");
    await act(async () => void (await saveTab("t1", true)));
    expect(await within(sidebar()).findByRole("button", { name: "new.py" })).toBeInTheDocument();
    expect(listCalls()).toBe(2);
  });

  test("a save outside the project causes no new listing", async () => {
    render(<FileTree />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    vi.mocked(save).mockResolvedValueOnce("/other/new.py");
    await act(async () => void (await saveTab("t1", true)));
    expect(useApp.getState().tabs[0]?.path).toBe("/other/new.py");
    expect(listCalls()).toBe(1);
  });

  test("a sibling folder with the same prefix is outside the project", async () => {
    render(<FileTree />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    vi.mocked(save).mockResolvedValueOnce("/p2/new.py");
    await act(async () => void (await saveTab("t1", true)));
    expect(listCalls()).toBe(1);
  });

  test("a tab whose file is in the listing causes no new listing", async () => {
    render(<FileTree />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    vi.mocked(save).mockResolvedValueOnce("/p/main.py");
    await act(async () => void (await saveTab("t1", true, true)));
    expect(useApp.getState().tabs[0]?.path).toBe("/p/main.py");
    expect(listCalls()).toBe(1);
  });

  test("a file the listing never has (the backend skips it) is asked for once, not in a loop", async () => {
    render(<FileTree />);
    await within(sidebar()).findByRole("button", { name: "main.py" });
    vi.mocked(save).mockResolvedValueOnce("/p/.venv/skipped.py");
    await act(async () => void (await saveTab("t1", true)));
    await act(async () => undefined);
    expect(listCalls()).toBe(2);
  });
});
