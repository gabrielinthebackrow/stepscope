// Rebuilds step states from a keyframe plus deltas (TDD 4.7). Reference: tracer/tests/reconstruct.py.
import type { Fid, Frame, Heap, State, StepBatch, StepMeta } from "./types";

/** The state of one step with the row metadata of that step. */
export interface Snapshot {
  meta: StepMeta;
  state: State;
}

/**
 * Snapshots of steps `from .. last` of a batch. `batch.steps` starts at a keyframe `<= from`.
 * Snapshots share frame and heap object references: treat them as immutable.
 */
export function reconstruct(batch: StepBatch, from: number): Snapshot[] {
  const first = batch.steps[0];
  if (!first || !first.keyframe) throw new Error("a batch must start with a keyframe");
  if (first.idx > from) throw new Error(`batch starts at ${first.idx}, after step ${from}`);

  let byFid = new Map<Fid, Frame>();
  let stack: Fid[] = [];
  let heap: Heap = {};
  const out: Snapshot[] = [];
  let expected = first.idx;

  for (const step of batch.steps) {
    if (step.idx !== expected) throw new Error(`step ${step.idx} is not contiguous, expected ${expected}`);
    expected += 1;
    if (step.keyframe) {
      byFid = new Map(step.data.frames.map((f) => [f.fid, f]));
      stack = step.data.frames.map((f) => f.fid);
      heap = { ...step.data.heap };
    } else {
      const d = step.data;
      if (d.frames) stack = d.frames;
      for (const [fid, frame] of Object.entries(d.fset ?? {})) byFid.set(Number(fid), frame);
      if (d.hset) heap = { ...heap, ...d.hset };
      if (d.hdel?.length) {
        heap = { ...heap };
        for (const oid of d.hdel) delete heap[String(oid)];
      }
    }
    if (step.idx < from) continue;
    const frames = stack.map((fid) => {
      const f = byFid.get(fid);
      if (!f) throw new Error(`step ${step.idx} references unknown frame ${fid}`);
      return f;
    });
    const { idx, event, file_id, line, depth, call_id } = step;
    out.push({ meta: { idx, event, file_id, line, depth, call_id }, state: { frames, heap } });
  }
  return out;
}
