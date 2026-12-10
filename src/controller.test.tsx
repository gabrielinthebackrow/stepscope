import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readSourceFile, writeTextFileAtomic } from "@/fs";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import * as ctl from "./controller";
import i18n from "./i18n";
import { Packages } from "./panels/Packages";
import { LimitBanner } from "./components/LimitBanner";
import { TopBar } from "./components/TopBar";
import { locksEditor, useApp } from "./store";
import { command, pipInstall, startRun } from "./trace/client";
import { fixtures } from "./trace/fixtures";
import { backendFor, holdReplies, resetApp, startFixtureRun, type Backend } from "./test-support";
import { loadSettings } from "@/settings/settings";
import { files } from "@/test-kv";
import { sha256Hex } from "@/lib/sha256";
import { resumeRun, sendEof, submitInput } from "./runIo";
import { startSession, stopSession } from "./session";

// Real hashing unless a test holds it.
vi.mock("@/lib/sha256", async (orig) => ({ sha256Hex: vi.fn((await orig<typeof import("@/lib/sha256")>()).sha256Hex) }));

/** Requests shared with src-tauri/tests/ipc.rs, which deserializes the same files. */
const shared = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/ipc", name), "utf8"));

const cur = (): number | null => useApp.getState().cur;

beforeEach(() => {
  localStorage.clear();
  resetApp();
});
afterEach(() => {
  ctl.stopPlay();
  vi.useRealTimers();
});

describe("running", () => {
  test("a run saves the file, then starts with the app interpreter and the file as entry", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: true, rev: 0, disk: null }], activeId: "t1" });
    await ctl.run();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "x = 1");
    const cfg = vi.mocked(startRun).mock.calls[0]?.[0];
    expect(cfg).toMatchObject({ interpreter: "/app/python", entry: "/p/main.py", root: "/p", single_file: true });
    expect(vi.mocked(writeTextFileAtomic).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(startRun).mock.invocationCallOrder[0] ?? 0);
    expect(b.log.map((l) => l.cmd)).toContain("get_app_interpreter");
    expect(useApp.getState().tabs[0]?.dirty).toBe(false);
  });

  test.each([
    ["/x.py", "/"],
    ["C:\\x.py", "C:\\"],
  ])("a file directly under a filesystem or drive root (%s) runs with that root as cfg.root (D2)", async (path, root) => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path, name: "x.py", text: "x = 1", dirty: false, rev: 0, disk: "x = 1" }], activeId: "t1" });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: path, root, single_file: true });
  });

  test("Run uses the chosen interpreter when there is one, else the app environment (U1)", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: false, rev: 0, disk: "x = 1" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    const asked = (): number => b.log.filter((l) => l.cmd === "get_app_interpreter").length;
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ interpreter: "/app/python" });
    expect(asked()).toBe(1);
    useApp.setState({ interpreter: "/home/u/venv/bin/python" });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[1]?.[0]).toMatchObject({ interpreter: "/home/u/venv/bin/python" });
    expect(asked()).toBe(1);
  });

  test("Run on an untitled tab asks for a path, writes the buffer there and runs that file", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: null, name: "untitled.py", text: "print(1)", dirty: true, rev: 1, disk: null }], activeId: "t1" });
    vi.mocked(save).mockResolvedValueOnce("/p/new.py");
    await ctl.run();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/new.py", "print(1)");
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/new.py", root: "/p" });
    expect(useApp.getState().tabs[0]).toMatchObject({ path: "/p/new.py", dirty: false });
  });

  test("a cancelled save dialog on Run writes nothing, starts nothing and reports nothing", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: null, name: "untitled.py", text: "print(1)", dirty: true, rev: 1, disk: null }], activeId: "t1" });
    vi.mocked(save).mockResolvedValueOnce(null);
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().starting).toBeNull();
  });

  test("the RunConfig sent to start_run is exactly the shared example", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toEqual(shared("run-config.json"));
  });

  test("the step limit of the run comes from the state: 10,000 by default, 0 for none", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: false, rev: 0, disk: "x = 1" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ limit: 10_000 });
    useApp.setState({ limit: 0 });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[1]?.[0]).toMatchObject({ limit: 0 });
  });

  test("Run sends the saved preview, primitives, show_stdlib and the arguments of the file it runs", async () => {
    backendFor("recursion");
    const tab = (id: string, path: string) => ({ id, path, name: path.split("/").pop() ?? path, text: "x = 1", dirty: false, rev: 0, disk: "x = 1" });
    useApp.setState({ tabs: [tab("t1", "/p/main.py"), tab("t2", "/p/other.py")], activeId: "t1", preview: 5, primitives: "heap", showStdlib: true, args: { "/p/main.py": 'a "b c"' } });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ preview: 5, primitives: "heap", show_stdlib: true, args: ["a", "b c"] });
    useApp.setState({ activeId: "t2" });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[1]?.[0]).toMatchObject({ preview: 5, primitives: "heap", show_stdlib: true, args: [] });
  });

  test("a stored argument line with an unclosed quote runs with no arguments, the other file keeps its words", async () => {
    backendFor("recursion");
    files.set("settings", { args: { "/p/main.py": 'x "y', "/p/other.py": 'a "b c"' } });
    await loadSettings();
    const tab = (id: string, path: string) => ({ id, path, name: path.split("/").pop() ?? path, text: "x = 1", dirty: false, rev: 0, disk: "x = 1" });
    useApp.setState({ tabs: [tab("t1", "/p/main.py"), tab("t2", "/p/other.py")], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ args: [] });
    useApp.setState({ activeId: "t2" });
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[1]?.[0]).toMatchObject({ args: ["a", "b c"] });
  });

  test.each([-1, 1.5, Number.NaN])("a step limit of %s that reaches Run is replaced by 10,000", async (limit) => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: false, rev: 0, disk: "x = 1" }], activeId: "t1", limit });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ limit: 10_000 });
  });

  test("the run is bound to the text that was verified: its SHA-256 goes with the config", async () => {
    backendFor("recursion");
    const text = "print('caff\u00e8')\n";
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text, dirty: false, rev: 0, disk: text }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue(text);
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry_sha256: createHash("sha256").update(text, "utf8").digest("hex") });
  });

  test("a file replaced after the check: the run ends as a file conflict, with no trace and a usable editor", async () => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x = 1", dirty: false, rev: 0, disk: "x = 1" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x = 1");
    await ctl.run();
    b.emit({ t: "done", status: "source_changed", steps: 0 });
    await vi.waitFor(() => expect(useApp.getState().conflict).toBe("t1"));
    expect(useApp.getState().run).toMatchObject({ status: "done", steps: 0 });
    expect(locksEditor(useApp.getState().run)).toBe(false);
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "x = 1", dirty: false });
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
  });

  test("the find_step queries the controller builds are exactly the shared examples", async () => {
    const b = await startFixtureRun("recursion");
    const sent = (): unknown => b.log.findLast((l) => l.cmd === "find_step")?.args.query;
    const queries: Record<string, unknown> = {};
    await ctl.goTo(8);
    await ctl.jumpToLine(2, "next");
    queries["line_next"] = sent();
    await ctl.goTo(8);
    await ctl.jumpToLine(2, "prev");
    queries["line_prev"] = sent();
    ctl.toggleBreakpoint("t1", 4);
    ctl.toggleBreakpoint("t1", 7);
    await ctl.goTo(0);
    await ctl.jumpBreakpoint("next");
    queries["breakpoint_next"] = sent();
    await ctl.goTo(8);
    await ctl.jumpBreakpoint("prev");
    queries["breakpoint_prev"] = sent();
    await ctl.goTo(4);
    await ctl.stepOver();
    queries["step_over"] = sent();
    await ctl.goTo(5);
    await ctl.stepOut();
    queries["step_out"] = sent();
    expect(queries).toEqual(shared("find-queries.json"));
  });

  test("the first progress shows step 0, every progress asks again for the files and never for the exception history", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 5 });
    const count = (cmd: string): number => b.log.filter((l) => l.cmd === cmd).length;
    const files = count("get_files");
    expect(files).toBeGreaterThan(0);
    b.trace.n = 12;
    b.emit({ t: "progress", steps: 12 });
    await vi.waitFor(() => expect(count("get_files")).toBeGreaterThan(files));
    expect(count("get_exceptions")).toBe(0);
    expect(useApp.getState().run?.steps).toBe(12);
    expect(useApp.getState().run?.status).toBe("running");
  });

  test("a progress replaces the run once when the file list did not grow (S5)", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 5 });
    const count = (): number => b.log.filter((l) => l.cmd === "get_files").length;
    let runs = 0;
    let last = useApp.getState().run;
    const off = useApp.subscribe((s) => {
      if (s.run !== last) runs++;
      last = s.run;
    });
    onTestFinished(off);
    const before = count();
    b.trace.n = 12;
    b.emit({ t: "progress", steps: 12 });
    await vi.waitFor(() => expect(count()).toBeGreaterThan(before));
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toBe(1); // withProgress only: the same files were listed again
    expect(useApp.getState().run?.steps).toBe(12);
  });

  test("live refresh replies stay small however long the exception history is (sol3 point 9)", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 5 });
    const impl = vi.mocked(command).getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    // A run that caught thousands of exceptions: the full history is megabytes.
    const history = Array.from({ length: 3000 }, (_, i) => ({
      step: i, type: "ValueError", message: "m", traceback: "t".repeat(1000), caught: true, origin: i,
    }));
    let bytes = 0;
    vi.mocked(command).mockImplementation((async (cmd: string, args: unknown) => {
      const reply = cmd === "get_exceptions" ? history : await impl(cmd, args);
      bytes += JSON.stringify(reply).length;
      return reply;
    }) as never);
    b.trace.n = 12;
    b.emit({ t: "progress", steps: 12 });
    b.emit({ t: "done", status: "exception", steps: 12 });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(100_000);
  });

  test("events that arrive before start_run resolves are held and applied once the run exists", async () => {
    const b = backendFor("recursion");
    const n = b.trace.n;
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      onEvent({ t: "progress", steps: n });
      onEvent({ t: "raw_output", text: "early raw" });
      onEvent({ t: "done", status: "ok", steps: n });
      return 1;
    });
    useApp.setState({ tabs: [{ id: "t1", path: "/project/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    await ctl.run();
    await vi.waitFor(() => expect(cur()).toBe(0));
    const run = useApp.getState().run;
    expect(run).toMatchObject({ id: 1, status: "done", steps: n, raw: "early raw" });
    expect(run?.done).toMatchObject({ status: "ok", steps: n });
    await vi.waitFor(() => expect(useApp.getState().run?.files.length).toBeGreaterThan(0));
    expect(useApp.getState().snap?.meta.idx).toBe(0);
  });

  test("an error event shows its message, and the done that follows ends the run as an internal error", async () => {
    backendFor("recursion");
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      onEvent({ t: "error", message: "cannot start /nope/python" });
      onEvent({ t: "done", status: "error", steps: 0 });
      return 1;
    });
    useApp.setState({ tabs: [{ id: "t1", path: "/project/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    render(<TopBar />);
    await ctl.run();
    expect(useApp.getState().error).toBe("cannot start /nope/python");
    const run = useApp.getState().run;
    expect(run).toMatchObject({ status: "done", steps: 0 });
    expect(run?.done).toMatchObject({ status: "error", steps: 0 });
    expect(cur()).toBeNull();
    expect(await screen.findByText("Internal error")).toBeInTheDocument();
  });

  test("a coded rejection of start_run is shown in the UI language, a plain string as it is (LG4)", async () => {
    backendFor("recursion");
    const coded = JSON.stringify({ code: "interpreter_too_old", params: { path: "/x", version: "3.8", min: "3.9" }, message: "english text from Rust" });
    vi.mocked(startRun).mockRejectedValue(coded);
    useApp.setState({ tabs: [{ id: "t1", path: "/project/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    try {
      await i18n.changeLanguage("en");
      await ctl.run();
      expect(useApp.getState().error).toBe("/x is Python 3.8; Stepscope needs Python 3.9 or newer.");
      await i18n.changeLanguage("it");
      await ctl.run();
      expect(useApp.getState().error).toBe("/x è Python 3.8; Stepscope richiede Python 3.9 o successivo.");
      vi.mocked(startRun).mockRejectedValue("cfg.root must be absolute");
      await ctl.run();
      expect(useApp.getState().error).toBe("cfg.root must be absolute");
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  test("the error event of a run is translated too (LG4)", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    try {
      await i18n.changeLanguage("it");
      b.emit({ t: "error", message: JSON.stringify({ code: "run_active", params: {}, message: "A run is active." }) });
      expect(useApp.getState().error).toBe("Un'esecuzione è attiva. Fermala e riprova.");
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  test("a rejected pip_install shows its coded error in the UI language in Packages (LG4)", async () => {
    backendFor("recursion");
    const coded = JSON.stringify({ code: "install_running", params: {}, message: "A package installation is running." });
    vi.mocked(pipInstall).mockRejectedValue(coded);
    try {
      for (const [lang, text] of [
        ["en", "A package installation is running. Wait for it to finish or cancel it."],
        ["it", "Un'installazione di pacchetti è in corso. Attendi che finisca o annullala."],
      ] as const) {
        await i18n.changeLanguage(lang);
        const { unmount } = render(<Packages />);
        act(() => useApp.setState({ bottomTab: "packages" }));
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "numpy" } });
        fireEvent.click(screen.getByRole("button", { name: i18n.t("packages.install") }));
        expect(await screen.findByRole("alert")).toHaveTextContent(text);
        unmount();
      }
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  test("a rejected start_run reports the message and leaves no run behind", async () => {
    backendFor("recursion");
    vi.mocked(startRun).mockRejectedValue(new Error("entry file is missing"));
    useApp.setState({ tabs: [{ id: "t1", path: "/project/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    await ctl.run();
    expect(useApp.getState().error).toBe("entry file is missing");
    expect(useApp.getState().run).toBeNull();
    expect(cur()).toBeNull();
    // a plain string rejection (Tauri errors are strings) is reported as it is
    vi.mocked(startRun).mockRejectedValue("cfg.root must be absolute");
    await ctl.run();
    expect(useApp.getState().error).toBe("cfg.root must be absolute");
    expect(useApp.getState().run).toBeNull();
  });

  /** Holds the get_files replies of run 1 from now on, until released. */
  function holdFiles(): { release: (fail: boolean) => void } {
    const impl = vi.mocked(command).getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    const held: { fail: (e: string) => void; ok: () => void }[] = [];
    let holding = true;
    vi.mocked(command).mockImplementation(((cmd: string, args: unknown) => {
      if (holding && (args as { runId?: number }).runId === 1 && cmd === "get_files") {
        return new Promise((resolve, reject) => held.push({ fail: reject, ok: () => resolve(impl(cmd, args)) }));
      }
      return impl(cmd, args);
    }) as never);
    return {
      release: (fail) => {
        holding = false;
        for (const h of held) {
          if (fail) h.fail("unknown run");
          else h.ok();
        }
      },
    };
  }

  test("a query of a discarded run that fails is not reported", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 5 });
    const meta = holdFiles();
    b.emit({ t: "progress", steps: 8 });
    await ctl.discardTrace();
    meta.release(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().run).toBeNull();
  });

  test("a get_files of the current run that fails is reported", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 5 });
    const meta = holdFiles();
    b.emit({ t: "progress", steps: 8 });
    meta.release(true);
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
    expect(useApp.getState().run?.id).toBe(1);
  });

  test("a refresh of the previous run does not keep the next run from loading its files", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 5 });
    const meta = holdFiles();
    b.emit({ t: "progress", steps: 8 }); // run 1: files asked, the reply is held
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await ctl.run();
    expect(useApp.getState().run?.id).toBe(2);
    b.emit({ t: "progress", steps: 8 }); // run 2: its own refresh must run although run 1's is pending
    await vi.waitFor(() => expect(useApp.getState().run?.files.length).toBeGreaterThan(0));
    meta.release(true); // run 1's reply fails now
    await new Promise((r) => setTimeout(r, 20));
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().run?.id).toBe(2);
    expect(useApp.getState().run?.files.length).toBeGreaterThan(0);
  });

  test("a stopped live run keeps its partial trace navigable (F12)", async () => {
    render(<TopBar />);
    const b = await startFixtureRun("recursion", { live: true, readable: 20 });
    await act(async () => b.emit({ t: "done", status: "stopped", steps: 20 }));
    const run = useApp.getState().run;
    expect(run?.status).toBe("done");
    expect(run?.steps).toBe(20);
    await ctl.goTo(19);
    expect(cur()).toBe(19);
    await ctl.last();
    expect(cur()).toBe(19);
    await ctl.goTo(3);
    expect(cur()).toBe(3);
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  test("Stop only acts on a live run: after done it sends nothing and the button is disabled", async () => {
    render(<TopBar />);
    const b = await startFixtureRun("recursion", { live: true });
    expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
    await act(async () => b.emit({ t: "done", status: "ok", steps: b.trace.n }));
    expect(useApp.getState().run?.status).toBe("done");
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    await ctl.stop();
    expect(b.log.some((l) => l.cmd === "stop_run")).toBe(false);
    expect(useApp.getState().run).not.toBeNull();
  });

  test("discarding the trace stops the run and drops the late events", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await ctl.discardTrace();
    expect(b.log.some((l) => l.cmd === "close_run")).toBe(true);
    expect(b.log.some((l) => l.cmd === "stop_run")).toBe(false);
    b.emit({ t: "progress", steps: 10 });
    b.emit({ t: "raw_output", text: "late" });
    expect(useApp.getState().run).toBeNull();
    expect(cur()).toBeNull();
  });
});

describe("navigation", () => {
  test("goTo, first, last and stepBy stay inside [0, steps - 1]", async () => {
    const b = await startFixtureRun("recursion");
    const last = b.trace.n - 1;
    await ctl.goTo(10_000);
    expect(cur()).toBe(last);
    await ctl.stepBy(1);
    expect(cur()).toBe(last);
    await ctl.goTo(-5);
    expect(cur()).toBe(0);
    await ctl.stepBy(-1);
    expect(cur()).toBe(0);
    await ctl.last();
    expect(cur()).toBe(last);
    await ctl.stepBy(-1);
    expect(cur()).toBe(last - 1);
    await ctl.first();
    expect(cur()).toBe(0);
    expect(useApp.getState().snap?.meta.idx).toBe(0);
  });

  test("every displayed snapshot bumps seq, whatever the distance, so the flash can restart", async () => {
    await startFixtureRun("recursion");
    const seqs: number[] = [useApp.getState().seq];
    for (const n of [2, 4, 8, 6]) {
      await ctl.goTo(n);
      seqs.push(useApp.getState().seq);
    }
    expect(seqs.slice(1).map((s, i) => s - (seqs[i] ?? 0))).toEqual([1, 1, 1, 1]);
  });

  test("goTo keeps the state of the previous step for the changed-value highlight", async () => {
    await startFixtureRun("recursion");
    await ctl.goTo(5);
    expect(useApp.getState().prev?.meta.idx).toBe(4);
    await ctl.goTo(0);
    expect(useApp.getState().prev).toBeNull();
  });

  test("step over and step out send their query from the current step and follow the answer", async () => {
    const b = await startFixtureRun("recursion");
    await ctl.goTo(4);
    await ctl.stepOver();
    const over = b.log.findLast((l) => l.cmd === "find_step");
    expect(over?.args.query).toEqual({ kind: "step_over", from: 4 });
    const overStep = b.trace.findStep({ kind: "step_over", from: 4 });
    expect(overStep).not.toBeNull();
    expect(cur()).toBe(overStep);

    await ctl.goTo(5);
    await ctl.stepOut();
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual({ kind: "step_out", from: 5 });
    expect(cur()).toBe(b.trace.findStep({ kind: "step_out", from: 5 }));
  });

  test("a step in another trace file activates its tab, and breakpoints and line jumps use that file id", async () => {
    // project: main.py is file 0, util.py is file 1. Step 7 is util.py line 2, step 9 main.py line 3.
    const b = await startFixtureRun("project");
    const active = (): string | null => useApp.getState().activeId;
    expect(active()).toBe("t1");
    await ctl.goTo(7);
    expect(active()).toBe("t2");
    await ctl.goTo(9);
    expect(active()).toBe("t1");

    ctl.toggleBreakpoint("t2", 2);
    await ctl.goTo(0);
    await ctl.jumpBreakpoint("next");
    const sent = b.log.findLast((l) => l.cmd === "find_step")?.args.query;
    expect(sent).toEqual({ kind: "breakpoint", direction: "next", breakpoints: [{ file_id: 1, line: 2 }], from: 0 });
    expect(cur()).toBe(7);
    expect(active()).toBe("t2");

    await ctl.jumpToLine(1, "prev"); // the active tab is util.py
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual({ kind: "line", direction: "prev", file_id: 1, line: 1, from: 7 });
  });

  test("an empty answer leaves the current step alone", async () => {
    const b = await startFixtureRun("recursion");
    await ctl.last();
    await ctl.stepOver();
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual({ kind: "step_over", from: 293 });
    expect(cur()).toBe(293);
  });

  test("a click on a line jumps to its next or previous execution", async () => {
    const b = await startFixtureRun("recursion");
    await ctl.goTo(8);
    await ctl.jumpToLine(2, "next");
    const q = b.log.findLast((l) => l.cmd === "find_step")?.args.query;
    expect(q).toEqual({ kind: "line", direction: "next", file_id: 0, line: 2, from: 8 });
    const next = b.trace.findStep({ kind: "line", direction: "next", file_id: 0, line: 2, from: 8 });
    expect(cur()).toBe(next);
    await ctl.jumpToLine(2, "prev");
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ direction: "prev", from: next });
    expect(cur()).toBe(8);
  });

  test("a line that never runs again does not move", async () => {
    await startFixtureRun("recursion");
    await ctl.goTo(8);
    await ctl.jumpToLine(99, "prev"); // no such line
    expect(cur()).toBe(8);
    expect(useApp.getState().notice).toBe("timeline.notice.prevLine");
    await ctl.jumpToLine(99, "next");
    expect(useApp.getState().notice).toBe("timeline.notice.nextLine");
    await ctl.goTo(9);
    expect(useApp.getState().notice).toBeNull();
  });

  test("F8 and Shift+F8 with no breakpoint set show noBreakpoints and send no query", async () => {
    const b = await startFixtureRun("recursion");
    const before = b.log.length;
    await ctl.jumpBreakpoint("next");
    expect(useApp.getState().notice).toBe("timeline.notice.noBreakpoints");
    expect(b.log.length).toBe(before);
    await ctl.goTo(3);
    expect(useApp.getState().notice).toBeNull();
    await ctl.jumpBreakpoint("prev");
    expect(useApp.getState().notice).toBe("timeline.notice.noBreakpoints");
  });

  test("F8 before a Run or with breakpoints only outside the trace never says that none is set", async () => {
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "t1" });
    ctl.toggleBreakpoint("t1", 2);
    await ctl.jumpBreakpoint("next"); // no run: nothing happens
    expect(useApp.getState().notice).toBeNull();
    ctl.toggleBreakpoint("t1", 2); // off again
    await startFixtureRun("recursion");
    // An open tab that the trace does not know: its breakpoint is set, it can only not be hit.
    useApp.setState((s) => ({ tabs: [...s.tabs, { id: "other-tab", path: "/p/other.py", name: "other.py", text: "x", dirty: false, rev: 0, disk: "x" }] }));
    ctl.toggleBreakpoint("other-tab", 7);
    expect(ctl.breakpointLines()).toEqual([]);
    await ctl.jumpBreakpoint("next");
    expect(useApp.getState().notice).toBe("timeline.notice.nextBreakpoint");
    await ctl.jumpBreakpoint("prev");
    expect(useApp.getState().notice).toBe("timeline.notice.prevBreakpoint");
  });

  test("F8 after closing the only tab with a breakpoint says that none is set", async () => {
    const tab = (id: string, name: string): never => ({ id, path: `/p/${name}`, name, text: "x", dirty: false, rev: 0, disk: "x" }) as never;
    useApp.setState({ tabs: [tab("a", "a.py"), tab("t1", "main.py")], activeId: "a" });
    ctl.toggleBreakpoint("a", 3);
    ctl.closeTab("a");
    await startFixtureRun("recursion");
    await ctl.jumpBreakpoint("next");
    expect(useApp.getState().notice).toBe("timeline.notice.noBreakpoints");
  });

  test("a click on a line in a live run with no later traced run says not traced yet", async () => {
    await startFixtureRun("recursion", { live: true });
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => (cmd === "find_step" ? Promise.resolve(null) : impl(cmd, args))) as never);
    await ctl.jumpToLine(2, "next");
    expect(useApp.getState().notice).toBe("timeline.notice.notYet");
    await ctl.jumpToLine(2, "prev"); // everything before the cursor is traced: the text is true
    expect(useApp.getState().notice).toBe("timeline.notice.prevLine");
  });

  test("step out at the module level of a live run keeps the true text: no caller can ever exist", async () => {
    await startFixtureRun("recursion", { live: true });
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => (cmd === "find_step" ? Promise.resolve(null) : impl(cmd, args))) as never);
    await ctl.goTo(0);
    expect(useApp.getState().snap?.meta.depth).toBe(1);
    await ctl.stepOut();
    expect(useApp.getState().notice).toBe("timeline.notice.stepOut");
  });

  test("in a live run the targets that are not traced yet say so; a finished run keeps the true texts", async () => {
    const findNothing = (): void => {
      const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
      vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => (cmd === "find_step" ? Promise.resolve(null) : impl(cmd, args))) as never);
    };
    await startFixtureRun("recursion", { live: true });
    findNothing();
    ctl.toggleBreakpoint("t1", 4);
    await ctl.goTo(5); // inside a call
    expect(useApp.getState().snap?.meta.depth).toBeGreaterThan(1);
    await ctl.stepOut();
    expect(useApp.getState().notice).toBe("timeline.notice.notYet");
    await ctl.jumpBreakpoint("next");
    expect(useApp.getState().notice).toBe("timeline.notice.notYet");
    await ctl.jumpBreakpoint("prev"); // everything before the cursor is traced: the text is true
    expect(useApp.getState().notice).toBe("timeline.notice.prevBreakpoint");

    resetApp();
    await startFixtureRun("recursion");
    findNothing();
    ctl.toggleBreakpoint("t1", 4);
    await ctl.stepOut();
    expect(useApp.getState().notice).toBe("timeline.notice.stepOut");
    await ctl.jumpBreakpoint("next");
    expect(useApp.getState().notice).toBe("timeline.notice.nextBreakpoint");
  });

  test("next and previous breakpoint use the breakpoints of the tabs that the trace knows", async () => {
    const b = await startFixtureRun("recursion");
    const before = b.log.length;
    await ctl.jumpBreakpoint("next");
    expect(b.log.length).toBe(before); // no breakpoint: no query
    ctl.toggleBreakpoint("t1", 4);
    ctl.toggleBreakpoint("other-tab", 7); // not part of the trace
    await ctl.jumpBreakpoint("next");
    const q = b.log.findLast((l) => l.cmd === "find_step")?.args.query;
    expect(q).toEqual({ kind: "breakpoint", direction: "next", breakpoints: [{ file_id: 0, line: 4 }], from: 0 });
    expect(cur()).toBe(b.trace.findStep(q as never));
    const hit = cur() as number;
    await ctl.jumpBreakpoint("prev");
    const prevQuery = { ...(q as object), direction: "prev", from: hit };
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual(prevQuery);
    expect(cur()).toBe(b.trace.findStep(prevQuery as never) ?? hit);
  });

  test("breakpoints toggle on and off, per tab", () => {
    ctl.toggleBreakpoint("a", 3);
    ctl.toggleBreakpoint("a", 1);
    ctl.toggleBreakpoint("b", 3);
    expect(useApp.getState().breakpoints).toEqual({ a: [1, 3], b: [3] });
    ctl.toggleBreakpoint("a", 3);
    expect(useApp.getState().breakpoints.a).toEqual([1]);
  });
});

