# Stepscope IPC contract

Normative contract between the React frontend and the Rust core. The TypeScript form is [src/trace/types.ts](../src/trace/types.ts) (types and the `Commands` map). It is checked against the tracer fixtures by `src/trace/types.contract.test.ts`. Sources: TDD 4.4, 4.6, 4.7, 5.1, the tracer in `tracer/` and `fixtures/traces/`. Where the TDD and this file differ, this file wins (differences are listed at the end).

## Conventions

- **Shared request examples**: `fixtures/ipc/run-config.json` and `fixtures/ipc/find-queries.json` hold the exact `RunConfig` and `FindQuery` objects the controller sends. `src/controller.test.tsx` asserts the frontend sends them and `src-tauri/tests/ipc.rs` deserializes them, so a renamed key on one side fails a test.

- **Command arguments**: passed as one object to `invoke(name, args)`. Their names are camelCase (`runId`, `onEvent`): Tauri converts the Rust snake_case parameter names (`run_id`, `on_event`).
- **JSON fields inside arguments and results**: always snake_case (`file_id`, `max_depth`), the same names the tracer writes. Tauri does not convert nested fields, so Rust structs must not use `rename_all = "camelCase"`.
- **Errors**: a failed command rejects with a plain string (Rust `Result<T, String>`). Unknown or stale `runId` rejects with `"unknown run"`.
- **Run ids**: `RunId` is a number, increasing from 1 in each app process. Only one run is active per process. `start_run` deletes the previous trace of that process, so queries with an older id reject.
- **Booleans**: JSON `true`/`false` everywhere. Rust converts the 0/1 columns `steps.keyframe` and `exceptions.caught`.
- **Readable steps**: every query only sees steps with `idx < N`, where `N` is the last `progress` value (or the final count after `done`). Rows of `calls`, `output`, `exceptions` are filtered the same way (`start_step`, `step` < N). Rust reads the database on read-only connections and never reads steps past the committed `progress`. Some columns of rows that are already visible are updated in place by the tracer: `calls.end_step`, `calls.ret` and `exceptions.caught` change until `done` (a call that ends after `N` shows `end_step >= N` once it is committed). The UI must re-query calls on every `progress`, and the `caught` flag of an exception row only once the run is done (`get_exceptions_at` on the rows it shows); it must not cache their state during a live run. When the run ends (`done`, `stopped`, `crashed`) Rust sets `N` to the number of steps committed in the database, read once the process is gone. That can exceed the last `progress` (a commit whose notice was lost or still queued) or fall short of what the tracer claims (a failed write). If the database cannot be read then, `N` stays at the last `progress`.
- **Before the first `progress`** (`N = 0`, including a `syntax_error` run): the database file may not exist yet. `get_files`, `get_calls`, `get_exceptions`, `get_exceptions_at`, `get_output` and `find_step` return empty results (`[]`, `{calls: [], total: 0}`, `{chunks: [], total: 0}`, `null`), never an error. `get_timeline` returns `{steps: 0, buckets: []}`, and `get_steps` rejects.
- **Protocol version**: the tracer's `PROTOCOL_VERSION` is 1 (`tracer/stepscope_tracer/__init__.py`). Rust checks it against `hello`.
- **Step events**: 0 call, 1 line, 2 return, 3 exception, 4 uncaught (always the last step, only with status `exception`).
- **Database**: `<app_cache>/runs/<pid>/<run_id>.sqlite` (`pid` is the app process id), schema in TDD 4.7. Rust owns the path. The path must be unique per app process, because several copies of the app can run at once and run ids restart at 1 in each. Startup cleanup (TDD 5.3) deletes only `runs/<pid>` folders whose process is gone, never those of a live process. Closing the app deletes its own folder.

## Commands

