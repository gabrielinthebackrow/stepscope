// The interpreters detected for the selector (PRD F14, TDD 5.1): kept for the session, outside the store.
import { create } from "zustand";
import { report } from "@/controller";
import { activeTab, useApp } from "@/store";
import { command } from "@/trace/client";
import type { Interpreter } from "@/trace/types";

interface Detected {
  list: Interpreter[];
  /** A call answered: the first focus does not ask again. */
  loaded: boolean;
  /** A call is in flight. */
  busy: boolean;
}

export const useInterpreters = create<Detected>(() => ({ list: [], loaded: false, busy: false }));

/** Folder of a file path; the root itself for a file directly under `/` or `C:\`. */
function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i < 0) return "";
  const dir = path.slice(0, i);
  return dir === "" || /^[A-Za-z]:$/.test(dir) ? path.slice(0, i + 1) : dir;
}

/** The project root, else the folder of the active tab's file, else null. */
function searchRoot(): string | null {
  const s = useApp.getState();
  if (s.project !== null) return s.project.root;
  const path = activeTab(s)?.path;
  return path ? dirName(path) || null : null;
}

/** Asks the backend for the interpreters; a failure is reported and the list stays as it was. One call at a time. */
export async function refreshInterpreters(): Promise<void> {
  if (useInterpreters.getState().busy) return;
  useInterpreters.setState({ busy: true });
  try {
    const list = await command("list_interpreters", { root: searchRoot() });
    useInterpreters.setState({ list, loaded: true });
  } catch (e) {
    report(e);
  } finally {
    useInterpreters.setState({ busy: false });
  }
}

/** The first focus of the selector: lists once per session, and again only while no call has answered. */
export async function ensureInterpreters(): Promise<void> {
  if (!useInterpreters.getState().loaded) await refreshInterpreters();
}
