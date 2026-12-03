// End to end without a display: the real tracer runs through the real Rust commands (an ignored
// cargo test dumps their replies), and the frontend reconstruction rebuilds the states from them.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CALL_ROW,
  CALLS_PAGE,
  EXCEPTION_ROW,
  expectKeys,
  OUTPUT_CHUNK,
  OUTPUT_PAGE,
  RUN_EVENT,
  STEP_BATCH,
  STEP_RECORD,
  TIMELINE,
  TIMELINE_BUCKET,
  TRACE_FILE,
} from "./key-tables";
import { reconstruct, type Snapshot } from "./reconstruct";
import { StateStore } from "./states";
import type {
  CallsPage,
  ExceptionRow,
  OutputPage,
  RunEvent,
  State,
  StepBatch,
  Timeline,
  TraceFile,
} from "./types";

interface Program {
  events: RunEvent[];
  steps: StepBatch;
  output: OutputPage;
  calls: CallsPage;
  timeline: Timeline;
  files: TraceFile[];
  exceptions: ExceptionRow[];
  /** Steps whose single-step batches are in `picks` and whose states are in `reference`. */
  indexes: number[];
  picks: StepBatch[];
  /** Rebuilt by tracer/tests/reconstruct.py from the database. */
  reference: State[];
}
type Dump = Record<"basic" | "long" | "uncaught", Program>;

const tmp = mkdtempSync(join(tmpdir(), "stepscope-e2e-"));
let dump: Dump;
const replay = (p: Program): Snapshot[] => reconstruct(p.steps, 0);

beforeAll(() => {
  const out = join(tmp, "dump.json");
  execFileSync(
    "cargo",
    ["test", "--manifest-path", "src-tauri/Cargo.toml", "--lib", "dump_trace_for_frontend", "--", "--ignored"],
    { env: { ...process.env, STEPSCOPE_E2E_OUT: out }, stdio: "pipe" },
  );
  dump = JSON.parse(readFileSync(out, "utf8")) as Dump;
}, 600_000);

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("basic program", () => {
  test("progress comes before a final done with status ok", () => {
    const { events, steps } = dump.basic;
    const kinds = events.map((e) => e.t);
    expect(kinds.indexOf("progress")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("progress")).toBeLessThan(kinds.indexOf("done"));
    expect(events.at(-1)).toEqual({ t: "done", status: "ok", steps: steps.steps.length });
  });

  test("every step is rebuilt and the batch starts at a keyframe", () => {
    const { steps } = dump.basic;
    expect(steps.keyframe_idx).toBe(0);
    expect(steps.steps[0]?.keyframe).toBe(true);
    expect(replay(dump.basic).map((s) => s.meta.idx)).toEqual(steps.steps.map((_, i) => i));
  });

  test("the frame of add() holds a, b and total at its return step", () => {
    const ret = replay(dump.basic).find((s) => s.meta.event === 2 && s.state.frames.at(-1)?.name === "add");
    expect(ret?.state.frames.at(-1)?.vars).toEqual({ a: { v: 3 }, b: { v: 4 }, total: { v: 7 } });
    expect(ret?.state.frames.at(-1)?.ret).toEqual({ v: 7 });
    expect(ret?.state.frames).toHaveLength(2);
  });

  test("the last state has xs as a list of 1, 2, 7 on the heap", () => {
    const last = replay(dump.basic).at(-1)?.state;
    const ref = last?.frames[0]?.vars["xs"];
    expect(ref).toHaveProperty("r");
    const obj = last?.heap[String((ref as { r: number }).r)];
    expect(obj).toEqual({ k: "list", items: [{ v: 1 }, { v: 2 }, { v: 7 }], len: 3 });
  });

  test("output, calls, files and timeline match the program", () => {
    const p = dump.basic;
    expect(p.output).toEqual({ chunks: [expect.objectContaining({ stream: 1, text: "[1, 2, 7]\n" })], total: 1 });
    expect(p.calls.total).toBe(1);
    expect(p.calls.calls[0]).toMatchObject({ id: 1, parent: 0, func: "<module>", child_count: 1 });
    expect(p.files).toHaveLength(1);
    expect(p.files[0]?.path).toMatch(/main\.py$/);
    expect(p.timeline.steps).toBe(p.steps.steps.length);
    expect(p.timeline.buckets).toHaveLength(4);
    expect(p.exceptions).toEqual([]);
  });
});

