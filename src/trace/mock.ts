// Dev-only backend: serves fixtures/traces through the same interface as the Rust core.
// It is loaded only when window.__TAURI_INTERNALS__ is absent in a dev build, and it answers
// like docs/ipc.md describes (readable steps, empty results before the first progress, ...).
import type { Backend } from "./client";
import type { RawFixture } from "./fixtures";
import type {
  CallsPage,
  CallStep,
  Commands,
  ExceptionRow,
  ExceptionSummary,
  FindQuery,
  OutputPage,
  ProblemGroup,
  Problems,
  RunEvent,
  RunId,
  SourceLine,
  StepBatch,
  StepRecord,
  Timeline,
  TraceFile,
} from "./types";

function fail(message: string): never {
  // Commands reject with plain strings.
  throw message;
}

/** The read-only commands over one fixture, with `n` readable steps. */
export class FixtureTrace {
  n: number;

  constructor(readonly fx: RawFixture) {
    this.n = fx.steps.length;
  }

  getSteps(from: number, to: number): StepBatch {
    if (from >= to || from >= this.n) fail("invalid range");
    let kf = from;
    while (kf > 0 && !this.fx.steps[kf]?.keyframe) kf -= 1;
    const steps = this.fx.steps
      .slice(kf, Math.min(to, this.n))
      .map((s) => ({ ...s, keyframe: s.keyframe === 1 }) as StepRecord);
    return { keyframe_idx: kf, steps };
  }

  getOutput(upto: number, offset: number, limit: number): OutputPage {
    const all = this.fx.output.filter((o) => o.step <= upto && o.step < this.n);
    const chunks = all.slice(offset, offset + Math.min(limit, 10000)) as OutputPage["chunks"];
    return { chunks, total: all.length };
  }

  getTimeline(buckets: number, breakpoints?: SourceLine[]): Timeline {
    if (buckets === 0) fail("buckets must be > 0");
    const n = this.n;
    if (n === 0) return { steps: 0, buckets: [] };
    const m = Math.min(buckets, n);
    const withOutput = new Set(this.fx.output.map((o) => o.step));
    const ended = this.fx.steps[n - 1]?.event === 4;
    const uncaught = new Set(ended ? this.fx.exceptions.filter((e) => e.caught === 0 && e.step < n).map((e) => e.step) : []);
    const out: Timeline["buckets"] = [];
    for (let i = 0; i < m; i++) {
      const b: Timeline["buckets"][number] = { max_depth: 0, exception: false, uncaught: false, output: false, call: false };
      if (breakpoints) b.breakpoint = false;
      for (let s = Math.floor((i * n) / m); s < Math.floor(((i + 1) * n) / m); s++) {
        const st = this.fx.steps[s];
        if (!st) continue;
        b.max_depth = Math.max(b.max_depth, st.depth);
        b.exception ||= st.event === 3 || st.event === 4;
        b.uncaught ||= uncaught.has(s);
        b.call ||= st.event === 0;
        b.output ||= withOutput.has(s);
        if (breakpoints && st.event === 1 && breakpoints.some((p) => p.file_id === st.file_id && p.line === st.line)) b.breakpoint = true;
      }
      out.push(b);
    }
    return { steps: n, buckets: out };
  }

  findStep(q: FindQuery): number | null {
    const steps = this.fx.steps.slice(0, this.n);
    const from = steps[q.from];
    if (!from) return null;
    const hit = (i: number): boolean => {
      const s = steps[i];
      if (!s) return false;
      switch (q.kind) {
        case "line":
          return s.event === 1 && s.file_id === q.file_id && s.line === q.line;
        case "breakpoint":
          return s.event === 1 && q.breakpoints.some((b) => b.file_id === s.file_id && b.line === s.line);
        case "step_over":
          return s.depth <= from.depth;
        case "step_out":
          return s.depth < from.depth;
      }
    };
    const dir = "direction" in q && q.direction === "prev" ? -1 : 1;
    for (let i = q.from + dir; i >= 0 && i < steps.length; i += dir) if (hit(i)) return i;
    return null;
  }

