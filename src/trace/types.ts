// IPC contract between the React frontend and the Rust core. Normative text: docs/ipc.md.
// Every JSON field is snake_case, exactly as the tracer writes it. Only the top-level argument
// names of a command are camelCase (Tauri converts the Rust snake_case names).
import type { Channel } from "@tauri-apps/api/core";

// ---------------------------------------------------------------------------
// State payload (tracer output, TDD 4.4 and 4.7). Rust passes it through verbatim.
// ---------------------------------------------------------------------------

/** Heap object id. Heap maps are keyed by `String(oid)` because JSON keys are strings. */
export type Oid = number;
/** Frame id. Equals `StepMeta.call_id` and `CallRow.id` of the call that owns the frame. */
export type Fid = number;

/** Primitive stored inline in a frame, in a container, or in `opaque.attrs`. */
export interface InlineValue {
  /**
   * The primitive. With `t: "int"` it is the decimal digits as a string, at most 1000 chars
   * (empty when the int is beyond the interpreter digit limit). With `t: "obj"` it is
   * `"<TypeName>"`. Without `t`, a string longer than 1000 chars is cut to its first 1000.
   * Inside `opaque.attrs` strings are cut to 100 chars without `len`.
   */
  v: null | boolean | number | string;
  /**
   * `"int"`: integer beyond +-2^53. `"float"`: a float with an integral value (JSON writes `5.0`
   * as `5`, so it is tagged to stay distinguishable from the int `5`). `"obj"`: an attribute of an `opaque` object that is not a
   * primitive, including an int beyond 2^53 (`"<int>"`) and a non-finite float (`"<float>"`).
   */
  t?: "int" | "float" | "obj";
  /** Real length: digit count (sign included) for `t: "int"`, char count for a cut string. */
  len?: number;
}
/** Reference to a heap object. */
export interface RefValue {
  r: Oid;
}
/** Non-finite float (not representable as a JSON number). */
export interface FloatValue {
  f: "nan" | "inf" | "-inf";
}
export type Value = InlineValue | RefValue | FloatValue;

export interface Frame {
  fid: Fid;
  /** `"<module>"` for module code. */
  name: string;
  file_id: number;
  line: number;
  /**
   * In definition order. A comprehension that runs in the frame (inlined, Python 3.12 and later) has its variables last, under
   * the key `"comp:" + name`: not a Python name, so it never meets a variable of the frame that has the same name.
   */
  vars: Record<string, Value>;
  /** Only on a `return` step that is not an exception unwind. */
  ret?: Value;
  /** Only with `ret`: the return step is a yield of a generator (also the suspension of a `yield from`), `ret` is the yielded value. */
  yielded?: true;
  /**
   * The exception in flight in this frame, as `repr` prints it with the type and the arguments (`KeyError('k')`, at most
   * 200 chars): from the frame's exception event until a line that is not in a `finally` block or the exit of a `with`
   * runs (the except clause that caught it), or the frame ends. The frame it propagates to has it from its own exception
   * event. On the last step of an uncaught exception, on the global frame.
   */
  exc?: string;
  /** Names of the variables that are free or cell variables of the frame's code (shared with a closure), in `vars` order. Left out when none. */
  remembered?: string[];
}

