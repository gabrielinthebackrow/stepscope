# Stepscope IPC contract

Normative contract between the React frontend and the Rust core. The TypeScript form is [src/trace/types.ts](../src/trace/types.ts) (types and the `Commands` map). It is checked against the tracer fixtures by `src/trace/types.contract.test.ts`. Sources: TDD 4.4, 4.6, 4.7, 5.1, the tracer in `tracer/` and `fixtures/traces/`. Where the TDD and this file differ, this file wins (differences are listed at the end).

## Conventions

- **Shared request examples**: `fixtures/ipc/run-config.json` and `fixtures/ipc/find-queries.json` hold the exact `RunConfig` and `FindQuery` objects the controller sends. `src/controller.test.tsx` asserts the frontend sends them and `src-tauri/tests/ipc.rs` deserializes them, so a renamed key on one side fails a test.

- **Command arguments**: passed as one object to `invoke(name, args)`. Their names are camelCase (`runId`, `onEvent`): Tauri converts the Rust snake_case parameter names (`run_id`, `on_event`).
- **JSON fields inside arguments and results**: always snake_case (`file_id`, `max_depth`), the same names the tracer writes. Tauri does not convert nested fields, so Rust structs must not use `rename_all = "camelCase"`.
- **Errors**: a failed command rejects with a plain string (Rust `Result<T, String>`). Unknown or stale `runId` rejects with `"unknown run"`.
- **Run ids**: `RunId` is a number, increasing from 1 in each app process. Only one run is active per process. `start_run` deletes the previous trace of that process, so queries with an older id reject.
- **Booleans**: JSON `true`/`false` everywhere. Rust converts the 0/1 columns `steps.keyframe` and `exceptions.caught`.
- **Readable steps**: every query only sees steps with `idx < N`, where `N` is the last `progress` value (or the final count after `done`). Rows of `calls`, `output`, `exceptions` are filtered the same way (`start_step`, `step` < N). Rust reads the database on read-only connections and never reads steps past the committed `progress`. Some columns of rows that are already visible are updated in place by the tracer: `calls.end_step`, `calls.ret` and `exceptions.caught` change until `done` (a call that ends after `N` shows `end_step >= N` once it is committed). The UI must re-query calls and exceptions on every `progress` and not cache their state during a live run.
- **Before the first `progress`** (`N = 0`, including a `syntax_error` run): the database file may not exist yet. `get_files`, `get_calls`, `get_exceptions`, `get_output` and `find_step` return empty results (`[]`, `{calls: [], total: 0}`, `{chunks: [], total: 0}`, `null`), never an error. `get_timeline` returns `{steps: 0, buckets: []}`, and `get_steps` rejects.
- **Protocol version**: the tracer's `PROTOCOL_VERSION` is 1 (`tracer/stepscope_tracer/__init__.py`). Rust checks it against `hello`.
- **Step events**: 0 call, 1 line, 2 return, 3 exception, 4 uncaught (always the last step, only with status `exception`).
- **Database**: `<app_cache>/runs/<pid>/<run_id>.sqlite` (`pid` is the app process id), schema in TDD 4.7. Rust owns the path. The path must be unique per app process, because several copies of the app can run at once and run ids restart at 1 in each. Startup cleanup (TDD 5.3) deletes only `runs/<pid>` folders whose process is gone, never those of a live process. Closing the app deletes its own folder.

## Commands

| Command | JS arguments | Result |
|---|---|---|
| `start_run` | `cfg: RunConfig`, `onEvent: Channel<RunEvent>` | `RunId` |
| `stop_run` | `runId` | `null` |
| `close_run` | `runId` | `null` |
| `send_input` | `runId`, `value: string \| null` | `null` |
| `continue_run` | `runId`, `limit: number` | `null` |
| `get_steps` | `runId`, `from`, `to` | `StepBatch` |
| `get_output` | `runId`, `upto`, `offset`, `limit` | `OutputPage` |
| `get_timeline` | `runId`, `buckets` | `Timeline` |
| `find_step` | `runId`, `query: FindQuery` | `number \| null` |
| `get_calls` | `runId`, `parent`, `offset`, `limit` | `CallsPage` |
| `get_exceptions` | `runId` | `ExceptionRow[]` |
| `get_files` | `runId` | `TraceFile[]` |
| `get_app_interpreter` | none | `string` |

