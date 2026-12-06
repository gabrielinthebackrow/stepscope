// Shared helpers for the UI tests: a fixture-backed `command`, and a way to start a run without Tauri.
// A test file must mock the modules itself (vi.mock is hoisted per file):
//   vi.mock("@/trace/client", () => ({ command: vi.fn(), startRun: vi.fn(), pipInstall: vi.fn(), inTauri: true, isMock: false }));
import { readSourceFile } from "@/fs";
import { vi } from "vitest";
import { run } from "@/controller";
import { useApp } from "@/store";
import { command, startRun } from "@/trace/client";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import type { Commands, RunEvent } from "@/trace/types";

export interface Backend {
  trace: FixtureTrace;
  /** Every command call, in order. */
  log: { cmd: string; args: Record<string, unknown> }[];
  /** Sends an event of the current run, as the Rust core would. */
  emit: (e: RunEvent) => void;
}

export const initialApp = useApp.getInitialState();

export function fixture(name: string): FixtureTrace {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  return new FixtureTrace(fx);
}

/** Routes the mocked `command` and `startRun` to a fixture. `readable` limits the visible steps. */
export function backendFor(name: string, readable?: number): Backend {
  const trace = fixture(name);
  if (readable !== undefined) trace.n = readable;
  const log: Backend["log"] = [];
  const backend: Backend = { trace, log, emit: () => undefined };
  const handlers = {
    get_steps: (a: Commands["get_steps"]["args"]) => trace.getSteps(a.from, a.to),
    get_output: (a: Commands["get_output"]["args"]) => trace.getOutput(a.upto, a.offset, a.limit),
    get_timeline: (a: Commands["get_timeline"]["args"]) => trace.getTimeline(a.buckets, a.breakpoints),
    find_step: (a: Commands["find_step"]["args"]) => trace.findStep(a.query),
    get_calls: (a: Commands["get_calls"]["args"]) => trace.getCalls(a.parent, a.offset, a.limit),
    locate_call: (a: Commands["locate_call"]["args"]) => trace.locateCall(a.callId),
    get_exceptions: () => trace.getExceptions(),
    get_exceptions_at: (a: Commands["get_exceptions_at"]["args"]) => trace.getExceptionsAt(a.steps),
    get_problems: (a: Commands["get_problems"]["args"]) => trace.getProblems(a.offset, a.limit),
    get_traceback: (a: Commands["get_traceback"]["args"]) => trace.getTraceback(a.origin),
    get_files: () => trace.getFiles(),
    get_app_interpreter: () => "/app/python",
    list_interpreters: () => [{ path: "/app/python", version: [3, 13, 0], source: "app" }],
    pip_list: () => [{ name: "pip", version: "26.0" }],
    pip_install: () => ({ status: "ok", code: 0, message: null }),
    pip_cancel: () => null,
    get_update_status: () => null,
    install_update: () => null,
    stop_run: () => null,
    cancel_start: () => null,
    close_run: () => null,
    send_input: () => null,
    continue_run: () => null,
  } as unknown as Record<string, (a: Record<string, unknown>) => unknown>;
  vi.mocked(command).mockImplementation((async (cmd: string, args: Record<string, unknown>) => {
    log.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unexpected command ${cmd}`);
    return h(args);
  }) as unknown as typeof command);
  vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
    backend.emit = onEvent;
    return 1;
  });
  return backend;
}

/**
 * Runs the active tab against the fixture, delivers `progress` (and `done` unless `live`) and waits
 * for step 0. Each trace file gets a tab with its path so that the file maps to it.
 */
export async function startFixtureRun(name: string, opts: { live?: boolean; readable?: number } = {}): Promise<Backend> {
  const backend = backendFor(name, opts.readable);
  // One tab per trace file, t1 is the entry (file 0).
  const files = backend.trace.fx.files.length > 0 ? backend.trace.fx.files : [{ path: "/p/main.py", source: "" }];
  useApp.setState({
    tabs: files.map((f, i) => ({ id: `t${i + 1}`, path: f.path, name: f.path.split("/").at(-1) ?? f.path, text: f.source, dirty: false, rev: 0, disk: f.source })),
    activeId: "t1",
  });
  vi.mocked(readSourceFile).mockImplementation(async (p) => files.find((f) => f.path === p)?.source ?? Promise.reject("failed to open file at path: /p/x.py with error: No such file or directory (os error 2)"));
  await run();
  const steps = backend.trace.n;
  backend.emit({ t: "progress", steps });
  if (!opts.live) backend.emit({ t: "done", status: backend.trace.fx.status as "ok", steps });
  await vi.waitFor(() => {
    if (useApp.getState().cur !== 0) throw new Error("step 0 not shown yet");
  });
  await vi.waitFor(() => {
    if ((useApp.getState().run?.files.length ?? 0) === 0) throw new Error("files not loaded yet");
  });
  return backend;
}

export function resetApp(): void {
  // a fresh layout memory too: the initial one is a Map that earlier tests have filled
  useApp.setState({ ...initialApp, layout: new Map() }, true);
  vi.clearAllMocks();
  // no file on disk unless a test says so
  vi.mocked(readSourceFile).mockReset().mockRejectedValue("failed to open file at path: /p/x.py with error: No such file or directory (os error 2)");
}

export interface Held {
  cmd: string;
  args: Record<string, unknown>;
  /** Answers the call as the backend would have. */
  ok: () => void;
  /** Rejects the call, like Rust does for an unknown run. */
  fail: (message?: string) => void;
}

/**
 * From now on, the calls of `command` that match are not answered until a test says so (the answer is the one the backend gave at call time).
 * `release()` answers them all (a rejection with the Rust message of an unknown run when `fail`).
 */
export function holdReplies(match: (cmd: string, args: Record<string, unknown>) => boolean): {
  held: Held[];
  release: (fail?: boolean) => void;
} {
  const impl = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  const held: Held[] = [];
  vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => {
    if (!match(cmd, args)) return impl(cmd, args);
    // The backend answers when the call is made, the answer just arrives late: what was true then is what the UI gets.
    const answer = impl(cmd, args);
    answer.catch(() => undefined);
    return new Promise((resolve, reject) =>
      held.push({ cmd, args, ok: () => resolve(answer), fail: (m = "unknown run") => reject(m) }),
    );
  }) as never);
  return {
    held,
    release: (fail = false) => {
      vi.mocked(command).mockImplementation(impl as never);
      for (const h of held) {
        if (fail) h.fail();
        else h.ok();
      }
    },
  };
}