/** list, tuple, set, frozenset. A deque is reported as `list` with `cls: "deque"`. */
export interface SequenceObject {
  k: "list" | "tuple" | "set" | "frozenset";
  /** At most `preview` items. */
  items: Value[];
  /** Real length. */
  len: number;
  /** Only for subclasses of builtin containers and deque. */
  cls?: string;
  /** Only for such subclasses, and only when non-empty. */
  attrs?: Record<string, Value>;
}
export interface DictObject {
  k: "dict";
  /** At most `preview` entries. */
  entries: [Value, Value][];
  len: number;
  cls?: string;
  attrs?: Record<string, Value>;
}
export interface InstanceObject {
  k: "instance";
  cls: string;
  /**
   * From `__dict__` and `__slots__`. An instance of a user-defined exception class has `args` (a tuple) first, and `__cause__` and
   * `__context__` last when Python prints them (the context only without a cause and when not suppressed).
   */
  attrs: Record<string, Value>;
}
export interface ClassObject {
  k: "class";
  name: string;
  /** Base class names, `object` excluded. */
  bases: string[];
  /** Filled only for user classes. Dunders excluded. */
  attrs: Record<string, Value>;
}
export interface FunctionObject {
  k: "function";
  name: string;
  qualname: string;
  /** Includes `*args` and `**kwargs` with their prefixes. */
  params: string[];
  /** Definition line (`co_firstlineno`). */
  line: number;
  /** `__defaults__` and `__kwdefaults__` by parameter name, in parameter order. Left out when there is none. */
  defaults?: Record<string, Value>;
  /**
   * The closure by free variable name, in `co_freevars` order (the implicit `__class__` is left out); left out when none. As sent: a
   * reference to a `CellObject`. In the state the app shows (`showCells`) the cell of a variable that no other function
   * and no other object reaches is replaced by its value (`{v: "", t: "obj"}` when it is empty).
   */
  cells?: Record<string, Value>;
}
/** A closure cell: the one variable that functions share. `value` is left out while the variable is not bound. */
export interface CellObject {
  k: "cell";
  value?: Value;
}
export interface GeneratorObject {
  k: "generator";
  name: string;
  state: "created" | "suspended" | "running" | "finished";
}
export interface RangeObject {
  k: "range";
  repr: string;
}
export interface BytesObject {
  k: "bytes";
  len: number;
  /** repr of the first `preview` bytes. */
  repr: string;
}
/**
 * Only with `primitives: "heap"`. The kind plus the fields of an inline value: `v` (with the
 * `t` and `len` extras), or `f` for a non-finite float (`{k: "float", f: "nan"}` has no `v`).
 */
export type PrimitiveObject = { k: "int" | "float" | "str" } & (InlineValue | FloatValue);
/**
 * Cell of an ndarray, dataframe or series preview. Non-finite floats arrive as strings, and so do ints
 * beyond 2^53 (their decimal digits): `JSON.parse` would round them as numbers.
 */
export type Cell = null | boolean | number | string | Cell[];
export interface NdarrayObject {
  k: "ndarray";
  shape: number[];
  dtype: string;
  /** 0-d: a scalar cell. 1-d: up to 50 cells. n-d: leading 2-D section (index 0 of every leading axis), up to 50x20. */
  preview: Cell;
  /**
   * Only when ndim > 2 and there are more sections: the sections after the preview (index 1 on, C order
   * over the leading axes), each up to 50x20. The cells of the array, preview included, stay within
   * 2048, so the later sections of a large array are left out.
   */
  sections?: Cell[];
  /** True when ndim > 2: the preview is one 2-D section of the array. */
  sliceable: boolean;
}
export interface DataframeObject {
  k: "dataframe";
  shape: [number, number];
  /** Previewed columns only (up to 20). */
  columns: string[];
  dtypes: string[];
  index: Cell[];
  /** Up to 50 rows x 20 columns. */
  rows: Cell[][];
}
export interface SeriesObject {
  k: "series";
  shape: [number];
  /** One element: the series name, `""` when unnamed. */
  columns: string[];
  dtypes: string[];
  index: Cell[];
  /** One single-cell row per element, up to 50. */
  rows: Cell[][];
}
export interface OpaqueObject {
  k: "opaque";
  type: string;
  /** Up to 200 chars. Missing when the encoder failed (then `attrs` is missing too). */
  repr?: string;
  /** Public attributes (up to `preview`), always inline summaries, never references. */
  attrs?: Record<string, InlineValue>;
}
export type HeapObject =
  | SequenceObject
  | DictObject
  | InstanceObject
  | ClassObject
  | FunctionObject
  | CellObject
  | GeneratorObject
  | RangeObject
  | BytesObject
  | PrimitiveObject
  | NdarrayObject
  | DataframeObject
  | SeriesObject
  | OpaqueObject;