| Command | JS arguments | Result |
|---|---|---|
| `start_run` | `cfg: RunConfig`, `onEvent: Channel<RunEvent>` | `RunId` |
| `stop_run` | `runId` | `null` |
| `cancel_start` | none | `null` |
| `close_run` | `runId` | `null` |
| `send_input` | `runId`, `value: string \| null` | `null` |
| `continue_run` | `runId`, `limit: number` | `null` |
| `get_steps` | `runId`, `from`, `to` | `StepBatch` |
| `get_output` | `runId`, `upto`, `offset`, `limit` | `OutputPage` |
| `get_timeline` | `runId`, `buckets`, `breakpoints: SourceLine[]` (optional) | `Timeline` |
| `find_step` | `runId`, `query: FindQuery` | `number \| null` |
| `get_calls` | `runId`, `parent`, `offset`, `limit` | `CallsPage` |
| `get_exceptions` | `runId` | `ExceptionRow[]` |
| `get_exceptions_at` | `runId`, `steps: number[]` | `ExceptionSummary[]` |
| `get_files` | `runId` | `TraceFile[]` |
| `get_app_interpreter` | none | `string` |
| `write_text_file_atomic` | `path`, `text` | `null` |

`get_app_interpreter` returns the absolute path of the Python of the app environment, the default `RunConfig.interpreter` until interpreter discovery lands (F13, F14).

