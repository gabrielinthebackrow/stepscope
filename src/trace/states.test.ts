import { describe, expect, test, vi } from "vitest";
import { LruCache } from "./cache";
import { showCells } from "./cells";
import { fixtures } from "./fixtures";
import { FixtureTrace } from "./mock";
import { reconstruct } from "./reconstruct";
import { CACHE_BYTES, PREFETCH, StateStore, type FetchSteps } from "./states";
import type { Heap, StepBatch, StepRecord } from "./types";

const recursion = fixtures.find((f) => f.name === "recursion");
if (!recursion) throw new Error("fixture recursion is missing");

function storeOver(fx: (typeof fixtures)[number], capacity?: number) {
  const trace = new FixtureTrace(fx);
  const fetch = vi.fn<FetchSteps>(async (from, to) => trace.getSteps(from, to));
  const store = new StateStore(fetch, capacity);
  store.steps = trace.n;
  return { store, fetch, trace };
}

describe("reconstruction against the tracer fixtures", () => {
  for (const fx of fixtures.filter((f) => f.steps.length > 0)) {
    test(`${fx.name}: every expected state is rebuilt exactly`, () => {
      const trace = new FixtureTrace(fx);
      for (const [idx, expected] of Object.entries(fx.expected_states)) {
        const n = Number(idx);
        const snaps = reconstruct(trace.getSteps(n, n + 1), n);
        expect(snaps).toHaveLength(1);
        // the heap is the one the app shows: the cells that one function reaches are in its row (cells.test.ts)
        expect(snaps[0]?.state).toEqual({ ...expected, heap: showCells(expected.heap, expected.frames) });
        expect(snaps[0]?.meta.idx).toBe(n);
      }
    });

    test(`${fx.name}: a range from the start equals single-step rebuilds`, () => {
      const trace = new FixtureTrace(fx);
      const all = reconstruct(trace.getSteps(0, trace.n), 0);
      expect(all).toHaveLength(trace.n);
      for (const n of [0, Math.floor(trace.n / 2), trace.n - 1]) {
        expect(all[n]?.state).toEqual(reconstruct(trace.getSteps(n, n + 1), n)[0]?.state);
      }
    });
  }

  test("a batch that does not start with a keyframe is rejected", () => {
    const trace = new FixtureTrace(recursion);
    const batch = trace.getSteps(5, 6);
    expect(() => reconstruct({ ...batch, steps: batch.steps.slice(1) }, 5)).toThrow(/keyframe/);
  });

  test("a gap in the batch is rejected", () => {
    const batch = new FixtureTrace(recursion).getSteps(5, 9);
    const steps = batch.steps.filter((s) => s.idx !== 3);
    expect(() => reconstruct({ ...batch, steps }, 5)).toThrow(/contiguous/);
  });
});

describe("LruCache", () => {
  test("evicts the least recently used entry", () => {
    const c = new LruCache<number, string>(2);
    c.set(1, "a");
    c.set(2, "b");
    c.get(1);
    c.set(3, "c");
    expect(c.has(1)).toBe(true);
    expect(c.has(2)).toBe(false);
    expect(c.size).toBe(2);
  });

  test("evicts the oldest entries over the maximum weight, except the kept ones", () => {
    const c = new LruCache<number, number>(10, { weight: (v) => v, max: 10, keep: (k) => k === 1 });
    c.set(1, 4);
    c.set(2, 4);
    c.set(3, 4);
    expect([c.has(1), c.has(2), c.has(3), c.weight]).toEqual([true, false, true, 8]);
    c.set(1, 1);
    expect(c.weight).toBe(5);
  });
});

