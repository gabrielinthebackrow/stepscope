// Actions that talk to the backend or to the file system. State lives in store.ts.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import i18n from "@/i18n";
import { activeTab, isLive, plain, runnableTab, sameText, tabFileId, useApp, type AppState, type Notice, type RunInfo, type Tab } from "@/store";
import { readSourceFile, writeTextFileAtomic } from "@/fs";
import { baseName, dirName } from "@/lib/path";
import { sha256Hex } from "@/lib/sha256";
import { translateError } from "@/errors";
import { DEFAULTS, LIMIT_MAX, isInt, splitArgs } from "@/settings/settings";
import { flushSession, readSession, saveSession, startSession } from "@/session";
import { withInputRequest, withProgress } from "@/runIo";
import { command, inTauri, isMock, startRun } from "@/trace/client";
import type { Snapshot } from "@/trace/reconstruct";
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
const BASE_RATE = 5;

export function report(e: unknown): void {
  set({ error: translateError(e) });
}

/** Reports the failure of a query of a run, unless that run is gone (discarded or replaced): Rust rejects its id. */
export function reportFor(runId: RunId, e: unknown): void {
  if (get().run?.id === runId) report(e);
}

let tabCounter = 0;
const newId = (): string => `tab-${++tabCounter}`;
const fileTab = (path: string, text: string): Tab => ({ id: newId(), path, name: baseName(path), text, dirty: false, rev: 0, disk: text });
const untitledTab = (text: string): Tab => ({ id: newId(), path: null, name: "untitled.py", text, dirty: false, rev: 0, disk: null });
// NOTE: a plain prefix test: a case-insensitive file system with a differently cased root runs as a single file.
const isInside = (root: string, path: string): boolean => {
  const r = root.replace(/[\\/]+$/, "");
  return path.startsWith(r) && /[\\/]/.test(path.charAt(r.length)) && path.length > r.length + 1;
};

// ---------------------------------------------------------------------------
// Tabs and files (F2, F4)
// ---------------------------------------------------------------------------

let starting: Promise<void> | null = null;

/** The tabs at start: the saved ones of the last session under Tauri (F45), else the sample. Starts the session record when it is done. */
export function initTabs(): Promise<void> {
  // Tabs that exist already (a test, or a restore that finished) need no restore, and Run is not held for it.
  if (get().tabs.length > 0) return Promise.resolve();
  // StrictMode runs the effect twice: both calls share one restore.
  return (starting ??= restoreTabs().finally(() => {
    starting = null;
  }));
}

/** The recent files from localStorage: a corrupt value, or an entry that is not a string, reads as nothing (D3). */
function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

async function restoreTabs(): Promise<void> {
  set({ recent: readRecent() });
  const session = inTauri ? await readSession().catch(() => null) : null;
  // The same read as an open, but the recent files stay as they are. The files are read together; the tabs are made in the saved order.
  const paths = [...new Set(session?.tabs)];
  const texts = await Promise.all(paths.map((path) => readSourceFile(path).catch(() => null)));
  const tabs = paths.flatMap((path, i) => (texts[i] === null ? [] : [fileTab(path, texts[i] as string)]));
  let skipped = paths.length - tabs.length;
  // The folder is only listed here (no dialog): a folder that cannot be read is no project, and the pinned entry stays only if it is still in it
  // and can be read in this launch (Rust lists files outside the scope of the app too; Run would fail on them, SV8).
  let project: AppState["project"] | undefined;
  if (session?.project) {
    const { root, entry } = session.project;
    try {
      const { files } = await command("list_project_files", { root });
      let pin = entry !== null && files.some((f) => projectPath(root, f) === entry) ? entry : null;
      if (pin !== null && !tabs.some((t) => t.path === pin)) {
        // No tab read it: a saved tab that failed is counted already, else the file is checked without opening a tab.
        const unreadable = session.tabs.includes(pin) || (await readSourceFile(pin).then(() => false, () => true));
        if (unreadable) {
          if (!session.tabs.includes(pin)) skipped++;
          pin = null;
        }
      }
      project = { root, entry: pin };
    } catch {
      skipped++;
    }
  }
  // Tabs, active tab and project are published together, once: Run is refused until then (see `run`).
  // A tab the user made meanwhile (new, opened, typed into) is kept after the restored ones, and stays the active one.
  const publish = (restored: Tab[]): void =>
    set((s) => {
      const kept = restored.filter((t) => !s.tabs.some((u) => u.path === t.path));
      const active = s.tabs.length > 0 ? s.activeId : (kept.find((t) => t.path === session?.active) ?? kept[0])?.id;
      return { tabs: [...kept, ...s.tabs], activeId: active ?? s.activeId, ...(project && { project }) };
    });
  if (tabs.length > 0) publish(tabs);
  else {
    let tab = untitledTab(SAMPLE);
    if (import.meta.env.DEV && isMock) {
      const { loadDevFixture } = await import("@/trace/mock");
      const file = (await loadDevFixture()).files[0];
      if (file) tab = { ...tab, path: file.path, name: baseName(file.path), text: file.source, disk: file.source };
    }
    publish(get().tabs.length === 0 ? [tab] : []);
  }
  if (skipped > 0) report(i18n.t("errors.sessionSkipped", { count: skipped }));
  // The record starts only now: the empty state before the restore never replaces it.
  startSession();
}

