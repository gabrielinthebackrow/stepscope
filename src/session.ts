// The session (F45, step 6 Q10): which files are open, which one is active, the open folder and its pinned entry.
// It is recorded when they change; SR2 reads it at start. Text, traces, breakpoints and panel sizes are not part of it.
import { storage } from "@/settings/settings";
import { useApp, type AppState } from "@/store";

export interface Session {
  version: 1;
  project: { root: string; entry: string | null } | null;
  /** Path of the active tab, null if it has none. */
  active: string | null;
  /** Paths of the saved tabs, in tab order. */
  tabs: string[];
}

const KEY = "session";
const DEBOUNCE_MS = 300;
const file = storage("session");

/** The session of a state, null when there is nothing to restore (no saved tab and no folder). Trace tabs and tabs without a path are left out. */
function sessionOf(s: AppState): Session | null {
  const saved = s.tabs.filter((t) => t.path !== null && !t.trace);
  if (saved.length === 0 && s.project === null) return null;
  const active = saved.find((t) => t.id === s.activeId)?.path ?? null;
  return {
    version: 1,
    project: s.project && { root: s.project.root, entry: s.project.entry },
    active,
    tabs: saved.map((t) => t.path as string),
  };
}

/** The recorded session, or null when there is none or it is not a version 1 record (a record of a newer app is left alone). */
export async function readSession(): Promise<Session | null> {
  const r = (await file.read())[KEY];
  if (typeof r !== "object" || r === null) return null;
  const { version, tabs, active, project } = r as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(tabs) || !tabs.every((p) => typeof p === "string")) return null;
  const p = typeof project === "object" && project !== null ? (project as Record<string, unknown>) : null;
  return {
    version: 1,
    project: typeof p?.root === "string" ? { root: p.root, entry: typeof p.entry === "string" ? p.entry : null } : null,
    active: typeof active === "string" ? active : null,
    tabs: tabs as string[],
  };
}

/** Writes the current session; with nothing to restore the record is removed, so an old one does not come back. */
export async function saveSession(): Promise<void> {
  const session = sessionOf(useApp.getState());
  await (session ? file.update({ [KEY]: session }) : file.update({}, [KEY]));
}

let stopCurrent: (() => void) | null = null;
let flushCurrent: (() => Promise<void>) | null = null;

/** Writes at once a change that still waits for its 300 ms, and waits for a write already running. Called before the window closes; a failed write is logged, never thrown. */
export async function flushSession(): Promise<void> {
  await flushCurrent?.();
}

/** Stops the record that `startSession` started, if any. */
export function stopSession(): void {
  stopCurrent?.();
}

/** Records the session 300 ms after a change of the saved tabs, the active tab or the project (edits and runs change nothing here). Replaces a record already running. Returns the stop function. */
export function startSession(): () => void {
  stopSession();
  let last = JSON.stringify(sessionOf(useApp.getState()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();
  const write = (): void => {
    timer = undefined;
    writing = saveSession().catch((e: unknown) => console.error("session not saved", e));
  };
  const off = useApp.subscribe((s) => {
    const now = JSON.stringify(sessionOf(s));
    if (now === last) return;
    last = now;
    clearTimeout(timer);
    // NOTE: closing the window writes the session at once (controller `recordSession`), so the last 300 ms are not lost there.
    timer = setTimeout(write, DEBOUNCE_MS);
  });
  const stop = (): void => {
    off();
    clearTimeout(timer);
    if (stopCurrent === stop) stopCurrent = null;
    if (flushCurrent === flush) flushCurrent = null;
  };
  const flush = async (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer);
      write();
    }
    await writing;
  };
  stopCurrent = stop;
  flushCurrent = flush;
  return stop;
}
