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
  private readonly pending = new Set<string>();

  constructor(
    private readonly fetchSteps: FetchSteps,
    capacity = CACHE_SIZE,
  ) {
    this.cache = new LruCache(capacity);
  }

  /** Snapshot of step `n`. Prefetches ahead of `n` in direction `dir` in the background. */
  async get(n: number, dir: 1 | -1 = 1): Promise<Snapshot> {
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`invalid step ${n}`);
    const hit = this.cache.get(n);
    const snap = hit ?? (await this.load(n, n + 1)).at(-1);
    if (!snap) throw new Error(`step ${n} was not returned`);
    this.prefetch(n, dir);
    return snap;
  }

  private async load(from: number, to: number): Promise<Snapshot[]> {
    const snaps = reconstruct(await this.fetchSteps(from, to), from);
    for (const s of snaps) this.cache.set(s.meta.idx, s);
    return snaps;
  }

  private prefetch(n: number, dir: 1 | -1): void {
    const edge = dir > 0 ? Math.min(n + LEAD, this.steps - 1) : Math.max(n - LEAD, 0);
    if (edge === n || this.cache.has(edge)) return;
    const from = dir > 0 ? n + 1 : Math.max(0, n - PREFETCH);
    const to = dir > 0 ? Math.min(n + 1 + PREFETCH, this.steps) : n;
    const key = `${from}:${to}`;
    if (from >= to || this.pending.has(key)) return;
    this.pending.add(key);
    // NOTE: a failed prefetch is dropped on purpose: the step is fetched again, and the error
    // reported, when the user actually navigates there.
    void this.load(from, to)
      .catch(() => undefined)
      .finally(() => this.pending.delete(key));
  }

  /** Waits for the running prefetches (tests). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await new Promise((r) => setTimeout(r, 0));
  }
}