export function newTab(): void {
  const tab = untitledTab("");
  set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
}

export function activateTab(id: string): void {
  set({ activeId: id });
}

export function closeTab(id: string): void {
  // The last tab of its own (not a view of the trace) stays.
  if (get().tabs.every((t) => t.id === id || t.trace)) return;
  removeTab(id);
}

function removeTab(id: string): void {
  // The trace belongs to the tab that was run: closing the tab kills the run and deletes the trace (TDD 5.3), and its trace tabs with it.
  dropLaunchOf(id);
  const { tabs, activeId } = get();
  const rest = tabs.filter((t) => t.id !== id);
  const index = tabs.findIndex((t) => t.id === id);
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

/** A trace tab is read-only: what the editor reports for it (Monaco drops a BOM) is not an edit. */
export function editTab(id: string, text: string): void {
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === id && !t.trace && t.text !== text ? { ...t, text, dirty: true, rev: t.rev + 1 } : t)) }));
  closeTraceTwin(id);
}

/** A tab of a file with the text that was traced is the tab of that file: its trace tab closes and the breakpoints move to it (same lines). */
function closeTraceTwin(id: string): void {
  const { tabs, run } = get();
  const tab = tabs.find((t) => t.id === id);
  const fileId = tab?.trace ? undefined : tabFileId(run, tab);
  const twin = tabs.find((t) => t.trace && t.trace.file_id === fileId);
  if (!tab || !twin) return;
  set((s) => {
    const { [twin.id]: moved = [], ...breakpoints } = s.breakpoints;
    const lines = [...new Set([...(breakpoints[id] ?? []), ...moved])].sort((a, b) => a - b);
    return {
      tabs: s.tabs.filter((t) => t.id !== twin.id),
      activeId: s.activeId === twin.id ? id : s.activeId,
      breakpoints: lines.length > 0 ? { ...breakpoints, [id]: lines } : breakpoints,
    };
  });
}

/** The tabs without the trace tabs, and the active one moved to the entry tab if it was a trace tab: for the moment the trace goes. */
function withoutTraceTabs(s: AppState): Partial<AppState> {
  // Their breakpoints belong to the trace too, also those of a trace tab that was closed meanwhile (the ids are reused by the next run).
  const ids = Object.keys(s.breakpoints).filter((id) => id.startsWith("trace-"));
  if (ids.length === 0 && !s.tabs.some((t) => t.trace)) return {};
  const tabs = s.tabs.filter((t) => !t.trace);
  const activeId = tabs.some((t) => t.id === s.activeId) ? s.activeId : (tabs.find((t) => t.id === s.run?.entryTab) ?? tabs[0])?.id ?? "";
  return { tabs, activeId, breakpoints: Object.fromEntries(Object.entries(s.breakpoints).filter(([id]) => !ids.includes(id))) };
}

function requireTauri(): void {
  if (!inTauri) throw new Error(i18n.t("errors.needsTauri"));
}

function remember(path: string): void {
  const recent = [path, ...get().recent.filter((p) => p !== path)].slice(0, RECENT_MAX);
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  set({ recent });
}

async function load(path: string, live: () => boolean = () => true, track = true): Promise<void> {
  const known = get().tabs.find((t) => t.path === path);
  if (known) return activateTab(known.id);
  const text = await readSourceFile(path);
  if (!live()) return; // a cancelled launch opens no tab
  // Another open of the same path may have finished while the read was pending: one tab per file, the text read is dropped.
  const raced = get().tabs.find((t) => t.path === path);
  if (raced) return activateTab(raced.id);
  const tab = fileTab(path, text);
  set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
  closeTraceTwin(tab.id);
  if (track) remember(path);
}

export async function openPath(path: string): Promise<void> {
  try {
    requireTauri();
    await load(path);
  } catch (e) {
    report(e);
  }
}

const PY_FILTER = [{ name: "Python", extensions: ["py"] }];

export async function openFile(): Promise<void> {
  try {
    requireTauri();
    const path = await open({ multiple: false, filters: PY_FILTER });
    if (path) await load(path);
  } catch (e) {
    report(e);
  }
}

/** Opens a folder as the project: the files in it run as a project, not as a single file (F3). */
export async function openFolder(): Promise<void> {
  try {
    requireTauri();
    // recursive: the dialog also grants read access to the whole tree, outside $HOME too.
    const dir = await open({ directory: true, multiple: false, recursive: true });
    if (typeof dir !== "string") return;
    // The sidebar loads the list when the root changes: the same folder again is listed here, as files may have appeared outside the app.
    const same = get().project?.root === dir;
    set({ project: { root: dir, entry: null }, projectFiles: null });
    // The untouched sample is no program of the project (Q12): it goes, even if it is the last tab. A tab that was edited or saved stays.
    const sample = get().tabs.find((t) => t.path === null && !t.trace && !t.dirty && t.text === SAMPLE);
    if (sample) removeTab(sample.id);
    if (same) await loadProjectFiles(dir);
  } catch (e) {
    report(e);
  }
}

