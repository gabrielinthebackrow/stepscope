// State access for one run: LRU cache of reconstructed steps plus async prefetch (TDD 6.1).
import { LruCache } from "./cache";
import { reconstruct, type Snapshot } from "./reconstruct";
import type { StepBatch } from "./types";

export const CACHE_SIZE = 2000;
export const PREFETCH = 200;
/** Keep at least this many cached steps ahead of the cursor in the navigation direction. */
const LEAD = PREFETCH / 2;

export type FetchSteps = (from: number, to: number) => Promise<StepBatch>;

export class StateStore {
  /** Readable step count. The owner updates it on every `progress`. */
  steps = 0;
  private readonly cache: LruCache<number, Snapshot>;
  /** The background prefetch in flight: at most one, so a drag over cold steps cannot pile up reads. */
  private prefetching: Promise<void> | null = null;
  /** Step most recently asked for: a prefetch far from it is obsolete. */
  private focus = 0;

  constructor(
    private readonly fetchSteps: FetchSteps,
    capacity = CACHE_SIZE,
  ) {
    this.cache = new LruCache(capacity);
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
