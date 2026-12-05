// Answers to the input requests of the run (F9, F36). The prompts wait in `run.inputs`, oldest first, as Rust answers them.
import { reportFor } from "@/controller";
import { useApp, type RunInfo } from "@/store";
import { command } from "@/trace/client";
import type { RunId } from "@/trace/types";

/** A `progress` event. A pause stays while the count is not above the paused one: the program still waits for its own Continue. */
export const withProgress = (run: RunInfo, steps: number): RunInfo =>
  run.status === "paused" && steps <= run.steps ? run : { ...run, steps, status: run.inputs.length > 0 ? "input" : "running" };

/** An `input_request` event: the prompt is queued, a pause stays. */
export const withInputRequest = (run: RunInfo, prompt: string): RunInfo => ({ ...run, inputs: [...run.inputs, prompt], status: run.status === "paused" ? "paused" : "input" });

/** The run whose send_input has not answered yet: one answer at a time per run. */
let inFlight: RunId | null = null;

async function answer(value: string | null): Promise<boolean> {
  const current = useApp.getState().run;
  if (!current || current.inputs.length === 0 || inFlight === current.id) return false;
  const id = current.id;
  inFlight = id;
  try {
    await command("send_input", { runId: id, value });
    // The reply of a run that has been replaced, closed or finished meanwhile changes nothing.
    useApp.setState((s) => {
      if (s.run?.id !== id || s.run.status === "done") return s;
      const inputs = s.run.inputs.slice(1);
      const status = s.run.status === "input" && inputs.length === 0 ? "running" : s.run.status;
      return { run: { ...s.run, inputs, status } };
    });
    return true;
  } catch (e) {
    reportFor(id, e);
    return false;
  } finally {
    if (inFlight === id) inFlight = null;
  }
}

/** Sends one line to the oldest pending request. True when Rust accepted it. */
export const submitInput = (text: string): Promise<boolean> => answer(text);

/** Sends EOF to the oldest pending request. True when Rust accepted it. */
export const sendEof = (): Promise<boolean> => answer(null);

/** The run whose continue_run has not answered yet. */
let resuming: RunId | null = null;

/** Resumes a step-limit pause (F11): "double" asks for 2 * steps (an absolute count, docs/ipc.md), "unlimited" for 0. */
export async function resumeRun(how: "double" | "unlimited"): Promise<void> {
  const current = useApp.getState().run;
  if (!current || current.status !== "paused" || resuming === current.id) return;
  const { id, steps } = current;
  resuming = id;
  try {
    await command("continue_run", { runId: id, limit: how === "double" ? 2 * steps : 0 });
    // The pause stays visible until Rust accepts. An event that came meanwhile (progress, done, a new pause) has the last word.
    useApp.setState((s) => (s.run?.id === id && s.run.status === "paused" && s.run.steps === steps ? { run: { ...s.run, status: s.run.inputs.length > 0 ? "input" : "running" } } : s));
  } catch (e) {
    reportFor(id, e);
  } finally {
    if (resuming === id) resuming = null;
  }
}