describe("replies that arrive late", () => {
  const wait = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

  test("an old goTo whose steps arrive last does not move the cursor back", async () => {
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && a.to === 251);
    const slow = ctl.goTo(250); // a cache miss: its get_steps is held
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await ctl.goTo(20); // served from the cache around step 0
    expect(cur()).toBe(20);
    h.release();
    await slow;
    await wait();
    expect(cur()).toBe(20);
    expect(useApp.getState().snap?.meta.idx).toBe(20);
  });

  test("a failing old goTo does not report", async () => {
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && a.to === 251);
    const slow = ctl.goTo(250);
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await ctl.goTo(20);
    h.release(true);
    await slow;
    expect(useApp.getState().error).toBeNull();
  });

  test("find_step of the current run that fails is reported", async () => {
    await startFixtureRun("recursion", { live: true, readable: 30 });
    const h = holdReplies((c) => c === "find_step");
    const p = ctl.stepOver();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    h.release(true);
    await p;
    expect(useApp.getState().error).toBe("unknown run");
  });

  test("a failing goTo of the current navigation is reported", async () => {
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && a.to === 251);
    const p = ctl.goTo(250);
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    h.release(true);
    await p;
    expect(useApp.getState().error).toBe("unknown run");
    expect(cur()).not.toBe(250);
  });

  test("find_step of a discarded run: its failure is not reported", async () => {
    await startFixtureRun("recursion", { live: true, readable: 30 });
    const h = holdReplies((c) => c === "find_step");
    const p = ctl.stepOver();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await ctl.discardTrace();
    h.release(true);
    await p;
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().run).toBeNull();
  });

  test("find_step of a replaced run: neither its failure nor its answer touches the new run", async () => {
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    const h = holdReplies((c, a) => c === "find_step" && a.runId === 1);
    const failing = ctl.stepOver();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await ctl.run();
    b.emit({ t: "progress", steps: 30 });
    await vi.waitFor(() => expect(cur()).toBe(0));
    h.release(true);
    await failing;
    expect(useApp.getState().error).toBeNull();

    // the same with an answer: the new run must stay at its step
    const h2 = holdReplies((c, a) => c === "find_step" && a.runId === 2);
    const answered = ctl.stepOver();
    await vi.waitFor(() => expect(h2.held).toHaveLength(1));
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 3;
    });
    await ctl.run();
    b.emit({ t: "progress", steps: 30 });
    await vi.waitFor(() => expect(cur()).toBe(0));
    h2.release();
    await answered;
    await wait();
    expect(useApp.getState().run?.id).toBe(3);
    expect(cur()).toBe(0);
  });
});

describe("navigation work is bounded (review frontend#8, frontend#9, integration#7)", () => {
  /** The get_steps calls that load a step and its predecessor, as opposed to the prefetches. */
  const pairs = (b: Awaited<ReturnType<typeof startFixtureRun>>): number[][] =>
    b.log.filter((l) => l.cmd === "get_steps" && (l.args.to as number) - (l.args.from as number) === 2).map((l) => [l.args.from as number, l.args.to as number]);

  test("a cache miss loads the step and the one before it with one get_steps call", async () => {
    const b = await startFixtureRun("recursion");
    await ctl.goTo(250);
    const calls = b.log.filter((l) => l.cmd === "get_steps").map((l) => [l.args.from, l.args.to]);
    expect(calls).toContainEqual([249, 251]);
    expect(calls).not.toContainEqual([250, 251]);
    expect(calls).not.toContainEqual([249, 250]);
    expect(useApp.getState().prev?.meta.idx).toBe(249);
  });

  test("a burst of seeks loads only the first and the newest target", async () => {
    const b = await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && (a.to as number) - (a.from as number) === 2);
    const all = [210, 220, 230, 240, 250].map((n) => ctl.goTo(n));
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    h.release();
    await Promise.all(all);
    expect(pairs(b)).toEqual([
      [209, 211],
      [249, 251],
    ]);
    expect(cur()).toBe(250);
  });

  test("a seek to a cached step is shown at once while an older miss is still loading", async () => {
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && a.to === 251);
    const slow = ctl.goTo(250);
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await ctl.goTo(20);
    expect(cur()).toBe(20);
    h.release();
    await slow;
    expect(cur()).toBe(20);
  });

  test("a late step over does not undo a newer seek", async () => {
    await startFixtureRun("recursion");
    await ctl.goTo(10);
    const h = holdReplies((c) => c === "find_step");
    const over = ctl.stepOver();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await ctl.goTo(200);
    h.release();
    await over;
    expect(cur()).toBe(200);
  });

  test("a late line jump and a late breakpoint jump do not undo a newer seek", async () => {
    await startFixtureRun("recursion");
    ctl.toggleBreakpoint("t1", 2);
    await ctl.goTo(10);
    const h = holdReplies((c) => c === "find_step");
    const jumps = [ctl.jumpToLine(2, "next"), ctl.jumpBreakpoint("next"), ctl.stepOut()];
    await vi.waitFor(() => expect(h.held).toHaveLength(3));
    await ctl.goTo(150);
    h.release();
    await Promise.all(jumps);
    expect(cur()).toBe(150);
  });

  test("the newest of two finds wins even when the older one answers last", async () => {
    await startFixtureRun("recursion");
    await ctl.goTo(4);
    const h = holdReplies((c) => c === "find_step");
    const first = ctl.stepOver();
    const second = ctl.stepOut();
    await vi.waitFor(() => expect(h.held).toHaveLength(2));
    h.held[1]?.ok();
    await second;
    const winner = cur();
    h.held[0]?.ok();
    await first;
    expect(cur()).toBe(winner);
  });

  test("pausing and playing again while a step is loading leaves one playback chain", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    // Steps 1..200 are cached by the prefetch of step 0. Hold what starts at 200, the prefetch that step 199 triggers included.
    const h = holdReplies((c, a) => c === "get_steps" && (a.from as number) >= 200);
    await ctl.goTo(199);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(cur()).toBe(200);
    await vi.advanceTimersByTimeAsync(200); // the next tick asks for the missing step 201
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(1));
    ctl.togglePlay(); // pause
    ctl.togglePlay(); // play again, still waiting
    h.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(cur()).toBe(201); // the held playback load does not make the new tick wait for the next one
    const at = cur() ?? 0;
    await vi.advanceTimersByTimeAsync(1000);
    // one chain at 1x: one step every 200 ms
    expect((cur() ?? 0) - at).toBeLessThanOrEqual(5);
    expect((cur() ?? 0) - at).toBeGreaterThanOrEqual(4);
    ctl.togglePlay();
  });

  test("pausing drops a playback seek that is pending behind a load", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && (a.from as number) >= 200);
    await ctl.goTo(199);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(1));
    ctl.togglePlay(); // pause
    ctl.togglePlay(); // play again: its tick queues a seek behind the load that is held
    await vi.advanceTimersByTimeAsync(0);
    ctl.togglePlay(); // pause again: the queued seek goes
    const at = cur();
    h.release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(cur()).toBe(at);
  });

  test("pausing keeps a seek of the user that is pending behind a load", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && (a.from as number) >= 200);
    const first = ctl.goTo(250);
    const second = ctl.goTo(260);
    ctl.stopPlay();
    h.release();
    await act(async () => {
      await Promise.all([first, second]);
    });
    expect(cur()).toBe(260);
  });

  test("pausing while a step is loading stops the chain: no tick follows", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && (a.from as number) >= 200);
    await ctl.goTo(199);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(1));
    ctl.togglePlay(); // pause
    const at = cur();
    h.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(cur()).toBe(at); // the step that was loading when the user paused is not shown
    await vi.advanceTimersByTimeAsync(2000);
    expect(cur()).toBe(at);
    expect(useApp.getState().playing).toBe(false);
  });
});

