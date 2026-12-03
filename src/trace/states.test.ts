import { describe, expect, test, vi } from "vitest";
import { LruCache } from "./cache";
import { fixtures } from "./fixtures";
import { FixtureTrace } from "./mock";
import { reconstruct } from "./reconstruct";
import { PREFETCH, StateStore, type FetchSteps } from "./states";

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
        expect(snaps[0]?.state).toEqual(expected);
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
});

describe("StateStore", () => {
  test("a cached step does not fetch again", async () => {
    const { store, fetch } = storeOver(recursion);
    const a = await store.get(10);
    await store.idle();
    const calls = fetch.mock.calls.length;
    expect(await store.get(10)).toBe(a);
    await store.idle();
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("a miss fetches only the step, a hit ahead is served by the prefetch", async () => {
    const { store, fetch } = storeOver(recursion);
    await store.get(10);
    expect(fetch).toHaveBeenNthCalledWith(1, 10, 11);
    await store.idle();
    expect(fetch).toHaveBeenNthCalledWith(2, 11, 11 + PREFETCH);
    const calls = fetch.mock.calls.length;
    for (let n = 11; n < 11 + PREFETCH / 2; n++) await store.get(n);
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("navigating backwards prefetches the steps before the cursor", async () => {
    const { store, fetch } = storeOver(recursion);
    await store.get(250, -1);
    await store.idle();
    expect(fetch).toHaveBeenNthCalledWith(2, 250 - PREFETCH, 250);
    const calls = fetch.mock.calls.length;
    for (let n = 249; n >= 250 - PREFETCH / 2; n--) await store.get(n, -1);
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test("the prefetch stays inside the readable steps", async () => {
    const { store, fetch, trace } = storeOver(recursion);
    await store.get(trace.n - 20);
    await store.idle();
    expect(fetch).toHaveBeenLastCalledWith(trace.n - 19, trace.n);
    await store.get(trace.n - 1);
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
    await store.get(0);
    await store.idle();
    // the prefetch window is cached now: ask for a step outside of it, with a failing backend
    failNext = true;
    await expect(store.get(280)).rejects.toBe("boom");
    failNext = false;
    expect((await store.get(280)).meta.idx).toBe(280);
  });

  test("the cache is bounded", async () => {
    const { store, fetch } = storeOver(recursion, 5);
    await store.get(100);
    await store.idle();
    fetch.mockClear();
    await store.get(100); // evicted by the prefetch that filled the small cache
    expect(fetch).toHaveBeenNthCalledWith(1, 100, 101);
  });

  test("random access returns the expected states", async () => {
    const { store } = storeOver(recursion);
    const order = Object.keys(recursion.expected_states).map(Number).reverse();
    for (const n of order) expect((await store.get(n)).state).toEqual(recursion.expected_states[String(n)]);
  });
});
