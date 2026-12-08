// Checks the table rows and the tracer messages in fixtures/traces against types.ts and docs/ipc.md.
import { describe, expect, test } from "vitest";
import { fixtures } from "./fixtures";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CALL_ROW, CALL_STEP, CALLS_PAGE, EXCEPTION_ROW, expectKeys, OUTPUT_CHUNK, OUTPUT_PAGE, PROBLEM_GROUP, PROBLEMS, PROJECT_FILES, RUN_EVENT, STEP_BATCH,
  TIMELINE, TIMELINE_BUCKET, TRACE_FILE,
} from "./key-tables";
import { FixtureTrace } from "./mock";
import type { DoneStatus, RunEvent } from "./types";

const named = fixtures.map((f) => [f.name, f] as const);

describe("files", () => {
  test.each(named)("%s: rows are well formed and cover every step", (_name, fx) => {
    const ids = fx.files.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const f of fx.files) {
      expectKeys(f, TRACE_FILE);
      expect(typeof f.id).toBe("number");
      expect(typeof f.path).toBe("string");
      expect(typeof f.source).toBe("string");
    }
    expect(fx.steps.every((s) => ids.includes(s.file_id))).toBe(true);
  });
});

describe("calls", () => {
  // The database rows lack child_count, which Rust computes.
  const dbRow = Object.fromEntries(Object.entries(CALL_ROW).filter(([k]) => k !== "child_count"));

  test.each(named)("%s: rows have the CallRow fields and cover every step", (_name, fx) => {
    expect(fx.calls.length > 0).toBe(fx.steps.length > 0);
    for (const c of fx.calls) {
      expectKeys(c, dbRow);
      expect(["number", "object"]).toContain(typeof c.end_step);
      expect(c.end_step === null || typeof c.end_step === "number").toBe(true);
      expect(c.ret === null || typeof c.ret === "string").toBe(true);
    }
    const ids = fx.calls.map((c) => c.id);
    expect(fx.steps.every((s) => ids.includes(s.call_id))).toBe(true);
    if (fx.calls.length) expect(fx.calls.find((c) => c.id === 1)?.parent).toBe(0);
  });

  test("a call still running when the trace stopped has null end_step and ret", () => {
    const open = fixtures.find((f) => f.name === "limit_pause")?.calls.filter((c) => c.end_step === null);
    expect(open?.length).toBeGreaterThan(0);
    expect(open?.every((c) => c.ret === null)).toBe(true);
  });
});

describe("types produced by Rust", () => {
  test("every field is documented in ipc.md", () => {
    const doc = readFileSync(join(import.meta.dirname, "../../docs/ipc.md"), "utf8");
    const tables = [STEP_BATCH, TIMELINE, TIMELINE_BUCKET, CALLS_PAGE, OUTPUT_PAGE, PROBLEMS, PROBLEM_GROUP, CALL_STEP, PROJECT_FILES];
    for (const key of tables.flatMap((t) => Object.keys(t))) expect(doc, key).toContain("`" + key + "`");
  });
});

describe("exceptions and output", () => {
  test.each(named)("%s: exception rows", (_name, fx) => {
    for (const e of fx.exceptions) {
      expectKeys(e, EXCEPTION_ROW);
      expect([0, 1]).toContain(e.caught);
      expect(typeof e.step).toBe("number");
      for (const k of ["type", "message", "traceback"] as const) expect(typeof e[k]).toBe("string");
      // The origin is the step of a row of the same exception, written at or before this one.
      expect(fx.exceptions.some((o) => o.step === e.origin && o.type === e.type)).toBe(true);
      expect(e.origin).toBeLessThanOrEqual(e.step);
    }
  });

  test("both caught and uncaught exceptions occur", () => {
    const caught = fixtures.flatMap((f) => f.exceptions.map((e) => e.caught));
    expect(new Set(caught)).toEqual(new Set([0, 1]));
  });

  test.each(named)("%s: output rows", (_name, fx) => {
    for (const o of fx.output) {
      expectKeys(o, OUTPUT_CHUNK);
      expect([1, 2]).toContain(o.stream);
    }
  });

  test("both output streams occur", () => {
    const streams = fixtures.flatMap((f) => f.output.map((o) => o.stream));
    expect(new Set(streams)).toEqual(new Set([1, 2]));
  });
});

describe("tracer messages match RunEvent", () => {
  type FromTracer = Exclude<RunEvent["t"], "raw_output" | "error">;
  // The tracer sends these four. raw_output and error come from Rust.
  const FROM_TRACER = ["progress", "input_request", "limit_reached", "done"];
  const TRACER_STATUSES: DoneStatus[] = ["ok", "exception", "syntax_error", "limit", "error"];

  test.each(named)("%s: shapes", (_name, fx) => {
    const done = fx.messages.at(-1) as Extract<RunEvent, { t: "done" }>;
    expect(done.t).toBe("done");
    expect(fx.messages.filter((m) => m.t === "done")).toHaveLength(1);
    expect(done.status).toBe(fx.status);
    expect(done.steps).toBe(fx.steps.length);
    for (const m of fx.messages) {
      expect(FROM_TRACER).toContain(m.t);
      // The tracer's input_request also carries the request id; Rust maps it to the prompt-only RunEvent.
      expectKeys(m, m.t === "input_request" ? { ...RUN_EVENT.input_request, id: "required" } : RUN_EVENT[m.t as FromTracer]);
      if (m.t === "done") {
        // Optional keys of done depend on the status (ipc.md).
        expect("exit_code" in m).toBe(m.status === "ok" && "exit_code" in m);
        for (const k of ["line", "col", "message"]) expect(k in m).toBe(m.status === "syntax_error");
      }
    }
    const progress = fx.messages.find((m) => m.t === "progress");
    expect(progress?.steps).toBe(fx.steps.length);
    expect(TRACER_STATUSES).toContain(done.status);
  });

  test("syntax_error carries line, col and message", () => {
    const done = fixtures.find((f) => f.name === "syntax_error")?.messages.at(-1);
    expect(done).toEqual({ t: "done", status: "syntax_error", steps: 0, line: 1, col: 5, message: expect.any(String) });
  });

  test("a normal end has no exit_code and SystemExit has one", () => {
    const done = (name: string) => fixtures.find((f) => f.name === name)?.messages.at(-1);
    expect(done("recursion")).toEqual({ t: "done", status: "ok", steps: expect.any(Number) });
    expect(done("system_exit")).toMatchObject({ status: "ok", exit_code: 3 });
  });

  test("input_request and limit_reached occur", () => {
    const find = (t: string) => fixtures.flatMap((f) => f.messages).find((m) => m.t === t);
    expect(find("input_request")).toEqual({ t: "input_request", id: 1, prompt: "Name? " });
    expect(find("limit_reached")).toEqual({ t: "limit_reached", steps: 20 });
  });
});

