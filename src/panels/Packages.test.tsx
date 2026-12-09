import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import "@/i18n";
import { useApp } from "@/store";
import { command, pipInstall } from "@/trace/client";
import type { PipEvent, PipResult } from "@/trace/types";
import { backendFor, resetApp, startFixtureRun } from "@/test-support";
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

/** An install that the test answers: `emit` sends a line of pip's output, `finish` resolves it. */
function holdInstall(): { emit: (text: string) => void; finish: (r: PipResult) => void; fail: (m: string) => void } {
  let on: (e: PipEvent) => void = () => undefined;
  let done: { resolve: (r: PipResult) => void; reject: (m: string) => void } = { resolve: () => undefined, reject: () => undefined };
  vi.mocked(pipInstall).mockImplementation((_spec, onEvent) => {
    on = onEvent;
    return new Promise<PipResult>((resolve, reject) => (done = { resolve, reject }));
  });
  return { emit: (text) => act(() => on({ t: "line", text })), finish: (r) => act(async () => done.resolve(r)), fail: (m) => act(async () => done.reject(m)) };
}

describe("pending state, log follow and failed Cancel (PK1)", () => {
  const refresh = (): HTMLElement => screen.getByRole("button", { name: "Refresh" });
  const pending = (): { resolve: (p: typeof PACKAGES) => void; reject: (m: string) => void } => {
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const handle = { resolve: (() => undefined) as (p: typeof PACKAGES) => void, reject: (() => undefined) as (m: string) => void };
    vi.mocked(command).mockImplementation(((cmd: string, a: Record<string, unknown>) =>
      cmd === "pip_list" ? new Promise((resolve, reject) => Object.assign(handle, { resolve, reject })) : impl(cmd, a)) as never);
    return handle;
  };

  test("while pip_list is in flight Refresh is disabled and busy, and it is enabled again after the answer", async () => {
    const h = pending();
    render(<Packages />);
    show();
    await vi.waitFor(() => expect(pipLists()).toBe(1));
    expect(refresh()).toBeDisabled();
    expect(refresh()).toHaveAttribute("aria-busy", "true");
    await act(async () => h.resolve(PACKAGES));
    await screen.findByText("numpy");
    expect(refresh()).toBeEnabled();
    expect(refresh()).not.toHaveAttribute("aria-busy", "true");
  });

  test("a failed refresh clears the table that was shown before it", async () => {
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    const h = pending();
    fireEvent.click(refresh());
    await vi.waitFor(() => expect(pipLists()).toBe(2));
    await act(async () => h.reject("ERROR: no pip"));
    expect(await screen.findByRole("alert")).toHaveTextContent("ERROR: no pip");
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("the log follows its end while it grows, and stays where the user scrolled it", async () => {
    // jsdom does not scroll: a box of 600 px in a window of 160 px whose scrollTop keeps what is written, clamped like a browser.
    const top = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    const stubs: [string, PropertyDescriptor][] = [
      ["scrollHeight", { configurable: true, get: () => 600 }],
      ["clientHeight", { configurable: true, get: () => 160 }],
    ];
    const saved = new Map<string, PropertyDescriptor | undefined>(stubs.map(([k]) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)]));
    let written = 0;
    for (const [k, d] of stubs) Object.defineProperty(Element.prototype, k, d);
    Object.defineProperty(Element.prototype, "scrollTop", { configurable: true, get: () => written, set: (v: number) => void (written = Math.min(Math.max(v, 0), 440)) });
    onTestFinished(() => {
      for (const [k, d] of saved) if (d) Object.defineProperty(Element.prototype, k, d);
      if (top) Object.defineProperty(Element.prototype, "scrollTop", top);
    });
    const h = holdInstall();
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    fireEvent.change(screen.getByRole("textbox", { name: "Package to install" }), { target: { value: "numpy" } });
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    for (let i = 0; i < 30; i++) h.emit(`line ${i}`);
    const log = screen.getByTestId("packages-log");
    expect(log.scrollTop).toBe(log.scrollHeight - log.clientHeight);

    log.scrollTop = 100; // the user scrolls up
    fireEvent.scroll(log);
    h.emit("line 30");
    expect(log.scrollTop).toBe(100);
  });

  test("lines that arrive while the tab is hidden are followed when the tab is shown again", async () => {
    // A hidden tab (display: none) has no layout: its boxes measure 0, so nothing can scroll until it is shown.
    const visible = (): boolean => useApp.getState().bottomTab === "packages";
    const top = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    const stubs: [string, PropertyDescriptor][] = [
      ["scrollHeight", { configurable: true, get: () => (visible() ? 600 : 0) }],
      ["clientHeight", { configurable: true, get: () => (visible() ? 160 : 0) }],
    ];
    const saved = new Map<string, PropertyDescriptor | undefined>(stubs.map(([k]) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)]));
    let written = 0;
    for (const [k, d] of stubs) Object.defineProperty(Element.prototype, k, d);
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get: () => written,
      set: (v: number) => void (written = Math.min(Math.max(v, 0), visible() ? 440 : 0)),
    });
    onTestFinished(() => {
      for (const [k, d] of saved) if (d) Object.defineProperty(Element.prototype, k, d);
      if (top) Object.defineProperty(Element.prototype, "scrollTop", top);
    });
    const h = holdInstall();
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    fireEvent.change(screen.getByRole("textbox", { name: "Package to install" }), { target: { value: "numpy" } });
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    h.emit("first");
    act(() => useApp.setState({ bottomTab: "console" }));
    for (let i = 0; i < 30; i++) h.emit(`line ${i}`);
    const log = screen.getByTestId("packages-log");
    expect(log.scrollTop).toBe(0);
    show();
    expect(log.scrollTop).toBe(440);
  });

  test("a pip_cancel that is rejected shows its text", async () => {
    const h = holdInstall();
    render(<Packages />);
    show();
    await screen.findByText("numpy");
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, a: Record<string, unknown>) => (cmd === "pip_cancel" ? Promise.reject("no install is running") : impl(cmd, a))) as never);
    fireEvent.change(screen.getByRole("textbox", { name: "Package to install" }), { target: { value: "numpy" } });
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no install is running");
    await h.finish({ status: "cancelled", code: null, message: null });
  });
});

