// Checks that the Commands map in types.ts and the command table in docs/ipc.md agree.
// The type-level parts are enforced by `npm run typecheck`, the rest by vitest.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, expectTypeOf, test } from "vitest";
import { FIND_QUERY, RUN_CONFIG, RUN_EVENT, SOURCE_LINE } from "./key-tables";
import type {
  CallsPage, CallStep, Commands, ExceptionRow, ExceptionSummary, Interpreter, OutputPage, PipPackage, PipResult, ProjectFiles, Problems, RunId, StepBatch, Timeline,
  TraceFile, UpdateInfo,
} from "./types";

// Exhaustive on both levels: a missing or extra command or argument is a type error.
const ARGS: { [C in keyof Commands]: Record<keyof Commands[C]["args"], true> } = {
  start_run: { cfg: true, onEvent: true },
  stop_run: { runId: true },
  cancel_start: {},
  close_run: { runId: true },
  send_input: { runId: true, value: true },
  continue_run: { runId: true, limit: true },
  get_steps: { runId: true, from: true, to: true },
  get_output: { runId: true, upto: true, offset: true, limit: true },
  get_timeline: { runId: true, buckets: true, breakpoints: true },
  find_step: { runId: true, query: true },
  get_calls: { runId: true, parent: true, offset: true, limit: true },
  locate_call: { runId: true, callId: true },
  get_exceptions: { runId: true },
  get_exceptions_at: { runId: true, steps: true },
  get_problems: { runId: true, offset: true, limit: true },
  get_traceback: { runId: true, origin: true },
  get_files: { runId: true },
  get_app_interpreter: {},
  list_interpreters: { root: true },
  pip_list: {},
  pip_install: { spec: true, onEvent: true },
  pip_cancel: {},
  list_project_files: { root: true },
  write_text_file_atomic: { path: true, text: true },
  kv_read: { name: true },
  kv_update: { name: true, set: true, remove: true, merge: true },
  get_update_status: {},
  install_update: {},
};

const doc = readFileSync(join(import.meta.dirname, "../../docs/ipc.md"), "utf8");

/** The part of ipc.md between two markers. */
function between(from: string, to: string): string {
  const start = doc.indexOf(from);
  const end = doc.indexOf(to, start);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return doc.slice(start, end);
}