export type Heap = Record<string, HeapObject>;

/** Full state of one step. Same shape as a keyframe payload. */
export interface State {
  /** Stack of user frames, global first, current last. */
  frames: Frame[];
  heap: Heap;
}

/** Payload of a keyframe step (step 0 and every 200th step). */
export type KeyframeData = State;

/**
 * Payload of any other step. Every key is omitted when empty.
 * Apply in this order: `frames`, `fset`, `hset`, `hdel`.
 */
export interface DeltaData {
  /** New stack as fids, only when it changed. */
  frames?: Fid[];
  /** Frames created or changed, keyed by `String(fid)`. */
  fset?: Record<string, Frame>;
  /** Objects created or changed, keyed by `String(oid)`. */
  hset?: Heap;
  /** Oids to delete. Numbers here, unlike the string keys of `hset`. */
  hdel?: Oid[];
}

// ---------------------------------------------------------------------------
// Step rows, timeline, search, calls, exceptions, output, files
// ---------------------------------------------------------------------------

/** 0 call, 1 line, 2 return, 3 exception, 4 uncaught (always the last step). */
export type StepEvent = 0 | 1 | 2 | 3 | 4;

export interface StepMeta {
  idx: number;
  event: StepEvent;
  file_id: number;
  line: number;
  /** Number of user frames, module frame included. */
  depth: number;
  /** Fid of the current frame. */
  call_id: number;
}
export type StepRecord =
  | (StepMeta & { keyframe: true; data: KeyframeData })
  | (StepMeta & { keyframe: false; data: DeltaData });

export interface StepBatch {
  /** Index of the keyframe that starts `steps`: greatest keyframe `<= from`. */
  keyframe_idx: number;
  /** Contiguous, ascending, from `keyframe_idx` (inclusive) to `to` (exclusive, clamped). */
  steps: StepRecord[];
}

export interface TimelineBucket {
  max_depth: number;
  /** Some step in the bucket has event 3 or 4 (caught or not). */
  exception: boolean;
  /** Some step of the final uncaught propagation (the rows with `caught` false once the last step is event 4) is in the bucket. Always false while the run is live. */
  uncaught: boolean;
  /** Some output row belongs to a step in the bucket. */
  output: boolean;
  /** Some step in the bucket has event 0. */
  call: boolean;
  /** A line event at one of the requested breakpoints falls in the bucket. Present only when `breakpoints` was sent. */
  breakpoint?: boolean;
}
export interface Timeline {
  /** Readable steps when the query ran. */
  steps: number;
  /** `min(buckets, steps)` entries. Bucket `i` covers `[floor(i*steps/n), floor((i+1)*steps/n))`. */
  buckets: TimelineBucket[];
}

export interface SourceLine {
  file_id: number;
  line: number;
}
/**
 * Result is a step index or `null` when nothing matches among the readable steps.
 * `from` is the current step and is never returned itself.
 * - `line`: `event = 1` steps at `file_id:line`.
 * - `breakpoint`: `event = 1` steps at any of `breakpoints`.
 * - `step_over`: next step with `depth <= depth(from)`.
 * - `step_out`: next step with `depth < depth(from)`.
 */
export type FindQuery =
  | { kind: "line"; direction: "next" | "prev"; file_id: number; line: number; from: number }
  | { kind: "breakpoint"; direction: "next" | "prev"; breakpoints: SourceLine[]; from: number }
  | { kind: "step_over"; from: number }
  | { kind: "step_out"; from: number };