/** Absolute path of a file listed by the project: the relative path (with `/`) under `root`, in the separator of the root. */
export function projectPath(root: string, rel: string): string {
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep);
}

/** Reads the files of the open project for the sidebar (F3). The answer for a folder that is no longer the project is dropped. */
export async function loadProjectFiles(root: string): Promise<void> {
  try {
    const { files, truncated } = await command("list_project_files", { root });
    if (get().project?.root === root) set({ projectFiles: { root, files, truncated } });
  } catch (e) {
    if (get().project?.root === root) report(e);
  }
}

/** Pins the file as the entry of the project (Q12). It gets a tab first, as Run takes the pinned file from the tabs. */
export async function setEntry(rel: string): Promise<void> {
  const root = get().project?.root;
  if (root === undefined) return;
  const path = projectPath(root, rel);
  await openPath(path);
  if (!get().tabs.some((t) => t.path === path)) return; // not readable: openPath reported it
  set((s) => (s.project?.root === root ? { project: { ...s.project, entry: path } } : {}));
}

/** Unpins the entry of the project: Run runs the active tab again. */
export function clearEntry(): void {
  set((s) => (s.project ? { project: { ...s.project, entry: null } } : {}));
}

/** A recent file. Outside $HOME the access granted by the picker ends with the session: ask again, at its location. */
export async function openRecent(path: string): Promise<void> {
  try {
    requireTauri();
    await load(path);
  } catch (e) {
    try {
      const picked = await open({ multiple: false, defaultPath: path, filters: PY_FILTER });
      if (picked) await load(picked);
      else report(e);
    } catch (e2) {
      report(e2);
    }
  }
}

/** The read failed because the file is missing (ENOENT, or ERROR_PATH_NOT_FOUND on Windows). */
const isMissing = (e: unknown): boolean => /\(os error [23]\)/.test(String(e));

/** The text of the file on disk, or null if it is missing. Any other failure throws. */
async function readDisk(path: string): Promise<string | null> {
  try {
    return await readSourceFile(path);
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

/** The file is missing on disk. Any other read failure is not "gone": the save or the comparison that follows reports it. */
function isGone(path: string): Promise<boolean> {
  return readDisk(path).then((text) => text === null, () => false);
}

/** The file cannot be compared with the buffer (changed, or unreadable): nothing is written until the user decides. */
function holdForConflict(id: string): null {
  // Only a tab that is still open can show the dialog: a late reply for a closed tab would leave a dead id that locks the UI.
  if (get().tabs.some((t) => t.id === id)) set({ conflict: id, closing: null, quitting: false });
  return null;
}

/** Saves of a tab run one after the other, so an older write never lands after a newer one. */
const saving = new Map<string, Promise<string | null>>();

/**
 * Saves a tab, asking for a path when it has none. Returns the path, or null if cancelled or failed.
 * A file that changed on disk since the app read it is not overwritten unless `overwrite`: the conflict dialog opens.
 */
export function saveTab(id: string, forceDialog = false, overwrite = false, live: () => boolean = () => true): Promise<string | null> {
  const next = (saving.get(id) ?? Promise.resolve(null)).then(() => write(id, forceDialog, overwrite, live));
  saving.set(id, next);
  return next;
}

async function write(id: string, forceDialog: boolean, overwrite: boolean, live: () => boolean): Promise<string | null> {
  try {
    requireTauri();
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab || tab.trace) return null; // a view of the trace is never written
    const { rev, text } = tab;
    let path = forceDialog ? null : tab.path;
    path ??= await save({ defaultPath: tab.name, filters: PY_FILTER });
    if (!path) return null;
    // After every wait: the tab may have been closed (Don't save) or saved elsewhere meanwhile, and then this save is not wanted.
    const stale = (): boolean => {
      const now = get().tabs.find((t) => t.id === id);
      return !now || (path === tab.path && now.path !== tab.path);
    };
    if (stale()) return null;
    if (!overwrite && path === tab.path) {
      let onDisk: string | null;
      try {
        onDisk = await readDisk(path);
      } catch (e) {
        if (!live() || stale()) return null; // a launch that was cancelled or superseded reports nothing
        report(e);
        return holdForConflict(id);
      }
      if (stale()) return null;
      if (onDisk !== null && onDisk !== tab.disk) return live() ? holdForConflict(id) : null;
    }
    //NOTE: the file can still change between this check and the write; the window is a few milliseconds.
    await writeTextFileAtomic(path, text);
    // A Save As to another path: the trace belongs to the text of the old path, and the file that Monaco shows is now another one.
    // (A first save, of a tab with no path yet, belongs to the launch that asked for it: that one goes on.)
    if (tab.path !== null && path !== tab.path) dropLaunchOf(id);
    // Clean only if no edit came after the text that was written.
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, path, name: baseName(path), disk: text, dirty: t.rev !== rev, vanished: false } : t)) }));
    // A tab saved with the traced text of a file is now the tab of that file (an untitled tab, or Save As).
    closeTraceTwin(id);
    remember(path);
    return path;
  } catch (e) {
    report(e);
    return null;
  }
}