  getCalls(parent: number, offset: number, limit: number): CallsPage {
    const visible = this.fx.calls.filter((c) => (c.start_step as number) < this.n);
    const children = visible.filter((c) => c.parent === parent);
    const calls = children.slice(offset, offset + Math.min(limit, 10000)).map((c) => ({
      ...c,
      child_count: visible.filter((k) => k.parent === c.id).length,
    }));
    return { calls: calls as CallsPage["calls"], total: children.length };
  }

  locateCall(callId: number): CallStep[] {
    const visible = this.fx.calls.filter((c) => (c.start_step as number) < this.n);
    const path: CallStep[] = [];
    for (let c = visible.find((k) => k.id === callId); c; c = visible.find((k) => k.id === c?.parent)) {
      const offset = visible.filter((k) => k.parent === c?.parent && (k.id as number) < (c?.id as number)).length;
      path.unshift({ id: c.id as number, parent: c.parent as number, offset });
    }
    return path;
  }

  getExceptions(): ExceptionRow[] {
    return this.fx.exceptions
      .filter((e) => e.step < this.n)
      .map((e) => ({ ...e, caught: e.caught === 1 }));
  }

  getExceptionsAt(steps: number[]): ExceptionSummary[] {
    return steps.flatMap((step) => {
      const row = this.getExceptions().findLast((e) => e.step === step);
      return row ? [{ step: row.step, type: row.type, message: row.message, caught: row.caught, origin: row.origin }] : [];
    });
  }

  getProblems(offset: number, limit: number): Problems {
    const byOrigin = new Map<number, ExceptionRow[]>();
    for (const e of this.getExceptions()) byOrigin.set(e.origin, [...(byOrigin.get(e.origin) ?? []), e]);
    const group = (rows: ExceptionRow[]): ProblemGroup => {
      const last = rows[rows.length - 1] as ExceptionRow;
      return {
        origin: last.origin,
        first_step: (rows[0] as ExceptionRow).step,
        last_step: last.step,
        type: last.type,
        message: last.message,
        caught: last.caught,
        frames: rows.length,
      };
    };
    const groups = [...byOrigin.values()].map(group);
    const ended = this.n > 0 && this.fx.steps[this.n - 1]?.event === 4;
    const uncaught = ended ? (groups.find((g) => g.last_step === this.n - 1) ?? null) : null;
    return { groups: groups.slice(offset, offset + Math.min(limit, 10000)), total: groups.length, uncaught };
  }

  getTraceback(origin: number): string | null {
    const own = this.getExceptions().filter((e) => e.origin === origin);
    return own.length > 0 ? (own[own.length - 1] as ExceptionRow).traceback : null;
  }

  getFiles(): TraceFile[] {
    return this.n === 0 ? [] : this.fx.files;
  }
}

/** The read-only commands, answered from a fixture trace: one table for the dev mock and the test backend (test-support.ts). */
export const QUERIES: { [C in QueryCommand]: (trace: FixtureTrace, a: Commands[C]["args"]) => Commands[C]["result"] } = {
  get_steps: (t, a) => t.getSteps(a.from, a.to),
  get_output: (t, a) => t.getOutput(a.upto, a.offset, a.limit),
  get_timeline: (t, a) => t.getTimeline(a.buckets, a.breakpoints),
  find_step: (t, a) => t.findStep(a.query),
  get_calls: (t, a) => t.getCalls(a.parent, a.offset, a.limit),
  locate_call: (t, a) => t.locateCall(a.callId),
  get_exceptions: (t) => t.getExceptions(),
  get_exceptions_at: (t, a) => t.getExceptionsAt(a.steps),
  get_problems: (t, a) => t.getProblems(a.offset, a.limit),
  get_traceback: (t, a) => t.getTraceback(a.origin),
  get_files: (t) => t.getFiles(),
};
type QueryCommand =
  | "get_steps"
  | "get_output"
  | "get_timeline"
  | "find_step"
  | "get_calls"
  | "locate_call"
  | "get_exceptions"
  | "get_exceptions_at"
  | "get_problems"
  | "get_traceback"
  | "get_files";

const loaders = import.meta.glob<RawFixture>("../../fixtures/traces/*.json", { import: "default" });