describe("replaying a finished run from its last step", () => {
  const STEPS = 3000;
  const base = fixtures.find((f) => f.name === "recursion");
  beforeAll(() => {
    if (!base || !base.steps[0]) throw new Error("missing fixture recursion");
    const step = base.steps[0];
    // every step a keyframe, so that any step can be read alone
    fixtures.push({ ...base, name: "long", steps: Array.from({ length: STEPS }, (_, idx) => ({ ...step, idx, keyframe: 1 })) });
  });
  afterAll(() => {
    fixtures.splice(fixtures.findIndex((f) => f.name === "long"), 1);
  });

  /** The cursor is at the last step and step 0 has left the cache (it holds 2,000 steps): going back to it needs a read. */
  async function atLastStepWithoutStepZero(): Promise<ReturnType<typeof holdReplies>> {
    vi.useFakeTimers();
    await startFixtureRun("long");
    for (let at = 150; at < STEPS; at += 150) await ctl.goTo(at);
    await ctl.goTo(STEPS - 1);
    await vi.advanceTimersByTimeAsync(0);
    return holdReplies((c, a) => c === "get_steps" && (a.from as number) === 0);
  }

  test("pausing before step 0 arrives does not move the cursor (review frontend minor 2)", async () => {
    const h = await atLastStepWithoutStepZero();
    ctl.togglePlay(); // Play at the end: the replay begins with a jump to step 0, which has to be read
    await vi.advanceTimersByTimeAsync(0);
    expect(h.held.length).toBeGreaterThan(0); // the read of step 0 is held: the premise holds
    ctl.togglePlay(); // Pause
    h.release();
    await vi.advanceTimersByTimeAsync(2000);
    expect(cur()).toBe(STEPS - 1);
    expect(useApp.getState().playing).toBe(false);
  });

  test("without a pause the replay starts at step 0", async () => {
    const h = await atLastStepWithoutStepZero();
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.held.length).toBeGreaterThan(0);
    h.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(cur()).toBeLessThanOrEqual(1); // step 0 is shown and the first tick moves on from it
    await vi.advanceTimersByTimeAsync(1000);
    expect(cur()).toBeGreaterThan(1);
    expect(cur()).toBeLessThan(20);
    ctl.togglePlay();
  });
});

describe("the first step of a live run", () => {
  test("progress that comes faster than a get_steps round trip does not starve step 0 (review frontend#8)", async () => {
    vi.useFakeTimers();
    const b = backendFor("recursion", 30);
    const answer = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "get_steps" ? new Promise((r) => setTimeout(() => r(answer(cmd, args)), 15)) : answer(cmd, args)) as never);
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x");
    await ctl.run();
    // a progress event every 8 ms for 200 ms: the load of step 0 takes 15 ms
    for (let i = 0; i < 25; i++) {
      b.emit({ t: "progress", steps: 30 });
      await vi.advanceTimersByTimeAsync(8);
    }
    expect(cur()).toBe(0);
    expect(b.log.filter((l) => l.cmd === "get_steps" && l.args.from === 0 && l.args.to === 1).length).toBeLessThanOrEqual(2);
  });
});

describe("the first snapshot is a fallback (review frontend step 0)", () => {
  async function liveRun(): Promise<{ b: ReturnType<typeof backendFor>; h: ReturnType<typeof holdReplies> }> {
    const b = backendFor("recursion", 30);
    useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x");
    await ctl.run();
    const h = holdReplies((c) => c === "get_steps");
    b.emit({ t: "progress", steps: 30 });
    await vi.waitFor(() => expect(h.held).toHaveLength(1)); // the load of step 0
    return { b, h };
  }

  test("Last step asked while step 0 is loading wins when the run finishes and step 0 arrives", async () => {
    const { b, h } = await liveRun();
    const jump = ctl.last();
    b.emit({ t: "done", status: b.trace.fx.status as "ok", steps: 30 });
    await act(async () => h.release());
    await jump;
    await vi.waitFor(() => expect(cur()).toBe(29));
    expect(cur()).toBe(29);
  });

  test("a user seek that is waiting behind the load of step 0 is not replaced by step 0", async () => {
    const { b, h } = await liveRun();
    void ctl.goTo(10);
    b.emit({ t: "progress", steps: 30 });
    await act(async () => h.release());
    await vi.waitFor(() => expect(cur()).toBe(10));
    expect(cur()).toBe(10);
  });

  test("a user seek that is loading when progress arrives is not replaced by step 0", async () => {
    const { b, h } = await liveRun();
    void ctl.goTo(10); // queued behind step 0
    await act(async () => h.held[0]?.ok()); // step 0 arrives late and is dropped; step 10 starts loading
    await vi.waitFor(() => expect(h.held).toHaveLength(2));
    expect(cur()).toBeNull();
    b.emit({ t: "progress", steps: 30 });
    await act(async () => h.held[1]?.ok());
    await vi.waitFor(() => expect(cur()).toBe(10));
    expect(cur()).toBe(10);
  });
});

describe("playback", () => {
  test("advances one step every 1000 / (5 * speed) ms", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    ctl.setSpeed(2);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(cur()).toBe(1);
    await vi.advanceTimersByTimeAsync(99);
    expect(cur()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(cur()).toBe(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(cur()).toBe(5);
    ctl.togglePlay();
    expect(useApp.getState().playing).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cur()).toBe(5);
  });

  test("a seek to a cold step during playback wins, and playback continues from it (review frontend#9)", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    ctl.setSpeed(10);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    const h = holdReplies((c, a) => c === "get_steps" && (a.to as number) - (a.from as number) === 2);
    const seek = ctl.goTo(250);
    await vi.advanceTimersByTimeAsync(500); // several ticks while the load is out
    expect(useApp.getState().playing).toBe(true);
    await act(async () => h.release());
    await seek;
    expect(cur()).toBeGreaterThanOrEqual(250);
    await vi.advanceTimersByTimeAsync(300);
    expect(cur()).toBeGreaterThan(250);
  });

  test("pausing does not drop a seek of the user that is loading", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    ctl.setSpeed(10);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    const h2 = holdReplies((c, a) => c === "get_steps" && (a.to as number) - (a.from as number) === 2);
    const seek = ctl.goTo(250);
    ctl.stopPlay();
    await act(async () => h2.release());
    await seek;
    expect(cur()).toBe(250);
  });

  test("a step over during playback is not lost to a tick", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    await ctl.goTo(10);
    ctl.setSpeed(10);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    const h = holdReplies((c) => c === "find_step");
    const over = ctl.stepOver();
    await vi.advanceTimersByTimeAsync(500);
    const stalled = cur();
    expect(stalled).toBeLessThan(20); // playback waited for the answer
    await act(async () => h.release());
    await over;
    expect(cur()).toBeGreaterThan(stalled ?? 0);
  });

  test("a finished run stops at the last step", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    await ctl.goTo(291);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(2000);
    expect(cur()).toBe(293);
    expect(useApp.getState().playing).toBe(false);
  });

  test("a live run keeps waiting at the last readable step and resumes when steps arrive", async () => {
    vi.useFakeTimers();
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    await ctl.goTo(28);
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(1000);
    expect(cur()).toBe(29);
    expect(useApp.getState().playing).toBe(true);
    b.trace.n = 60;
    b.emit({ t: "progress", steps: 60 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(cur()).toBeGreaterThan(29);
    ctl.togglePlay();
  });

  test("play at the end of a finished run starts again from step 0", async () => {
    vi.useFakeTimers();
    await startFixtureRun("recursion");
    await ctl.last();
    ctl.togglePlay();
    await vi.advanceTimersByTimeAsync(250);
    expect(cur()).toBeGreaterThan(0);
    expect(cur()).toBeLessThan(10);
    ctl.togglePlay();
  });
});

describe("files and tabs", () => {
  test("opening a file adds a tab and remembers the path, newest first, without duplicates, at most 8", async () => {
    vi.mocked(readSourceFile).mockResolvedValue("print(1)");
    for (let i = 0; i < 10; i++) await ctl.openPath(`/p/f${i}.py`);
    await ctl.openPath("/p/f3.py"); // already open: only activates the tab
    const s = useApp.getState();
    expect(s.tabs.map((t) => t.name)).toContain("f9.py");
    expect(s.activeId).toBe(s.tabs.find((t) => t.path === "/p/f3.py")?.id);
    expect(s.recent).toHaveLength(8);
    expect(s.recent[0]).toBe("/p/f9.py");
    expect(JSON.parse(localStorage.getItem("stepscope.recent") ?? "[]")).toEqual(s.recent);
    // reopening through a save moves a path to the front
    useApp.setState({ tabs: [{ id: "x", path: "/p/f5.py", name: "f5.py", text: "", dirty: true, rev: 0, disk: "print(1)" }], activeId: "x" });
    await ctl.saveTab("x");
    expect(useApp.getState().recent.filter((p) => p === "/p/f5.py")).toHaveLength(1);
    expect(useApp.getState().recent[0]).toBe("/p/f5.py");
  });

  test("the open dialog opens the picked file, a cancelled dialog does nothing", async () => {
    vi.mocked(open).mockResolvedValueOnce(null);
    await ctl.openFile();
    expect(useApp.getState().tabs).toHaveLength(0);
    vi.mocked(open).mockResolvedValueOnce("/p/a.py");
    vi.mocked(readSourceFile).mockResolvedValueOnce("a = 1");
    await ctl.openFile();
    expect(useApp.getState().tabs[0]).toMatchObject({ path: "/p/a.py", name: "a.py", text: "a = 1", dirty: false, rev: 0, disk: "a = 1" });
  });

  test("a read error is reported and no tab appears", async () => {
    vi.mocked(readSourceFile).mockRejectedValueOnce("forbidden path");
    await ctl.openPath("/nope.py");
    expect(useApp.getState().error).toBe("forbidden path");
    expect(useApp.getState().tabs).toHaveLength(0);
  });

  test("opening a file twice while its read is pending gives one tab, and it is active", async () => {
    const read = held<string>();
    vi.mocked(readSourceFile).mockReturnValue(read.promise);
    const first = ctl.openPath("/p/a.py");
    const second = ctl.openPath("/p/a.py");
    read.resolve("a = 1");
    await Promise.all([first, second]);
    const { tabs, activeId } = useApp.getState();
    expect(tabs.filter((t) => t.path === "/p/a.py")).toHaveLength(1);
    expect(tabs).toHaveLength(1);
    expect(activeId).toBe(tabs[0]?.id);
  });

  test("saving writes the text and clears the dirty flag", async () => {
    useApp.setState({ tabs: [{ id: "x", path: "/p/a.py", name: "a.py", text: "a = 2", dirty: true, rev: 0, disk: null }], activeId: "x" });
    expect(await ctl.saveTab("x")).toBe("/p/a.py");
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/a.py", "a = 2");
    expect(useApp.getState().tabs[0]?.dirty).toBe(false);
  });

  test("saving a new file asks for a path, a cancelled dialog writes nothing", async () => {
    useApp.setState({ tabs: [{ id: "x", path: null, name: "untitled.py", text: "z", dirty: true, rev: 0, disk: null }], activeId: "x" });
    vi.mocked(save).mockResolvedValueOnce(null);
    expect(await ctl.saveTab("x")).toBeNull();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    vi.mocked(save).mockResolvedValueOnce("/p/new.py");
    expect(await ctl.saveTab("x")).toBe("/p/new.py");
    expect(useApp.getState().tabs[0]).toMatchObject({ path: "/p/new.py", name: "new.py", dirty: false, disk: "z" });
  });

  test("closing the tab of the run closes the run: process killed, trace gone, editor free; other tabs do not", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    useApp.setState((s) => ({ tabs: [...s.tabs, { id: "o", path: null, name: "o.py", text: "", dirty: false, rev: 0, disk: null }] }));
    ctl.closeTab("o");
    expect(b.log.some((l) => l.cmd === "close_run")).toBe(false);
    expect(useApp.getState().run).not.toBeNull();
    useApp.setState((s) => ({ tabs: [...s.tabs, { id: "o", path: null, name: "o.py", text: "", dirty: false, rev: 0, disk: null }] }));
    ctl.closeTab("t1");
    expect(useApp.getState().run).toBeNull();
    expect(useApp.getState().snap).toBeNull();
    expect(useApp.getState().layout.size).toBe(0);
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "close_run")).toEqual([{ cmd: "close_run", args: { runId: 1 } }]));
    b.emit({ t: "progress", steps: 9 });
    expect(useApp.getState().run).toBeNull();
  });

  test("closing the last tab does nothing, not even to its run", async () => {
    const b = await startFixtureRun("recursion");
    ctl.closeTab("t1");
    expect(useApp.getState().tabs).toHaveLength(1);
    expect(useApp.getState().run).not.toBeNull();
    expect(b.log.some((l) => l.cmd === "close_run")).toBe(false);
  });

  test("closing: a clean tab closes, a dirty one asks first, the last tab stays", () => {
    useApp.setState({
      tabs: [
        { id: "a", path: null, name: "a.py", text: "", dirty: false, rev: 0, disk: null },
        { id: "b", path: null, name: "b.py", text: "", dirty: true, rev: 0, disk: null },
      ],
      activeId: "b",
    });
    ctl.requestClose("b");
    expect(useApp.getState().closing).toBe("b");
    expect(useApp.getState().tabs).toHaveLength(2);
    ctl.closeTab("b");
    expect(useApp.getState().closing).toBeNull();
    expect(useApp.getState().activeId).toBe("a");
    ctl.requestClose("a");
    expect(useApp.getState().tabs).toHaveLength(1);
  });

  test("editing marks the tab dirty only when the text changes", () => {
    useApp.setState({ tabs: [{ id: "a", path: null, name: "a.py", text: "x", dirty: false, rev: 0, disk: null }], activeId: "a" });
    ctl.editTab("a", "x");
    expect(useApp.getState().tabs[0]?.dirty).toBe(false);
    ctl.editTab("a", "xy");
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "xy", dirty: true, rev: 1 });
  });
});

const held = <T,>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};
const closes = (b: { log: { cmd: string; args: Record<string, unknown> }[] }): unknown[] =>
  b.log.filter((l) => l.cmd === "close_run").map((l) => l.args.runId);