/** Names the Reload that may still act: Cancel and every new Reload or save choice start a new one. */
let reloadGen = 0;
/** Names the close attempt (Save, Save all) that may still close a tab or the window: Cancel and every new attempt start a new one. */
let closeGen = 0;

/** Conflict dialog, Cancel: a Reload still reading is dropped. */
export function cancelConflict(): void {
  reloadGen++;
  set({ conflict: null });
}

/** Close dialogs, Cancel: a write that is pending may finish, but it no longer closes the tab or the window. */
export function cancelClose(): void {
  closeGen++;
  set({ closing: null, quitting: false });
}

/** Conflict dialog, "Reload from disk": the buffer takes the text of the file, if the tab is still as it was when asked. */
export async function reloadTab(id: string): Promise<void> {
  const before = get().tabs.find((t) => t.id === id);
  if (!before?.path) return;
  const { path, rev } = before;
  const gen = ++reloadGen;
  try {
    const text = await readSourceFile(path);
    const now = get().tabs.find((t) => t.id === id);
    // Cancelled, edited or saved elsewhere meanwhile: the text read no longer belongs here.
    if (gen !== reloadGen || !now || now.path !== path || now.rev !== rev) return;
    // The trace, or the launch still starting it, belongs to the text that was run: the new text does not match it (F6).
    dropLaunchOf(id);
    set((s) => ({ conflict: null, tabs: s.tabs.map((t) => (t.id === id ? { ...t, text, disk: text, dirty: false, rev: t.rev + 1 } : t)) }));
    closeTraceTwin(id);
  } catch (e) {
    if (gen === reloadGen) report(e);
  }
}

/** The dialog's Save: writes the tab, then closes it unless Cancel came or an edit followed the write. */
export async function saveAndClose(id: string): Promise<void> {
  const gen = ++closeGen;
  if ((await saveTab(id)) !== null && gen === closeGen && get().tabs.find((t) => t.id === id)?.dirty === false) closeTab(id);
}

/** Saves every unsaved tab, then closes the window. Any failure or cancel keeps the window open. */
export async function saveAllAndQuit(): Promise<void> {
  const gen = ++closeGen;
  for (const t of get().tabs.filter((x) => x.dirty)) {
    if ((await saveTab(t.id)) === null || gen !== closeGen) return;
  }
  if (gen === closeGen && !get().tabs.some((t) => t.dirty)) await quit();
}

/** The window is closing: its session is the one the next start restores (the last window closed wins), so it is written now, not left to the 300 ms record. */
export async function recordSession(): Promise<void> {
  // The restore publishes the tabs at its end: until then the state is empty, and saving it would delete the stored session.
  if (starting !== null) return;
  await saveSession().catch((e: unknown) => console.error("session not saved", e));
}

export async function quit(): Promise<void> {
  await flushSession();
  try {
    await recordSession();
    await getCurrentWindow().destroy();
  } catch (e) {
    report(e);
  }
}

/** The window asks to close: true if it may, false after opening the dialog for the unsaved tabs. The session record is written first (SF1). */
export async function requestQuit(): Promise<boolean> {
  await flushSession();
  if (!get().tabs.some((t) => t.dirty)) return true;
  set({ quitting: true });
  return false;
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

/** Monaco keeps the breakpoint glyphs on their lines through edits: the editor reports where they are now. */
export function moveBreakpoints(tabId: string, lines: number[]): void {
  const next = [...new Set(lines)].sort((a, b) => a - b);
  set((s) => {
    const prev = s.breakpoints[tabId] ?? [];
    return prev.length === next.length && prev.every((l, i) => l === next[i]) ? s : { breakpoints: { ...s.breakpoints, [tabId]: next } };
  });
}

/** Breakpoints of every tab that the current trace knows, as `file_id:line`. */
export function breakpointLines(): SourceLine[] {
  const { tabs, breakpoints, run } = get();
  return tabs.flatMap((t) => {
    const file_id = tabFileId(run, t);
    return file_id === undefined ? [] : (breakpoints[t.id] ?? []).map((line) => ({ file_id, line }));
  });
}

// ---------------------------------------------------------------------------
// Running (F7, F8)
// ---------------------------------------------------------------------------

let states: StateStore | null = null;
let epoch = 0;
/** Names the Run that may still launch: every Run, Stop and discard starts a new one, so an older Run never starts after it. */
let launching = 0;
let navToken = 0;
/** Per run: a refresh in flight, and whether another one was asked meanwhile. */
const meta = { id: null as RunId | null, busy: false, dirty: false };

function patchRun(id: RunId, patch: Partial<RunInfo>): void {
  set((s) => (s.run?.id === id ? { run: { ...s.run, ...patch } } : s));
}

/** Reloads the files (they change while the run goes on, docs/ipc.md). The exception history is not read here: it grows with the run (`get_exceptions_at`). */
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
      const files = await command("get_files", { runId: id });
      if (meta.id !== id) return;
      const { run, snap } = get();
      // The list only grows (docs/ipc.md): an unchanged length means nothing new, and the run is not replaced for nothing.
      if (run?.id !== id || files.length === run.files.length) continue;
      const fileId = snap && !run.files.some((f) => f.id === snap.meta.file_id) ? snap.meta.file_id : null;
      patchRun(id, { files });
      // The step shown is in a file that was not listed when it was shown: its tab opens now (the rule of `show`). A tab the user chose later is left alone.
      if (fileId !== null) activateTabShowing(fileId);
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
      // A request that is still unanswered keeps the status at "input"; a pause stays (runIo).
      set((s) => (s.run?.id === id ? { run: withProgress(s.run, e.steps) } : s));
      if (get().cur === null && e.steps > 0) showFirst();
      void refreshMeta(id);
      break;
    case "input_request":
      set((s) => (s.run?.id === id ? { run: withInputRequest(s.run, e.prompt) } : s));
      set({ bottomTab: "console" });
      break;
    case "limit_reached":
      if (states) states.steps = e.steps;
      patchRun(id, { status: "paused", steps: e.steps });
      break;
    case "done":
      if (states) states.steps = e.steps;
      patchRun(id, { status: "done", done: e, steps: e.steps, inputs: [] });
      if (e.status === "source_changed") {
        // The file was saved by someone else after the check: nothing ran. The user decides, as for any file conflict.
        const entryTab = get().run?.id === id ? get().run?.entryTab : undefined;
        if (entryTab && get().tabs.some((t) => t.id === entryTab)) holdForConflict(entryTab);
      }
      if (get().cur === null && e.steps > 0) showFirst();
      void refreshMeta(id);
      break;
    case "raw_output":
      set((s) => (s.run?.id === id ? { run: { ...s.run, raw: s.run.raw + e.text } } : s));
      break;
    case "error":
      report(e.message);
      break;
  }
}

