// Loads the tracer reference traces for the contract tests (see scripts/gen_fixtures.py).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { State, StepEvent } from "./types";

/** A fixture as stored on disk: 0/1 integers where the IPC contract uses booleans. */
export interface RawFixture {
  name: string;
  status: string;
  messages: Record<string, unknown>[];
  files: { id: number; path: string; source: string }[];
  steps: {
    idx: number;
    event: StepEvent;
    file_id: number;
    line: number;
    depth: number;
    call_id: number;
    keyframe: number;
    data: Record<string, unknown>;
  }[];
  output: { step: number; stream: number; text: string }[];
  calls: Record<string, unknown>[];
  exceptions: { step: number; type: string; message: string; traceback: string; caught: number; origin: number }[];
  expected_states: Record<string, State>;
}

const dir = join(import.meta.dirname, "../../fixtures/traces");

export const fixtures: RawFixture[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as RawFixture);