/** Fixture chosen with `?fixture=<name>` in the dev URL (default: recursion). */
export async function loadDevFixture(): Promise<RawFixture> {
  const name = new URLSearchParams(location.search).get("fixture") ?? "recursion";
  const load = loaders[`../../fixtures/traces/${name}.json`];
  if (!load) fail(`unknown fixture ${name}`);
  return load();
}

/** Progress arrives in a few chunks, to exercise the live growth of a run (F8). */
const CHUNKS = 6;
const CHUNK_MS = 150;

export function createMockBackend(): Backend {
  let nextId: RunId = 1;
  let run: { id: RunId; trace: FixtureTrace; timer: number; finished: boolean; emit: (e: RunEvent) => void } | null =
    null;

  const current = (runId: RunId): FixtureTrace => {
    if (!run || run.id !== runId) fail("unknown run");
    return run.trace;
  };

  const finish = (status: "stopped" | "fromFixture"): void => {
    if (!run || run.finished) return;
    run.finished = true;
    clearInterval(run.timer);
    const done = run.trace.fx.messages.find((m) => m.t === "done");
    if (status === "fromFixture" && done) run.emit({ ...done, steps: run.trace.n } as RunEvent);
    else run.emit({ t: "done", status: "stopped", steps: run.trace.n });
  };

  const handlers: { [C in Exclude<keyof Commands, QueryCommand>]: (a: Commands[C]["args"]) => Promise<Commands[C]["result"]> } = {
    async start_run({ onEvent }) {
      if (run) finish("stopped");
      const trace = new FixtureTrace(await loadDevFixture());
      const total = trace.n;
      trace.n = 0;
      const id = nextId++;
      const emit = (e: RunEvent): void => onEvent.onmessage(e);
      const step = Math.max(1, Math.ceil(total / CHUNKS));
      const timer = window.setInterval(() => {
        trace.n = Math.min(total, trace.n + step);
        emit({ t: "progress", steps: trace.n });
        if (trace.n === total) finish("fromFixture");
      }, CHUNK_MS);
      run = { id, trace, timer, finished: false, emit };
      if (total === 0) window.setTimeout(() => finish("fromFixture"), 0);
      return id;
    },
    async stop_run({ runId }) {
      current(runId);
      finish("stopped");
      return null;
    },
    cancel_start: async () => null,
    async close_run({ runId }) {
      current(runId);
      finish("stopped");
      run = null;
      return null;
    },
    send_input: () => Promise.reject("send_input is not available in the dev mock"),
    continue_run: () => Promise.reject("continue_run is not available in the dev mock"),
    get_app_interpreter: async () => "/usr/bin/python3",
    list_interpreters: async () => [{ path: "/usr/bin/python3", version: [3, 13, 0], source: "app" }],
    pip_list: async () => ["pip", "numpy", "pandas", "python-dateutil", "pytz", "six", "tzdata"].map((name) => ({ name, version: "1.0" })),
    // Streams a screenful of lines, as pip does.
    pip_install: async ({ onEvent }) => {
      for (let i = 1; i <= 30; i++) onEvent.onmessage({ t: "line", text: `Collecting package ${i}` });
      return { status: "ok", code: 0, message: null };
    },
    pip_cancel: async () => null,
    get_update_status: async () => null,
    install_update: async () => null,
    list_project_files: () => Promise.reject("list_project_files is not available in the dev mock"),
    write_text_file_atomic: () => Promise.reject("write_text_file_atomic is not available in the dev mock"),
    kv_read: () => Promise.reject("kv_read is not available in the dev mock"),
    kv_update: () => Promise.reject("kv_update is not available in the dev mock"),
  };

  // Calls per command, for scripts/browser-check.mjs.
  const calls: Record<string, number> = ((window as { __calls?: Record<string, number> }).__calls ??= {});
  return (cmd, args) => {
    calls[cmd] = (calls[cmd] ?? 0) + 1;
    if (cmd in QUERIES) return (async () => QUERIES[cmd as QueryCommand](current((args as { runId: RunId }).runId), args as never))() as never;
    return handlers[cmd as keyof typeof handlers](args as never) as never;
  };
}