describe("states after the first keyframe", () => {
  test("the program has keyframes at 0, 200 and 400", () => {
    const keyframes = dump.long.steps.steps.filter((s) => s.keyframe).map((s) => s.idx);
    expect(keyframes.slice(0, 3)).toEqual([0, 200, 400]);
    expect(dump.long.indexes).toEqual([199, 200, 201, 350, dump.long.steps.steps.length - 1]);
  });

  test("a single-step batch starts at the nearest keyframe and rebuilds the replayed and reference state", () => {
    const p = dump.long;
    const full = replay(p);
    p.indexes.forEach((n, i) => {
      const batch = p.picks[i];
      if (!batch) throw new Error(`no batch for step ${n}`);
      expect(batch.keyframe_idx).toBe(Math.floor(n / 200) * 200);
      const snap = reconstruct(batch, n);
      expect(snap).toHaveLength(1);
      expect(snap[0]?.meta.idx).toBe(n);
      expect(snap[0]?.state, `step ${n} against full replay`).toEqual(full[n]?.state);
      expect(snap[0]?.state, `step ${n} against reconstruct.py`).toEqual(p.reference[i]);
    });
  });

  test("a StateStore fed by the Rust batches returns the same states", async () => {
    const p = dump.long;
    const full = replay(p);
    // Answers any range from the full batch, as get_steps does: from the keyframe at or before `from`.
    const store = new StateStore(async (from, to) => {
      const kf = p.steps.steps.findLast((x) => x.keyframe && x.idx <= from);
      if (!kf) throw new Error(`no keyframe for ${from}`);
      return { keyframe_idx: kf.idx, steps: p.steps.steps.slice(kf.idx, to) };
    });
    store.steps = p.steps.steps.length;
    for (const n of p.indexes) {
      const pair = await store.pair(n, 1);
      expect(pair?.[0].state).toEqual(full[n]?.state);
      expect(pair?.[1]?.state ?? null).toEqual(n > 0 ? (full[n - 1]?.state ?? null) : null);
    }
  });
});

describe("uncaught exception", () => {
  test("done reports the exception and the last step is the uncaught event", () => {
    const p = dump.uncaught;
    const last = replay(p).at(-1);
    expect(p.events.at(-1)).toMatchObject({ t: "done", status: "exception", steps: p.steps.steps.length });
    expect(last?.meta).toMatchObject({ event: 4, line: 2 });
    const ref = last?.state.frames[0]?.vars["xs"];
    expect(last?.state.frames).toHaveLength(1);
    expect(last?.state.heap[String((ref as { r: number }).r)]).toEqual({
      k: "list",
      items: [{ v: 1 }, { v: 2 }],
      len: 2,
    });
    expect(last?.state).toEqual(p.reference.at(-1));
  });

  test("the exception rows end with the uncaught one and the last bucket is flagged", () => {
    const p = dump.uncaught;
    const row = p.exceptions.at(-1);
    expect(row).toMatchObject({ step: p.steps.steps.length - 1, type: "IndexError", caught: false });
    expect(row?.traceback).toContain("IndexError");
    expect(p.timeline.buckets.at(-1)?.exception).toBe(true);
  });
});

describe("reply shapes against the key tables", () => {
  test.each(["basic", "long", "uncaught"] as const)("%s: every reply has exactly the documented keys", (name) => {
    const p = dump[name];
    for (const e of p.events) expectKeys(e, RUN_EVENT[e.t]);
    expectKeys(p.steps, STEP_BATCH);
    // A keyframe record and a delta record.
    for (const s of p.steps.steps.slice(0, 2)) expectKeys(s, STEP_RECORD);
    for (const b of p.picks) expectKeys(b, STEP_BATCH);
    expectKeys(p.calls, CALLS_PAGE);
    for (const c of p.calls.calls) expectKeys(c, CALL_ROW);
    expectKeys(p.timeline, TIMELINE);
    for (const b of p.timeline.buckets) expectKeys(b, TIMELINE_BUCKET);
    expectKeys(p.output, OUTPUT_PAGE);
    for (const c of p.output.chunks) expectKeys(c, OUTPUT_CHUNK);
    for (const f of p.files) expectKeys(f, TRACE_FILE);
    for (const x of p.exceptions) expectKeys(x, EXCEPTION_ROW);
  });
});
