// H9: the steps of a batch share the heap index of the previous step instead of copying it (frontend#17).
// Run with `--expose-gc` for exact numbers; without the flag the file enables gc itself through v8.
import { runInNewContext } from "node:vm";
import { setFlagsFromString } from "node:v8";
import { expect, test } from "vitest";
import { reconstruct } from "@/trace/reconstruct";
import type { Heap, StepBatch, StepRecord } from "@/trace/types";

const STEPS = 2000;
const OBJECTS = 1400;
const KEYFRAME_EVERY = 200;
const LIMIT_BYTES = 12 * 1024 * 1024;

/** A keyframe every 200 steps; each other step changes one object, and every 50th also deletes one. */
function bigBatch(): StepBatch {
  const meta = { event: 1 as const, file_id: 0, line: 1, depth: 1, call_id: 0 };
  const steps: StepRecord[] = [];
  const live = new Set<number>(Array.from({ length: OBJECTS }, (_, i) => i));
  for (let idx = 0; idx < STEPS; idx++) {
    if (idx % KEYFRAME_EVERY === 0) {
      const heap: Heap = {};
      for (const oid of live) heap[String(oid)] = { k: "range", repr: `r${idx}` };
      steps.push({ idx, keyframe: true, ...meta, data: { frames: [], heap } });
      continue;
    }
    const oid = idx % OBJECTS;
    live.add(oid);
    const hset: Heap = { [String(oid)]: { k: "range", repr: `r${idx}` } };
    if (idx % 50 !== 0) {
      steps.push({ idx, keyframe: false, ...meta, data: { hset } });
    } else {
      const gone = (idx + 7) % OBJECTS;
      live.delete(gone);
      steps.push({ idx, keyframe: false, ...meta, data: { hset, hdel: [gone] } });
    }
  }
  return { keyframe_idx: 0, steps };
}

/** The reference: a full copy of the heap index per step. */
function fullCopies(batch: StepBatch): Heap[] {
  const out: Heap[] = [];
  let heap: Heap = {};
  for (const step of batch.steps) {
    if (step.keyframe) heap = { ...step.data.heap };
    else {
      heap = { ...heap, ...step.data.hset };
      for (const oid of step.data.hdel ?? []) delete heap[String(oid)];
    }
    out.push(heap);
  }
  return out;
}

function collect(): void {
  if (!globalThis.gc) setFlagsFromString("--expose-gc");
  const gc = globalThis.gc ?? (runInNewContext("gc") as () => void);
  gc();
  gc();
}

test("1,400 objects over 2,000 steps keep under 12 MB and every step equals the full copy", () => {
  collect();
  const before = process.memoryUsage().heapUsed;
  const snaps = (() => reconstruct(bigBatch(), 0))();
  collect();
  const kept = process.memoryUsage().heapUsed - before;
  expect(kept).toBeLessThan(LIMIT_BYTES);

  const expected = fullCopies(bigBatch());
  expect(snaps).toHaveLength(STEPS);
  for (const [i, snap] of snaps.entries()) {
    expect(snap.state.heap, `step ${i}`).toEqual(expected[i]);
    expect(snap.heapSize, `size at step ${i}`).toBe(Object.keys(expected[i] as Heap).length);
  }
});