/** The file a run needs on disk: saved, and not older or newer than the buffer. Null if the user must decide first. */
async function prepareEntry(tab: Tab, live: () => boolean): Promise<string | null> {
  if (tab.dirty || tab.path === null) return saveTab(tab.id, false, false, live);
  // A clean tab is not rewritten: the file may have changed since it was read.
  let onDisk: string | null;
  try {
    onDisk = await readDisk(tab.path);
  } catch (e) {
    // Only a missing file is recreated; a file that cannot be read must not be overwritten without the user's say.
    if (!live()) return null;
    report(e);
    return holdForConflict(tab.id);
  }
  if (onDisk === tab.disk) return tab.path;
  if (onDisk === null) return saveTab(tab.id, false, true, live); // the file is gone: recreate it
  return live() ? holdForConflict(tab.id) : null;
}

/**
 * In project mode the tracer reads the other modules from disk: every other open tab of the project is saved if dirty, or
 * compared with its file if clean, like the entry. False if the user must decide on one first (the conflict dialog is open).
 */
async function prepareProject(entryId: string, entry: string, live: () => boolean): Promise<boolean> {
  const root = get().project?.root;
  if (root === undefined || !isInside(root, entry)) return true;
  const ids = get().tabs.filter((t) => t.id !== entryId && !t.trace && t.path !== null && isInside(root, t.path)).map((t) => t.id);
  for (const id of ids) {
    // The tab as it is now: an earlier file took time, and the tab may have been closed meanwhile.
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) continue;
    // A file that is gone (renamed or deleted outside the app) is not recreated for a module: its buffer stays as it is.
    if (tab.path !== null && (await isGone(tab.path))) continue;
    if (!live()) return false;
    if ((await prepareEntry(tab, live)) === null || !live()) return false;
  }
  return true;
}

