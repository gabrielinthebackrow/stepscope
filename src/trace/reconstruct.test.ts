import { describe, expect, test } from "vitest";
import { reconstruct } from "./reconstruct";
import type { Heap, StepBatch, StepRecord } from "./types";

const meta = { event: 1 as const, file_id: 0, line: 1, depth: 1, call_id: 0 };
const obj = (repr: string) => ({ k: "range" as const, repr });
const keyframe = (idx: number, heap: Heap): StepRecord => ({ idx, keyframe: true, ...meta, data: { frames: [], heap } });
const delta = (idx: number, hset?: Heap, hdel?: number[]): StepRecord => ({ idx, keyframe: false, ...meta, data: { hset, hdel } });
const batch = (steps: StepRecord[]): StepBatch => ({ keyframe_idx: 0, steps });

describe("reconstruct heap patches", () => {
  const steps = [keyframe(0, { "1": obj("a"), "2": obj("b") }), delta(1, { "3": obj("c") }), delta(2, undefined, [1]), delta(3), delta(4, { "2": obj("b2") })];

  test("each step reads as the full heap, and a read never changes the keyframe", () => {
    const snaps = reconstruct(batch(steps), 0);
    expect(snaps.map((s) => Object.keys(s.state.heap))).toEqual([["1", "2"], ["1", "2", "3"], ["2", "3"], ["2", "3"], ["2", "3"]]);
    expect(snaps.map((s) => s.heapSize)).toEqual([2, 3, 2, 2, 2]);
    expect(snaps[4]?.state.heap["2"]).toEqual(obj("b2"));
    expect(snaps[3]?.state.heap["2"]).toEqual(obj("b"));
    expect(Object.keys(snaps[0]?.state.heap ?? {})).toEqual(["1", "2"]);
  });

  test("reads give the same object while it is held, and a step with no object change shares the heap", () => {
    const [, , s2, s3] = reconstruct(batch(steps), 0);
    const heap = s2?.state.heap;
    expect(s2?.state.heap).toBe(heap);
    expect(s3?.state.heap).toBe(heap);
  });

  test("a batch from a later step reads the same heaps", () => {
    const all = reconstruct(batch(steps), 0);
    const tail = reconstruct(batch(steps), 3);
    expect(tail.map((s) => s.state.heap)).toEqual(all.slice(3).map((s) => s.state.heap));
  });
});
