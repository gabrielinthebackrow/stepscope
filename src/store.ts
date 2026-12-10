// UI and run state. Backend access lives in controller.ts.
import { create } from "zustand";
import type { Settings } from "@/settings/settings";
import type { Memory } from "@/viz/layout";
import type { Snapshot } from "@/trace/reconstruct";
import type { RunEvent, RunId, Timeline, TraceFile } from "@/trace/types";

export interface Tab {
  id: string;
  /** Absolute path, null for a file that was never saved. */
  path: string | null;
  name: string;
  text: string;
  dirty: boolean;
  /** Counts the edits of the buffer: a save clears `dirty` only if no edit came after the text it wrote. */
  rev: number;
  /** Text of the file as last read or written by the app, null for a file never saved. */
  disk: string | null;
  /** Run found the file of this buffer gone (renamed or deleted outside the app): while it is missing Run neither writes nor runs the buffer. An explicit save clears it. */
  vanished?: boolean;
  /** A read-only view of the source that the trace ran for `file_id`, opened by stepping into a file that has no tab (F3). Never saved, closed with the trace. */
  trace?: { file_id: number };
}

export type RunStatus = "running" | "input" | "paused" | "done";
export type DoneEvent = Extract<RunEvent, { t: "done" }>;

export interface RunInfo {
  id: RunId;
  /** Tab that was run. */
  entryTab: string;
  /** Text of the entry tab when the run started: a syntax error marker is only valid for it. */
  source: string;
  status: RunStatus;
  /** Readable steps. */
  steps: number;
  done: DoneEvent | null;
  /** Text from the tracer's stderr, not tied to a step. */
  raw: string;
  files: TraceFile[];
  /** Prompts of the `input()` calls that wait for an answer, oldest first (runIo.ts). */
  inputs: string[];
}

/** The keys of the short texts of the timeline area (`timeline.notice.*`). */
export type Notice = `timeline.notice.${"nextBreakpoint" | "prevBreakpoint" | "nextLine" | "prevLine" | "stepOut" | "noBreakpoints" | "notYet"}`;

/** A variable picked by a click (F33). */
export interface Selection {
  fid: number;
  name: string;
}

/** A folder opened as a project (F3). `entry` is the pinned entry file, null until one is pinned: then the active tab runs. */
export interface Project {
  root: string;
  entry: string | null;
}

/** The `.py` files of the project folder `root` as relative paths with `/`, for the sidebar (`list_project_files`). */
export interface ProjectListing {
  root: string;
  files: string[];
  truncated: boolean;
}

export const BOTTOM_TABS = ["console", "callTree", "problems", "packages"] as const;
export type BottomTab = (typeof BOTTOM_TABS)[number];

/** The settings (F42) are fields of the state: `loadSettings` fills them at start, `limit` is the step count at which a run pauses (F11), `interpreter` the Python of F14 (null: the app one). */
export interface AppState extends Settings {
  tabs: Tab[];
  activeId: string;
  /** Breakpoint lines per tab id. */
  breakpoints: Record<string, number[]>;
  project: Project | null;
  /** Listing of the open project, null until it is read. */
  projectFiles: ProjectListing | null;
  recent: string[];
  run: RunInfo | null;
  /** Current step, null until the first step is readable. */
  cur: number | null;
  seq: number;
  snap: Snapshot | null;
  /** Snapshot of step `cur - 1`, for changed-value highlighting. */
  prev: Snapshot | null;
  timeline: Timeline | null;
  /** Slots of the objects placed so far in this run (viz/layout). */
  layout: Memory;
  playing: boolean;
  speed: number;
  selected: Selection | null;
  goToOpen: boolean;
  /** The update dialog (TopBar) is open: the workspace is inert, as for the other dialogs. */
  updateOpen: boolean;
  /** Selected tab of the bottom panel. */
  bottomTab: BottomTab;
  /** Uncaught exceptions of a finished run, for the badge of the Problems tab (set by the panel). */
  problemCount: number;
  /** Id of a tab with unsaved edits that the user is closing. */
  closing: string | null;
  /** Id of a tab whose file changed on disk since the app read it: reload, overwrite or save as. */
  conflict: string | null;
  /** The window is closing with unsaved tabs: save all, discard or cancel. */
  quitting: boolean;
  /** Id of the entry tab of a launch whose `start_run` has not answered yet. */
  starting: string | null;
  /** The user tried to edit while a trace exists (F6). */
  editWarning: boolean;
  /** i18n key of the short text shown in the timeline area after a jump that found nothing (Q16), cleared by the next navigation. */
  notice: Notice | null;
  error: string | null;
  /** The dialog of the custom interpreter path is open (F14). */
  interpreterOpen: boolean;
  /** The settings dialog is open (F42). */
  settingsOpen: boolean;
}

export const useApp = create<AppState>(() => ({
  tabs: [],
  activeId: "",
  breakpoints: {},
  project: null,
  projectFiles: null,
  recent: [],
  run: null,
  cur: null,
  /** Counts the displayed snapshots: the amber flash alternates its class on each one. */
  seq: 0,
  snap: null,
  prev: null,
  timeline: null,
  layout: new Map(),
  playing: false,
  speed: 1,
  selected: null,
  goToOpen: false,
  updateOpen: false,
  bottomTab: "console",
  problemCount: 0,
  closing: null,
  conflict: null,
  quitting: false,
  starting: null,
  editWarning: false,
  notice: null,
  error: null,
  limit: 10_000,
  interpreter: null,
  interpreterOpen: false,
  settingsOpen: false,
  preview: 100,
  primitives: "inline",
  showStdlib: false,
  customInterpreter: null,
  args: {},
  language: "system",
  theme: "system",
  editorFontSize: 13,
}));

export const activeTab = (s: AppState): Tab | undefined => s.tabs.find((t) => t.id === s.activeId);
/** The tab Run would run when nothing is pinned: the active tab; a trace tab is a view of the trace, so it stands for the tab the trace came from. */
export function runnableTab(s: AppState): Tab | undefined {
  const tab = activeTab(s);
  return tab?.trace ? s.tabs.find((t) => t.id === s.run?.entryTab) : tab;
}

/** `file_id` of the trace file that is the saved path of a tab. */
export function fileIdOf(run: RunInfo | null, path: string | null): number | undefined {
  return path === null ? undefined : run?.files.find((f) => f.path === path)?.id;
}

/** The same program text: the line ending style and a leading BOM (which the tab text drops, the traced source keeps) do not count. */
export const plain = (text: string): string => text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
export const sameText = (a: string, b: string): boolean => plain(a) === plain(b);

/**
 * `file_id` of the trace file that a tab shows: the one it was opened for (a trace tab), or the one at its path when the tab
 * holds the text that ran. A newer revision of that file has no trace file: no markers, no jumps, no search targets.
 */
export function tabFileId(run: RunInfo | null, tab: Tab | undefined): number | undefined {
  if (tab?.trace) return tab.trace.file_id;
  const file = tab?.path == null ? undefined : run?.files.find((f) => f.path === tab.path);
  return file && sameText(tab?.text ?? "", file.source) ? file.id : undefined;
}

/** The process may still run or wait (not `done`): the only state in which Stop does something. */
export const isLive = (run: RunInfo | null): boolean => run !== null && run.status !== "done";

/** A run locks the editor (F6) while something is visualized: not for a finished run without steps (syntax error, failed start). */
export function locksEditor(run: RunInfo | null): boolean {
  return run !== null && !(run.status === "done" && run.steps === 0);
}