export async function run(): Promise<void> {
  // The restore of the last session has not published its tabs and project yet: Run would take the wrong file or mode (SV4).
  if (starting !== null) return;
  // The entry is the file pinned in the project, else the active tab (Q12). A pinned file whose tab was closed is opened again;
  // if it cannot be read the run stops with the error, it does not run another file.
  const pin = get().project?.entry;
  const reopen = pin && !get().tabs.some((t) => t.path === pin) ? pin : null;
  const entryTab = (): Tab | undefined => {
    const { tabs, project: pinned } = get();
    // A pinned tab has a path, so it is never a trace tab; for the active tab, runnableTab maps a trace tab to the tab its trace came from.
    return (pinned?.entry ? tabs.find((t) => t.path === pinned.entry) : undefined) ?? runnableTab(get());
  };
  let found = reopen ? undefined : entryTab();
  if (!reopen && !found) return;
  // The launch owns the tab from here: Stop and Esc work during the file preparation, and a newer Run replaces it.
  // A launch that is still pending is superseded: Rust must not spawn it either.
  if (get().starting !== null) void command("cancel_start", {}).catch(() => undefined);
  const ticket = ++launching;
  const live = (): boolean => ticket === launching;
  set({ starting: found?.id ?? reopen }); // until the pinned file has its tab, its path stands for the entry tab
  if (reopen) {
    try {
      await load(reopen, live);
    } catch (e) {
      if (live()) {
        set({ starting: null });
        // A pinned file that is gone would fail every Run: it is unpinned, and the next Run takes the active tab (Q12).
        if (isMissing(e)) set((st) => (st.project?.entry === reopen ? { project: { ...st.project, entry: null } } : st));
        report(isMissing(e) ? i18n.t("errors.entryGone", { path: reopen }) : e);
      }
      return;
    }
    if (!live()) return;
    found = entryTab();
    if (found) set({ starting: found.id });
  }
  if (!found) return void set({ starting: null });
  const tab = found;
  let launched = false;
  let previous: RunId | undefined;
  // Closes the previous run once, whichever way the launch ends.
  const closePrevious = (): void => {
    if (previous !== undefined) void command("close_run", { runId: previous }).catch(() => undefined);
    previous = undefined;
  };
  try {
    let entry = tab.path ?? "";
    let source = tab.text;
    let entrySha256: string | undefined;
    if (!isMock) {
      // A pinned file that was renamed or deleted outside the app is not recreated by the save below: Run stops, the buffer stays (Q16).
      // The buffer is marked: while its path is missing every Run stops here, also when it is the active tab and no longer pinned.
      const pinned = get().project?.entry;
      if (tab.path !== null && (tab.vanished || tab.path === pinned) && (await isGone(tab.path))) {
        if (live()) {
          const path = tab.path;
          // Unpinning means the next Run takes the active tab: the advice to run again holds only if that is another file tab.
          const next = activeTab(get());
          const runsNext = pinned === path && next !== undefined && !next.trace && next.id !== tab.id;
          set((st) => ({
            ...(st.project?.entry === path ? { project: { ...st.project, entry: null } } : {}),
            tabs: st.tabs.map((t) => (t.id === tab.id ? { ...t, vanished: true } : t)),
          }));
          report(i18n.t(runsNext ? "errors.entryRenamed" : "errors.entryMissing", { path }));
        }
        return;
      }
      if (!live()) return;
      if (tab.vanished) set((st) => ({ tabs: st.tabs.map((t) => (t.id === tab.id ? { ...t, vanished: false } : t)) })); // the file is back
      const saved = await prepareEntry(tab, live);
      if (!saved || !live()) return;
      if (!(await prepareProject(tab.id, saved, live))) return;
      // NOTE: an edit typed while the save was pending leaves the tab dirty: nothing runs, the user presses Run again.
      const now = get().tabs.find((t) => t.id === tab.id);
      if (!now || now.dirty) return;
      entry = saved;
      source = now.text;
      // Python checks the file against this when it opens it: a save by someone else since the check above is refused.
      entrySha256 = await sha256Hex(source);
      if (!live()) return; // cancelled during the hash: the trace on screen stays, and nothing is closed
    }
    // The UI drops the previous run now, but Rust retires it only when start_run accepts the new one.
    previous = get().run?.id;
    const launch = clearTrace({ error: null, starting: tab.id });
    // NOTE: interpreter discovery (F14) arrives with TDD step 5: until then only the app environment, or the one the store holds.
    const interpreter = get().interpreter ?? (await command("get_app_interpreter", {}));
    if (launch !== epoch || !live()) return closePrevious();
    // A file inside the open project runs in project mode, rooted at the project; any other file runs alone.
    const project = get().project;
    const inProject = project !== null && isInside(project.root, entry);
    const cfg: RunConfig = {
      interpreter,
      entry,
      root: inProject ? project.root : dirName(entry),
      single_file: !inProject,
      args: splitArgs(get().args[entry] ?? ""),
      // NOTE: the settings dialog keeps the limit valid; this is the defence behind it.
      limit: isInt(get().limit, 0, LIMIT_MAX) ? get().limit : DEFAULTS.limit,
      preview: get().preview,
      primitives: get().primitives,
      show_stdlib: get().showStdlib,
      exclude: [],
      entry_sha256: entrySha256,
    };
    // Events can arrive before start_run resolves: hold them until the run id is known.
    let id: RunId | null = null;
    const early: RunEvent[] = [];
    const runId = await startRun(cfg, (e) => {
      if (launch !== epoch) return;
      if (id !== null) onEvent(id, e);
      else if (live()) early.push(e); // a superseded launch is closed when its reply comes
    }).catch((e: unknown) => {
      closePrevious();
      throw e;
    });
    if (launch !== epoch || !live()) {
      // Cancelled while starting (Stop, tab closed, discard, newer Run): close the run it created. A newer run
      // already replaced it in Rust, which then rejects the id: nothing to do.
      void command("close_run", { runId }).catch(() => undefined);
      return;
    }
    id = runId;
    const store = new StateStore(async (from, to) => command("get_steps", { runId, from, to }));
    states = store;
    launched = true;
    set({ starting: null, run: { id, entryTab: tab.id, source, status: "running", steps: 0, done: null, raw: "", files: [], inputs: [] } });
    for (const e of early) onEvent(id, e);
  } catch (e) {
    closePrevious();
    if (live()) report(e);
  } finally {
    if (!launched && live()) set({ starting: null });
  }
}

/** Cancels the launch that is pending: its file preparation, or its start_run, whose answer is closed when it comes. */
async function cancelLaunch(): Promise<void> {
  launching++;
  // The trace on screen belongs to an earlier launch whose events must go on: epoch moves only once the launch has cleared it.
  if (get().run === null) epoch++;
  set({ starting: null });
  // Rust refuses a start that is still preparing its environment.
  await command("cancel_start", {}).catch(() => undefined);
}