/** Cells of the table rows (lines starting with "| `") of a markdown section, backticks removed. */
function tableRows(section: string): string[][] {
  return section
    .split("\n")
    .filter((l) => /^\| `/.test(l))
    .map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()));
}

const COMMANDS_TABLE = tableRows(between("## Commands", "### Run lifecycle"));

/** Documented Result column, as written in the type. */
const RESULT: { [C in keyof Commands]: string } = {
  start_run: "RunId",
  stop_run: "null",
  cancel_start: "null",
  close_run: "null",
  send_input: "null",
  continue_run: "null",
  get_steps: "StepBatch",
  get_output: "OutputPage",
  get_timeline: "Timeline",
  find_step: "number | null",
  get_calls: "CallsPage",
  locate_call: "CallStep[]",
  get_exceptions: "ExceptionRow[]",
  get_exceptions_at: "ExceptionSummary[]",
  get_problems: "Problems",
  get_traceback: "string | null",
  get_files: "TraceFile[]",
  get_app_interpreter: "string",
  list_interpreters: "Interpreter[]",
  pip_list: "PipPackage[]",
  pip_install: "PipResult",
  pip_cancel: "null",
  list_project_files: "ProjectFiles",
  write_text_file_atomic: "null",
  kv_read: "Record<string, unknown>",
  kv_update: "null",
  get_update_status: "UpdateInfo | null",
  install_update: "UpdateInfo | null",
};

test("type level: the documented result names are the result types", () => {
  expectTypeOf<Commands["start_run"]["result"]>().toEqualTypeOf<RunId>();
  expectTypeOf<Commands["stop_run"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["close_run"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["cancel_start"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["send_input"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["continue_run"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["get_steps"]["result"]>().toEqualTypeOf<StepBatch>();
  expectTypeOf<Commands["get_output"]["result"]>().toEqualTypeOf<OutputPage>();
  expectTypeOf<Commands["get_timeline"]["result"]>().toEqualTypeOf<Timeline>();
  expectTypeOf<Commands["find_step"]["result"]>().toEqualTypeOf<number | null>();
  expectTypeOf<Commands["get_calls"]["result"]>().toEqualTypeOf<CallsPage>();
  expectTypeOf<Commands["locate_call"]["result"]>().toEqualTypeOf<CallStep[]>();
  expectTypeOf<Commands["get_exceptions"]["result"]>().toEqualTypeOf<ExceptionRow[]>();
  expectTypeOf<Commands["get_exceptions_at"]["result"]>().toEqualTypeOf<ExceptionSummary[]>();
  expectTypeOf<Commands["get_problems"]["result"]>().toEqualTypeOf<Problems>();
  expectTypeOf<Commands["get_traceback"]["result"]>().toEqualTypeOf<string | null>();
  expectTypeOf<Commands["get_files"]["result"]>().toEqualTypeOf<TraceFile[]>();
  expectTypeOf<Commands["get_app_interpreter"]["result"]>().toEqualTypeOf<string>();
  expectTypeOf<Commands["list_interpreters"]["result"]>().toEqualTypeOf<Interpreter[]>();
  expectTypeOf<Commands["pip_list"]["result"]>().toEqualTypeOf<PipPackage[]>();
  expectTypeOf<Commands["pip_install"]["result"]>().toEqualTypeOf<PipResult>();
  expectTypeOf<Commands["pip_cancel"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["list_project_files"]["result"]>().toEqualTypeOf<ProjectFiles>();
  expectTypeOf<Commands["write_text_file_atomic"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["kv_read"]["result"]>().toEqualTypeOf<Record<string, unknown>>();
  expectTypeOf<Commands["kv_update"]["result"]>().toEqualTypeOf<null>();
  expectTypeOf<Commands["get_update_status"]["result"]>().toEqualTypeOf<UpdateInfo | null>();
  expectTypeOf<Commands["install_update"]["result"]>().toEqualTypeOf<UpdateInfo | null>();
});

test("ipc.md lists exactly the commands, argument names and results of Commands", () => {
  const documented = Object.fromEntries(COMMANDS_TABLE.map(([name = "", args = "", result = ""]) => [
    name.replaceAll("`", ""),
    {
      args: [...args.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? "").split(":")[0]?.trim() ?? ""),
      result: result.replaceAll("`", "").replace("\\|", "|"),
    },
  ]));
  expect(Object.keys(documented).sort()).toEqual(Object.keys(ARGS).sort());
  for (const [name, args] of Object.entries(ARGS)) {
    expect(documented[name]?.args, name).toEqual(Object.keys(args));
    expect(documented[name]?.result, name).toBe(RESULT[name as keyof Commands]);
  }
});

test("argument names are camelCase, as seen from JS", () => {
  for (const args of Object.values(ARGS)) {
    for (const name of Object.keys(args)) expect(name).toMatch(/^[a-z]+(?:[A-Z][a-z]+)*$/);
  }
});

test("the Channel events table has a row per RunEvent naming every field", () => {
  const rows = tableRows(between("## Channel events", "`done.status`"));
  for (const [tag, table] of Object.entries(RUN_EVENT)) {
    const row = rows.find((r) => r[0] === "`" + tag + "`");
    expect(row, tag).toBeDefined();
    const fields = (row ?? []).slice(1).join(" ");
    for (const key of Object.keys(table).filter((k) => k !== "t")) {
      expect(fields, `${tag}.${key}`).toContain("`" + key + "`");
    }
  }
});

test("find_step documents one shape per FindQuery kind with exactly its keys", () => {
  const section = between("- **`find_step(", "- **`get_calls(");
  for (const [kind, table] of Object.entries(FIND_QUERY)) {
    const shape = new RegExp(`\\{kind: "${kind}"([^}]*)\\}`).exec(section);
    expect(shape, kind).not.toBeNull();
    const keys = ["kind", ...(shape?.[1] ?? "").split(",").map((k) => k.trim()).filter(Boolean)];
    expect(keys.sort(), kind).toEqual(Object.keys(table).sort());
  }
  for (const key of Object.keys(SOURCE_LINE)) expect(section).toContain(key);
  expect(section).toContain("{file_id, line}");
});

test("the Run lifecycle section lists every RunConfig field", () => {
  const section = between("### Run lifecycle", "### Reading the trace");
  for (const key of Object.keys(RUN_CONFIG)) expect(section, key).toContain("`" + key + "`");
});