describe("saving never loses newer work (review frontend#0, frontend#1)", () => {
  const clean = { id: "t1", path: "/p/main.py", name: "main.py", text: "rev 1", dirty: false, rev: 0, disk: "rev 1" };

  test("Run does not rewrite a clean tab, and does not run it when the file changed on disk", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [clean], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("rev 2");
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().conflict).toBe("t1");
  });

  test("Run of a dirty tab whose file changed on disk does not overwrite it: conflict, buffer kept", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ ...clean, text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("theirs");
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().conflict).toBe("t1");
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "mine", dirty: true });
    expect(useApp.getState().starting).toBeNull();
  });

  test("Run of an unchanged clean tab writes nothing and starts", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [clean], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("rev 1");
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test("saving a dirty tab over a changed file asks first; overwrite writes, reload takes the disk text", async () => {
    useApp.setState({ tabs: [{ ...clean, text: "mine", dirty: true, rev: 1 }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("rev 2");
    expect(await ctl.saveTab("t1")).toBeNull();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(useApp.getState().conflict).toBe("t1");
    expect(await ctl.saveTab("t1", false, true)).toBe("/p/main.py");
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "mine");
    useApp.setState({ conflict: "t1" });
    await ctl.reloadTab("t1");
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "rev 2", disk: "rev 2", dirty: false });
    expect(useApp.getState().conflict).toBeNull();
  });

  const EACCES = "failed to open file at path: /p/main.py with error: Permission denied (os error 13)";

  test("Run of a dirty tab whose file cannot be read does not overwrite it: draft kept, conflict dialog, nothing starts", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ ...clean, text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockRejectedValue(EACCES);
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().conflict).toBe("t1");
    expect(useApp.getState().error).toBe(EACCES);
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "mine", dirty: true });
    expect(useApp.getState().starting).toBeNull();
  });

  test("Run of a dirty tab whose file is missing writes it", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ ...clean, text: "mine", dirty: true, rev: 1, disk: "old" }], activeId: "t1" });
    vi.mocked(readSourceFile).mockRejectedValue("failed to open file at path: /p/main.py with error: No such file or directory (os error 2)");
    await ctl.run();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "mine");
    expect(startRun).toHaveBeenCalled();
  });

  test("a save over an unreadable file asks first; an explicit overwrite writes", async () => {
    useApp.setState({ tabs: [{ ...clean, text: "mine", dirty: true, rev: 1 }], activeId: "t1" });
    vi.mocked(readSourceFile).mockRejectedValue(EACCES);
    expect(await ctl.saveTab("t1")).toBeNull();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(useApp.getState().conflict).toBe("t1");
    expect(await ctl.saveTab("t1", false, true)).toBe("/p/main.py");
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "mine");
  });

  test("an edit made while the write is pending keeps the tab dirty, and Run does not start", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ ...clean, text: "A", dirty: true, rev: 1 }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("rev 1");
    const write = held<undefined>();
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(write.promise as never);
    const running = ctl.run();
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "A"));
    ctl.editTab("t1", "B");
    write.resolve(undefined);
    await running;
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "B", dirty: true, disk: "A" });
    expect(startRun).not.toHaveBeenCalled();
  });

  test("two saves of one tab write in order", async () => {
    useApp.setState({ tabs: [{ ...clean, text: "A", dirty: true, rev: 1 }], activeId: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("rev 1");
    const first = held<undefined>();
    vi.mocked(writeTextFileAtomic).mockReturnValueOnce(first.promise as never);
    const a = ctl.saveTab("t1");
    await vi.waitFor(() => expect(writeTextFileAtomic).toHaveBeenCalledTimes(1));
    ctl.editTab("t1", "B");
    vi.mocked(readSourceFile).mockResolvedValue("A");
    const b = ctl.saveTab("t1");
    await new Promise((r) => setTimeout(r, 10));
    expect(writeTextFileAtomic).toHaveBeenCalledTimes(1);
    first.resolve(undefined);
    await Promise.all([a, b]);
    expect(vi.mocked(writeTextFileAtomic).mock.calls.map((c) => c[1])).toEqual(["A", "B"]);
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "B", dirty: false, disk: "B" });
  });
});

describe("reloading a tab that has a trace (review 3)", () => {
  test("Reload from disk discards the trace of that tab first, so the trace and the text agree (F6)", async () => {
    const b = await startFixtureRun("recursion");
    useApp.setState({ conflict: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("new text");
    await ctl.reloadTab("t1");
    expect(useApp.getState().run).toBeNull();
    expect(useApp.getState().snap).toBeNull();
    await vi.waitFor(() => expect(b.log.some((l) => l.cmd === "close_run")).toBe(true));
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "new text", dirty: false });
  });

  test("a Reload that was cancelled meanwhile keeps the trace and the buffer", async () => {
    const b = await startFixtureRun("recursion");
    useApp.setState({ conflict: "t1" });
    const text = useApp.getState().tabs[0]?.text;
    let release!: (t: string) => void;
    vi.mocked(readSourceFile).mockReturnValueOnce(new Promise<string>((r) => (release = r)));
    const reloading = ctl.reloadTab("t1");
    ctl.cancelConflict();
    release("new text");
    await reloading;
    expect(useApp.getState().run).not.toBeNull();
    expect(b.log.some((l) => l.cmd === "close_run")).toBe(false);
    expect(useApp.getState().tabs[0]?.text).toBe(text);
  });

  test("a Reload whose tab got another path meanwhile keeps the buffer and the trace", async () => {
    await startFixtureRun("recursion");
    useApp.setState({ conflict: "t1" });
    const before = useApp.getState().tabs[0];
    let release!: (t: string) => void;
    vi.mocked(readSourceFile).mockReturnValueOnce(new Promise<string>((r) => (release = r)));
    const reloading = ctl.reloadTab("t1");
    useApp.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === "t1" ? { ...t, path: "/p/other.py" } : t)) }));
    release("new text");
    await reloading;
    expect(useApp.getState().tabs[0]).toMatchObject({ text: before?.text, disk: before?.disk, path: "/p/other.py" });
    expect(useApp.getState().run).not.toBeNull();
  });

  test("a failed read keeps the trace", async () => {
    await startFixtureRun("recursion");
    vi.mocked(readSourceFile).mockRejectedValue("gone");
    await ctl.reloadTab("t1");
    expect(useApp.getState().run).not.toBeNull();
    expect(useApp.getState().error).toBe("gone");
  });
});

describe("a folder opened as a project (F3)", () => {
  const tab = (path: string, id = "t1") => ({ id, path, name: path.split("/").pop() ?? path, text: "x = 1", dirty: false, rev: 0, disk: null });
  const runCfg = async (): Promise<unknown> => {
    await ctl.run();
    return vi.mocked(startRun).mock.calls[0]?.[0];
  };

  test("Open folder asks for a directory, with recursive access, and keeps it as the project", async () => {
    vi.mocked(open).mockResolvedValueOnce("/proj");
    await ctl.openFolder();
    expect(open).toHaveBeenCalledWith({ directory: true, multiple: false, recursive: true });
    expect(useApp.getState().project).toEqual({ root: "/proj", entry: null });
    vi.mocked(open).mockResolvedValueOnce(null); // cancelled: the project stays
    await ctl.openFolder();
    expect(useApp.getState().project).toEqual({ root: "/proj", entry: null });
  });

  test.each([["{"], ["{}"], ['["/p/a.py", 3, null]']])("a corrupt recent list (%s) is tolerated: the sample tab shows and only the strings are kept (D3)", async (stored) => {
    localStorage.setItem("stepscope.recent", stored);
    await ctl.initTabs();
    const s = useApp.getState();
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ path: null, name: "untitled.py" });
    expect(s.recent).toEqual(stored.startsWith("[") ? ["/p/a.py"] : []);
  });

  test("opening a folder closes the untouched untitled sample, and keeps an edited one or a saved file (CA4b, Q12)", async () => {
    const folder = async (): Promise<void> => {
      vi.mocked(open).mockResolvedValueOnce("/proj");
      await ctl.openFolder();
    };
    await ctl.initTabs();
    const sample = useApp.getState().tabs[0];
    expect(sample).toMatchObject({ name: "untitled.py", path: null, dirty: false });
    await folder();
    expect(useApp.getState().tabs).toEqual([]);
    expect(useApp.getState().project?.root).toBe("/proj");
    // the sample next to a file: it goes, the file becomes the active tab
    useApp.setState({ tabs: [tab("/proj/main.py", "t9"), { ...sample, id: "t10" }] as never, activeId: "t10", project: null });
    await folder();
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["t9"]);
    expect(useApp.getState().activeId).toBe("t9");
    // the sample was edited: it stays
    useApp.setState({ tabs: [{ ...sample, id: "t11" }] as never, activeId: "t11", project: null });
    ctl.editTab("t11", "x = 1\n");
    await folder();
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["t11"]);
    expect(useApp.getState().activeId).toBe("t11");
  });

  test("a project path takes the separator of the root", () => {
    expect(ctl.projectPath("/proj", "pkg/mod.py")).toBe("/proj/pkg/mod.py");
    expect(ctl.projectPath("/proj/", "main.py")).toBe("/proj/main.py");
    expect(ctl.projectPath("C:\\proj", "pkg/mod.py")).toBe("C:\\proj\\pkg\\mod.py");
  });

  test("the listing of a folder that is no longer the project is dropped", async () => {
    backendFor("recursion");
    const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "list_project_files" ? Promise.resolve({ files: ["a.py"], truncated: false }) : impl(cmd, args)) as never);
    useApp.setState({ project: { root: "/old", entry: null } });
    const late = ctl.loadProjectFiles("/old");
    useApp.setState({ project: { root: "/new", entry: null } });
    await late;
    expect(useApp.getState().projectFiles).toBeNull();
    await ctl.loadProjectFiles("/new");
    expect(useApp.getState().projectFiles).toEqual({ root: "/new", files: ["a.py"], truncated: false });
  });

  test("the top bar has an Open folder button", async () => {
    vi.mocked(open).mockResolvedValueOnce("/proj");
    render(<TopBar />);
    await act(async () => screen.getByRole("button", { name: "Open folder" }).click());
    expect(useApp.getState().project?.root).toBe("/proj");
  });

  test("(a) the active tab inside the project runs in project mode, rooted at the project", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [tab("/proj/pkg/main.py")], activeId: "t1", project: { root: "/proj", entry: null } });
    const cfg = await runCfg();
    expect(cfg).toEqual({ ...(shared("run-config.json") as object), entry: "/proj/pkg/main.py", root: "/proj", single_file: false });
  });

  test("(a) a Windows path inside the project is inside too", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [tab("C:\\proj\\main.py")], activeId: "t1", project: { root: "C:\\proj", entry: null } });
    expect(await runCfg()).toMatchObject({ entry: "C:\\proj\\main.py", root: "C:\\proj", single_file: false });
  });

  test("(b) a tab outside the project root runs as a single file, a sibling folder with the same prefix included", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [tab("/p/main.py")], activeId: "t1", project: { root: "/proj", entry: null } });
    expect(await runCfg()).toMatchObject({ entry: "/p/main.py", root: "/p", single_file: true });
    vi.mocked(startRun).mockClear();
    useApp.setState({ tabs: [tab("/proj2/main.py")], activeId: "t1" });
    expect(await runCfg()).toMatchObject({ entry: "/proj2/main.py", root: "/proj2", single_file: true });
  });

  test("(c) without a project, or outside it, the config is exactly the shared single-file example", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [tab("/p/main.py")], activeId: "t1" });
    expect(await runCfg()).toEqual(shared("run-config.json"));
    vi.mocked(startRun).mockClear();
    useApp.setState({ project: { root: "/elsewhere", entry: null } });
    expect(await runCfg()).toEqual(shared("run-config.json"));
  });

  test("the pinned entry is the file that runs, when it has a tab in the project", async () => {
    backendFor("recursion");
    vi.mocked(readSourceFile).mockResolvedValue("x = 1"); // both files exist
    useApp.setState({
      tabs: [{ ...tab("/proj/util.py", "t1"), disk: "x = 1" }, { ...tab("/proj/main.py", "t2"), disk: "x = 1" }],
      activeId: "t1",
      project: { root: "/proj", entry: "/proj/main.py" },
    });
    expect(await runCfg()).toMatchObject({ entry: "/proj/main.py", root: "/proj", single_file: false });
    expect(useApp.getState().run?.entryTab).toBe("t2");
  });
});

describe("the other files of a project are saved or checked before Run (F3, F6, M3)", () => {
  const T = (id: string, path: string, text: string, disk: string | null, dirty = false) => ({ id, path, name: path.split("/").pop() ?? path, text, dirty, rev: dirty ? 1 : 0, disk });
  const MAIN = "import util\n";
  /** What is on disk, by path. */
  const onDisk = (files: Record<string, string>): void => {
    vi.mocked(readSourceFile).mockImplementation(async (p) => files[p] ?? Promise.reject("failed to open file at path: " + p + " with error: No such file or directory (os error 2)"));
  };
  const project = { root: "/proj", entry: null };

  test("a dirty tab of the project is written before start_run, a clean one that matches the disk is not", async () => {
    backendFor("recursion");
    useApp.setState({
      tabs: [T("t1", "/proj/main.py", MAIN, MAIN), T("t2", "/proj/util.py", "x = 2\n", "x = 1\n", true), T("t3", "/proj/pkg/clean.py", "c\n", "c\n")],
      activeId: "t1",
      project,
    });
    onDisk({ "/proj/main.py": MAIN, "/proj/util.py": "x = 1\n", "/proj/pkg/clean.py": "c\n" });
    await ctl.run();
    expect(writeTextFileAtomic).toHaveBeenCalledTimes(1);
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/proj/util.py", "x = 2\n");
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(vi.mocked(writeTextFileAtomic).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(startRun).mock.invocationCallOrder[0] ?? 0);
    expect(useApp.getState().tabs.find((t) => t.id === "t2")).toMatchObject({ dirty: false, disk: "x = 2\n" });
  });

  test("a file of the project that changed on disk opens the conflict dialog and nothing starts", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [T("t1", "/proj/main.py", MAIN, MAIN), T("t2", "/proj/util.py", "x = 1\n", "x = 1\n")], activeId: "t1", project });
    onDisk({ "/proj/main.py": MAIN, "/proj/util.py": "x = 99\n" });
    await ctl.run();
    expect(useApp.getState().conflict).toBe("t2");
    expect(startRun).not.toHaveBeenCalled();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
  });

  test("a dirty file of the project that changed on disk is not overwritten: the conflict dialog opens", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [T("t1", "/proj/main.py", MAIN, MAIN), T("t2", "/proj/util.py", "x = 2\n", "x = 1\n", true)], activeId: "t1", project });
    onDisk({ "/proj/main.py": MAIN, "/proj/util.py": "x = 99\n" });
    await ctl.run();
    expect(useApp.getState().conflict).toBe("t2");
    expect(startRun).not.toHaveBeenCalled();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
  });

  test("tabs outside the project, untitled tabs and runs without a project are left alone", async () => {
    backendFor("recursion");
    const tabs = [
      T("t1", "/proj/main.py", MAIN, MAIN),
      T("t2", "/elsewhere/x.py", "x = 2\n", "x = 1\n", true),
      { ...T("t3", "/x", "u\n", null, true), path: null, name: "untitled.py" },
    ];
    onDisk({ "/proj/main.py": MAIN });
    useApp.setState({ tabs, activeId: "t1", project });
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).toHaveBeenCalledTimes(1);
    // no project: a single-file run, the other dirty tab of the same folder is not touched
    vi.mocked(startRun).mockClear();
    useApp.setState({ tabs: [T("t1", "/proj/main.py", MAIN, MAIN), T("t2", "/proj/util.py", "x = 2\n", "x = 1\n", true)], activeId: "t1", project: null });
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).toHaveBeenCalledTimes(1);
  });
});