export interface CallRow {
  id: number;
  /** 0 for the entry module call (id 1). */
  parent: number;
  func: string;
  file_id: number;
  line: number;
  start_step: number;
  /** `null` while the call is running. It alone tells whether the call has ended. */
  end_step: number | null;
  /** repr string. `null` while running and also when the call ended by an exception unwind. */
  ret: string | null;
  /** Number of direct children visible so far (computed by Rust). */
  child_count: number;
}
export interface CallsPage {
  calls: CallRow[];
  /** Number of children of `parent`. */
  total: number;
}

export interface ProjectFiles {
  files: string[];
  /** There are more than 5000 files: the list is cut. */
  truncated: boolean;
}

/** An interpreter that `list_interpreters` offers. `path` is as found (absolute, not resolved to a base Python). */
export interface Interpreter {
  path: string;
  /** `[major, minor, micro]`. */
  version: [number, number, number];
  source: "app" | "path" | "project" | "conda" | "py";
}

/** A package of the app environment. */
export interface PipPackage {
  name: string;
  version: string;
}

/** A line of pip's output (stdout or stderr) during `pip_install`. */
export type PipEvent = { t: "line"; text: string };

/** A newer version found in the update manifest. `installable` is false for deb and rpm installs. */
export interface UpdateInfo {
  version: string;
  notes: string | null;
  /** The manifest's `pub_date`, RFC 3339. */
  date: string | null;
  installable: boolean;
}

export interface PipResult {
  status: "ok" | "failed" | "cancelled";
  /** Exit code of pip; `null` when it was killed. */
  code: number | null;
  /** Pip's last `ERROR:` line when it failed; `null` otherwise. */
  message: string | null;
}

export interface CallStep {
  id: number;
  /** 0 for the root call. */
  parent: number;
  /** Number of children of `parent` with a smaller id: the position of this call in `get_calls`. */
  offset: number;
}

export interface ExceptionRow {
  step: number;
  type: string;
  message: string;
  traceback: string;
  /**
   * One row per user frame the exception passes through, plus one on the uncaught step.
   * True if caught in or above the frame of this row. Can change until `done`.
   */
  caught: boolean;
  /** Step where the exception was raised: the same for every row of one propagation, in any order of the rows. */
  origin: number;
}

/** An exception row without its traceback (`get_exceptions_at`). */
export type ExceptionSummary = Omit<ExceptionRow, "traceback">;

/** One propagation of one exception: the rows of `get_exceptions` with the same `origin`. */
export interface ProblemGroup {
  /** Step where the exception was raised. */
  origin: number;
  first_step: number;
  last_step: number;
  type: string;
  message: string;
  /** From the last row of the group. Can change until `done`. */
  caught: boolean;
  /** Number of rows: the user frames the exception passed through, plus the uncaught step. */
  frames: number;
}
export interface Problems {
  /** In the order the exceptions were first raised. */
  groups: ProblemGroup[];
  total: number;
  /** The final group, only when the last readable step is event 4 and its row is in. */
  uncaught: ProblemGroup | null;
}

export interface OutputChunk {
  step: number;
  /** 1 stdout, 2 stderr. */
  stream: 1 | 2;
  text: string;
}
export interface OutputPage {
  chunks: OutputChunk[];
  /** Number of chunks with `step <= upto`. */
  total: number;
}

export interface TraceFile {
  id: number;
  /** Absolute path as the interpreter saw it. */
  path: string;
  source: string;
}

// ---------------------------------------------------------------------------
// Run configuration and events
// ---------------------------------------------------------------------------

export type RunId = number;

export interface RunConfig {
  /** Absolute path of the Python executable. */
  interpreter: string;
  /** Absolute path of the entry file. It must be saved on disk. */
  entry: string;
  /**
   * Absolute project root. For a single file, the file's folder. It is also the working
   * directory of the tracer process, so relative `open()` paths behave as with `python file.py`.
   */
  root: string;
  /** Trace only the entry file. */
  single_file: boolean;
  /** User arguments, after `--`. */
  args: string[];
  /** Step threshold. 0 means none. */
  limit: number;
  /** Container preview size (default 100). */
  preview: number;
  primitives: "inline" | "heap";
  show_stdlib: boolean;
  /** Directory names or root-relative paths. */
  exclude: string[];
  /**
   * SHA-256 (lowercase hex) of the UTF-8 text of the entry file that the UI verified. The tracer reads the file once
   * and refuses any other content with `done{status: "source_changed"}` before running it. Leave it out to skip the check.
   */
  entry_sha256?: string;
}

