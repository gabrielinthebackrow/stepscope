// Rebuilds step states from a keyframe plus deltas (TDD 4.7). Reference: tracer/tests/reconstruct.py, except that `state.heap` is the
// heap the app shows: the closure cells that one function reaches are inlined in its row (`showCells`).
import { showCells } from "./cells";
import type { Fid, Frame, Heap, Oid, State, StepBatch, StepMeta } from "./types";

/** The state of one step with the row metadata of that step. */
export interface Snapshot {
  meta: StepMeta;
  state: State;
  /** Number of objects in `state.heap`, known without materializing it. */
  heapSize: number;
}

/**
 * The heap index of one step: a keyframe holds the full index (`base`), a delta holds only its patch over the
 * node of the previous step that changed the heap. A step that changes no object shares the node of the previous one.
 */
interface HeapNode {
  base?: Heap;
  parent?: HeapNode;
  set?: Heap;
  del?: Oid[];
  /** The index built by the last read: kept weakly, so that only the steps being read hold a full copy. */
  built?: WeakRef<Heap>;
}

/** The plain heap index of a node (the same object while somebody holds it). Never mutate the result. */
function materialize(node: HeapNode): Heap {
  if (node.base) return node.base;
  const alive = node.built?.deref();
  if (alive) return alive;
  const patches: HeapNode[] = [];
  let at: HeapNode = node;
  let heap: Heap | undefined;
  while (!(heap = at.base ?? at.built?.deref())) {
    patches.push(at);
    if (!at.parent) throw new Error("a heap patch has no base");
    at = at.parent;
  }
  heap = { ...heap };
  for (const p of patches.reverse()) {
    Object.assign(heap, p.set);
    for (const oid of p.del ?? []) delete heap[String(oid)];
  }
  node.built = new WeakRef(heap);
  return heap;
}

/**
 * Snapshots of steps `from .. last` of a batch. `batch.steps` starts at a keyframe `<= from`.
 * Snapshots share frame and heap object references: treat them as immutable. `state.heap` is built on read from
 * a keyframe index and the patches since (O(objects) per read, not per step).
 */
export function reconstruct(batch: StepBatch, from: number): Snapshot[] {
  const first = batch.steps[0];
  if (!first || !first.keyframe) throw new Error("a batch must start with a keyframe");
  if (first.idx > from) throw new Error(`batch starts at ${first.idx}, after step ${from}`);

  let byFid = new Map<Fid, Frame>();
  let stack: Fid[] = [];
  let heap: HeapNode = { base: {} };
  let keys = new Set<string>();
  const out: Snapshot[] = [];
  let expected = first.idx;

  for (const step of batch.steps) {
    if (step.idx !== expected) throw new Error(`step ${step.idx} is not contiguous, expected ${expected}`);
    expected += 1;
    if (step.keyframe) {
      byFid = new Map(step.data.frames.map((f) => [f.fid, f]));
      stack = step.data.frames.map((f) => f.fid);
      heap = { base: step.data.heap };
      keys = new Set(Object.keys(step.data.heap));
    } else {
      const d = step.data;
      if (d.frames) stack = d.frames;
      for (const [fid, frame] of Object.entries(d.fset ?? {})) byFid.set(Number(fid), frame);
      if (d.hset || d.hdel?.length) {
        heap = { parent: heap, set: d.hset, del: d.hdel };
        for (const oid of Object.keys(d.hset ?? {})) keys.add(oid);
        for (const oid of d.hdel ?? []) keys.delete(String(oid));
      }
    }
    if (step.idx < from) continue;
    const frames = stack.map((fid) => {
      const f = byFid.get(fid);
      if (!f) throw new Error(`step ${step.idx} references unknown frame ${fid}`);
      return f;
    });
    const { idx, event, file_id, line, depth, call_id } = step;
    const node = heap;
    out.push({
      meta: { idx, event, file_id, line, depth, call_id },
      state: {
        frames,
        get heap() {
          return showCells(materialize(node), frames);
        },
      },
      heapSize: keys.size,
    });
  }
  return out;
}
