// Actions that talk to the backend or to the file system. State lives in store.ts.
import { open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import i18n from "@/i18n";
import { activeTab, fileIdOf, useApp, type RunInfo, type Tab } from "@/store";
import { command, inTauri, isMock, startRun } from "@/trace/client";
import { StateStore } from "@/trace/states";
import type { FindQuery, RunConfig, RunEvent, RunId, SourceLine } from "@/trace/types";

const get = useApp.getState;
const set = useApp.setState;

const RECENT_KEY = "stepscope.recent";
const RECENT_MAX = 8;
const SAMPLE = `def fact(n):
    if n <= 1:
        return 1
    return n * fact(n - 1)


print(fact(5))
`;
/** Steps per second at speed 1x. */
export const BASE_RATE = 5;
/** Upper bound on breakpoint markers asked from the backend. */
const MAX_BREAKPOINT_HITS = 500;
/** Container preview size of the run configuration (PRD F30 default). */
const PREVIEW = 100;

export function report(e: unknown): void {
  set({ error: e instanceof Error ? e.message : String(e) });
}

/** Reports the failure of a query of a run, unless that run is gone (discarded or replaced): Rust rejects its id. */
export function reportFor(runId: RunId, e: unknown): void {
  if (get().run?.id === runId) report(e);
}

let tabCounter = 0;
const newId = (): string => `tab-${++tabCounter}`;
const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const dirName = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));

// ---------------------------------------------------------------------------
// Tabs and files (F2, F4)
// ---------------------------------------------------------------------------

export async function initTabs(): Promise<void> {
  if (get().tabs.length > 0) return;
  let tab: Tab = { id: newId(), path: null, name: "untitled.py", text: SAMPLE, dirty: false };
  if (import.meta.env.DEV && isMock) {
    const { loadDevFixture } = await import("@/trace/mock");
    const file = (await loadDevFixture()).files[0];
    if (file) tab = { ...tab, path: file.path, name: baseName(file.path), text: file.source };
  }
  const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[];
  set({ tabs: [tab], activeId: tab.id, recent });
}

export function newTab(): void {
  const tab: Tab = { id: newId(), path: null, name: "untitled.py", text: "", dirty: false };
  set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
}

export function activateTab(id: string): void {
  set({ activeId: id });
}

export function closeTab(id: string): void {
  const { tabs, activeId } = get();
  const rest = tabs.filter((t) => t.id !== id);
  if (rest.length === 0) return;
  const index = tabs.findIndex((t) => t.id === id);
  // The trace belongs to the tab that was run: closing the tab kills the run and deletes the trace (TDD 5.3).
  if (get().run?.entryTab === id) void discardTrace();
  set({
    tabs: rest,
    activeId: activeId === id ? (rest[Math.max(0, index - 1)]?.id ?? "") : activeId,
    closing: null,
  });
}

/** The X of a tab: a tab with unsaved edits asks first (CloseDialog). */
export function requestClose(id: string): void {
  if (get().tabs.find((t) => t.id === id)?.dirty) set({ closing: id });
  else closeTab(id);
}

export function editTab(id: string, text: string): void {
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === id && t.text !== text ? { ...t, text, dirty: true } : t)) }));
}

function requireTauri(): void {
  if (!inTauri) throw new Error(i18n.t("errors.needsTauri"));
}

function remember(path: string): void {
  const recent = [path, ...get().recent.filter((p) => p !== path)].slice(0, RECENT_MAX);
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  set({ recent });
}

export async function openPath(path: string): Promise<void> {
  try {
    requireTauri();
    const known = get().tabs.find((t) => t.path === path);
    if (known) return activateTab(known.id);
    const text = await readTextFile(path);
    const tab: Tab = { id: newId(), path, name: baseName(path), text, dirty: false };
    set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
    remember(path);
  } catch (e) {
    report(e);
  }
}

export async function openFile(): Promise<void> {
  try {
    requireTauri();
    const path = await open({ multiple: false, filters: [{ name: "Python", extensions: ["py"] }] });
    if (path) await openPath(path);
  } catch (e) {
    report(e);
  }
}

/** Saves a tab, asking for a path when it has none. Returns the path, or null if cancelled. */
export async function saveTab(id: string, forceDialog = false): Promise<string | null> {
  try {
    requireTauri();
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) return null;
    let path = forceDialog ? null : tab.path;
    path ??= await save({ defaultPath: tab.name, filters: [{ name: "Python", extensions: ["py"] }] });
    if (!path) return null;
    await writeTextFile(path, tab.text);
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, path, name: baseName(path), dirty: false } : t)) }));
    remember(path);
    return path;
  } catch (e) {
    report(e);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Breakpoints (F5)
// ---------------------------------------------------------------------------

export function toggleBreakpoint(tabId: string, line: number): void {
  set((s) => {
    const lines = s.breakpoints[tabId] ?? [];
    const next = lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line].sort((a, b) => a - b);
    return { breakpoints: { ...s.breakpoints, [tabId]: next } };
  });
}

