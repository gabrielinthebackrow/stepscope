// State access for one run: LRU cache of reconstructed steps plus async prefetch (TDD 6.1).
import { LruCache } from "./cache";
import { reconstruct, type Snapshot } from "./reconstruct";
import type { StepBatch } from "./types";

/** Count cap of the cache. */
export const CACHE_SIZE = 2000;
/** Cap of the cache by estimated bytes (see `StateStore.store`). */
export const CACHE_BYTES = 64 * 1024 * 1024;
export const PREFETCH = 200;
/** Estimated cost of one heap index entry of a snapshot (key string, slot and reference). */
const HEAP_KEY_BYTES = 64;
/** JS strings are UTF-16: the estimate of an object is twice its JSON length. */
const BYTES_PER_CHAR = 2;
/** Keep at least this many cached steps ahead of the cursor in the navigation direction. */
const LEAD = PREFETCH / 2;

export type FetchSteps = (from: number, to: number) => Promise<StepBatch>;

export class StateStore {
  /** Readable step count. The owner updates it on every `progress`. */
  steps = 0;
  private readonly cache: LruCache<number, Snapshot>;
  /** Estimated bytes each cached snapshot adds, set by `store`. */
  private readonly weights = new WeakMap<Snapshot, number>();
  /** The background prefetch in flight: at most one, so a drag over cold steps cannot pile up reads. */
  private prefetching: Promise<void> | null = null;
  /** Step most recently asked for: a prefetch far from it is obsolete. */
  private focus = 0;

  constructor(
    private readonly fetchSteps: FetchSteps,
    capacity = CACHE_SIZE,
    budget = CACHE_BYTES,
  ) {
    this.cache = new LruCache(capacity, {
      weight: (s) => this.weights.get(s) ?? 0,
      max: budget,
      // The steps around the cursor stay cached (N2): only the ones far from it are evicted for weight.
      keep: (idx) => Math.abs(idx - this.focus) <= PREFETCH,
    });
  }

  /** Cached steps and their estimated bytes. */
  stats(): { size: number; weight: number } {
    return { size: this.cache.size, weight: this.cache.weight };
  }

  /** Step `n` and step `n - 1` (null at step 0) if both are cached, without any fetch. Prefetches ahead in direction `dir`. */
  peek(n: number, dir: 1 | -1): [Snapshot, Snapshot | null] | null {
    const snap = this.cache.get(n);
    const prev = n > 0 ? (this.cache.get(n - 1) ?? null) : null;
    if (!snap || (n > 0 && !prev)) return null;
    this.focus = n;
    this.prefetch(n, dir);
    return [snap, prev];
  }

  /**
   * Step `n` and step `n - 1` from one batch (they share a keyframe). `current` is asked once the batch
   * arrived: when it says no, nothing is reconstructed or cached and the result is null.
   */
  async pair(n: number, dir: 1 | -1, current: () => boolean = () => true): Promise<[Snapshot, Snapshot | null] | null> {
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`invalid step ${n}`);
    this.focus = n;
    const from = Math.max(n - 1, 0);
    const batch = await this.fetchSteps(from, n + 1);
    if (!current()) return null;
    const snaps = this.store(batch, from);
    const snap = snaps.at(-1);
    if (!snap) throw new Error(`step ${n} was not returned`);
    this.prefetch(n, dir);
    return [snap, n > 0 ? (snaps[0] ?? null) : null];
  }

  private store(batch: StepBatch, from: number): Snapshot[] {
    const snaps = reconstruct(batch, from);
    // Snapshots share objects: the objects of a step are charged to the first snapshot at or after it.
    let brought = 0;
    let next = 0;
    for (const step of batch.steps) {
      const objects = step.keyframe ? step.data.heap : step.data.hset;
      if (objects) brought += JSON.stringify(objects).length * BYTES_PER_CHAR;
      if (step.idx < from) continue;
      const snap = snaps[next++];
      if (!snap) break;
      this.weights.set(snap, Object.keys(snap.state.heap).length * HEAP_KEY_BYTES + brought);
      brought = 0;
    }
    for (const s of snaps) this.cache.set(s.meta.idx, s);
    return snaps;
  }

  private prefetch(n: number, dir: 1 | -1): void {
    const edge = dir > 0 ? Math.min(n + LEAD, this.steps - 1) : Math.max(n - LEAD, 0);
    if (edge === n || this.cache.has(edge) || this.prefetching) return;
    const from = dir > 0 ? n + 1 : Math.max(0, n - PREFETCH);
    const to = dir > 0 ? Math.min(n + 1 + PREFETCH, this.steps) : n;
    if (from >= to) return;
    // NOTE: a failed prefetch is dropped on purpose: the step is fetched again, and the error
    // reported, when the user actually navigates there.
    this.prefetching = this.fetchSteps(from, to)
      .then((batch) => {
        // The cursor left the window while the batch was on its way: skip the reconstruction.
        if (this.focus >= from - PREFETCH && this.focus < to + PREFETCH) this.store(batch, from);
      })
      .catch(() => undefined)
      .finally(() => (this.prefetching = null));
  }

  /** Waits for the running prefetch (tests). */
  async idle(): Promise<void> {
    while (this.prefetching) await this.prefetching;
  }
}