export type DoneStatus =
  | "ok"
  | "exception"
  | "syntax_error"
  /** The entry file is not the one that `RunConfig.entry_sha256` names: nothing ran, no steps. */
  | "source_changed"
  | "limit"
  | "error"
  /** `stop_run` killed the process. */
  | "stopped"
  /** The tracer process died without sending `done`. */
  | "crashed";

export type RunEvent =
  /** Steps `idx < steps` are readable. */
  | { t: "progress"; steps: number }
  | { t: "input_request"; prompt: string }
  /** The tracer is paused. Answer with `continue_run` or `stop_run`. */
  | { t: "limit_reached"; steps: number }
  /** Sent once. No more steps follow, but `raw_output` can still arrive while the process lives. */
  | {
      t: "done";
      status: DoneStatus;
      /** Readable steps. */
      steps: number;
      /** `syntax_error` only: `SyntaxError.lineno` and `.offset` (1-based), null when unknown. */
      line?: number | null;
      col?: number | null;
      message?: string;
      /** `ok` only, and only when the program ended with `SystemExit`: its exit code. */
      exit_code?: number;
    }
  /** Text the tracer process wrote on stderr (raw fd 1/2 writes, internal tracebacks). */
  | { t: "raw_output"; text: string }
  /** Failure on the Rust side. A `done` with status `error` follows. */
  | { t: "error"; message: string };

// ---------------------------------------------------------------------------
// Commands. `args` are the keys passed to `invoke(name, args)`. A failed command rejects
// with a plain string.
// ---------------------------------------------------------------------------

