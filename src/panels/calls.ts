// Data of the call tree (PRD F37): the pages of children loaded so far, per parent, of the current run. A parent is
// queried only when the user opens it, a page at a time. While the run goes on, the open parents are queried again
// (`end_step` and `ret` change until a call ends), at most every CALLS_THROTTLE ms and once more at `done`.
import { create } from "zustand";
import { reportFor } from "@/controller";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { CallRow, RunId } from "@/trace/types";

export const CALLS_PAGE = 200;
export const CALLS_THROTTLE = 500;

export interface ParentCalls {
  /** Number of children of the parent, as of the last reply. */
  total: number;
  /** Children by page number: page `n` holds the rows from `n * CALLS_PAGE`. */
  pages: Record<number, CallRow[]>;
}

interface CallsState {
  /** The run the pages belong to. */
  runId: RunId | null;
  /** By parent call id; the root is 0. */
  parents: Record<number, ParentCalls>;
}

export const useCalls = create<CallsState>(() => ({ runId: null, parents: {} }));

/** The open parents and the pages asked for each: what a refresh asks again. */
const wanted = new Map<number, Set<number>>();
/** The newest request of each page: an older reply that arrives later is dropped. */
const latest = new Map<string, number>();
let requests = 0;
let lastRefresh = -Infinity;
let timer: ReturnType<typeof setTimeout> | null = null;

function reset(runId: RunId | null): void {
  wanted.clear();
  latest.clear();
  if (timer !== null) clearTimeout(timer);
  timer = null;
  lastRefresh = -Infinity;
  useCalls.setState({ runId, parents: {} }, true);
}

async function fetchPage(parent: number, page: number): Promise<void> {
  const { runId } = useCalls.getState();
  if (runId === null) return;
  const key = `${parent}:${page}`;
  const mine = ++requests;
  latest.set(key, mine);
  let reply;
  try {
    reply = await command("get_calls", { runId, parent, offset: page * CALLS_PAGE, limit: CALLS_PAGE });
  } catch (e) {
    reportFor(runId, e);
    return;
  }
  // The run was replaced or discarded, the parent closed, or a newer request of this page was made meanwhile.
  if (useCalls.getState().runId !== runId || latest.get(key) !== mine || !wanted.has(parent)) return;
  useCalls.setState((s) => ({
    parents: { ...s.parents, [parent]: { total: reply.total, pages: { ...s.parents[parent]?.pages, [page]: reply.calls } } },
  }));
}

function refresh(): void {
  lastRefresh = Date.now();
  for (const [parent, pages] of wanted) for (const page of pages) void fetchPage(parent, page);
}

/** A `progress`: refresh now, or when the throttle window ends if one refresh just ran. */
function schedule(): void {
  if (timer !== null) return;
  const wait = lastRefresh + CALLS_THROTTLE - Date.now();
  if (wait <= 0) return refresh();
  timer = setTimeout(() => {
    timer = null;
    refresh();
  }, wait);
}

/** Opens a parent (0 is the root): loads its first page. Does nothing without a run. */
export async function openCalls(parent: number): Promise<void> {
  if (useCalls.getState().runId === null) return;
  if (!wanted.has(parent)) wanted.set(parent, new Set([0]));
  if (useCalls.getState().parents[parent]?.pages[0] === undefined) await fetchPage(parent, 0);
}

/** Loads a page of an open parent that is not here yet. */
export async function loadCallsPage(parent: number, page: number): Promise<void> {
  const pages = wanted.get(parent);
  if (!pages) return;
  pages.add(page);
  if (useCalls.getState().parents[parent]?.pages[page] === undefined) await fetchPage(parent, page);
}

/**
 * Opens the path to a call (`locate_call`): every ancestor, and in each parent the page that holds the next call of the path.
 * Resolves true when the path is open and its pages are here, false when the call is not in the tree or the run changed.
 */
export async function revealCall(callId: number): Promise<boolean> {
  const { runId } = useCalls.getState();
  if (runId === null) return false;
  let path;
  try {
    path = await command("locate_call", { runId, callId });
  } catch (e) {
    reportFor(runId, e);
    return false;
  }
  if (useCalls.getState().runId !== runId || path.length === 0) return false;
  await Promise.all(
    path.flatMap((step) => {
      const page = Math.floor(step.offset / CALLS_PAGE);
      return [openCalls(step.parent), ...(page > 0 ? [loadCallsPage(step.parent, page)] : [])];
    }),
  );
  return useCalls.getState().runId === runId;
}

/** Closes a parent: its pages are dropped (they would go stale) and it is not queried again. */
export function closeCalls(parent: number): void {
  wanted.delete(parent);
  useCalls.setState((s) => {
    const parents = { ...s.parents };
    delete parents[parent];
    return { parents };
  });
}

// The run is the one of the app store: a new run or a discard clears the pages; its progress and end drive the refresh.
useApp.subscribe((s, prev) => {
  const id = s.run?.id ?? null;
  if (id !== (prev.run?.id ?? null)) return reset(id);
  if (!s.run || wanted.size === 0) return;
  if (s.run.status === "done" && prev.run?.status !== "done") {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    refresh();
  } else if (s.run.steps !== prev.run?.steps) schedule();
});