describe("the traced source of a file that has no tab (F3, M4)", () => {
  const main = { id: "t1", path: "/project/main.py", name: "main.py", text: "import util\ntotal = util.double(2)\nprint(total)\n", dirty: false, rev: 0, disk: "import util\ntotal = util.double(2)\nprint(total)\n" };
  const UTIL = "def double(x):\n    return x * 2\n";
  /** The project fixture, run from main.py with only that tab open. */
  async function started(extra: object[] = []): Promise<Backend> {
    const b = await startFixtureRun("project");
    useApp.setState({ tabs: [main, ...extra] as never, activeId: "t1" });
    return b;
  }
  const traceTabs = () => useApp.getState().tabs.filter((t) => t.trace);

  test("stepping into util.py opens a read-only trace tab with its source and shows it", async () => {
    await started();
    await act(() => ctl.goTo(7)); // util.py, line 2
    const [tab] = traceTabs();
    expect(tab).toMatchObject({ path: null, name: "util.py", text: UTIL, dirty: false, trace: { file_id: 1 } });
    expect(useApp.getState().activeId).toBe(tab?.id);
    await act(() => ctl.goTo(9)); // back in main.py
    expect(useApp.getState().activeId).toBe("t1");
    await act(() => ctl.goTo(3)); // util.py again: the same tab
    expect(traceTabs()).toHaveLength(1);
    expect(useApp.getState().activeId).toBe(tab?.id);
  });

  test("a file that reaches run.files after its step gets its tab then (H13)", async () => {
    const b = await startFixtureRun("project", { live: true });
    useApp.setState({ tabs: [main], activeId: "t1" });
    // the first get_files reply listed file 0 only
    useApp.setState((s) => (s.run ? { run: { ...s.run, files: s.run.files.filter((f) => f.id === 0) } } : s));
    await act(() => ctl.goTo(7)); // util.py: not listed yet, so no tab shows it
    expect(useApp.getState().activeId).toBe("t1");
    expect(traceTabs()).toHaveLength(0);
    const files = holdReplies((cmd) => cmd === "get_files");
    b.emit({ t: "progress", steps: b.trace.n });
    await vi.waitFor(() => expect(files.held).toHaveLength(1));
    files.release();
    await vi.waitFor(() => expect(useApp.getState().run?.files).toHaveLength(2));
    const [tab] = traceTabs();
    expect(tab).toMatchObject({ trace: { file_id: 1 }, text: UTIL });
    expect(useApp.getState().activeId).toBe(tab?.id);
  });

  test("a tab of the file with the traced text is used, a tab whose text differs is not", async () => {
    await started([{ id: "t2", path: "/project/util.py", name: "util.py", text: UTIL, dirty: false, rev: 0, disk: UTIL }]);
    await act(() => ctl.goTo(7));
    expect(useApp.getState().activeId).toBe("t2");
    expect(traceTabs()).toHaveLength(0);
    useApp.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === "t2" ? { ...t, text: UTIL + "# edited\n", dirty: true } : t)), activeId: "t1" }));
    await act(() => ctl.goTo(9));
    await act(() => ctl.goTo(7));
    expect(traceTabs()).toHaveLength(1);
    expect(useApp.getState().activeId).toBe(traceTabs()[0]?.id);
  });

  test("a CRLF file on disk does not make its own tab look different from the traced source", async () => {
    await started([{ id: "t2", path: "/project/util.py", name: "util.py", text: UTIL.replaceAll("\n", "\r\n"), dirty: false, rev: 0, disk: null }]);
    await act(() => ctl.goTo(7));
    expect(useApp.getState().activeId).toBe("t2");
    expect(traceTabs()).toHaveLength(0);
  });

  test("a UTF-8 BOM in the traced source (the tab text has none) does not make a file look different, entry or module", async () => {
    await started([{ id: "t2", path: "/project/util.py", name: "util.py", text: UTIL, dirty: false, rev: 0, disk: UTIL }]);
    useApp.setState((s) => (s.run ? { run: { ...s.run, files: s.run.files.map((f) => ({ ...f, source: "\ufeff" + f.source })) } } : s));
    await act(() => ctl.goTo(9)); // main.py, the entry
    expect(useApp.getState().activeId).toBe("t1");
    await act(() => ctl.goTo(7)); // util.py, a module
    expect(useApp.getState().activeId).toBe("t2");
    await act(() => ctl.goTo(10));
    expect(useApp.getState().activeId).toBe("t1");
    expect(traceTabs()).toHaveLength(0);
  });

  test("a BOM in the traced source is not in the trace tab text, and an editor change cannot make the trace tab dirty (M4.1)", async () => {
    await started();
    useApp.setState((s) => (s.run ? { run: { ...s.run, files: s.run.files.map((f) => (f.id === 1 ? { ...f, source: "\ufeff" + f.source } : f)) } } : s));
    await act(() => ctl.goTo(7)); // util.py: no tab has its text, so a trace tab opens
    const [tab] = traceTabs();
    expect(tab?.text).toBe(UTIL);
    // what the editor's onChange does after Monaco drops the BOM and setValue runs on the read-only editor
    ctl.editTab(tab?.id ?? "", UTIL);
    ctl.editTab(tab?.id ?? "", UTIL + "# typed\n");
    expect(traceTabs()[0]).toMatchObject({ text: UTIL, dirty: false, rev: 0 });
    expect(await ctl.requestQuit()).toBe(true);
    expect(useApp.getState().quitting).toBe(false);
  });

  test("a breakpoint on a trace tab is a breakpoint of its file: F8 finds it, and it is kept for the run", async () => {
    const b = await started();
    await act(() => ctl.goTo(7)); // util.py, line 2
    const id = useApp.getState().activeId;
    ctl.toggleBreakpoint(id, 2);
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 2 }]);
    await act(() => ctl.goTo(0));
    await act(() => ctl.jumpBreakpoint("next"));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual({ kind: "breakpoint", direction: "next", breakpoints: [{ file_id: 1, line: 2 }], from: 0 });
    expect(cur()).toBe(7);
    expect(useApp.getState().activeId).toBe(id);
    // closing the trace tab and stepping in again opens it with its breakpoints
    await act(() => ctl.goTo(9));
    ctl.closeTab(id);
    await act(() => ctl.goTo(7));
    expect(useApp.getState().activeId).toBe(id);
    expect(useApp.getState().breakpoints[id]).toEqual([2]);
    // they go with the trace
    await act(() => ctl.discardTrace());
    expect(useApp.getState().breakpoints[id]).toBeUndefined();
  });

  test("opening the real file closes its trace tab when the text is the same, and keeps both when it differs (H12)", async () => {
    await started();
    await act(() => ctl.goTo(7)); // util.py: a trace tab opens
    const traceId = useApp.getState().activeId;
    ctl.toggleBreakpoint(traceId, 3);
    vi.mocked(readSourceFile).mockResolvedValue(UTIL + "# edited\n");
    await ctl.openPath("/project/util.py"); // another text: both tabs stay
    expect(useApp.getState().tabs.filter((t) => t.name.startsWith("util.py"))).toHaveLength(2);
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 3 }]);
    const real = useApp.getState().tabs.find((t) => t.path === "/project/util.py");
    ctl.closeTab(real?.id ?? "");
    vi.mocked(readSourceFile).mockResolvedValue(UTIL);
    await ctl.openPath("/project/util.py"); // the traced text: the trace tab goes, its breakpoint moves
    const utils = useApp.getState().tabs.filter((t) => t.name.startsWith("util.py"));
    expect(utils).toHaveLength(1);
    expect(utils[0]?.path).toBe("/project/util.py");
    expect(utils[0]?.trace).toBeUndefined();
    expect(useApp.getState().activeId).toBe(utils[0]?.id);
    expect(useApp.getState().breakpoints[traceId]).toBeUndefined();
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 3 }]);
  });

  test("editing a tab of the file back to the traced text closes its trace tab (H12)", async () => {
    await started([{ id: "t2", path: "/project/util.py", name: "util.py", text: UTIL + "# edited\n", dirty: true, rev: 0, disk: UTIL }]);
    await act(() => ctl.goTo(7));
    expect(traceTabs()).toHaveLength(1);
    ctl.editTab("t2", UTIL);
    expect(traceTabs()).toHaveLength(0);
    expect(useApp.getState().activeId).toBe("t2");
  });

  test("saving an untitled tab with the traced text as the traced path closes the trace tab and moves its breakpoints", async () => {
    await started([{ id: "t2", path: null, name: "untitled.py", text: UTIL, dirty: true, rev: 1, disk: null }]);
    await act(() => ctl.goTo(7)); // util.py: no tab has its path, so a trace tab opens
    const traceId = traceTabs()[0]?.id ?? "";
    ctl.toggleBreakpoint(traceId, 3);
    vi.mocked(save).mockResolvedValueOnce("/project/util.py");
    expect(await ctl.saveTab("t2")).toBe("/project/util.py");
    expect(traceTabs()).toHaveLength(0);
    expect(useApp.getState().tabs.find((t) => t.id === "t2")).toMatchObject({ path: "/project/util.py", dirty: false });
    expect(useApp.getState().activeId).toBe("t2");
    expect(useApp.getState().breakpoints[traceId]).toBeUndefined();
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 3 }]);
  });

  test("saving an untitled tab with another text keeps the trace tab", async () => {
    await started([{ id: "t2", path: null, name: "untitled.py", text: UTIL + "# edited\n", dirty: true, rev: 1, disk: null }]);
    await act(() => ctl.goTo(7));
    vi.mocked(save).mockResolvedValueOnce("/project/util.py");
    await ctl.saveTab("t2");
    expect(traceTabs()).toHaveLength(1);
  });

  test("reloading a tab from disk with the traced text closes its trace tab and moves its breakpoints", async () => {
    await started([{ id: "t2", path: "/project/util.py", name: "util.py", text: UTIL + "# edited\n", dirty: true, rev: 1, disk: UTIL }]);
    await act(() => ctl.goTo(7)); // the tab has another text: a trace tab opens
    const traceId = traceTabs()[0]?.id ?? "";
    ctl.toggleBreakpoint(traceId, 3);
    vi.mocked(readSourceFile).mockResolvedValue(UTIL);
    await ctl.reloadTab("t2");
    expect(traceTabs()).toHaveLength(0);
    expect(useApp.getState().activeId).toBe("t2");
    expect(useApp.getState().breakpoints[traceId]).toBeUndefined();
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 3 }]);
  });

  test("a refresh of the files does not pull the user back from a tab they chose, when the shown step's file was listed", async () => {
    const b = await startFixtureRun("project", { live: true });
    const util = { id: "t2", path: "/project/util.py", name: "util.py", text: UTIL, dirty: false, rev: 0, disk: UTIL };
    useApp.setState({ tabs: [main, util] as never, activeId: "t1" });
    const files = holdReplies((cmd) => cmd === "get_files");
    b.emit({ t: "progress", steps: b.trace.n });
    await vi.waitFor(() => expect(files.held).toHaveLength(1));
    ctl.activateTab("t2"); // step 0 is in main.py, the user looks at util.py
    files.release();
    await new Promise((r) => setTimeout(r, 20)); // the reply is applied
    expect(useApp.getState().activeId).toBe("t2");
  });

  test("the breakpoints of a trace tab that was closed go with the trace", async () => {
    await started();
    await act(() => ctl.goTo(7));
    const id = useApp.getState().activeId;
    ctl.toggleBreakpoint(id, 2);
    await act(() => ctl.goTo(9));
    ctl.closeTab(id);
    expect(useApp.getState().breakpoints[id]).toEqual([2]);
    await act(() => ctl.discardTrace());
    expect(useApp.getState().breakpoints[id]).toBeUndefined();
  });

  test("a line click in a trace tab asks for the line of its file", async () => {
    const b = await started();
    await act(() => ctl.goTo(7));
    await act(() => ctl.jumpToLine(1, "prev"));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toEqual({ kind: "line", direction: "prev", file_id: 1, line: 1, from: 7 });
    expect(cur()).toBe(3);
  });

  test("the trace tabs go when the trace is discarded or a new run starts, and the entry tab comes back", async () => {
    await started();
    await act(() => ctl.goTo(7));
    expect(traceTabs()).toHaveLength(1);
    await act(() => ctl.discardTrace());
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(useApp.getState().activeId).toBe("t1");
  });

  test("a trace tab is never saved, and Run on it runs the entry tab", async () => {
    await started();
    await act(() => ctl.goTo(7));
    const id = useApp.getState().activeId;
    expect(await ctl.saveTab(id)).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    vi.mocked(startRun).mockClear();
    vi.mocked(readSourceFile).mockResolvedValue(main.text);
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/project/main.py" });
    expect(traceTabs()).toHaveLength(0); // the new run starts without the old trace tabs
  });

  test("the top bar marks the trace tab, can close it, and does not offer to save it", async () => {
    await started();
    render(<TopBar />);
    await act(() => ctl.goTo(7));
    expect(screen.getByRole("tab", { name: /util\.py \(trace\)/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    // main.py is the only file tab: it cannot be closed, the trace tab can
    expect(screen.getAllByRole("button", { name: "Close tab" })).toHaveLength(1);
    await act(async () => screen.getByRole("button", { name: "Close tab" }).click());
    expect(traceTabs()).toHaveLength(0);
    expect(useApp.getState().activeId).toBe("t1");
  });

  test("the label of a trace tab follows the language when it is switched", async () => {
    onTestFinished(() => void i18n.changeLanguage("en"));
    await started();
    render(<TopBar />);
    await act(() => ctl.goTo(7));
    expect(screen.getByRole("tab", { name: /util\.py \(trace\)/ })).toBeInTheDocument();
    await act(() => i18n.changeLanguage("it"));
    expect(screen.getByRole("tab", { name: /util\.py \(traccia\)/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /\(trace\)/ })).toBeNull();
  });

  test("closing the entry tab drops the trace and its trace tabs with it; the last tab of its own cannot be closed", async () => {
    await started();
    await act(() => ctl.goTo(7));
    ctl.closeTab("t1");
    expect(useApp.getState().tabs.map((t) => t.id)).toContain("t1"); // t1 is the only file tab
    useApp.setState((s) => ({ tabs: [...s.tabs, { id: "t9", path: "/project/other.py", name: "other.py", text: "", dirty: false, rev: 0, disk: "" }] }));
    ctl.closeTab("t1");
    expect(useApp.getState().tabs.map((t) => t.id)).toEqual(["t9"]);
    expect(useApp.getState().activeId).toBe("t9");
    expect(useApp.getState().run).toBeNull();
  });
});

describe("a launch that has not answered yet (review frontend#2, integration#6)", () => {
  const tab = { id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" };
  async function pending(): Promise<{ b: ReturnType<typeof backendFor>; reply: (id: number) => void; launch: Promise<void> }> {
    const b = backendFor("recursion");
    const start = held<number>();
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return start.promise;
    });
    vi.mocked(readSourceFile).mockResolvedValue("x");
    useApp.setState({ tabs: [tab, { ...tab, id: "t2", path: null, name: "o.py" }], activeId: "t1" });
    const launch = ctl.run();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalled());
    return { b, reply: start.resolve, launch };
  }

  test("closing the entry tab cancels it: the run id that comes back is closed and not attached", async () => {
    const { b, reply, launch } = await pending();
    expect(useApp.getState().starting).toBe("t1");
    ctl.closeTab("t1");
    expect(useApp.getState().starting).toBeNull();
    reply(7);
    await launch;
    expect(closes(b)).toEqual([7]);
    expect(useApp.getState().run).toBeNull();
  });

  test("Stop cancels it, and the button is enabled while it is pending", async () => {
    render(<TopBar />);
    const { b, reply, launch } = await pending();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
    await ctl.stop();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    reply(8);
    await launch;
    expect(closes(b)).toEqual([8]);
    expect(useApp.getState().run).toBeNull();
  });

  test("closing a tab that is not the entry tab leaves the launch alone", async () => {
    const { b, reply, launch } = await pending();
    ctl.closeTab("t2");
    expect(useApp.getState().starting).toBe("t1");
    reply(9);
    await launch;
    expect(useApp.getState().run).toMatchObject({ id: 9, entryTab: "t1" });
    expect(closes(b)).toEqual([]);
  });

  test("Reload from disk of the entry tab during the launch cancels it: no run attached, its id closed", async () => {
    const { b, reply, launch } = await pending();
    useApp.setState({ conflict: "t1" });
    vi.mocked(readSourceFile).mockResolvedValue("x = 9");
    await ctl.reloadTab("t1");
    expect(useApp.getState().starting).toBeNull();
    reply(7);
    await launch;
    expect(closes(b)).toEqual([7]);
    expect(useApp.getState().run).toBeNull();
    expect(useApp.getState().tabs[0]).toMatchObject({ text: "x = 9", dirty: false });
  });

  test("a second Run while the first start is pending: the first reply is closed, the newer run stays", async () => {
    const b = backendFor("recursion");
    const first = held<number>();
    vi.mocked(startRun)
      .mockImplementationOnce(async (_cfg, onEvent) => {
        b.emit = onEvent;
        return first.promise;
      })
      .mockImplementationOnce(async () => 8);
    vi.mocked(readSourceFile).mockResolvedValue("x");
    useApp.setState({ tabs: [tab], activeId: "t1" });
    const one = ctl.run();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    await ctl.run();
    expect(useApp.getState().run).toMatchObject({ id: 8, entryTab: "t1" });
    first.resolve(7);
    await one;
    expect(closes(b)).toEqual([7]);
    expect(useApp.getState().run).toMatchObject({ id: 8, entryTab: "t1" });
    expect(useApp.getState().starting).toBeNull();
  });

  test("a launch that is not cancelled attaches its run and clears the pending state", async () => {
    const { b, reply, launch } = await pending();
    reply(9);
    await launch;
    expect(useApp.getState().run).toMatchObject({ id: 9, entryTab: "t1" });
    expect(useApp.getState().starting).toBeNull();
    expect(closes(b)).toEqual([]);
  });
});