describe("the mock timeline", () => {
  test.each(named)("%s: uncaught marks the rows that were never caught, only once the last step is event 4", (_name, fx) => {
    const n = fx.steps.length;
    if (n === 0) return;
    const ended = fx.steps[n - 1]?.event === 4;
    const expected = new Set(ended ? fx.exceptions.filter((e) => e.caught === 0).map((e) => e.step) : []);
    const t = new FixtureTrace(fx).getTimeline(n);
    expect(t.buckets.map((b) => b.uncaught)).toEqual(fx.steps.map((_s, i) => expected.has(i)));
    const live = new FixtureTrace(fx);
    live.n = n - 1;
    expect(live.getTimeline(n).buckets.every((b) => !b.uncaught)).toBe(true);
  });
});

describe("the mock problems", () => {
  test.each(named)("%s: groups follow the exception rows by origin", (_name, fx) => {
    const trace = new FixtureTrace(fx);
    const p = trace.getProblems(0, 10000);
    const rows = trace.getExceptions();
    expect(p.total).toBe(new Set(rows.map((r) => r.origin)).size);
    expect(p.groups.reduce((sum, g) => sum + g.frames, 0)).toBe(rows.length);
    for (const g of p.groups) {
      expectKeys(g, PROBLEM_GROUP);
      const own = rows.filter((r) => r.origin === g.origin);
      expect(g).toMatchObject({ first_step: g.origin, last_step: own.at(-1)?.step, caught: own.at(-1)?.caught });
    }
    const ended = fx.steps.at(-1)?.event === 4;
    expect(p.uncaught?.caught ?? null).toBe(ended ? false : null);
    expect(trace.getProblems(1, 1).groups).toEqual(p.groups.slice(1, 2));
    for (const g of p.groups) {
      const own = rows.filter((r) => r.origin === g.origin);
      expect(trace.getTraceback(g.origin)).toBe(own.at(-1)?.traceback);
    }
    expect(trace.getTraceback(-1)).toBeNull();
  });
});

describe("the mock locate_call", () => {
  test.each(named)("%s: the path ends at the call and its offsets are the get_calls positions", (_name, fx) => {
    const trace = new FixtureTrace(fx);
    for (const c of fx.calls) {
      const path = trace.locateCall(c.id as number);
      expect(path.length).toBeGreaterThan(0);
      expect(path.at(-1)?.id).toBe(c.id);
      expect(path[0]?.parent).toBe(0);
      for (const step of path) {
        expectKeys(step, CALL_STEP);
        expect(trace.getCalls(step.parent, step.offset, 1).calls[0]?.id).toBe(step.id);
      }
    }
    expect(trace.locateCall(-1)).toEqual([]);
  });
});

describe("the command tables", () => {
  const root = join(import.meta.dirname, "../..");
  const read = (path: string): string => readFileSync(join(root, path), "utf8");
  const handler = /generate_handler!\[([^\]]+)\]/.exec(read("src-tauri/src/lib.rs"))?.[1] ?? "";
  const commands = handler.split(",").map((c) => c.trim()).filter((c) => c !== "");
  const tableRows = (text: string): string[] => text.split("\n").filter((line) => line.startsWith("|"));

  test("lib.rs registers the commands that the tables are checked against", () => {
    expect(commands.length).toBeGreaterThan(20);
    expect(commands).toContain("get_problems");
  });

  test("every command of invoke_handler is a row of the TDD 5.1 table", () => {
    const tdd = read("docs/TDD.md");
    const section = tdd.slice(tdd.indexOf("### 5.1"), tdd.indexOf("### 5.2"));
    const rows = tableRows(section);
    expect(rows.length).toBeGreaterThan(10);
    // The first cell names a command as `name(args)` or `name`, alone or after another (`send_input(..)` / `continue_run(..)`): a mention in another cell does not count.
    const missing = commands.filter((c) => !rows.some((row) => new RegExp("`" + c + "[`(]").test(row.split("|")[1] ?? "")));
    expect(missing).toEqual([]);
  });

  test("every command of invoke_handler is a row of the Commands table of docs/ipc.md", () => {
    const doc = read("docs/ipc.md");
    const section = doc.slice(doc.indexOf("## Commands"), doc.indexOf("### Run lifecycle"));
    const rows = tableRows(section);
    const missing = commands.filter((c) => !rows.some((row) => row.startsWith("| `" + c + "` |")));
    expect(missing).toEqual([]);
  });
});