/** Breakpoints of every tab that the current trace knows, as `file_id:line`. */
function breakpointLines(): SourceLine[] {
  const { tabs, breakpoints, run } = get();
  return tabs.flatMap((t) => {
    const file_id = fileIdOf(run, t.path);
    return file_id === undefined ? [] : (breakpoints[t.id] ?? []).map((line) => ({ file_id, line }));
  });
}

/** Steps that hit a breakpoint, for the timeline markers (at most MAX_BREAKPOINT_HITS). */
export async function breakpointHits(): Promise<number[]> {
  const { run } = get();
  const breakpoints = breakpointLines();
  if (!run || breakpoints.length === 0 || run.steps === 0) return [];
  const hits: number[] = [];
  let from = 0; // step 0 is a call event, never a line hit
  while (hits.length < MAX_BREAKPOINT_HITS) {
    const next = await command("find_step", {
      runId: run.id,
      query: { kind: "breakpoint", direction: "next", breakpoints, from },
    });
    if (next === null) break;
    hits.push(next);
    from = next;
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Running (F7, F8)
// ---------------------------------------------------------------------------

let states: StateStore | null = null;
let epoch = 0;
let navToken = 0;
/** Per run: a refresh in flight, and whether another one was asked meanwhile. */
const meta = { id: null as RunId | null, busy: false, dirty: false };

function patchRun(id: RunId, patch: Partial<RunInfo>): void {
  set((s) => (s.run?.id === id ? { run: { ...s.run, ...patch } } : s));
}

/** Reloads files and exceptions (they change while the run goes on, docs/ipc.md). */
async function refreshMeta(id: RunId): Promise<void> {
  // A refresh of an older run may still be pending: the new run starts its own, and the old one drops out.
  if (meta.id !== id) Object.assign(meta, { id, busy: false, dirty: false });
  if (meta.busy) {
    meta.dirty = true;
    return;
  }
  meta.busy = true;
  try {
    do {
      meta.dirty = false;
      const [files, exceptions] = await Promise.all([
        command("get_files", { runId: id }),
        command("get_exceptions", { runId: id }),
      ]);
      if (meta.id !== id) return;
      patchRun(id, { files, exceptions });
    } while (meta.dirty);
  } catch (e) {
    reportFor(id, e);
  } finally {
    if (meta.id === id) meta.busy = false;
  }
}

function onEvent(id: RunId, e: RunEvent): void {
  switch (e.t) {
    case "progress":
      if (states) states.steps = e.steps;
      patchRun(id, { steps: e.steps, status: "running" });
      if (get().cur === null && e.steps > 0) void goTo(0);
      void refreshMeta(id);
      break;
    case "input_request":
      patchRun(id, { status: "input" });
      break;
    case "limit_reached":
      if (states) states.steps = e.steps;
      patchRun(id, { status: "paused", steps: e.steps });
      break;
    case "done":
      if (states) states.steps = e.steps;
      patchRun(id, { status: "done", done: e, steps: e.steps });
      if (get().cur === null && e.steps > 0) void goTo(0);
      void refreshMeta(id);
      break;
    case "raw_output":
      set((s) => (s.run?.id === id ? { run: { ...s.run, raw: s.run.raw + e.text } } : s));
      break;
    case "error":
      set({ error: e.message });
      break;
  }
}

export async function run(): Promise<void> {
  const tab = activeTab(get());
  if (!tab) return;
  try {
    let entry = tab.path ?? "";
    if (!isMock) {
      const saved = await saveTab(tab.id);
      if (!saved) return;
      entry = saved;
    }
    stopPlay();
    const mine = ++epoch;
    states = null;
    navToken++;
    set({ run: null, cur: null, snap: null, prev: null, timeline: null, layout: new Map(), selected: null, editWarning: false, error: null });
    const cfg: RunConfig = {
      // NOTE: interpreter discovery (F14) arrives with TDD step 5: until then the app environment runs everything.
      interpreter: await command("get_app_interpreter", {}),
      entry,
      root: dirName(entry),
      single_file: true,
      args: [],
      limit: 1_000_000,
      preview: PREVIEW,
      primitives: "inline",
      show_stdlib: false,
      exclude: [],
    };
    // Events can arrive before start_run resolves: hold them until the run id is known.
    let id: RunId | null = null;
    const early: RunEvent[] = [];
    const runId = await startRun(cfg, (e) => {
      if (mine !== epoch) return;
      if (id === null) early.push(e);
      else onEvent(id, e);
    });
    if (mine !== epoch) return;
    id = runId;
    const store = new StateStore(async (from, to) => command("get_steps", { runId, from, to }));
    states = store;
    set({ run: { id, entryTab: tab.id, source: tab.text, status: "running", steps: 0, done: null, raw: "", files: [], exceptions: [] } });
    for (const e of early) onEvent(id, e);
  } catch (e) {
    report(e);
  }
}

export async function stop(): Promise<void> {
  const { run: current } = get();
  if (!current) return;
  stopPlay();
  try {
    await command("stop_run", { runId: current.id });
  } catch (e) {
    report(e);
  }
}

/** Drops the trace so the editor becomes writable (F6). */
export async function discardTrace(): Promise<void> {
  const { run: current } = get();
  stopPlay();
  epoch++;
  states = null;
  navToken++;
  set({ run: null, cur: null, snap: null, prev: null, timeline: null, layout: new Map(), selected: null, editWarning: false });
  if (!current) return;
  try {
    await command("close_run", { runId: current.id });
  } catch (e) {
    report(e);
  }
}

// ---------------------------------------------------------------------------
// Navigation (F16-F22)
// ---------------------------------------------------------------------------

export async function goTo(n: number): Promise<void> {
  const { run: current, cur } = get();
  if (!current || !states || current.steps === 0) return;
  const target = Math.min(Math.max(Math.trunc(n), 0), current.steps - 1);
  const dir = target >= (cur ?? 0) ? 1 : -1;
  const token = ++navToken;
  try {
    const [snap, prev] = await Promise.all([
      states.get(target, dir),
      target > 0 ? states.get(target - 1, dir) : Promise.resolve(null),
    ]);
    if (token !== navToken) return;
    set((s) => ({ cur: target, snap, prev, seq: s.seq + 1 }));
    const tab = get().tabs.find((t) => t.path !== null && fileIdOf(get().run, t.path) === snap.meta.file_id);
    if (tab && tab.id !== get().activeId) set({ activeId: tab.id });
  } catch (e) {
    if (token === navToken) report(e);
  }
}

export const stepBy = (delta: number): Promise<void> => goTo((get().cur ?? 0) + delta);
export const first = (): Promise<void> => goTo(0);
export const last = (): Promise<void> => goTo((get().run?.steps ?? 1) - 1);

async function findAndGo(query: (from: number) => FindQuery): Promise<void> {
  const { run: current, cur } = get();
  if (!current || cur === null) return;
  try {
    const found = await command("find_step", { runId: current.id, query: query(cur) });
    if (get().run?.id !== current.id) return;
    if (found !== null) await goTo(found);
  } catch (e) {
    reportFor(current.id, e);
  }
}

export const stepOver = (): Promise<void> => findAndGo((from) => ({ kind: "step_over", from }));
export const stepOut = (): Promise<void> => findAndGo((from) => ({ kind: "step_out", from }));

export function jumpBreakpoint(direction: "next" | "prev"): Promise<void> {
  const breakpoints = breakpointLines();
  if (breakpoints.length === 0) return Promise.resolve();
  return findAndGo((from) => ({ kind: "breakpoint", direction, breakpoints, from }));
}

/** Click on a line of the editor: next or previous execution of that line (F21). */
export function jumpToLine(line: number, direction: "next" | "prev"): Promise<void> {
  const file_id = fileIdOf(get().run, activeTab(get())?.path ?? null);
  if (file_id === undefined) return Promise.resolve();
  return findAndGo((from) => ({ kind: "line", direction, file_id, line, from }));
}

// ---------------------------------------------------------------------------
// Playback (F19)
// ---------------------------------------------------------------------------

let playTimer: number | undefined;

export function stopPlay(): void {
  clearTimeout(playTimer);
  set({ playing: false });
}

export function togglePlay(): void {
  if (get().playing) return stopPlay();
  const { run: current, cur } = get();
  if (!current || current.steps === 0) return;
  set({ playing: true });
  const tick = async (): Promise<void> => {
    const { run: r, cur: c, speed, playing } = get();
    if (!playing || !r) return;
    if (c !== null && c >= r.steps - 1) {
      if (r.status === "done") return stopPlay();
    } else {
      await goTo((c ?? -1) + 1);
    }
    playTimer = window.setTimeout(() => void tick(), 1000 / (BASE_RATE * speed));
  };
  if (cur !== null && cur >= current.steps - 1 && current.status === "done") {
    void goTo(0).then(() => tick());
  } else {
    void tick();
  }
}

export const setSpeed = (speed: number): void => set({ speed });
