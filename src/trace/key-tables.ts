// One exhaustive key table per payload interface of types.ts, for the contract tests.
// A table is typed from its interface, so renaming, adding or removing a field, or changing
// its optionality, is a type error here until the table and the tracer output are updated.
import { expect } from "vitest";
import type {
  CallRow,
  CallStep,
  CallsPage,
  DeltaData,
  ExceptionRow,
  FindQuery,
  FloatValue,
  Frame,
  HeapObject,
  InlineValue,
  OutputChunk,
  ProblemGroup,
  ProjectFiles,
  Problems,
  OutputPage,
  RunConfig,
  RunEvent,
  SourceLine,
  State,
  StepBatch,
  StepMeta,
  StepRecord,
  Timeline,
  TimelineBucket,
  TraceFile,
} from "./types";

type Presence = "required" | "optional";
export type KeyTable<T> = { [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? "optional" : "required" };

/** Keys of `obj` are all in the table and every required key is present. */
export function expectKeys(obj: object, table: Record<string, Presence>): void {
  const keys = Object.keys(obj);
  for (const [k, presence] of Object.entries(table)) {
    if (presence === "required") expect(keys, `missing key ${k}`).toContain(k);
  }
  for (const k of keys) expect(Object.keys(table), `unexpected key ${k}`).toContain(k);
}

export const STATE: KeyTable<State> = { frames: "required", heap: "required" };

export const FRAME: KeyTable<Frame> = {
  fid: "required",
  name: "required",
  file_id: "required",
  line: "required",
  vars: "required",
  ret: "optional",
  yielded: "optional",
  exc: "optional",
  remembered: "optional",
};

export const DELTA: KeyTable<DeltaData> = {
  frames: "optional",
  fset: "optional",
  hset: "optional",
  hdel: "optional",
};

type PrimitiveKind = "int" | "float" | "str";
type OfKind<K extends string> =
  HeapObject extends infer O ? (O extends { k: string } ? (K extends O["k"] ? O : never) : never) : never;

/** Keys of each heap object without `k`. The primitive kinds carry the fields of a Value. */
export const HEAP_KEYS: {
  [K in Exclude<HeapObject["k"], PrimitiveKind>]: KeyTable<Omit<OfKind<K>, "k">>;
} & Record<PrimitiveKind, KeyTable<Partial<InlineValue & FloatValue>>> = {
  list: { items: "required", len: "required", cls: "optional", attrs: "optional" },
  tuple: { items: "required", len: "required", cls: "optional", attrs: "optional" },
  set: { items: "required", len: "required", cls: "optional", attrs: "optional" },
  frozenset: { items: "required", len: "required", cls: "optional", attrs: "optional" },
  dict: { entries: "required", len: "required", cls: "optional", attrs: "optional" },
  instance: { cls: "required", attrs: "required" },
  class: { name: "required", bases: "required", attrs: "required" },
  function: { name: "required", qualname: "required", params: "required", line: "required", defaults: "optional", cells: "optional" },
  cell: { value: "optional" },
  generator: { name: "required", state: "required" },
  range: { repr: "required" },
  bytes: { len: "required", repr: "required" },
  int: { v: "optional", t: "optional", len: "optional", f: "optional" },
  float: { v: "optional", t: "optional", len: "optional", f: "optional" },
  str: { v: "optional", t: "optional", len: "optional", f: "optional" },
  ndarray: {
    shape: "required",
    dtype: "required",
    preview: "required",
    sections: "optional",
    sliceable: "required",
  },
  dataframe: {
    shape: "required",
    columns: "required",
    dtypes: "required",
    index: "required",
    rows: "required",
  },
  series: {
    shape: "required",
    columns: "required",
    dtypes: "required",
    index: "required",
    rows: "required",
  },
  opaque: { type: "required", repr: "optional", attrs: "optional" },
};

const STEP_META: KeyTable<StepMeta> = {
  idx: "required",
  event: "required",
  file_id: "required",
  line: "required",
  depth: "required",
  call_id: "required",
};
export const STEP_RECORD: KeyTable<Extract<StepRecord, { keyframe: true }>> = {
  ...STEP_META,
  keyframe: "required",
  data: "required",
};

export const TRACE_FILE: KeyTable<TraceFile> = { id: "required", path: "required", source: "required" };
export const CALL_ROW: KeyTable<CallRow> = {
  id: "required",
  parent: "required",
  func: "required",
  file_id: "required",
  line: "required",
  start_step: "required",
  end_step: "required",
  ret: "required",
  child_count: "required",
};
export const EXCEPTION_ROW: KeyTable<ExceptionRow> = {
  step: "required",
  type: "required",
  message: "required",
  traceback: "required",
  caught: "required",
  origin: "required",
};
export const OUTPUT_CHUNK: KeyTable<OutputChunk> = {
  step: "required",
  stream: "required",
  text: "required",
};

// Produced by Rust only: no fixture has them. The tests check the documentation instead.
export const STEP_BATCH: KeyTable<StepBatch> = { keyframe_idx: "required", steps: "required" };
export const TIMELINE: KeyTable<Timeline> = { steps: "required", buckets: "required" };
export const TIMELINE_BUCKET: KeyTable<TimelineBucket> = {
  max_depth: "required",
  exception: "required",
  uncaught: "required",
  output: "required",
  call: "required",
  breakpoint: "optional",
};
export const PROBLEMS: KeyTable<Problems> = { groups: "required", total: "required", uncaught: "required" };
export const PROBLEM_GROUP: KeyTable<ProblemGroup> = {
  origin: "required",
  first_step: "required",
  last_step: "required",
  type: "required",
  message: "required",
  caught: "required",
  frames: "required",
};
export const PROJECT_FILES: KeyTable<ProjectFiles> = { files: "required", truncated: "required" };
export const CALL_STEP: KeyTable<CallStep> = { id: "required", parent: "required", offset: "required" };
export const CALLS_PAGE: KeyTable<CallsPage> = { calls: "required", total: "required" };
export const OUTPUT_PAGE: KeyTable<OutputPage> = { chunks: "required", total: "required" };

export const RUN_CONFIG: KeyTable<RunConfig> = {
  interpreter: "required",
  entry: "required",
  root: "required",
  single_file: "required",
  args: "required",
  limit: "required",
  preview: "required",
  primitives: "required",
  show_stdlib: "required",
  exclude: "required",
  entry_sha256: "optional",
};

/** One table per RunEvent variant. `done` has optional keys, the others have none. */
export const RUN_EVENT: { [T in RunEvent["t"]]: KeyTable<Extract<RunEvent, { t: T }>> } = {
  progress: { t: "required", steps: "required" },
  input_request: { t: "required", prompt: "required" },
  limit_reached: { t: "required", steps: "required" },
  done: {
    t: "required",
    status: "required",
    steps: "required",
    line: "optional",
    col: "optional",
    message: "optional",
    exit_code: "optional",
  },
  raw_output: { t: "required", text: "required" },
  error: { t: "required", message: "required" },
};

export const SOURCE_LINE: KeyTable<SourceLine> = { file_id: "required", line: "required" };

/** One table per FindQuery kind. */
export const FIND_QUERY: { [K in FindQuery["kind"]]: KeyTable<Extract<FindQuery, { kind: K }>> } = {
  line: { kind: "required", direction: "required", file_id: "required", line: "required", from: "required" },
  breakpoint: { kind: "required", direction: "required", breakpoints: "required", from: "required" },
  step_over: { kind: "required", from: "required" },
  step_out: { kind: "required", from: "required" },
};
