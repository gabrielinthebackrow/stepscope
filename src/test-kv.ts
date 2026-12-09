// The settings and session files for the UI tests: the `kv_read` and `kv_update` commands (src-tauri/src/kv.rs) over memory.
import { vi } from "vitest";

type Fields = Record<string, unknown>;
export interface Update {
  name: string;
  set: Fields;
  remove: string[];
  merge?: Record<string, Fields>;
}

/** The files by name ("settings", "session"); a test seeds one with `files.set`. */
export const files = new Map<string, Fields>();
/** The `kv_update` calls of the test, in order. */
export const updates: Update[] = [];
let hook: (() => Promise<void>) | null = null;

/** `run` is awaited at the next `kv_update`, before it changes the file: a test makes the save fail (reject) or wait (a promise it settles). */
export function beforeNextUpdate(run: () => Promise<void>): void {
  hook = run;
}

/** Empties the files and the record of the calls (before each test). */
export function resetKv(): void {
  files.clear();
  updates.length = 0;
  hook = null;
}

/** `invoke` of `@tauri-apps/api/core` for the two commands. */
export const coreMock = {
  invoke: vi.fn(async (cmd: string, args: { name: string; set?: Fields; remove?: string[]; merge?: Record<string, Fields> }): Promise<unknown> => {
    if (cmd === "kv_read") return structuredClone(files.get(args.name) ?? {});
    if (cmd !== "kv_update") throw new Error(`unexpected command ${cmd}`);
    const { name, set = {}, remove = [], merge } = args;
    updates.push({ name, set, remove, ...(merge && { merge }) });
    const run = hook;
    hook = null;
    await run?.();
    const next: Fields = { ...Object.fromEntries(Object.entries(files.get(name) ?? {}).filter(([k]) => !remove.includes(k))), ...structuredClone(set) };
    // Per key inside the named fields; a null value removes the key (as `kv::update`).
    for (const [field, entries] of Object.entries(merge ?? {})) {
      const kept = Object.entries((next[field] as Fields | undefined) ?? {}).filter(([k]) => !(k in entries));
      next[field] = { ...Object.fromEntries(kept), ...Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== null)) };
    }
    files.set(name, next);
  }),
};
