// Command client for the IPC contract (docs/ipc.md). Without Tauri, `npm run dev` serves the
// fixtures through the same interface (see mock.ts).
import { Channel, invoke } from "@tauri-apps/api/core";
import type { Commands, PipEvent, PipResult, RunConfig, RunEvent, RunId } from "./types";

export type Backend = <C extends keyof Commands>(
  cmd: C,
  args: Commands[C]["args"],
) => Promise<Commands[C]["result"]>;

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** True when the dev-only mock backend answers the commands. */
export const isMock = import.meta.env.DEV && !inTauri;

let mock: Promise<Backend> | undefined;

/** Calls a command. A failure rejects with a plain string, as in the contract. */
export async function command<C extends keyof Commands>(
  cmd: C,
  args: Commands[C]["args"],
): Promise<Commands[C]["result"]> {
  // The literal DEV test lets the bundler drop the mock (and the fixtures) from release builds.
  if (import.meta.env.DEV && !inTauri) {
    mock ??= import("./mock").then((m) => m.createMockBackend());
    return (await mock)(cmd, args);
  }
  return invoke<Commands[C]["result"]>(cmd, args);
}

/** Starts a run. `onEvent` receives every `RunEvent` of this run. */
export function startRun(cfg: RunConfig, onEvent: (e: RunEvent) => void): Promise<RunId> {
  // The mock only needs an object with `onmessage`.
  const channel = inTauri ? new Channel<RunEvent>() : ({} as Channel<RunEvent>);
  channel.onmessage = onEvent;
  return command("start_run", { cfg, onEvent: channel });
}

/** Installs `spec` into the app environment. `onEvent` receives every line of pip's output. */
export function pipInstall(spec: string, onEvent: (e: PipEvent) => void): Promise<PipResult> {
  const channel = inTauri ? new Channel<PipEvent>() : ({} as Channel<PipEvent>);
  channel.onmessage = onEvent;
  return command("pip_install", { spec, onEvent: channel });
}