/** A trace of `n` keyframe-only steps: any range can be answered without a fixture. */
function synthetic(n: number) {
  const fetch = vi.fn<FetchSteps>(async (from, to) => ({
    keyframe_idx: from,
    steps: Array.from({ length: Math.min(to, n) - from }, (_, i) => ({
      idx: from + i,
      keyframe: true as const,
      event: 1 as const,
      file_id: 0,
      line: 1,
      depth: 1,
      call_id: 0,
      data: { frames: [], heap: {} },
    })),
  }));
  const store = new StateStore(fetch);
  store.steps = n;
  return { store, fetch };
}

/** Snapshot of step `n` alone. */
async function snapAt(store: StateStore, n: number, dir: 1 | -1 = 1) {
  const pair = await store.pair(n, dir);
  if (!pair) throw new Error("superseded");
  return pair[0];
}

/** `steps` steps over `objects` heap objects: a keyframe every 200 steps, each other step changes one object. */
function bigHeapTrace(steps: number, objects: number) {
  const meta = { event: 1 as const, file_id: 0, line: 1, depth: 1, call_id: 0 };
  const repr = (oid: number, at: number) => `r${at >= oid ? at - ((at - oid) % objects) : 0}`;
  const record = (idx: number): StepRecord => {
    if (idx % 200 !== 0) {
      const hset: Heap = { [String(idx % objects)]: { k: "range", repr: `r${idx}` } };
      return { idx, keyframe: false, ...meta, data: { hset } };
    }
    const heap: Heap = {};
    for (let oid = 0; oid < objects; oid++) heap[String(oid)] = { k: "range", repr: repr(oid, idx) };
    return { idx, keyframe: true, ...meta, data: { frames: [], heap } };
  };
  const fetch: FetchSteps = async (from, to): Promise<StepBatch> => {
    const first = from - (from % 200);
    return { keyframe_idx: first, steps: Array.from({ length: Math.min(to, steps) - first }, (_, i) => record(first + i)) };
  };
  return fetch;
}

describe("StateStore memory bound", () => {
  test("1,400 objects over 2,000 steps stay within the byte budget and keep the steps around the cursor", async () => {
    const fetch = bigHeapTrace(2000, 1400);
    const store = new StateStore(fetch);
    store.steps = 2000;
    for (let n = 0; n < 2000; n += 100) {
      await store.pair(n, 1);
      await store.idle();
    }
    const { size, weight } = store.stats();
    expect(weight).toBeLessThanOrEqual(CACHE_BYTES);
    expect(size).toBeLessThan(2000);
    expect(size).toBeGreaterThan(PREFETCH); // the cache still works: a window around the cursor stays
    for (let n = 1900 - PREFETCH; n <= 1999; n++) expect(store.peek(n, 1)).not.toBeNull();

    // an evicted step, fetched again, shows the same state
    expect(store.peek(5, 1)).toBeNull();
    const again = (await store.pair(5, 1))?.[0];
    const expected = reconstruct(await fetch(0, 6), 5)[0];
    expect(again?.state).toEqual(expected?.state);
    expect(Object.keys(again?.state.heap ?? {})).toHaveLength(1400);
  });
});