describe("a launch cancelled while its source is being hashed", () => {
  /** A finished run is on screen and playing; Run is pressed and its hash is still pending. */
  async function hashing(): Promise<{ b: ReturnType<typeof backendFor>; hash: ReturnType<typeof held<string>>; launch: Promise<void>; shown: ReturnType<typeof useApp.getState> }> {
    const b = await startFixtureRun("recursion");
    useApp.setState({ playing: true });
    const shown = useApp.getState();
    const hash = held<string>();
    vi.mocked(sha256Hex).mockClear().mockReturnValueOnce(hash.promise);
    vi.mocked(startRun).mockClear();
    b.log.length = 0;
    const launch = ctl.run();
    await vi.waitFor(() => expect(sha256Hex).toHaveBeenCalled());
    return { b, hash, launch, shown };
  }

  test("Stop during the hash keeps the trace on screen: nothing cleared, nothing closed, nothing started", async () => {
    const { b, hash, launch, shown } = await hashing();
    await ctl.stop();
    hash.resolve("0".repeat(64));
    await launch;
    expect(useApp.getState().run).toBe(shown.run);
    expect(useApp.getState().cur).toBe(shown.cur);
    expect(useApp.getState().playing).toBe(true);
    expect(closes(b)).toEqual([]);
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
  });

  test("a newer Run during the hash wins: the old launch neither clears it nor closes anything", async () => {
    const { b, hash, launch } = await hashing();
    vi.mocked(startRun).mockImplementationOnce(async () => 2);
    await ctl.run();
    expect(useApp.getState().run).toMatchObject({ id: 2 });
    hash.resolve("0".repeat(64));
    await launch;
    expect(useApp.getState().run).toMatchObject({ id: 2 });
    expect(closes(b)).toEqual([]); // start_run retires the old run in Rust; the stale launch closes nothing
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(useApp.getState().starting).toBeNull();
  });
});

describe("input requests of the run (F9, F36)", () => {
  const sent = (b: { log: { cmd: string; args: Record<string, unknown> }[] }): Record<string, unknown>[] =>
    b.log.filter((l) => l.cmd === "send_input").map((l) => l.args);
  const queue = (): string[] | undefined => useApp.getState().run?.inputs;

  test("an input_request is kept as a prompt in the queue of the run", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    expect(queue()).toEqual(["Name? "]);
    expect(useApp.getState().run?.status).toBe("input");
    b.emit({ t: "progress", steps: b.trace.n });
    expect(useApp.getState().run?.status).toBe("input"); // a progress event does not answer the request
    b.emit({ t: "input_request", prompt: "Age? " });
    expect(queue()).toEqual(["Name? ", "Age? "]);
  });

  test("submitInput sends once, even when pressed twice, then takes the prompt off the queue", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    const reply = holdReplies((cmd) => cmd === "send_input");
    const first = submitInput("Ada");
    const second = submitInput("Ada");
    expect(sent(b)).toEqual([{ runId: 1, value: "Ada" }]);
    expect(queue()).toEqual(["Name? "]); // kept until Rust accepts the answer
    reply.release();
    await Promise.all([first, second]);
    expect(sent(b)).toHaveLength(1);
    expect(queue()).toEqual([]);
    expect(useApp.getState().run?.status).toBe("running");
  });

  test("with two prompts pending, an answer leaves the next one and the status stays input", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "a? " });
    b.emit({ t: "input_request", prompt: "b? " });
    await submitInput("1");
    expect(queue()).toEqual(["b? "]);
    expect(useApp.getState().run?.status).toBe("input");
  });

  test("sendEof sends a null value", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    await sendEof();
    expect(sent(b)).toEqual([{ runId: 1, value: null }]);
    expect(queue()).toEqual([]);
  });

  test("nothing is sent when no request is pending", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await submitInput("x");
    await sendEof();
    expect(sent(b)).toEqual([]);
  });

  test("a rejected send keeps the queue, reports the error and can be tried again", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    const reply = holdReplies((cmd) => cmd === "send_input");
    const sending = submitInput("Ada");
    reply.release(true);
    await sending;
    expect(queue()).toEqual(["Name? "]);
    expect(useApp.getState().error).toBe("unknown run");
    expect(useApp.getState().run?.status).toBe("input");
    await submitInput("Ada");
    expect(sent(b)).toHaveLength(2);
    expect(queue()).toEqual([]);
  });

  test("done and Stop clear the queue", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    await ctl.stop();
    expect(queue()).toEqual([]);
    b.emit({ t: "input_request", prompt: "Again? " });
    b.emit({ t: "done", status: "ok", steps: b.trace.n });
    expect(queue()).toEqual([]);
    expect(useApp.getState().run?.status).toBe("done");
  });

  test("a new run starts with an empty queue, and a late reply of the old run changes nothing", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    const reply = holdReplies((cmd) => cmd === "send_input");
    const sending = submitInput("Ada");
    vi.mocked(startRun).mockImplementationOnce(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await ctl.run();
    expect(useApp.getState().run).toMatchObject({ id: 2, inputs: [] });
    b.emit({ t: "input_request", prompt: "Age? " });
    reply.release();
    await sending;
    expect(useApp.getState().run).toMatchObject({ id: 2, inputs: ["Age? "], status: "input" });
    // and the same when the late reply is a rejection
    const second = holdReplies((cmd) => cmd === "send_input");
    const old = submitInput("x");
    await ctl.run().catch(() => undefined);
    second.release(true);
    await old;
    expect(useApp.getState().error).toBeNull();
  });
});

describe("resuming a step-limit pause (F11)", () => {
  const continues = (b: { log: { cmd: string; args: Record<string, unknown> }[] }): Record<string, unknown>[] =>
    b.log.filter((l) => l.cmd === "continue_run").map((l) => l.args);
  const status = (): string | undefined => useApp.getState().run?.status;

  test("double sends the absolute limit 2 * steps, and the pause stays until continue_run answers", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "limit_reached", steps: 1000 });
    expect(status()).toBe("paused");
    const reply = holdReplies((cmd) => cmd === "continue_run");
    const resuming = resumeRun("double");
    expect(continues(b)).toEqual([{ runId: 1, limit: 2000 }]);
    expect(status()).toBe("paused");
    reply.release();
    await resuming;
    expect(status()).toBe("running");
  });

  test("with an input request pending the status after the resume is input, and the prompt stays queued", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "input_request", prompt: "Name? " });
    b.emit({ t: "limit_reached", steps: 1000 });
    expect(status()).toBe("paused");
    await resumeRun("double");
    expect(status()).toBe("input");
    expect(useApp.getState().run?.inputs).toEqual(["Name? "]);
  });

  test("unlimited sends 0", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "limit_reached", steps: 1000 });
    await resumeRun("unlimited");
    expect(continues(b)).toEqual([{ runId: 1, limit: 0 }]);
    expect(status()).toBe("running");
  });

  test("a rejection keeps the pause, reports the error and can be tried again", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "limit_reached", steps: 1000 });
    const reply = holdReplies((cmd) => cmd === "continue_run");
    const resuming = resumeRun("double");
    reply.release(true);
    await resuming;
    expect(status()).toBe("paused");
    expect(useApp.getState().error).toBe("unknown run");
    await resumeRun("double");
    expect(continues(b)).toHaveLength(2);
  });

  test("a second click while one is in flight sends once", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "limit_reached", steps: 1000 });
    const reply = holdReplies((cmd) => cmd === "continue_run");
    const first = resumeRun("double");
    const second = resumeRun("unlimited");
    reply.release();
    await Promise.all([first, second]);
    expect(continues(b)).toEqual([{ runId: 1, limit: 2000 }]);
  });

  test("nothing is sent when the run is not paused", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await resumeRun("double");
    expect(continues(b)).toEqual([]);
  });

  test("a reply that arrives after the next event or for an old run does not overwrite the status", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    b.emit({ t: "limit_reached", steps: 1000 });
    const reply = holdReplies((cmd) => cmd === "continue_run");
    const resuming = resumeRun("double");
    b.emit({ t: "done", status: "ok", steps: 1000 });
    reply.release();
    await resuming;
    expect(status()).toBe("done");
  });

  describe("the pause stays until its own Continue is accepted (S1)", () => {
    test("a progress with the paused count keeps the pause and its banner, and Double asks for 2 * steps", async () => {
      const b = await startFixtureRun("recursion", { live: true });
      render(<LimitBanner />);
      await act(async () => b.emit({ t: "limit_reached", steps: 10000 }));
      await act(async () => b.emit({ t: "progress", steps: 10000 }));
      expect(status()).toBe("paused");
      await act(async () => screen.getByRole("button", { name: "Double the limit" }).click());
      expect(continues(b)).toEqual([{ runId: 1, limit: 20000 }]);
    });

    test("an input request while paused queues the prompt, and its answer leaves the pause", async () => {
      const b = await startFixtureRun("recursion", { live: true });
      b.emit({ t: "limit_reached", steps: 10000 });
      b.emit({ t: "input_request", prompt: "Name? " });
      expect(status()).toBe("paused");
      expect(useApp.getState().run?.inputs).toEqual(["Name? "]);
      expect(await submitInput("Ada")).toBe(true);
      expect(status()).toBe("paused");
      expect(useApp.getState().run?.inputs).toEqual([]);
    });

    test("a progress above the paused count means the program went on, and the late reply then changes nothing", async () => {
      const b = await startFixtureRun("recursion", { live: true });
      b.emit({ t: "limit_reached", steps: 10000 });
      const reply = holdReplies((cmd) => cmd === "continue_run");
      const resuming = resumeRun("double");
      b.emit({ t: "progress", steps: 10100 });
      expect(status()).toBe("running");
      reply.release();
      await resuming;
      expect(status()).toBe("running");
      expect(useApp.getState().run?.steps).toBe(10100);
    });

    test("a reply for the pause at 10000 that arrives after limit_reached(20000) leaves that pause", async () => {
      const b = await startFixtureRun("recursion", { live: true });
      b.emit({ t: "limit_reached", steps: 10000 });
      const reply = holdReplies((cmd) => cmd === "continue_run");
      const resuming = resumeRun("double");
      b.emit({ t: "limit_reached", steps: 20000 });
      reply.release();
      await resuming;
      expect(status()).toBe("paused");
      expect(useApp.getState().run?.steps).toBe(20000);
    });
  });
});

describe("recent files whose picker grant expired (review frontend#18, integration#14)", () => {
  test("a recent file that cannot be read reopens the picker at its location and opens the chosen file", async () => {
    vi.mocked(readSourceFile).mockRejectedValueOnce("forbidden path");
    vi.mocked(open).mockResolvedValueOnce("/mnt/usb/a.py");
    vi.mocked(readSourceFile).mockResolvedValueOnce("a = 1");
    await ctl.openRecent("/mnt/usb/a.py");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "/mnt/usb/a.py" }));
    expect(useApp.getState().tabs[0]).toMatchObject({ path: "/mnt/usb/a.py", text: "a = 1" });
    expect(useApp.getState().error).toBeNull();
  });

  test("a cancelled picker reports the original error", async () => {
    vi.mocked(readSourceFile).mockRejectedValueOnce("forbidden path");
    vi.mocked(open).mockResolvedValueOnce(null);
    await ctl.openRecent("/mnt/usb/a.py");
    expect(useApp.getState().error).toBe("forbidden path");
    expect(useApp.getState().tabs).toHaveLength(0);
  });
});

describe("breakpoints follow the text (review frontend#6)", () => {
  test("moveBreakpoints replaces the lines of a tab, sorted and without duplicates", () => {
    useApp.setState({ breakpoints: { t1: [3] } });
    ctl.moveBreakpoints("t1", [5, 4, 5]);
    expect(useApp.getState().breakpoints.t1).toEqual([4, 5]);
  });
});

describe("minor fixes of the run/save/close code (review fA-4, fA-5)", () => {
  const clean = { id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" };

  test("Run of a clean tab whose file is gone recreates it from the buffer", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [clean], activeId: "t1" });
    vi.mocked(readSourceFile).mockRejectedValue("failed to open file at path: /p/main.py with error: No such file or directory (os error 2)");
    await ctl.run();
    expect(writeTextFileAtomic).toHaveBeenCalledWith("/p/main.py", "x");
    expect(startRun).toHaveBeenCalled();
  });

  test("Run of a clean tab whose file cannot be read for another reason reports it, writes nothing and does not start", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [clean], activeId: "t1" });
    vi.mocked(readSourceFile).mockRejectedValue("failed to open file at path: /p/main.py with error: Permission denied (os error 13)");
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().error).toBe("failed to open file at path: /p/main.py with error: Permission denied (os error 13)");
    expect(useApp.getState().conflict).toBe("t1");
  });

  /** Run 1 is live; the next Run waits in get_app_interpreter. */
  async function secondRunWaitingForInterpreter(fail = false): Promise<{ b: Awaited<ReturnType<typeof startFixtureRun>>; release: () => void; second: Promise<void> }> {
    const b = await startFixtureRun("recursion", { live: true });
    const impl = vi.mocked(command).getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    const gate = held<void>();
    vi.mocked(command).mockImplementation(((cmd: string, args: unknown) =>
      cmd === "get_app_interpreter"
        ? gate.promise.then(() => (fail ? Promise.reject(new Error("no interpreter")) : impl(cmd, args)))
        : impl(cmd, args)) as never);
    const second = ctl.run();
    // The UI drops the previous run once the file is prepared and the launch goes on to get_app_interpreter.
    await vi.waitFor(() => expect(useApp.getState().run).toBeNull());
    return { b, release: () => gate.resolve(), second };
  }

  test("a Run cancelled before start_run closes the previous run, which the UI no longer shows", async () => {
    const { b, release, second } = await secondRunWaitingForInterpreter();
    expect(useApp.getState().run).toBeNull();
    await ctl.stop();
    release();
    await second;
    expect(closes(b)).toEqual([1]);
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test("a get_app_interpreter that fails closes the previous run too", async () => {
    const { b, release, second } = await secondRunWaitingForInterpreter(true);
    release();
    await second;
    expect(closes(b)).toEqual([1]);
    expect(useApp.getState().error).toBe("no interpreter");
  });

  test("a get_app_interpreter that fails after the launch was cancelled closes the previous run once, and shows no error", async () => {
    const { b, release, second } = await secondRunWaitingForInterpreter(true);
    await ctl.stop();
    release();
    await second;
    expect(closes(b)).toEqual([1]);
    expect(useApp.getState().error).toBeNull();
  });

  test("a start_run that fails after the launch was cancelled closes the previous run once, and shows no error", async () => {
    const { b, release, second } = await secondRunWaitingForInterpreter();
    let fail!: (e: Error) => void;
    vi.mocked(startRun).mockImplementationOnce(() => new Promise<number>((_, reject) => (fail = reject)));
    release();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalledTimes(2));
    await ctl.stop();
    fail(new Error("cfg.root must be absolute"));
    await second;
    expect(closes(b)).toEqual([1]);
    expect(useApp.getState().error).toBeNull();
  });

  test("a start_run that fails closes the previous run too, and the error is shown", async () => {
    const { b, release, second } = await secondRunWaitingForInterpreter();
    vi.mocked(startRun).mockRejectedValueOnce(new Error("cfg.root must be absolute"));
    release();
    await second;
    expect(closes(b)).toEqual([1]);
    expect(useApp.getState().error).toBe("cfg.root must be absolute");
  });

  test("a Run that replaces the previous run does not close it itself: start_run retires it", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    vi.mocked(startRun).mockImplementationOnce(async () => 2);
    await ctl.run();
    expect(useApp.getState().run?.id).toBe(2);
    expect(closes(b)).toEqual([]);
  });
});