export interface Commands {
  start_run: { args: { cfg: RunConfig; onEvent: Channel<RunEvent> }; result: RunId };
  stop_run: { args: { runId: RunId }; result: null };
  /** Refuses every `start_run` that arrived before this call and has not spawned its process yet. */
  cancel_start: { args: Record<never, never>; result: null };
  /** Kills the run and deletes its trace: the run id is invalid afterwards. */
  close_run: { args: { runId: RunId }; result: null };
  /** `null` means EOF. */
  send_input: { args: { runId: RunId; value: string | null }; result: null };
  /** `limit` is an absolute step count: 0 (none) or greater than the step count of the pause. */
  continue_run: { args: { runId: RunId; limit: number }; result: null };
  /** Half-open range `[from, to)`. */
  get_steps: { args: { runId: RunId; from: number; to: number }; result: StepBatch };
  /** Chunks with `step <= upto`, in write order, paginated. `limit` is capped at 10000. */
  get_output: {
    args: { runId: RunId; upto: number; offset: number; limit: number };
    result: OutputPage;
  };
  /** `breakpoints` adds the per-bucket `breakpoint` flag; leave it out to skip that scan. */
  get_timeline: { args: { runId: RunId; buckets: number; breakpoints?: SourceLine[] }; result: Timeline };
  find_step: { args: { runId: RunId; query: FindQuery }; result: number | null };
  /** Children of `parent`, by id. `limit` is capped at 10000. */
  get_calls: {
    args: { runId: RunId; parent: number; offset: number; limit: number };
    result: CallsPage;
  };
  /** The calls from the root to `callId`, each with the `get_calls` offset that shows it among its siblings. `[]` for an unknown id or a module scope frame id. */
  locate_call: { args: { runId: RunId; callId: number }; result: CallStep[] };
  get_exceptions: { args: { runId: RunId }; result: ExceptionRow[] };
  /** The latest row of each of `steps` that has one, without traceback. At most 10000 steps. */
  get_exceptions_at: { args: { runId: RunId; steps: number[] }; result: ExceptionSummary[] };
  /** Groups of exception rows by origin, without tracebacks, paginated. `limit` is capped at 10000. */
  get_problems: { args: { runId: RunId; offset: number; limit: number }; result: Problems };
  /** Full traceback of the last row of the group raised at step `origin` (`ProblemGroup.origin`); `null` if no group starts there. */
  get_traceback: { args: { runId: RunId; origin: number }; result: string | null };
  get_files: { args: { runId: RunId }; result: TraceFile[] };
  /** Absolute path of the app environment's Python: the default `RunConfig.interpreter`. */
  get_app_interpreter: { args: Record<never, never>; result: string };
  /** Pythons 3.9 or newer to run with, probed (5 s each, in parallel): the app environment first (listed while it is still being prepared), then `python3` and `python` in the PATH folders, `py -0p` (Windows), `<root>/.venv` and `<root>/venv`, and the conda environments. One entry per `(sys.prefix, version)`, the first kept. `root` is the absolute project folder, or `null`. */
  list_interpreters: { args: { root: string | null }; result: Interpreter[] };
  /** The packages installed in the app environment (`pip list`), created first if needed. Rejects with the last error line of pip, or after 30 s. */
  pip_list: { args: Record<never, never>; result: PipPackage[] };
  /** Installs the packages of `spec` (space separated PEP 508 names with optional extras and versions; no URL, path or option) into the app environment, streaming pip's output. One at a time; rejects while a run is live or a `start_run` is pending, and `start_run` with the app interpreter rejects while it runs. Rejects with `update_running` while an update is installed (until the app restarts), and so does `start_run`. Failure of pip is a `failed` result, not a rejection. */
  pip_install: { args: { spec: string; onEvent: Channel<PipEvent> }; result: PipResult };
  /** Kills the running `pip_install`, which then resolves `cancelled`. Does nothing when none runs. */
  pip_cancel: { args: Record<never, never>; result: null };
  /** The `.py` files under the absolute folder `root`, as sorted relative paths with `/`. Skips folders whose name starts with `.` (`.venv`, `.git`, `.cache`, ...) and `venv`, `env`, `site-packages`, `dist-packages`, `__pycache__` and `node_modules`; at most 5000 (`truncated`). */
  list_project_files: { args: { root: string }; result: ProjectFiles };
  /** Replaces the file at the absolute `path` with `text` whole or not at all: a failed save leaves the old file. */
  write_text_file_atomic: { args: { path: string; text: string }; result: null };
  /** The fields of `settings.json` or `session.json` (`name`: `settings` or `session`) in the app data folder, read from the file now; `{}` when it is missing or not a JSON object. */
  kv_read: { args: { name: string }; result: Record<string, unknown> };
  /** Removes the fields in `remove`, then sets the fields of `set`, in the file as it is on disk, under a lock (src-tauri/src/kv.rs): only those fields change. */
  kv_update: { args: { name: string; set: Record<string, unknown>; remove: string[]; merge?: Record<string, Record<string, unknown>> }; result: null };
  /** The update the check at start found, or `null`: no update, no check yet (debug builds never check), or a check that failed. */
  get_update_status: { args: Record<never, never>; result: UpdateInfo | null };
  /** Downloads the update the user confirmed, checks its signature and replaces the app (`null`). When the manifest now offers another version, nothing is downloaded and that offer is returned (it also replaces the one `get_update_status` gives) for a new confirmation. After a successful install (`null`) it ends the run and restarts the app (on Windows the plugin exits the app itself). Rejects with the coded `update_not_installable` on a deb or rpm install, with `update_other_instances` on Windows while another Stepscope window is open, with `run_active` or `install_running` while a run is live or starting, pip is installing or another update is running (nothing is downloaded), and with `update_failed {detail}` when the download, the signature check or the install fails. */
  install_update: { args: Record<never, never>; result: UpdateInfo | null };
}