/** The entry tab goes away or changes under the run: its trace is dropped, or the launch that was about to produce one. */
function dropLaunchOf(id: string): void {
  if (get().run?.entryTab === id) void discardTrace();
  else if (get().starting === id) void cancelLaunch();
}

export async function stop(): Promise<void> {
  const { run: current, starting } = get();
  // Still starting: there is no run id yet, so cancel the launch itself. A trace that is still shown stays.
  if (starting !== null) return cancelLaunch();
  if (!current || !isLive(current)) return;
  stopPlay();
  // The process is going away: its requests will not be answered.
  patchRun(current.id, { inputs: [], status: current.status === "input" ? "running" : current.status });
  try {
    await command("stop_run", { runId: current.id });
  } catch (e) {
    report(e);
  }
}

/** The trace on screen goes (a new launch, or a discard): playback stops, late replies are dropped, the run state is reset, plus `patch`. Returns the new epoch. */
function clearTrace(patch: Partial<AppState>): number {
  stopPlay();
  const launch = ++epoch;
  states = null;
  navToken++;
  set({ ...withoutTraceTabs(get()), run: null, cur: null, snap: null, prev: null, timeline: null, layout: new Map(), selected: null, editWarning: false, notice: null, ...patch });
  return launch;
}

/** Drops the trace so the editor becomes writable (F6). */
export async function discardTrace(): Promise<void> {
  const { run: current, starting } = get();
  if (starting !== null) void cancelLaunch();
  clearTrace({ starting: null });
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

/** Who asked for a seek: the user (any navigation) or playback's own tick. */
type SeekOwner = "play" | "user";

/** The newest seek that needs the backend, waiting for the one in flight: older ones are never loaded. */
let pendingSeek: { target: number; dir: 1 | -1; token: number; owner: SeekOwner } | null = null;
/** The seek being loaded now. */
let loading: { target: number; token: number; owner: SeekOwner } | null = null;
let draining = false;
let drained: Promise<void> = Promise.resolve();

function show(target: number, snap: Snapshot, prev: Snapshot | null): void {
  set((s) => ({ cur: target, snap, prev, seq: s.seq + 1 }));
  activateTabShowing(snap.meta.file_id);
}

function activateTabShowing(fileId: number): void {
  const id = tabShowing(fileId);
  if (id && id !== get().activeId) set({ activeId: id });
}

/**
 * The tab that shows the source of a trace file: the tab of its path if it holds the text that was traced, else a trace tab
 * built from `TraceFile.source`, opened once. A file that the run has not listed yet has none.
 */
function tabShowing(fileId: number): string | undefined {
  const { run, tabs } = get();
  const file = run?.files.find((f) => f.id === fileId);
  if (!file) return undefined;
  const own = tabs.find((t) => !t.trace && t.path === file.path && sameText(t.text, file.source));
  if (own) return own.id;
  const view = tabs.find((t) => t.trace?.file_id === fileId);
  if (view) return view.id;
  const tab: Tab = {
    // One id per file of the trace: the breakpoints of a closed trace tab are there again when a step enters the file once more.
    id: `trace-${fileId}`,
    path: null,
    name: baseName(file.path), // the label (`top.traceTab`) is built when the tab is drawn, so it follows the language
    text: plain(file.source),
    dirty: false,
    rev: 0,
    disk: null,
    trace: { file_id: fileId },
  };
  set((s) => ({ tabs: [...s.tabs, tab] }));
  return tab.id;
}

/** Loads the pending seeks one at a time, skipping every one that a newer intent replaced. */
async function drain(): Promise<void> {
  try {
    for (let w = pendingSeek; w; w = pendingSeek) {
      pendingSeek = null;
      const store = states;
      if (w.token !== navToken || !store) continue;
      loading = w;
      try {
        const pair = await store.pair(w.target, w.dir, () => w.token === navToken);
        if (pair && w.token === navToken) show(w.target, pair[0], pair[1]);
      } catch (e) {
        if (w.token === navToken) report(e);
      } finally {
        loading = null;
      }
    }
  } finally {
    draining = false;
  }
}

/**
 * Shows step 0 of a run that has none shown yet, on `progress` and `done`. It is only a fallback: a seek that is still
 * the newest intent (step 0's own or the user's, loading or waiting) is left to finish. `progress` can come faster than
 * a round trip, and asking again would discard every load.
 */
function showFirst(): void {
  if ([loading, pendingSeek].some((s) => s?.token === navToken)) return;
  void goTo(0);
}

/** Shows step `n`. A cached step is shown at once; a miss waits its turn and only the newest intent is loaded. */
export function goTo(n: number, owner: SeekOwner = "user"): Promise<void> {
  const { run: current, cur } = get();
  if (!current || !states || current.steps === 0) return Promise.resolve();
  const target = Math.min(Math.max(Math.trunc(n), 0), current.steps - 1);
  const dir = target >= (cur ?? 0) ? 1 : -1;
  const token = ++navToken;
  clearNotice();
  const hit = states.peek(target, dir);
  if (hit) {
    pendingSeek = null;
    show(target, hit[0], hit[1]);
    return Promise.resolve();
  }
  pendingSeek = { target, dir, token, owner };
  if (!draining) {
    draining = true;
    drained = drain();
  }
  return drained;
}

export const stepBy = (delta: number): Promise<void> => goTo((get().cur ?? 0) + delta);
export const first = (): Promise<void> => goTo(0);
export const last = (): Promise<void> => goTo((get().run?.steps ?? 1) - 1);

/** Searches (step over, line jumps...) that have not answered yet. */
let finds = 0;

function clearNotice(): void {
  if (get().notice !== null) set({ notice: null });
}

/** The text for a search that found nothing: while the run is live, a target past the cursor may only be not traced yet. */
function nothingFound(empty: Notice, ahead: boolean): Notice {
  return ahead && isLive(get().run) ? "timeline.notice.notYet" : empty;
}

/**
 * A search for a step to go to. Like a seek it takes the navigation token first, so a newer intent wins over its late answer.
 * `empty` is the i18n key of the text shown when nothing is found (Q16); without it the jump stays silent.
 * `ahead`: the target lies past the cursor, so while the run is live "nothing found" only means "not traced yet".
 */
async function findAndGo(query: (from: number) => FindQuery, empty?: Notice, ahead = false): Promise<void> {
  const { run: current, cur } = get();
  if (!current || cur === null) return;
  const token = ++navToken;
  clearNotice();
  finds++;
  try {
    const found = await command("find_step", { runId: current.id, query: query(cur) });
    if (token !== navToken || get().run?.id !== current.id) return;
    if (found !== null) await goTo(found);
    else if (empty) set({ notice: nothingFound(empty, ahead) });
  } catch (e) {
    if (token === navToken) reportFor(current.id, e);
  } finally {
    finds--;
  }
}

export const stepOver = (): Promise<void> => findAndGo((from) => ({ kind: "step_over", from }));
// The module frame (depth 1) has no caller now or later: only a deeper frame may have one that is not traced yet.
export const stepOut = (): Promise<void> => findAndGo((from) => ({ kind: "step_out", from }), "timeline.notice.stepOut", (get().snap?.meta.depth ?? 0) > 1);

export function jumpBreakpoint(direction: "next" | "prev"): Promise<void> {
  if (!get().run || get().cur === null) return Promise.resolve(); // nothing to jump in, as for the other searches
  const breakpoints = breakpointLines();
  const empty = `timeline.notice.${direction}Breakpoint` as const;
  if (breakpoints.length === 0) {
    // "None set" only when there is no line at all: breakpoints in tabs outside the trace are set, they can only not be hit.
    // Only the open tabs count: the breakpoints of a closed tab are gone for the user.
    const { tabs, breakpoints: all } = get();
    const anySet = tabs.some((t) => (all[t.id]?.length ?? 0) > 0);
    set({ notice: anySet ? nothingFound(empty, direction === "next") : "timeline.notice.noBreakpoints" });
    return Promise.resolve();
  }
  return findAndGo((from) => ({ kind: "breakpoint", direction, breakpoints, from }), empty, direction === "next");
}

/** Click on a line of the editor: next or previous execution of that line (F21). */
export function jumpToLine(line: number, direction: "next" | "prev"): Promise<void> {
  const file_id = tabFileId(get().run, activeTab(get()));
  if (file_id === undefined) return Promise.resolve();
  return findAndGo((from) => ({ kind: "line", direction, file_id, line, from }), `timeline.notice.${direction}Line`, direction === "next");
}

// ---------------------------------------------------------------------------
// Playback (F19)
// ---------------------------------------------------------------------------

let playTimer: number | undefined;
/** Names the playback chain that may still act: every pause or restart starts a new one. */
let playGen = 0;

/** A navigation of the user (not playback's own seek) is waiting or loading: playback leaves the cursor to it. */
function userNavigating(): boolean {
  return finds > 0 || [pendingSeek, loading].some((s) => s?.owner === "user");
}

export function stopPlay(): void {
  playGen++;
  // A step that playback asked for and has not shown yet is dropped. A user seek is left alone.
  if (pendingSeek?.owner === "play") pendingSeek = null;
  if (loading?.owner === "play" && loading.token === navToken) navToken++;
  clearTimeout(playTimer);
  set({ playing: false });
}

export function togglePlay(): void {
  if (get().playing) return stopPlay();
  const { run: current, cur } = get();
  if (!current || current.steps === 0) return;
  set({ playing: true });
  const gen = ++playGen;
  const tick = async (): Promise<void> => {
    const { run: r, cur: c, speed } = get();
    if (gen !== playGen || !r) return;
    if (c !== null && c >= r.steps - 1) {
      if (r.status === "done") return stopPlay();
    } else if (!userNavigating()) {
      await goTo((c ?? -1) + 1, "play");
      if (gen !== playGen) return;
    }
    playTimer = window.setTimeout(() => void tick(), 1000 / (BASE_RATE * speed));
  };
  if (cur !== null && cur >= current.steps - 1 && current.status === "done") {
    void goTo(0, "play").then(() => tick());
  } else {
    void tick();
  }
}

export const setSpeed = (speed: number): void => set({ speed });