describe("a launch is cancellable from its first await (review: cancelled Run can still start)", () => {
  const main = { id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" };
  const second = { id: "t2", path: "/p/second.py", name: "second.py", text: "y", dirty: false, rev: 0, disk: "y" };

  test("Stop during the file preparation is enabled and keeps the program from starting", async () => {
    render(<TopBar />);
    backendFor("recursion");
    useApp.setState({ tabs: [main], activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
    await ctl.stop();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    read.resolve("x");
    await launch;
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
  });

  test("Stop during the preparation keeps the trace that was already shown", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    await ctl.stop();
    read.resolve("x");
    await launch;
    expect(useApp.getState().run?.id).toBe(1);
    expect(closes(b)).toEqual([]);
    expect(startRun).toHaveBeenCalledTimes(1);
    // The run on screen is still live: its later events are applied, not dropped.
    b.emit({ t: "progress", steps: b.trace.n });
    b.emit({ t: "done", status: "ok", steps: b.trace.n });
    expect(useApp.getState().run).toMatchObject({ id: 1, status: "done" });
  });

  test("a slow older Run does not replace the newer Run of another tab", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [main, second], activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(async (p) => (p === "/p/main.py" ? read.promise : "y"));
    const older = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    ctl.activateTab("t2");
    await ctl.run();
    expect(useApp.getState().run).toMatchObject({ entryTab: "t2" });
    read.resolve("x");
    await older;
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(useApp.getState().run).toMatchObject({ entryTab: "t2" });
    expect(useApp.getState().starting).toBeNull();
  });

  test("a cancelled launch does not open the conflict dialog when its read comes back", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [main], activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    await ctl.stop();
    read.resolve("changed elsewhere");
    await launch;
    expect(useApp.getState().conflict).toBeNull();
    expect(startRun).not.toHaveBeenCalled();
  });

  test("Stop while start_run is pending also tells Rust to cancel the start", async () => {
    const b = backendFor("recursion");
    vi.mocked(startRun).mockImplementation(() => new Promise<number>(() => undefined));
    vi.mocked(readSourceFile).mockResolvedValue("x");
    useApp.setState({ tabs: [main], activeId: "t1" });
    void ctl.run();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalled());
    await ctl.stop();
    expect(b.log.filter((l) => l.cmd === "cancel_start")).toHaveLength(1);
  });

  const calls = (b: { log: { cmd: string }[] }, cmd: string): number => b.log.filter((l) => l.cmd === cmd).length;

  test.each([
    ["Discard trace", () => void ctl.discardTrace()],
    ["closing the entry tab", () => ctl.closeTab("t1")],
  ])("%s during the file preparation cancels the launch: nothing starts", async (_name, cancel) => {
    const b = backendFor("recursion");
    useApp.setState({ tabs: [main, second], activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    cancel();
    read.resolve("x");
    await launch;
    expect(startRun).not.toHaveBeenCalled();
    expect(calls(b, "get_app_interpreter")).toBe(0);
    expect(calls(b, "cancel_start")).toBe(1);
    expect(useApp.getState().starting).toBeNull();
    expect(useApp.getState().run).toBeNull();
  });

  test.each([
    ["Discard trace", () => void ctl.discardTrace()],
    ["closing the entry tab", () => ctl.closeTab("t1")],
  ])("%s while start_run is pending tells Rust to cancel the start", async (_name, cancel) => {
    const b = backendFor("recursion");
    vi.mocked(startRun).mockImplementation(() => new Promise<number>(() => undefined));
    vi.mocked(readSourceFile).mockResolvedValue("x");
    useApp.setState({ tabs: [main, second], activeId: "t1" });
    void ctl.run();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalled());
    cancel();
    expect(calls(b, "cancel_start")).toBe(1);
    expect(useApp.getState().starting).toBeNull();
  });

  test("closing a tab whose launch is pending leaves the trace of another tab alone", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    useApp.setState((s) => ({ tabs: [...s.tabs, second] }));
    ctl.activateTab("t2");
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t2"));
    ctl.closeTab("t2");
    expect(useApp.getState().run).toMatchObject({ id: 1, entryTab: "t1" });
    expect(closes(b)).toEqual([]);
    expect(useApp.getState().starting).toBeNull();
    read.resolve("y");
    await launch;
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test("an older start_run reply that arrives while a newer launch prepares neither attaches nor takes its place", async () => {
    const b = backendFor("recursion");
    const first = held<number>();
    vi.mocked(startRun).mockImplementationOnce(() => first.promise);
    vi.mocked(readSourceFile).mockImplementation(async (p) => (p === "/p/main.py" ? "x" : "y"));
    useApp.setState({ tabs: [main, second], activeId: "t1" });
    const older = ctl.run();
    await vi.waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    ctl.activateTab("t2");
    const read = held<string>();
    vi.mocked(readSourceFile).mockImplementation(() => read.promise);
    const newer = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t2"));
    expect(calls(b, "cancel_start")).toBe(1); // the older start is told not to spawn
    first.resolve(7);
    await older;
    expect(useApp.getState().run).toBeNull();
    expect(useApp.getState().starting).toBe("t2");
    expect(closes(b)).toEqual([7]);
    // Stop now cancels the newer launch, which therefore never starts.
    await ctl.stop();
    read.resolve("y");
    await newer;
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(useApp.getState().run).toBeNull();
    expect(useApp.getState().starting).toBeNull();
  });

  test("a read error that comes back after the launch was cancelled is not reported", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [main], activeId: "t1" });
    let fail!: (e: string) => void;
    vi.mocked(readSourceFile).mockImplementation(() => new Promise<string>((_, reject) => (fail = reject)));
    const launch = ctl.run();
    await vi.waitFor(() => expect(useApp.getState().starting).toBe("t1"));
    await ctl.stop();
    fail("failed to open file at path: /p/main.py with error: Permission denied (os error 13)");
    await launch;
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().conflict).toBeNull();
  });
});

describe("a late reply for a tab that is gone opens no dialog and writes nothing (review frontend#5)", () => {
  const EACCES = "failed to open file at path: /p/main.py with error: Permission denied (os error 13)";
  const tab = { id: "t1", path: "/p/main.py", name: "main.py", text: "mine", dirty: false, rev: 0, disk: "mine" };
  const other = { ...tab, id: "t2", path: "/p/other.py", name: "other.py" };
  const two = [tab, other];

  test("Run of a clean tab closed while its read is pending, then a read error: no conflict id, no error", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: two, activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockReturnValueOnce(read.promise);
    const running = ctl.run();
    await vi.waitFor(() => expect(readSourceFile).toHaveBeenCalled());
    ctl.closeTab("t1");
    read.promise.catch(() => undefined);
    read.reject(EACCES);
    await running;
    expect(useApp.getState().conflict).toBeNull();
    expect(useApp.getState().error).toBeNull();
    expect(startRun).not.toHaveBeenCalled();
  });

  test("Close, Save, Don't save, then the read returns an external edit: no conflict id and no write", async () => {
    useApp.setState({ tabs: [{ ...tab, text: "mine", dirty: true, rev: 1, disk: "old" }, other], activeId: "t1" });
    ctl.requestClose("t1");
    const read = held<string>();
    vi.mocked(readSourceFile).mockReturnValueOnce(read.promise);
    const saving = ctl.saveAndClose("t1");
    await vi.waitFor(() => expect(readSourceFile).toHaveBeenCalled());
    ctl.closeTab("t1"); // the user answered Don't save meanwhile
    read.resolve("an external edit");
    await saving;
    expect(useApp.getState().conflict).toBeNull();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
  });

  test("Close, Save, Don't save, then the file still matches: nothing is written for the closed tab", async () => {
    useApp.setState({ tabs: [{ ...tab, text: "mine", dirty: true, rev: 1, disk: "old" }, other], activeId: "t1" });
    const read = held<string>();
    vi.mocked(readSourceFile).mockReturnValueOnce(read.promise);
    const saving = ctl.saveAndClose("t1");
    await vi.waitFor(() => expect(readSourceFile).toHaveBeenCalled());
    ctl.closeTab("t1");
    read.resolve("old");
    await saving;
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
  });
});

describe("Save As leaves no trace of the old path (review frontend#7)", () => {
  test("a Save As to another path discards the trace of that tab, and reopening the original shows no arrow", async () => {
    const b = await startFixtureRun("recursion");
    const original = useApp.getState().tabs[0]?.path ?? "";
    expect(useApp.getState().run).not.toBeNull();
    vi.mocked(save).mockResolvedValueOnce("/p/copy.py");
    expect(await ctl.saveTab("t1", true)).toBe("/p/copy.py");
    const s = useApp.getState();
    expect(s.tabs[0]).toMatchObject({ path: "/p/copy.py", dirty: false });
    expect(s.run).toBeNull();
    expect(s.snap).toBeNull();
    expect(s.cur).toBeNull();
    expect(closes(b)).toEqual([1]);
    // the original reopens as a new tab with no run to draw arrows from
    vi.mocked(readSourceFile).mockResolvedValue("# inserted\nx = 1\n");
    await ctl.openPath(original);
    expect(useApp.getState().run).toBeNull();
  });

  test("a failed Save As keeps the trace and the old path", async () => {
    const b = await startFixtureRun("recursion");
    const original = useApp.getState().tabs[0]?.path;
    vi.mocked(save).mockResolvedValueOnce("/p/copy.py");
    vi.mocked(writeTextFileAtomic).mockRejectedValueOnce("disk full");
    expect(await ctl.saveTab("t1", true)).toBeNull();
    expect(useApp.getState().run).not.toBeNull();
    expect(useApp.getState().tabs[0]?.path).toBe(original);
    expect(closes(b)).toEqual([]);
  });

  test("a cancelled Save As dialog keeps the trace", async () => {
    await startFixtureRun("recursion");
    vi.mocked(save).mockResolvedValueOnce(null);
    expect(await ctl.saveTab("t1", true)).toBeNull();
    expect(useApp.getState().run).not.toBeNull();
  });

  test("a plain Save of the same path keeps the trace", async () => {
    await startFixtureRun("recursion");
    useApp.setState((s) => ({ tabs: s.tabs.map((t) => ({ ...t, text: "changed", dirty: true, rev: 1 })) }));
    vi.mocked(readSourceFile).mockResolvedValue(useApp.getState().tabs[0]?.disk ?? "");
    await ctl.saveTab("t1", false, true);
    expect(useApp.getState().run).not.toBeNull();
  });

  test("Save As of another tab keeps the trace of the entry tab", async () => {
    await startFixtureRun("recursion");
    useApp.setState((s) => ({ tabs: [...s.tabs, { id: "other", path: "/p/o.py", name: "o.py", text: "o", dirty: false, rev: 0, disk: "o" }] }));
    vi.mocked(save).mockResolvedValueOnce("/p/o2.py");
    await ctl.saveTab("other", true);
    expect(useApp.getState().tabs.find((t) => t.id === "other")?.path).toBe("/p/o2.py");
    expect(useApp.getState().run).not.toBeNull();
  });
});

describe("trace markers and jumps only on the revision that ran (S4)", () => {
  const UTIL = "def double(x):\n    return x * 2\n";
  const NEWER = "# new 1\n# new 2\n" + UTIL;
  const sent = (b: Backend): unknown[] => b.log.filter((l) => l.cmd === "find_step").map((l) => l.args.query);
  /** The project run, stopped on the old step 7 (util.py line 2), with a newer util.py as t2 and the cursor still on step 7. */
  async function withNewer(text = NEWER): Promise<Backend> {
    const b = await startFixtureRun("project");
    useApp.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === "t2" ? { ...t, text, disk: UTIL } : t)) }));
    await act(() => ctl.goTo(7)); // no tab has the traced text of util.py: its trace tab opens
    useApp.setState({ activeId: "t2" });
    return b;
  }

  test("a breakpoint on the newer tab is not a search target, and a line jump on it sends no find", async () => {
    const b = await withNewer();
    ctl.toggleBreakpoint("t2", 4);
    expect(ctl.breakpointLines()).toEqual([]);
    await act(() => ctl.jumpToLine(4, "next"));
    expect(sent(b)).toEqual([]);
    expect(cur()).toBe(7);
  });

  test("the trace tab that the problem origin opens has its breakpoints and a working jump", async () => {
    const b = await withNewer();
    await act(() => ctl.goTo(9));
    await act(() => ctl.goTo(7)); // selecting the origin step in util.py
    const trace = useApp.getState().tabs.find((t) => t.trace);
    expect(useApp.getState().activeId).toBe(trace?.id);
    ctl.toggleBreakpoint(trace?.id ?? "", 2);
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 2 }]);
    await act(() => ctl.jumpToLine(1, "prev"));
    expect(sent(b).at(-1)).toEqual({ kind: "line", direction: "prev", file_id: 1, line: 1, from: 7 });
  });

  test("the same text with CRLF or a BOM in the traced source still matches", async () => {
    await withNewer(UTIL.replaceAll("\n", "\r\n"));
    ctl.toggleBreakpoint("t2", 2);
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 2 }]);
    useApp.setState((s) => (s.run ? { run: { ...s.run, files: s.run.files.map((f) => (f.id === 1 ? { ...f, source: "\ufeff" + f.source } : f)) } } : s));
    expect(ctl.breakpointLines()).toEqual([{ file_id: 1, line: 2 }]);
  });
});

describe("Run while it reopens the pinned file (S15)", () => {
  const util = { id: "t1", path: "/proj/util.py", name: "util.py", text: "u = 1\n", dirty: false, rev: 0, disk: "u = 1\n" };
  const pinned = (): object[] => useApp.getState().tabs.filter((t) => t.path === "/proj/main.py");

  /** The pinned entry has no tab, and the first read of it waits for the test. */
  function reopening(): { read: ReturnType<typeof held<string>>; launch: Promise<void> } {
    backendFor("recursion");
    useApp.setState({ tabs: [util], activeId: "t1", project: { root: "/proj", entry: "/proj/main.py" } });
    const read = held<string>();
    vi.mocked(readSourceFile).mockReset().mockReturnValueOnce(read.promise).mockImplementation(async (p) => (p === util.path ? util.text : "x = 1\n"));
    vi.mocked(startRun).mockClear();
    return { read, launch: ctl.run() };
  }

  test("Stop (Esc) during the read opens no tab and starts nothing", async () => {
    const { read, launch } = reopening();
    await vi.waitFor(() => expect(readSourceFile).toHaveBeenCalledTimes(1));
    expect(useApp.getState().starting).not.toBeNull(); // Stop is enabled
    await ctl.stop();
    read.resolve("x = 1\n");
    await launch;
    expect(pinned()).toEqual([]);
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
    expect(useApp.getState().activeId).toBe("t1");
  });

  test("a newer Run during the read supersedes it: one tab, one start", async () => {
    const { read, launch } = reopening();
    await vi.waitFor(() => expect(readSourceFile).toHaveBeenCalledTimes(1));
    await ctl.run(); // reads the file again, opens its tab and starts
    expect(pinned()).toHaveLength(1);
    expect(startRun).toHaveBeenCalledTimes(1);
    read.resolve("x = 1\n");
    await launch;
    expect(pinned()).toHaveLength(1);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(useApp.getState().run).not.toBeNull();
  });

  test("a pinned file that is gone is unpinned with an error that says so, and the next Run takes the active tab (F2)", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [util], activeId: "t1", project: { root: "/proj", entry: "/proj/main.py" } });
    vi.mocked(readSourceFile)
      .mockReset()
      .mockImplementation(async (p) => (p === util.path ? util.text : Promise.reject(`failed to open file at path: ${p} with error: No such file or directory (os error 2)`)));
    vi.mocked(startRun).mockClear();
    await ctl.run();
    expect(useApp.getState().error).toContain("/proj/main.py");
    expect(useApp.getState().error).toContain("unpinned");
    expect(useApp.getState().project).toEqual({ root: "/proj", entry: null });
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/proj/util.py" });
  });

  test("Windows ERROR_PATH_NOT_FOUND (os error 3) unpins too, a permission error keeps the pin (F2)", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [util], activeId: "t1", project: { root: "/proj", entry: "/proj/main.py" } });
    vi.mocked(readSourceFile).mockReset().mockRejectedValue("failed to open file at path: /proj/main.py with error: Permission denied (os error 13)");
    await ctl.run();
    expect(useApp.getState().error).toContain("Permission denied");
    expect(useApp.getState().project?.entry).toBe("/proj/main.py");
    vi.mocked(readSourceFile).mockReset().mockRejectedValue("failed to open file at path: /proj/main.py with error: The system cannot find the path specified. (os error 3)");
    await ctl.run();
    expect(useApp.getState().project?.entry).toBeNull();
  });

  test("a pinned file that cannot be read reports the error and starts nothing", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [util], activeId: "t1", project: { root: "/proj", entry: "/proj/main.py" } });
    vi.mocked(readSourceFile).mockReset().mockRejectedValue("forbidden path");
    vi.mocked(startRun).mockClear();
    await ctl.run();
    expect(useApp.getState().error).toBe("forbidden path");
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().starting).toBeNull();
  });
});

