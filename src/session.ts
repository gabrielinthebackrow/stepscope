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

/** Writes the current session; with nothing to restore the record is removed, so an old one does not come back. */
export async function saveSession(): Promise<void> {
  const session = sessionOf(useApp.getState());
  if (session) await file.set(KEY, session);
  else await file.remove(KEY);
  await file.save();
}

/** Records the session 300 ms after a change of the saved tabs, the active tab or the project (edits and runs change nothing here). Returns the stop function. */
export function startSession(): () => void {
  let last = JSON.stringify(sessionOf(useApp.getState()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = useApp.subscribe((s) => {
    const now = JSON.stringify(sessionOf(s));
    if (now === last) return;
    last = now;
    clearTimeout(timer);
    // NOTE: a change in the last 300 ms before the window closes is lost: the session is a convenience, not data.
    timer = setTimeout(() => void saveSession().catch((e: unknown) => console.error("session not saved", e)), DEBOUNCE_MS);
  });
  return () => {
    off();
    clearTimeout(timer);
  };
}