`get_app_interpreter` returns the absolute path of the Python of the app environment, the default `RunConfig.interpreter` until interpreter discovery lands (F13, F14).

Reserved, not implemented, do not use: `list_interpreters`, `pip_list`, `pip_install`. Their shapes are defined when the feature lands (TDD 5.1, 5.2).

### Run lifecycle

`RunConfig` (the `cfg` argument), all fields required: `interpreter` (absolute path of the Python executable), `entry` (absolute path of the entry file, saved on disk), `root` (absolute project root, the entry's folder for a single file), `single_file` (boolean), `args` (string array, user arguments after `--`), `limit` (step threshold, 0 means none), `preview` (container preview size, default 100), `primitives` (`"inline"` or `"heap"`), `show_stdlib` (boolean), `exclude` (string array of directory names or root-relative paths).

- **`start_run(cfg, onEvent)`**: kills the previous tracer process tree if it is still alive (even after its `done`), deletes the previous trace, spawns `<interpreter> -X utf8 -u run.py --db ... --root ... --entry ... --limit ... --preview ... --primitives ... [--show-stdlib] [--exclude d]... [--single-file] -- <args>` with `cfg.root` as the working directory of the process (like `python file.py` run from the project), and returns the new `RunId` right away. Events then arrive on `onEvent`. If spawning fails, the command still resolves, and the events are `error` then `done{status:"error", steps:0}`. If the process cannot be started because `cfg` is malformed (relative path, missing entry file), the command rejects instead.
- **`stop_run(runId)`**: kills the tracer process and everything it started (subprocesses, multiprocessing workers) whenever it is still alive, even after `done`: a program can keep a non-daemon thread running after the tracer sent `done`. The tree is killed through a new process group or session and `killpg` on Unix, and a Job Object on Windows. Forwarding of `raw_output` and the cleanup of a run never wait for the stderr pipe to reach EOF, because a surviving child keeps it open. The `done` event has status `stopped`, unless `done` was already sent. Then no second `done` is sent and the command just resolves. Closing the app kills the process tree the same way. **UI rule**: there is no event for the process exit, so the UI keeps Stop enabled for as long as the run exists (also after `done`), and a Stop after `done` is allowed to do nothing visible. Committed steps stay readable. At a `limit_reached` pause this is also how the user chooses "stop".
- **`close_run(runId)`**: the tab of the run was closed, or its trace is discarded. Kills the process tree like `stop_run`, even after `done`, and deletes the trace. The `RunId` is invalid afterwards: every later command with it rejects. Rejects if the run is not the current one. The UI calls it when the entry tab is closed and on "Discard trace and edit".
- **`send_input(runId, value)`**: answers an `input_request` (the line without the newline). `null` is EOF. Rejects if the run is not waiting for input.
- **`continue_run(runId, limit)`**: resumes a `limit_reached` pause. `limit` is an absolute step count, not an increment: it must be `0` (no limit) or greater than the step count of the pause (F11 doubling sends `2 * steps`). Rejects if the run is not paused or if `limit` is not greater than that count, since the tracer would pause again after one step.

### Reading the trace

- **`get_steps(runId, from, to)`**: half-open range `[from, to)`. Rejects if `from >= to` or `from >= N`. `to` is clamped to `N`. Returns `StepBatch`: `keyframe_idx` is the greatest keyframe index `<= from`, and `steps` holds every step from `keyframe_idx` (inclusive) to `to` (exclusive), ascending and contiguous. Each `StepRecord` is the row metadata plus `data`, the decompressed payload. Rust passes the JSON through without parsing it (`RawValue`). The first record is always a keyframe. A client rebuilds step `n` as in `tracer/tests/reconstruct.py`.
- **`get_output(runId, upto, offset, limit)`**: `chunks` with `step <= upto`, in write order. `total` is the chunk count for that `upto`. `limit` is capped at 10000.
- **`get_timeline(runId, buckets)`**: bucket `i` of `n = min(buckets, N)` covers steps `[floor(i*N/n), floor((i+1)*N/n))`. Rejects `buckets = 0`. With `N = 0` returns `{steps: 0, buckets: []}`.
- **`find_step(runId, query)`**: `query` is tagged by `kind`: `{kind: "line", direction, file_id, line, from}`, `{kind: "breakpoint", direction, breakpoints, from}` (`breakpoints` is an array of `{file_id, line}`), `{kind: "step_over", from}`, `{kind: "step_out", from}`. `direction` is `"next"` or `"prev"`. Returns a step index or `null`. `from` itself is never returned. `step_over` and `step_out` read the depth from step `from`.
  - `line`: nearest step before (`prev`) or after (`next`) `from` with event 1 at `file_id:line`.
  - `breakpoint`: the same for any line in `breakpoints`. An empty list returns `null`.
  - `step_over`: first step after `from` with `depth <= depth(from)`.
  - `step_out`: first step after `from` with `depth < depth(from)`.
- **`get_calls(runId, parent, offset, limit)`**: direct children of call `parent`, ordered by `id`. `parent = 0` returns the entry module call (id 1). `total` is the child count of `parent`. Each row carries `child_count` so the tree can show an expander. `limit` is capped at 10000.
- **`get_exceptions(runId)`**: all rows of the `exceptions` table, in write order. The tracer writes one row for each user frame the exception passes through (the `step` is that frame's exception step), plus one more row on the final `uncaught` step. One raised exception therefore gives several rows: in `fixtures/traces/exception.json` a caught `IndexError` has 2 rows and the uncaught one has 3. To list problems, group consecutive rows with equal `type` and `message` where the later `traceback` contains the frame lines of the earlier one: the last row of a group has the full traceback. `caught` is relative to the frame of that row: true if the exception was caught in or above that frame. It can change until `done`, so a group is final only after `done`.
- **`get_files(runId)`**: the `files` table. `file_id` in steps, frames, calls and queries refers to `TraceFile.id`. The tracer registers a file when it first traces it and commits the row with the batch, so every `file_id` of a readable step is present. Call again after `progress` to get files imported later.

## Channel events (`RunEvent`)

Tagged by `t`, like the tracer messages. Rust does not wait for the process to exit before forwarding `done` (a leftover thread can keep the process alive), so `raw_output` may arrive after `done`.

| `t` | Fields | Meaning |
|---|---|---|
| `progress` | `steps` | Steps `idx < steps` are readable. Sent after each tracer commit, the last one included. |
| `input_request` | `prompt` | The program waits for a line. Answer with `send_input`. |
| `limit_reached` | `steps` | The tracer is paused at the step threshold. Answer with `continue_run` or `stop_run`. |
| `done` | `status`, `steps`, optional `line`, `col`, `message`, `exit_code` | Sent exactly once. After it no more steps arrive, but the process can still be alive and `raw_output` can still follow. |
| `raw_output` | `text` | Text from the tracer's stderr: raw fd writes, internal tracebacks. Not tied to a step. Arrives in chunks of whole reads, not lines. |
| `error` | `message` | Rust-side failure. Always followed by `done{status:"error"}`. |

`done.status`: the tracer values `ok`, `exception`, `syntax_error`, `limit`, `error`, plus two from Rust: `stopped` (after `stop_run`) and `crashed` (process ended without `done`). `steps` is the readable step count. `line`, `col` (can be `null`) and `message` appear only for `syntax_error`. `exit_code` appears only for `ok` when the program ended through `SystemExit` (`sys.exit()` gives 0). A normal end is exactly `{t, status, steps}`. `limit` is passed through from the tracer. `stop_run` kills, so the UI normally sees `stopped`.

The tracer's `hello` message is consumed by Rust (protocol version check) and is not forwarded. On a version mismatch Rust first kills the process (tree), then emits `error` and `done{status:"error", steps:0}`.

## State payload

These types come straight from the tracer. Their field names and meaning are in `types.ts`. The points that are easy to miss:

- **Keyframe** `{frames: Frame[], heap}` is at step 0 and every 200th step. **Delta** has the optional keys `frames` (fid list), `fset`, `hset`, `hdel`, applied in this order. `fset` is keyed by fid and `hset` by oid, both as JSON strings. `hdel` holds numbers, so delete with `String(oid)`.
- **Value** is one of `{v}`, `{r}`, `{f}`. An int beyond 2^53 is `{v: "<digits>", t: "int", len}`. A string over 1000 chars is `{v: <first 1000>, len}`. A finite float with an integral value is `{v: 5.0, t: "float"}`: `JSON.parse` turns `5.0` into `5`, so without the tag the reader cannot tell it from the int `5`. Other floats have no `t`.
- **HeapObject** kinds (`k`): `list`, `tuple`, `set`, `frozenset`, `dict`, `instance`, `class`, `function`, `generator`, `range`, `bytes`, `int`, `float`, `str` (only with `primitives: "heap"`; the same fields as an inline Value, so a non-finite float is `{k: "float", f: "inf"}` without `v`), `ndarray`, `dataframe`, `series`, `opaque`. A deque is a `list` with `cls: "deque"`. Subclasses of builtin containers add `cls` and, when non-empty, `attrs`. Exceptions and bound methods are `opaque`.
- A `ret` on a frame appears only on a return step that is not an exception unwind.
- Containers show at most `preview` items and report the real `len`.
- `opaque.attrs` values are never references and are cut down compared with frame values: a string is cut to 100 chars without `len`, and anything that is not a bool, `None`, a finite float (tagged `t: "float"` when integral, as above), an int within 2^53 or a string is `{v: "<Type>", t: "obj"}`. That includes an int beyond 2^53 (`{v: "<int>", t: "obj"}`, no digits) and a non-finite float (`{v: "<float>", t: "obj"}`, no `f`).
- Previews of `ndarray`, `dataframe` and `series` hold plain JSON cells. Non-finite floats arrive as strings.

## Differences from the TDD

- The trace path has a per-process `<pid>` folder and startup cleanup spares live processes (TDD 4.7 and 5.3 say `runs/<run_id>.sqlite` and delete all leftovers).
- `get_files` is added: `file_id` has no other source for the path or text of a file.
- `find_step` takes one tagged `query` object, and step over and step out read the depth from `from`.
- `get_calls` rows carry `child_count`, and `get_calls` returns `total`.
- `get_output` has `offset` and `limit` (the TDD says "paginated"). `get_timeline` flags are named `exception`, `output`, `call`.
- `done` statuses `stopped` and `crashed`, the `exit_code` field, and the events `raw_output` and `error` are specified here.

## Command rules to test in the Rust phase

No test covers these yet (there is no Rust implementation). The Rust tests must cover each one:

- `get_files`, `get_calls`, `get_exceptions`, `get_output` and `find_step` return empty results, not an error, while `N = 0`, also when the database does not exist yet.
- `continue_run` rejects a non-zero `limit` that is not greater than the step count of the pause.
- A process that ends without `done` gives `done{status:"crashed"}` with the readable step count.
- A `hello` with another protocol version kills the process, then emits `error` and `done{status:"error", steps:0}`.
- `stop_run`, `start_run` and app close kill the whole process tree: a subprocess started by the program dies too, and run cleanup does not wait for stderr EOF while such a child holds the pipe.
- Unknown or stale `runId` rejects with `"unknown run"`, for every command taking `runId`.
- `stop_run` after `done` kills the process if it is still alive (test with a program that keeps a non-daemon thread running), sends no second `done`, and resolves. `start_run` and app close kill a still-alive previous process the same way.
- `raw_output` may arrive after `done`.
- `stop_run` after `done` when the process already exited resolves and sends no second `done`. `stop_run` on a live run gives `done{status:"stopped"}` and keeps committed steps readable.
- `send_input` rejects when the run is not waiting for input. `null` acts as EOF.
- `continue_run` rejects when the run is not paused at `limit_reached`.
- `get_steps` rejects `from >= to` and `from >= N`, clamps `to` to `N`, and starts at the keyframe `<= from`.
- `get_timeline` rejects `buckets = 0`. `get_output` and `get_calls` cap `limit` at 10000.
- `start_run` rejects a malformed `cfg` (relative path, missing entry), and on spawn failure emits `error` then `done{status:"error"}`.
- The tracer process runs with `cfg.root` as its working directory.
- Two app processes use different trace folders. Startup cleanup in one never deletes the live trace of the other.

## Open points for the implementers

- A run needs the entry file saved on disk: unsaved buffers are not supported by `start_run`.
- `stop_run` always kills. The tracer's graceful `stop` (status `limit`) is not used by Rust.