describe("a pinned file renamed outside the app is neither recreated nor run (T3)", () => {
  const gone = "failed to open file at path: /p/util.py with error: No such file or directory (os error 2)";
  const util = (dirty: boolean) => ({ id: "t1", path: "/p/util.py", name: "util.py", text: dirty ? "edited\n" : "u = 1\n", dirty, rev: 0, disk: "u = 1\n" });
  const main = { id: "t2", path: "/p/main.py", name: "main.py", text: "x = 1\n", dirty: false, rev: 0, disk: "x = 1\n" };

  test.each([false, true])("Run stops with the path in the banner, unpins, keeps the buffer and writes nothing (dirty: %s)", async (dirty) => {
    backendFor("recursion");
    useApp.setState({ tabs: [util(dirty), main], activeId: "t2", project: { root: "/p", entry: "/p/util.py" } });
    vi.mocked(readSourceFile).mockReset().mockImplementation(async (p) => (p === "/p/main.py" ? main.text : Promise.reject(gone)));
    vi.mocked(startRun).mockClear();
    await ctl.run();
    expect(writeTextFileAtomic).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().project?.entry).toBeNull();
    expect(useApp.getState().error).toContain("/p/util.py");
    expect(useApp.getState().tabs.find((t) => t.id === "t1")).toMatchObject({ text: util(dirty).text, dirty });
    expect(useApp.getState().starting).toBeNull();
    // The next Run prepares only the files that exist and runs the active tab.
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/main.py" });
    expect(vi.mocked(writeTextFileAtomic).mock.calls.filter(([p]) => p === "/p/util.py")).toEqual([]);
  });
});

describe("a pinned file renamed outside the app while its tab is active (SV3)", () => {
  const gone = "failed to open file at path: /p/util.py with error: No such file or directory (os error 2)";
  const util = (dirty: boolean) => ({ id: "t1", path: "/p/util.py", name: "util.py", text: dirty ? "edited\n" : "u = 1\n", dirty, rev: 0, disk: "u = 1\n" });
  const main = { id: "t2", path: "/p/main.py", name: "main.py", text: "x = 1\n", dirty: false, rev: 0, disk: "x = 1\n" };
  const writesOf = (path: string) => vi.mocked(writeTextFileAtomic).mock.calls.filter(([p]) => p === path);

  test.each([false, true])("every Run leaves the marked buffer alone until another tab is chosen or it is saved (dirty: %s)", async (dirty) => {
    backendFor("recursion");
    useApp.setState({ tabs: [util(dirty), main], activeId: "t1", project: { root: "/p", entry: "/p/util.py" } });
    vi.mocked(readSourceFile).mockReset().mockImplementation(async (p) => (p === "/p/main.py" ? main.text : Promise.reject(gone)));
    vi.mocked(startRun).mockClear();
    for (const n of [1, 2]) {
      useApp.setState({ error: null });
      await ctl.run();
      expect(writeTextFileAtomic, `Run ${n}`).not.toHaveBeenCalled();
      expect(startRun, `Run ${n}`).not.toHaveBeenCalled();
      expect(useApp.getState().error, `Run ${n}`).toContain("/p/util.py");
      expect(useApp.getState().error, `Run ${n}`).toContain("Save as");
      expect(useApp.getState().starting).toBeNull();
    }
    expect(useApp.getState().project?.entry).toBeNull();
    expect(useApp.getState().tabs.find((t) => t.id === "t1")).toMatchObject({ text: util(dirty).text, dirty, vanished: true });
    // Another tab runs, and the old path is not recreated.
    ctl.activateTab("t2");
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/main.py" });
    expect(writesOf("/p/util.py")).toEqual([]);
    // An explicit save writes the buffer and clears the mark.
    expect(await ctl.saveTab("t1")).toBe("/p/util.py");
    expect(writesOf("/p/util.py")).toHaveLength(1);
    expect(useApp.getState().tabs.find((t) => t.id === "t1")?.vanished).toBeFalsy();
  });

  test("a trace tab is active and the pinned file vanished: the message is entryMissing, not the advice to run again (RN1)", async () => {
    backendFor("recursion");
    const trace = { id: "t3", path: null, name: "util.py", text: "u = 1\n", dirty: false, rev: 0, disk: null, trace: { file_id: 1 } };
    useApp.setState({ tabs: [util(false), main, trace], activeId: "t3", project: { root: "/p", entry: "/p/util.py" } });
    vi.mocked(readSourceFile).mockReset().mockImplementation(async (p) => (p === "/p/main.py" ? main.text : Promise.reject(gone)));
    vi.mocked(startRun).mockClear();
    await ctl.run();
    expect(startRun).not.toHaveBeenCalled();
    expect(useApp.getState().error).toContain("Save as"); // errors.entryMissing
    expect(useApp.getState().error).not.toContain("Run again"); // errors.entryRenamed
    expect(useApp.getState().tabs.find((t) => t.id === "t1")?.vanished).toBe(true);
  });

  test("a marked buffer whose file is back runs again", async () => {
    backendFor("recursion");
    useApp.setState({ tabs: [{ ...util(false), vanished: true }, main], activeId: "t1", project: { root: "/p", entry: null } });
    vi.mocked(readSourceFile).mockReset().mockImplementation(async (p) => (p === "/p/main.py" ? main.text : "u = 1\n"));
    vi.mocked(startRun).mockClear();
    await ctl.run();
    expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/util.py" });
    expect(useApp.getState().tabs.find((t) => t.id === "t1")?.vanished).toBeFalsy();
  });
});

describe("saved tabs reopen at start (F45, SR2)", () => {
  const record = { version: 1, project: null, active: "/p/b.py", tabs: ["/p/a.py", "/p/gone.py", "/p/b.py"] };
  const seed = async (value: unknown): Promise<void> => void files.set("session", { session: value });
  const stored = async (): Promise<unknown> => files.get("session")?.session;
  const disk = (files: Record<string, string>): void => {
    vi.mocked(readSourceFile).mockImplementation(async (p: string) => {
      const text = files[p];
      if (text === undefined) throw new Error(`failed to open file at path: ${p} with error: No such file or directory (os error 2)`);
      return text;
    });
  };

  test("the recorded files reopen in order, the active one is selected, a missing one is counted once", async () => {
    await seed(record);
    disk({ "/p/a.py": "a = 1", "/p/b.py": "b = 2" });
    useApp.setState({ recent: ["/p/old.py"] });
    localStorage.setItem("stepscope.recent", JSON.stringify(["/p/old.py"]));
    await ctl.initTabs();
    const s = useApp.getState();
    expect(s.tabs.map((t) => [t.path, t.text, t.dirty])).toEqual([
      ["/p/a.py", "a = 1", false],
      ["/p/b.py", "b = 2", false],
    ]);
    expect(s.tabs.find((t) => t.id === s.activeId)?.path).toBe("/p/b.py");
    expect(s.recent).toEqual(["/p/old.py"]);
    expect(localStorage.getItem("stepscope.recent")).toBe(JSON.stringify(["/p/old.py"]));
    expect(s.error).toMatch(/^1 saved file /);
    expect(startRun).not.toHaveBeenCalled();
    expect(s.run).toBeNull();
  });

  test("when no recorded file opens the sample tab shows, and the banner counts them all", async () => {
    await seed(record);
    await ctl.initTabs();
    const s = useApp.getState();
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ path: null, name: "untitled.py" });
    expect(s.error).toMatch(/^3 saved files /);
  });

  test("a file that opens shows no banner, and an unusable record is ignored", async () => {
    disk({ "/p/a.py": "a = 1" });
    await seed({ version: 1, project: null, active: "/p/a.py", tabs: ["/p/a.py"] });
    await ctl.initTabs();
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().tabs.map((t) => t.path)).toEqual(["/p/a.py"]);
    resetApp();
    await seed({ version: 2, tabs: "x" });
    await ctl.initTabs();
    expect(useApp.getState().tabs.map((t) => t.path)).toEqual([null]);
    expect(useApp.getState().error).toBeNull();
  });

  test("restart round trip: the stored record is never replaced by the sample state", async () => {
    vi.useFakeTimers();
    disk({ "/p/a.py": "a = 1", "/p/b.py": "b = 2" });
    const rec = { version: 1, project: null, active: "/p/a.py", tabs: ["/p/a.py", "/p/b.py"] };
    await seed(rec);
    await ctl.initTabs();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await stored()).toEqual(rec);
    const first = useApp.getState().tabs.map((t) => t.path);
    expect(first).toEqual(["/p/a.py", "/p/b.py"]);
    stopSession();
    resetApp(); // a new start
    disk({ "/p/a.py": "a = 1", "/p/b.py": "b = 2" });
    await ctl.initTabs();
    await vi.advanceTimersByTimeAsync(1000);
    expect(useApp.getState().tabs.map((t) => t.path)).toEqual(first);
    expect(await stored()).toEqual(rec);
  });

  test("a close request right after a change of the tabs stores the new set (SF1)", async () => {
    vi.useFakeTimers();
    startSession();
    useApp.setState({ tabs: [{ id: "n", path: "/p/n.py", name: "n.py", text: "", dirty: false, rev: 0, disk: "" }], activeId: "n" });
    await vi.advanceTimersByTimeAsync(10);
    expect(await stored()).toBeUndefined();
    expect(await ctl.requestQuit()).toBe(true);
    expect(await stored()).toEqual({ version: 1, project: null, active: "/p/n.py", tabs: ["/p/n.py"] });
  });

  test("quitting after Save all stores the new set too (SF1)", async () => {
    vi.useFakeTimers();
    startSession();
    useApp.setState({ tabs: [{ id: "n", path: "/p/n.py", name: "n.py", text: "", dirty: false, rev: 0, disk: "" }], activeId: "n" });
    await vi.advanceTimersByTimeAsync(10);
    await ctl.quit();
    expect(await stored()).toEqual({ version: 1, project: null, active: "/p/n.py", tabs: ["/p/n.py"] });
    expect(getCurrentWindow().destroy).toHaveBeenCalled();
  });

  describe("the project folder and the pinned entry (SR3)", () => {
    const withProject = { version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/main.py", tabs: ["/p/main.py"] };
    const listing = (answer: () => Promise<unknown>): void => {
      vi.mocked(command).mockImplementation(((cmd: string) => (cmd === "list_project_files" ? answer() : Promise.resolve(null))) as never);
    };
    const listed = (): number => vi.mocked(command).mock.calls.filter(([cmd]) => cmd === "list_project_files").length;

    test("the recorded folder and entry are in the store, the folder was listed once", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      listing(async () => ({ files: ["main.py", "util.py"], truncated: false }));
      await ctl.initTabs();
      expect(useApp.getState().project).toEqual({ root: "/p", entry: "/p/main.py" });
      expect(listed()).toBe(1);
      expect(useApp.getState().error).toBeNull();
    });

    test("a folder that cannot be listed is no project, and the banner counts it", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      listing(() => Promise.reject("failed to read folder"));
      await ctl.initTabs();
      expect(useApp.getState().project).toBeNull();
      expect(useApp.getState().error).toMatch(/^1 saved file /);
      expect(useApp.getState().tabs.map((t) => t.path)).toEqual(["/p/main.py"]);
    });

    test("a folder and a file that are both gone count as two", async () => {
      await seed(withProject);
      listing(() => Promise.reject("failed to read folder"));
      await ctl.initTabs();
      expect(useApp.getState().error).toMatch(/^2 saved files /);
    });

    test("a pin that cannot be read in this launch is not restored, counts once, and Run starts the active file (SV8)", async () => {
      backendFor("recursion");
      await seed({ version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/a.py", tabs: ["/p/a.py"] });
      // main.py is listed by Rust but outside the scope of this launch: the read is refused
      vi.mocked(readSourceFile).mockImplementation(async (p: string) => {
        if (p === "/p/a.py") return "a = 1";
        throw new Error(`forbidden path: ${p}`);
      });
      const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
      vi.mocked(command).mockImplementation(((cmd: string, args: unknown) =>
        cmd === "list_project_files" ? Promise.resolve({ files: ["a.py", "main.py"], truncated: false }) : impl(cmd, args)) as never);
      await ctl.initTabs();
      expect(useApp.getState().error).toMatch(/^1 saved file /);
      expect(useApp.getState().project).toEqual({ root: "/p", entry: null });
      await ctl.run();
      expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/a.py", root: "/p", single_file: false });
      expect(useApp.getState().error).toBeNull();
    });

    test("a pinned file that was a saved tab and cannot be read is counted once, not twice (SV8)", async () => {
      await seed({ version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/a.py", tabs: ["/p/a.py", "/p/main.py"] });
      disk({ "/p/a.py": "a = 1" });
      listing(async () => ({ files: ["a.py", "main.py"], truncated: false }));
      await ctl.initTabs();
      expect(useApp.getState().error).toMatch(/^1 saved file /);
      expect(useApp.getState().project).toEqual({ root: "/p", entry: null });
    });

    test("a readable pin without a saved tab stays pinned and opens no tab (SV8)", async () => {
      await seed({ version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/a.py", tabs: ["/p/a.py"] });
      disk({ "/p/a.py": "a = 1", "/p/main.py": "x = 1" });
      listing(async () => ({ files: ["a.py", "main.py"], truncated: false }));
      await ctl.initTabs();
      expect(useApp.getState().project).toEqual({ root: "/p", entry: "/p/main.py" });
      expect(useApp.getState().tabs.map((t) => t.path)).toEqual(["/p/a.py"]);
      expect(useApp.getState().error).toBeNull();
    });

    test("Run is refused while the restore waits for the folder; then the pinned file runs in project mode (SV4)", async () => {
      backendFor("recursion");
      const record = { version: 1, project: { root: "/p", entry: "/p/main.py" }, active: "/p/exercise.py", tabs: ["/p/exercise.py", "/p/main.py"] };
      await seed(record);
      disk({ "/p/exercise.py": "e = 1", "/p/main.py": "x = 1" });
      let listed = (): void => undefined;
      let asked = 0;
      const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
      vi.mocked(command).mockImplementation(((cmd: string, args: unknown) =>
        cmd === "list_project_files"
          ? new Promise((resolve) => {
              asked++;
              listed = () => resolve({ files: ["main.py", "exercise.py"], truncated: false });
            })
          : impl(cmd, args)) as never);
      const restored = ctl.initTabs();
      await vi.waitFor(() => expect(asked).toBe(1));
      expect(useApp.getState().tabs).toEqual([]); // nothing is published before the end of the restore
      await ctl.run();
      expect(startRun).not.toHaveBeenCalled();
      expect(useApp.getState().starting).toBeNull();
      listed();
      await restored;
      expect(useApp.getState().project).toEqual({ root: "/p", entry: "/p/main.py" });
      await ctl.run();
      expect(vi.mocked(startRun).mock.calls[0]?.[0]).toMatchObject({ entry: "/p/main.py", root: "/p", single_file: false });
    });

    test("closing the window during the restore keeps the saved session: the empty state is not written (S8-3)", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      let release = (): void => undefined;
      listing(() => new Promise((resolve) => (release = () => resolve({ files: ["main.py"], truncated: false }))));
      const restored = ctl.initTabs();
      await vi.waitFor(() => expect(listed()).toBe(1));
      await ctl.requestQuit();
      await ctl.recordSession();
      expect(await stored()).toEqual(withProject);
      release();
      await restored;
    });

    test("a tab created and typed into while the restore runs is kept after it (SF2)", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      let release = (): void => undefined;
      listing(() => new Promise((resolve) => (release = () => resolve({ files: ["main.py"], truncated: false }))));
      const restored = ctl.initTabs();
      await vi.waitFor(() => expect(listed()).toBe(1));
      ctl.newTab();
      const typed = useApp.getState().activeId;
      ctl.editTab(typed, "typed");
      release();
      await restored;
      const { tabs, activeId } = useApp.getState();
      expect(tabs.map((t) => [t.path, t.text])).toEqual([["/p/main.py", "x = 1"], [null, "typed"]]);
      expect(activeId).toBe(typed);
      expect(useApp.getState().project).toEqual({ root: "/p", entry: "/p/main.py" });
    });

    test("a file opened while the restore runs is not opened twice by it (SF2)", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      let release = (): void => undefined;
      listing(() => new Promise((resolve) => (release = () => resolve({ files: ["main.py"], truncated: false }))));
      const restored = ctl.initTabs();
      await vi.waitFor(() => expect(listed()).toBe(1));
      useApp.setState({ tabs: [{ id: "u", path: "/p/main.py", name: "main.py", text: "edited", dirty: true, rev: 1, disk: "x = 1" }], activeId: "u" });
      release();
      await restored;
      expect(useApp.getState().tabs.map((t) => [t.path, t.text])).toEqual([["/p/main.py", "edited"]]);
    });

    test("an entry that is no longer in the folder is unpinned, the project stays", async () => {
      await seed(withProject);
      disk({ "/p/main.py": "x = 1" });
      listing(async () => ({ files: ["util.py"], truncated: false }));
      await ctl.initTabs();
      expect(useApp.getState().project).toEqual({ root: "/p", entry: null });
      expect(useApp.getState().error).toBeNull();
    });
  });

  test("without a record the sample tab shows and the record stays absent", async () => {
    vi.useFakeTimers();
    await ctl.initTabs();
    await vi.advanceTimersByTimeAsync(1000);
    expect(useApp.getState().tabs).toHaveLength(1);
    expect(await stored()).toBeUndefined();
  });
});
