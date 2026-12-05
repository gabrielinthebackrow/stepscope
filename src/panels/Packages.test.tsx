import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { backendFor, resetApp } from "@/test-support";
import { Packages } from "./Packages";

const PACKAGES = [
  { name: "numpy", version: "2.1.0" },
  { name: "pip", version: "26.0" },
];

const pipLists = (): number => vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "pip_list").length;

beforeEach(() => {
  resetApp();
  backendFor("recursion");
  const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
  vi.mocked(command).mockImplementation(((cmd: string, a: Record<string, unknown>) => (cmd === "pip_list" ? Promise.resolve(PACKAGES) : impl(cmd, a))) as never);
});

const show = (): void => void act(() => useApp.setState({ bottomTab: "packages" }));

describe("Packages tab (F15)", () => {
  test("nothing is asked while the tab is not shown; showing it sends one pip_list and lists the rows", async () => {
    render(<Packages />);
    await act(async () => undefined);
    expect(pipLists()).toBe(0);

    show();
    await screen.findByText("numpy");
    expect(pipLists()).toBe(1);
    expect(screen.getByRole("heading")).toHaveTextContent("Stepscope environment");
    const rows = within(screen.getByRole("table")).getAllByRole("row").map((r) => r.textContent);
    expect(rows).toEqual(["PackageVersion", "numpy2.1.0", "pip26.0"]);

    // leaving and coming back does not ask again
    act(() => useApp.setState({ bottomTab: "console" }));
    show();
    await act(async () => undefined);
    expect(pipLists()).toBe(1);
  });

  test("Refresh asks again", async () => {
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await vi.waitFor(() => expect(pipLists()).toBe(2));
  });

  test("a rejection shows its text, and Refresh recovers", async () => {
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, a: Record<string, unknown>) => (cmd === "pip_list" ? Promise.reject("ERROR: no pip") : impl(cmd, a))) as never);
    render(<Packages />);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("ERROR: no pip");
    expect(screen.queryByRole("table")).toBeNull();

    vi.mocked(command).mockImplementation(impl as never);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("numpy");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("the note about the interpreter shows only when one is set", async () => {
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    expect(screen.queryByTestId("packages-note")).toBeNull();

    act(() => useApp.setState({ interpreter: "/home/u/venv/bin/python" }));
    expect(screen.getByTestId("packages-note")).toHaveTextContent("Runs use /home/u/venv/bin/python");
    expect(screen.getByTestId("packages-note")).toHaveTextContent("Stepscope environment");
  });
});