describe("install a package (F15)", () => {
  const field = (): HTMLInputElement => screen.getByRole("textbox", { name: "Package to install" });
  const install = (): HTMLElement => screen.getByRole("button", { name: "Install" });
  const type = (text: string): void => void fireEvent.change(field(), { target: { value: text } });
  const lines = (): string[] => (screen.getByTestId("packages-log").textContent ?? "").split("\n");
  const open = async (): Promise<void> => {
    render(<Packages />);
    show();
    await screen.findByText("numpy");
  };

  test("Install is disabled for an empty field", async () => {
    await open();
    expect(install()).toBeDisabled();
    type("   ");
    expect(install()).toBeDisabled();
    type("numpy");
    expect(install()).toBeEnabled();
  });

  test("Install sends the spec, the lines appear in the log, ok shows Installed and reloads the list", async () => {
    const h = holdInstall();
    await open();
    type(" numpy ");
    fireEvent.click(install());
    expect(vi.mocked(pipInstall).mock.calls[0]?.[0]).toBe("numpy");
    expect(install()).toBeDisabled();
    h.emit("Collecting numpy");
    h.emit("Installing collected packages: numpy");
    expect(lines()).toEqual(["Collecting numpy", "Installing collected packages: numpy"]);
    expect(screen.getByTestId("packages-log").className).toContain("font-mono");

    await h.finish({ status: "ok", code: 0, message: null });
    expect(await screen.findByText("Installed")).toBeVisible();
    await vi.waitFor(() => expect(pipLists()).toBe(2));
    expect(install()).toBeEnabled();
  });

  test("the log keeps the last 2,000 lines", async () => {
    const h = holdInstall();
    await open();
    type("numpy");
    fireEvent.click(install());
    for (let i = 0; i < 2100; i++) h.emit(`line ${i}`);
    expect(lines()).toHaveLength(2000);
    expect(lines()[0]).toBe("line 100");
    expect(lines()[1999]).toBe("line 2099");
  });

  test("Cancel sends pip_cancel, and a cancelled result shows Cancelled without reloading the list", async () => {
    const h = holdInstall();
    await open();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    type("numpy");
    fireEvent.click(install());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(vi.mocked(command)).toHaveBeenCalledWith("pip_cancel", {}));
    await h.finish({ status: "cancelled", code: null, message: null });
    expect(await screen.findByText("Cancelled")).toBeVisible();
    expect(pipLists()).toBe(1);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  test("a failed result shows pip's message", async () => {
    const h = holdInstall();
    await open();
    type("nope");
    fireEvent.click(install());
    await h.finish({ status: "failed", code: 1, message: "No matching distribution found for nope" });
    expect(await screen.findByRole("alert")).toHaveTextContent("No matching distribution found for nope");
    expect(pipLists()).toBe(1);
  });

  test("a rejected install shows its text and Install works again", async () => {
    const h = holdInstall();
    await open();
    type("numpy");
    fireEvent.click(install());
    await h.fail("a run is active: stop it before installing packages");
    expect(await screen.findByRole("alert")).toHaveTextContent("a run is active: stop it before installing packages");
    expect(install()).toBeEnabled();
  });

  test("Install is disabled while a run is live, and while one is starting", async () => {
    await startFixtureRun("recursion", { live: true }); // its backend lists only pip
    render(<Packages />);
    show();
    await screen.findByText("26.0");
    type("numpy");
    expect(install()).toBeDisabled();
    act(() => useApp.setState({ run: null, starting: "t1" }));
    expect(install()).toBeDisabled();
    act(() => useApp.setState({ starting: null }));
    expect(install()).toBeEnabled();
  });
});