describe("StateStore", () => {
  test("a cached step does not fetch again", async () => {
    const { store, fetch } = storeOver(recursion);
    const a = await snapAt(store, 10);
    await store.idle();
    const calls = fetch.mock.calls.length;
    expect(store.peek(10, 1)?.[0]).toBe(a);
    await store.idle();
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("a miss fetches the step and the one before it in one batch, a hit ahead is served by the prefetch", async () => {
    const { store, fetch } = storeOver(recursion);
    const pair = await store.pair(10, 1);
    expect(pair?.map((s) => s?.meta.idx)).toEqual([10, 9]);
    expect(fetch).toHaveBeenNthCalledWith(1, 9, 11);
    await store.idle();
    expect(fetch).toHaveBeenNthCalledWith(2, 11, 11 + PREFETCH);
    const calls = fetch.mock.calls.length;
    for (let n = 11; n < 11 + PREFETCH / 2; n++) expect(store.peek(n, 1)).not.toBeNull();
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("step 0 has no previous step and fetches only itself", async () => {
    const { store, fetch } = storeOver(recursion);
    expect((await store.pair(0, 1))?.[1]).toBeNull();
    expect(fetch).toHaveBeenNthCalledWith(1, 0, 1);
  });

  test("navigating backwards prefetches the steps before the cursor", async () => {
    const { store, fetch } = storeOver(recursion);
    await snapAt(store, 250, -1);
    await store.idle();
    expect(fetch).toHaveBeenNthCalledWith(2, 250 - PREFETCH, 250);
    const calls = fetch.mock.calls.length;
    for (let n = 249; n >= 250 - PREFETCH / 2; n--) expect(store.peek(n, -1)).not.toBeNull();
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("the prefetch stays inside the readable steps", async () => {
    const { store, fetch, trace } = storeOver(recursion);
    await snapAt(store, trace.n - 20);
    await store.idle();
    expect(fetch).toHaveBeenLastCalledWith(trace.n - 19, trace.n);
    expect(store.peek(trace.n - 1, 1)).not.toBeNull();
    await store.idle();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("a failed prefetch is retried when the user gets there", async () => {
    const trace = new FixtureTrace(recursion);
    let failNext = false;
    const fetch: FetchSteps = async (from, to) => {
      if (failNext) throw "boom";
      return trace.getSteps(from, to);
    };
    const store = new StateStore(fetch);
    store.steps = trace.n;
    await store.pair(0, 1);
    await store.idle();
    // the prefetch window is cached now: ask for a step outside of it, with a failing backend
    failNext = true;
    await expect(store.pair(280, 1)).rejects.toBe("boom");
    failNext = false;
    expect((await snapAt(store, 280)).meta.idx).toBe(280);
  });

  test("the cache is bounded", async () => {
    const trace = new FixtureTrace(recursion);
    const fetch = vi.fn<FetchSteps>(async (from, to) => trace.getSteps(from, to));
    const store = new StateStore(fetch, 5);
    store.steps = trace.n;
    await store.pair(100, 1);
    await store.idle();
    expect(store.peek(100, 1)).toBeNull(); // evicted by the prefetch that filled the small cache
  });

  test("random access returns the expected states", async () => {
    const { store } = storeOver(recursion);
    const order = Object.keys(recursion.expected_states).map(Number).reverse();
    for (const n of order) expect((await snapAt(store, n)).state).toEqual(recursion.expected_states[String(n)]);
  });

  test("a request that was superseded while its batch was in flight is not reconstructed or cached", async () => {
    const { store, fetch } = synthetic(10_000);
    let current = true;
    const pending = store.pair(500, 1, () => current);
    current = false;
    expect(await pending).toBeNull();
    expect(store.peek(500, 1)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("only one prefetch is in flight at a time", async () => {
    const { store, fetch } = synthetic(100_000);
    let running = 0;
    let peak = 0;
    const inner = fetch.getMockImplementation() as FetchSteps;
    fetch.mockImplementation(async (from, to) => {
      if (to - from !== PREFETCH) return inner(from, to); // a foreground pair
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return inner(from, to);
    });
    for (const n of [1000, 5000, 9000, 20_000, 50_000]) await store.pair(n, 1);
    await store.idle();
    expect(peak).toBe(1);
  });

  test("a prefetch whose window the cursor has left is not reconstructed or cached", async () => {
    const { store, fetch } = synthetic(100_000);
    const inner = fetch.getMockImplementation() as FetchSteps;
    let release: () => void = () => undefined;
    fetch.mockImplementation(async (from, to) => {
      if (to - from === PREFETCH) await new Promise<void>((r) => (release = r));
      return inner(from, to);
    });
    await store.pair(1000, 1); // starts the prefetch of 1001..1201, held
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await store.pair(90_000, 1);
    release();
    await store.idle();
    expect(store.peek(1002, 1)).toBeNull();
  });
});