`write_text_file_atomic` saves a file for the editor: `text` goes to a synced temporary file in the folder of `path`, which then replaces the file in one rename. A failed save rejects with `cannot write <path>: <reason>` and leaves the old file as it was and no temporary file. `path` must be absolute; a symlink is written through, the mode of an existing file is kept, a file the user cannot write (tested by opening it for writing, not by its mode bits) is refused. If the folder does not allow a temporary file (permission denied or read-only filesystem) but the file is writable, it is rewritten in place and the old bytes are put back on failure; a crash in the middle of that write can leave a partial file. It replaces the fs plugin's `writeTextFile`, which truncates the file before writing. The command is not limited to the plugin's scope (the window only loads the app's own pages).

Reserved, not implemented, do not use: `list_interpreters`, `pip_list`, `pip_install`. Their shapes are defined when the feature lands (TDD 5.1, 5.2).

### Run lifecycle

`RunConfig` (the `cfg` argument), all fields required except `entry_sha256`: `interpreter` (absolute path of the Python executable), `entry` (absolute path of the entry file, saved on disk), `root` (absolute project root, the entry's folder for a single file), `single_file` (boolean), `args` (string array, user arguments after `--`), `limit` (step threshold, 0 means none), `preview` (container preview size, default 100), `primitives` (`"inline"` or `"heap"`), `show_stdlib` (boolean), `exclude` (string array of directory names or root-relative paths). `entry_sha256` is optional: the SHA-256 (lowercase hex) of the entry file as the UI verified it, taken over the UTF-8 text without a byte order mark. Rust passes it to the tracer as `--entry-sha256`. The tracer reads the entry file once, compares the digest (a byte order mark is not counted), and compiles and stores as the source of the file those same bytes. A file that differs (saved by someone else after the UI's check) is refused before any of its code runs: `done{status: "source_changed", steps: 0}`, no trace, and the UI opens the file conflict dialog. Without `entry_sha256` nothing is checked.

- **`start_run(cfg, onEvent)`**: kills the previous tracer process tree if it is still alive (even after its `done`), deletes the previous trace, spawns `<interpreter> -X utf8 -u run.py --db ... --root ... --entry ... --limit ... --preview ... --primitives ... [--show-stdlib] [--exclude d]... [--single-file] -- <args>` with `cfg.root` as the working directory of the process (like `python file.py` run from the project), and returns the new `RunId` right away. Events then arrive on `onEvent`. If spawning fails, the command still resolves, and the events are `error` then `done{status:"error", steps:0}`. If the process cannot be started because `cfg` is malformed (relative path, missing entry file), because the app is closing, because `cancel_start` came before the process was spawned, or because a newer `start_run` arrived, the command rejects instead. A process that cannot be put in its process tree (on Windows, the Job Object cannot be created, configured or assigned) is killed and reaped before it runs a line: the events are `error` with the OS error, then `done{status:"error", steps:0}`, like a failed spawn. Windows creates the process suspended and resumes it only once it is in the job, so no descendant can start outside it.
- **`stop_run(runId)`**: kills the tracer process and everything it started (subprocesses, multiprocessing workers) whenever it is still alive, even after `done`: a program can keep a non-daemon thread running after the tracer sent `done`. The tree is killed through a new process group and `killpg` on Unix, and a Job Object on Windows. On Linux the kill also reaches descendants that left the group (`start_new_session=True`, double fork): every process whose environment carries the run's `STEPSCOPE_RUN` tag, and everything below it, is stopped and then killed. **Limit**: on macOS a descendant that left the group is not stopped, and on Linux neither is one that left the group, cleared its environment and lost its parent. Forwarding of `raw_output` and the cleanup of a run never wait for the stderr pipe to reach EOF, because a surviving child keeps it open. Rust records the stop before it signals, so the control reader cannot report `crashed` for it. It then waits (up to 5 s) until the tracer process is reaped, reads the committed step count from the database (see Readable steps) and sends exactly one `done` with status `stopped` and that count, unless `done` was already sent. Then no second `done` is sent and the command just resolves. Closing the app kills the process tree the same way. **UI rule**: Stop is enabled while the run is live (no `done` yet) and while a launch is pending (see `close_run`), and disabled after `done`: the UI sends no `stop_run` then. A non-daemon thread that outlives `done` is killed by closing the tab, by the next Run, or by closing the app. Committed steps stay readable. At a `limit_reached` pause this is also how the user chooses "stop".
- **`cancel_start()`**: Stop, closing the entry tab or a discard of a launch whose `start_run` has not spawned its process yet (it can spend seconds creating the app environment). Every `start_run` that arrived before this call is refused with a rejection, and the check is made again, in the same lock hold as the publication, right before the spawn, so a cancelled start never runs a line of the program. A `start_run` is also refused when a newer one arrived before it spawned: an older request never replaces a newer one. A run that already started is not touched: the UI closes it by its id with `close_run`. The UI sends the call also when it is not sure that `start_run` was sent; with nothing pending it does nothing.
- **`close_run(runId)`**: the tab of the run was closed, or its trace is discarded. Kills the process tree like `stop_run`, even after `done`, and deletes the trace. The `RunId` is invalid afterwards: every later command with it rejects. Rejects if the run is not the current one: the check and the removal are one step, so a stale close cannot kill a newer run. It resolves when the process was reaped (up to 5 s), the readers of its pipes were cancelled (a surviving child cannot keep them alive), the reads in flight ended (up to 5 s) and the database and its `-wal` and `-shm` files were deleted. Deleting is retried for 5 s, because on Windows a file that is still open cannot be deleted. What cannot be deleted is logged and stays in `runs/<pid>`, which the startup cleanup removes at the next start. A retired run (closed, or replaced by `start_run`) sends no event, in particular no `crashed`. The UI calls it when the entry tab is closed and on "Discard trace and edit". It also calls it with the id returned by a `start_run` whose launch was cancelled meanwhile (Stop, entry tab closed, discard, or a newer Run): the reply arrives late and the UI never attaches that run. The UI gives each Run a cancellation token before its first await, so Stop and Esc work while the file is read or saved, and a slower older Run never starts after a newer one; Stop during that preparation keeps the trace that is still shown. A Run clears the previous run from the UI before it launches, but keeps its id: if the launch is cancelled before `start_run` is called, or `start_run` rejects, the UI closes that previous run, which no one else would. A newer run replaces the old one in Rust, so the id is then unknown and the rejection is ignored.
- **`send_input(runId, value)`**: answers the oldest `input_request` that is still unanswered (the line without the newline). `null` is EOF. Several requests can be pending at once (one per thread that called `input()`): each call answers one, in the order the requests arrived. Rejects if none is pending.
- **`continue_run(runId, limit)`**: resumes a `limit_reached` pause. `limit` is an absolute step count, not an increment: it must be `0` (no limit) or greater than the step count of the pause (F11 doubling sends `2 * steps`). Rejects if the run is not paused or if `limit` is not greater than that count, since the tracer would pause again after one step. A pause and input requests can be pending together: `continue_run` answers only the pause and `send_input` only requests.

### Reading the trace

- **`get_steps(runId, from, to)`**: half-open range `[from, to)`. Rejects if `from >= to` or `from >= N`. `to` is clamped to `N`. Returns `StepBatch`: `keyframe_idx` is the greatest keyframe index `<= from`, and `steps` holds every step from `keyframe_idx` (inclusive) to `to` (exclusive), ascending and contiguous. Each `StepRecord` is the row metadata plus `data`, the decompressed payload. Rust passes the JSON through without parsing it (`RawValue`). The first record is always a keyframe. Rejects with `the trace is incomplete` if the database lacks a step of the range, never returns a short batch. A client rebuilds step `n` as in `tracer/tests/reconstruct.py`.
- **`get_output(runId, upto, offset, limit)`**: `chunks` with `step <= upto`, in write order. `total` is the chunk count for that `upto`, counted in the same read transaction as the page, so a page never holds more than `total - offset` chunks. `limit` is capped at 10000.
- **`get_timeline(runId, buckets)`**: bucket `i` of `n = min(buckets, N)` covers steps `[floor(i*N/n), floor((i+1)*N/n))`. Rejects `buckets = 0`. Each bucket has `max_depth`, `exception` (a step with event 3 or 4: caught or not), `uncaught` (a step of the final uncaught propagation: a row of `exceptions` with `caught = 0`, read when the last readable step is event 4 and kept once the row of that step is committed (the tracer commits the step slightly before its row), so always `false` while the run is live; `exception` is true there too), `output` and `call`. With `N = 0` returns `{steps: 0, buckets: []}`. Rust keeps a summary of the readable steps per run and extends it with what is new, so a refresh reads only new steps and concurrent refreshes share one scan (about 5 bytes per step in memory). Optional argument `breakpoints` (array of `{file_id, line}`): every bucket then also has `breakpoint`, true if a line event at one of those lines falls in it. Without the argument the field is absent, so existing callers are unchanged. The frontend sends the breakpoints of the tabs that the trace knows with every timeline request and draws the markers from these flags, so a hot loop is covered over the whole run (no `find_step` scan). It keeps one timeline request in flight, uses a reply only if it still matches the current run, width and breakpoint set, and asks again when steps arrived meanwhile or the request changed while a failing one was in flight (the same failed request is not retried on its own).
- **`find_step(runId, query)`**: `query` is tagged by `kind`: `{kind: "line", direction, file_id, line, from}`, `{kind: "breakpoint", direction, breakpoints, from}` (`breakpoints` is an array of `{file_id, line}`), `{kind: "step_over", from}`, `{kind: "step_out", from}`. `direction` is `"next"` or `"prev"`. Returns a step index or `null`. `from` itself is never returned. `step_over` and `step_out` read the depth from step `from`.
  - `line`: nearest step before (`prev`) or after (`next`) `from` with event 1 at `file_id:line`.
  - `breakpoint`: the same for any line in `breakpoints`. An empty list returns `null`.
  - `step_over`: first step after `from` with `depth <= depth(from)`.
  - `step_out`: first step after `from` with `depth < depth(from)`. At depth 1 (module level) the answer is `null` without a scan, since depth is never below 1.
- **`get_calls(runId, parent, offset, limit)`**: direct children of call `parent`, ordered by `id`. `parent = 0` returns the entry module call (id 1). `total` is the child count of `parent`. Each row carries `child_count` so the tree can show an expander. `limit` is capped at 10000.
- **`get_exceptions(runId)`**: all rows of the `exceptions` table, in write order. The tracer writes one row for each user frame the exception passes through (the `step` is that frame's exception step), plus one more row on the final `uncaught` step. One raised exception therefore gives several rows: in `fixtures/traces/exception.json` a caught `IndexError` has 2 rows and the uncaught one has 3. `origin` is the `step` of the row written where the exception was raised, the same for every row of one propagation (the first one has `origin == step`). Rows of other exceptions can come between them (a cleanup block that raises and catches its own exception), so group by `origin`, never by neighbouring rows, `type` or `message`: the last row of a group has the full traceback, and the line to underline for the uncaught exception is the line of the `origin` step of the last row. `caught` is relative to the frame of that row: true if the exception was caught in or above that frame. It can change until `done`, so a group is final only after `done`.
- **`get_exceptions_at(runId, steps)`**: for each of `steps` (at most 10000, the rest is ignored) that has a row, the latest row at that step as `{step, type, message, caught, origin}`, without `traceback`; other steps are left out. It is an indexed lookup (`exceptions(step)`), so its cost and reply size depend on `steps`, not on how many exceptions the run raised. The live UI uses it instead of `get_exceptions`: for the message of the selected exception step, for the final row of an uncaught exception (`caught == false`, its `origin` is the line to underline) and for the stderr chunks to colour. `get_exceptions` (with the tracebacks) is for on-demand use only: on a run with many caught exceptions it is megabytes.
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
| `error` | `message` | Rust-side failure, or the tracer's `storage_error` (`the trace could not be written: ...`). Always followed by `done{status:"error"}`, whose `steps` is the number of steps that are really in the database. |

`done.status`: the tracer values `ok`, `exception`, `syntax_error`, `source_changed`, `limit`, `error`, plus two from Rust: `stopped` (after `stop_run`) and `crashed` (process ended without `done`). `steps` is the readable step count. `line`, `col` (can be `null`) and `message` appear only for `syntax_error`. `exit_code` appears only for `ok` when the program ended through `SystemExit` (`sys.exit()` gives 0). A normal end is exactly `{t, status, steps}`. `limit` is passed through from the tracer. `stop_run` kills, so the UI normally sees `stopped`.

The tracer's `hello` message is consumed by Rust (protocol version check) and is not forwarded. On a version mismatch Rust first kills the process (tree), then emits `error` and `done{status:"error", steps:0}`.

## Tracer control messages

JSON lines between the tracer and Rust (TDD 4.6). Rust consumes them and forwards the `RunEvent`s above.

- **Tracer to Rust** (stdout): `hello {version, python}`, `progress {steps}`, `input_request {id, prompt}`, `limit_reached {steps}`, `storage_error {steps, message}`, `done {status, steps, ...}`.
- **Rust to tracer** (stdin): `input {id, value}`, `continue {limit}`, `stop`.
- **The control channel is private.** The tracer duplicates its stdin and stdout into descriptors only it owns (not inherited by child processes) and gives the program fd 1 = stderr and fd 0 = EOF (`/dev/null`). `open(0)` and `os.read(0, n)` return empty at once and never read a message or block. Raw stdin is not supported (TDD 4.6): only `input()` and `sys.stdin` reach the console input.
- **EOF is final.** After an `input` with `value: null` the tracer's `sys.stdin` stays at EOF: once the buffered text is read, every read (`input()`, `read`, `readline`, the binary view) ends without a new `input_request`, as the end of a native pipe.
- **No request for nothing.** A zero-size read (`readline(0)`, `read1(0)`, `readinto` of an empty buffer) returns empty at once, and a read of a closed `sys.stdin` (after `sys.stdin.close()`, which closes `sys.stdin.buffer` too) raises `ValueError` as natively: neither sends an `input_request`.
- **Several requests at once.** A program can have more than one thread in `input()`, and a step-limit pause can come while one waits. The tracer reads stdin in one place and routes each reply: `input` goes to the request with the same `id`, `continue` to the pause. `id` is a number, unique within the run, chosen by the tracer. Rust answers requests oldest first and echoes the `id` of the request it answers. A request without `id` (a tracer that predates this) is answered by an `input` without `id`.
- **`storage_error`**: sent once when a commit fails (disk full, I/O error) or when the database cannot be created (`steps` is 0, no `meta` or step exists). `steps` is the number of steps in the last commit that succeeded, `message` the database error text. The tracer then ends with `done{status:"error"}`. Rust emits `error` at once, and sets the readable count from the database when the run ends, so a wrong `steps` in `storage_error` or in `done` cannot make missing steps readable. After a `storage_error` a process that dies without `done` ends as `error`, not `crashed`, and a `done` with status `ok` is turned into `error`.

## State payload

These types come straight from the tracer. Their field names and meaning are in `types.ts`. The points that are easy to miss:

- **Keyframe** `{frames: Frame[], heap}` is at step 0 and every 200th step. **Delta** has the optional keys `frames` (fid list), `fset`, `hset`, `hdel`, applied in this order. `fset` is keyed by fid and `hset` by oid, both as JSON strings. `hdel` holds numbers, so delete with `String(oid)`.
- **Value** is one of `{v}`, `{r}`, `{f}`. An int beyond 2^53 is `{v: "<digits>", t: "int", len}`. A string over 1000 chars is `{v: <first 1000>, len}`. A finite float with an integral value is `{v: 5.0, t: "float"}`: `JSON.parse` turns `5.0` into `5`, so without the tag the reader cannot tell it from the int `5`. Other floats have no `t`.
- **HeapObject** kinds (`k`): `list`, `tuple`, `set`, `frozenset`, `dict`, `instance`, `class`, `function`, `generator`, `range`, `bytes`, `int`, `float`, `str` (only with `primitives: "heap"`; the same fields as an inline Value, so a non-finite float is `{k: "float", f: "inf"}` without `v`), `ndarray`, `dataframe`, `series`, `opaque`. A deque is a `list` with `cls: "deque"`. Subclasses of builtin containers add `cls` and, when non-empty, `attrs`. Exceptions and bound methods are `opaque`.
- **Module scope frames.** While a function of a user module other than the entry module runs, the globals of its module are shown as a frame named after the module (`__name__`), placed just below the function's frame, with `file_id` of the function. It has a `fid` of its own, the same for the whole run and taken from the counter of call ids, so call ids can have gaps. It is not a call: `depth`, `calls` and `call_id` do not count it. It appears once per stack, before the first function of that module, and not for the entry module, whose globals are the bottom frame.
- A `ret` on a frame appears only on a return step that is not an exception unwind.
- Containers show at most `preview` items and report the real `len`.
- `opaque.attrs` values are never references and are cut down compared with frame values: a string is cut to 100 chars without `len`, and anything that is not a bool, `None`, a finite float (tagged `t: "float"` when integral, as above), an int within 2^53 or a string is `{v: "<Type>", t: "obj"}`. That includes an int beyond 2^53 (`{v: "<int>", t: "obj"}`, no digits) and a non-finite float (`{v: "<float>", t: "obj"}`, no `f`).
- Previews of `ndarray`, `dataframe` and `series` hold plain JSON cells. Non-finite floats arrive as strings.

## Differences from the TDD

- The trace path has a per-process `<pid>` folder and startup cleanup spares live processes (TDD 4.7 and 5.3 say `runs/<run_id>.sqlite` and delete all leftovers).
- `get_files` is added: `file_id` has no other source for the path or text of a file.
- `find_step` takes one tagged `query` object, and step over and step out read the depth from `from`.
- `get_calls` rows carry `child_count`, and `get_calls` returns `total`.
- `get_output` has `offset` and `limit` (the TDD says "paginated"). `get_timeline` flags are named `exception`, `uncaught`, `output`, `call`.
- `done` statuses `stopped` and `crashed`, the `exit_code` field, and the events `raw_output` and `error` are specified here.
- Module scope frames (State payload).
- Tracer messages gain `id` on `input_request` and `input`, and the message `storage_error` (section Tracer control messages).
- `get_timeline` has the optional `breakpoints` argument.

## Command rules to test in the Rust phase

No test covers these yet (there is no Rust implementation). The Rust tests must cover each one:

- `get_files`, `get_calls`, `get_exceptions`, `get_exceptions_at`, `get_output` and `find_step` return empty results, not an error, while `N = 0`, also when the database does not exist yet.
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
- `stop_run` and a process that dies without `done` report the committed step count of the database, also when it exceeds the last `progress`. A retired run sends no `done`.
- After a `storage_error` the count is the one in the database, and `get_steps` rejects a range the database does not cover.
- Two overlapping `input_request`s are answered in order with their ids, also next to a `limit_reached` pause.
- `close_run` waits for a read in flight before it deletes the trace, and `shutdown` rejects starts that are queued or still preparing the environment.
- Stop and close kill children outside the process group (Linux).

## Open points for the implementers

- A run needs the entry file saved on disk: unsaved buffers are not supported by `start_run`. The UI saves a modified tab first, and does not rewrite a clean tab, except to recreate a file that no longer exists If the file changed on disk after the app read it, or cannot be compared because a read fails for any other reason (for example permission denied), the error is shown and neither Run nor Save overwrite it: a dialog offers reload, overwrite or save as, and the draft is kept. A Reload applies only if it was not cancelled and the tab (id, path, edit revision) is as it was when the read started. Cancel on a close dialog revokes the close: a write already started may finish, but the tab or the window is no longer closed.
- `stop_run` always kills. The tracer's graceful `stop` (status `limit`) is not used by Rust.
