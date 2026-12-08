// Settings (F42): the schema with its bounds (step 6 Q2), and their persistence.
// Inside Tauri the values live in `settings.json` of the app data folder (plugin-store); in a browser (dev build, browser-check) in localStorage.
import { load } from "@tauri-apps/plugin-store";
import { useApp } from "@/store";
import { inTauri } from "@/trace/client";

export interface Settings {
  /** Step count at which a run pauses (F11): a whole number >= 0, 0 for none. */
  limit: number;
  /** Container items shown (F30): a whole number from 1 to 10,000. */
  preview: number;
  primitives: "inline" | "heap";
  showStdlib: boolean;
  /** Path of the Python that runs the program (F14); null is the app environment. */
  interpreter: string | null;
  /** The last custom interpreter path. */
  customInterpreter: string | null;
  /** Program arguments as a command line, per file path (F10). */
  args: Record<string, string>;
  language: "system" | "en" | "it";
  theme: "system" | "light" | "dark";
  /** Whole pixels from 10 to 24. */
  editorFontSize: number;
}

export const DEFAULTS: Settings = {
  limit: 10_000,
  preview: 100,
  primitives: "inline",
  showStdlib: false,
  interpreter: null,
  customInterpreter: null,
  args: {},
  language: "system",
  theme: "system",
  editorFontSize: 13,
};

export const KEYS = Object.keys(DEFAULTS) as (keyof Settings)[];

export const LIMIT_MAX = Number.MAX_SAFE_INTEGER;
export const PREVIEW_MAX = 10_000;

export const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown): v is string => typeof v === "string";
/** A stored path: a text that is not empty (an empty one, from a hand-edited file, is none). */
const pathOrNull = (v: unknown): string | null => (isStr(v) && v !== "" ? v : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[]): v is T => options.includes(v as T);

/** Whether `line` is a command line `splitArgs` accepts (a hand-edited file may hold an unclosed quote). */
export const closed = (line: string): boolean => {
  try {
    splitArgs(line);
    return true;
  } catch {
    return false;
  }
};

/** Settings from any stored value: a field that is missing or out of bounds takes its default. */
export function sanitize(raw: unknown): Settings {
  const r = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const D = DEFAULTS;
  return {
    limit: isInt(r.limit, 0, LIMIT_MAX) ? r.limit : D.limit,
    preview: isInt(r.preview, 1, PREVIEW_MAX) ? r.preview : D.preview,
    primitives: oneOf(r.primitives, ["inline", "heap"]) ? r.primitives : D.primitives,
    showStdlib: typeof r.showStdlib === "boolean" ? r.showStdlib : D.showStdlib,
    interpreter: pathOrNull(r.interpreter),
    customInterpreter: pathOrNull(r.customInterpreter),
    args: typeof r.args === "object" && r.args !== null && !Array.isArray(r.args) ? Object.fromEntries(Object.entries(r.args).filter(([, v]) => isStr(v) && closed(v))) : {},
    language: oneOf(r.language, ["system", "en", "it"]) ? r.language : D.language,
    theme: oneOf(r.theme, ["system", "light", "dark"]) ? r.theme : D.theme,
    editorFontSize: isInt(r.editorFontSize, 10, 24) ? r.editorFontSize : D.editorFontSize,
  };
}

/** A command line as words: spaces (or tabs) separate them, double quotes group (`a "b c"` is `["a", "b c"]`), nothing else is special. Throws on an unclosed quote. */
export function splitArgs(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let started = false; // a quoted "" is a word even though it is empty
  let quoted = false;
  for (const c of line) {
    if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && (c === " " || c === "\t")) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += c;
      started = true;
    }
  }
  if (quoted) throw new Error("unclosed double quote");
  if (started) words.push(word);
  return words;
}

/** A named key-value file: `<name>.json` in the app data folder in Tauri, `stepscope.<name>` in localStorage elsewhere. `set` is kept once `save` resolves. */
export interface Storage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  save(): Promise<void>;
}

export function storage(name: string): Storage {
  if (inTauri) {
    // autoSave is off: `save` writes the file once per batch of `set` calls.
    let store: ReturnType<typeof load> | undefined;
    const open = () => (store ??= load(`${name}.json`, { defaults: {}, autoSave: false }));
    return {
      get: async (key) => (await open()).get(key),
      set: async (key, value) => (await open()).set(key, value),
      remove: async (key) => void (await open()).delete(key),
      save: async () => (await open()).save(),
    };
  }
  const id = `stepscope.${name}`;
  const read = (): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(id) ?? "{}");
      return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      return {}; // a corrupt entry reads as empty
    }
  };
  return {
    get: async (key) => read()[key],
    set: async (key, value) => localStorage.setItem(id, JSON.stringify({ ...read(), [key]: value })),
    remove: async (key) => localStorage.setItem(id, JSON.stringify(Object.fromEntries(Object.entries(read()).filter(([k]) => k !== key)))),
    save: async () => undefined,
  };
}

const settingsFile = storage("settings");

/** Reads the stored settings, puts them in the app state and returns them. */
export async function loadSettings(): Promise<Settings> {
  const raw: Record<string, unknown> = {};
  for (const k of KEYS) raw[k] = await settingsFile.get(k);
  const settings = sanitize(raw);
  useApp.setState(settings);
  return settings;
}

/** Stores the fields of `patch` (the caller checks them: `sanitize` runs again at the next load). */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  for (const k of KEYS) if (patch[k] !== undefined) await settingsFile.set(k, patch[k]);
  await settingsFile.save();
}
