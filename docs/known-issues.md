# Known issues

Niche or adversarial cases deliberately not fixed. They do not affect ordinary student programs. Revisit if real users hit them.

## Tracer

- **Finalizer and weakref timing.** An object hidden from the display (for example past the container preview) and kept alive only by the tracer is released by the periodic sweep. That can take up to about 1,400-2,800 steps with about 1,000 other retained lists (TDD 4.5). An object that a displayed list or dict holds past its preview is released at once when the container gets shorter (a `clear`, a `pop`) and nothing else holds it; the check looks at up to 5,000 retained objects and is not repeated for a time in proportion (TDD 4.5). A cycle, an assignment past the preview that keeps the length, or a second shrink during that wait still waits for the sweep. Cleanup that matters must be explicit (`with`, `.close()`). During that window `weakref.ref(obj)()` still returns the object and `__del__` has not run yet. All pending finalizers run before the trace ends.
- **Uncaught exception report is simplified.** The traceback is built from built-in metadata only (no program code runs), so it differs from CPython's: no `^^^^` markers, no `__notes__`. The sub-exceptions of an `ExceptionGroup` (Python 3.11+, e.g. an `asyncio.TaskGroup` failure) are shown from the built-in `exceptions` and `message` fields, each with its own traceback but without its cause or context, at most 10 per group, 5 levels deep and 50 in all; the rest is counted in a line. Source lines, causes, contexts and the file line of a `SyntaxError` are shown. The message is the built-in `str(exc)` only when every argument is plain (primitives, bytes, tuples and lists of those, up to 100 items); with any other argument (an object, a dict) each of them shows as `<Type>`. An `OSError` also needs plain `errno`, `strerror`, `filename` and `filename2` (its `str` formats them, and they can be assigned): otherwise the text is `[Errno N] message: filename` with `<Type>` in place of each field that is not plain.
- **`OrderedDict` entries are shown only for builtin keys.** The card follows the order of the `OrderedDict` (`move_to_end` changes it), which needs a lookup of every key in the dict under it. That hashes and compares the keys, so it runs only when every key is of an exact builtin type (`str`, `int`, `float`, `bytes`, `bool`, `None`) and there are at most 1,000 keys. Otherwise the card has the length and no entries, instead of the order of the dict under it, which is not the real one. A subclass of `OrderedDict` follows the same rule.
- **Opaque objects show only their type.** Only exact verified library types (`Fraction` (formatted from its slots, and only when both are exact `int`; a `Fraction` whose components are an `int` subclass shows its type), `Decimal`, `date`, `datetime`, `time`, `timedelta`, `timezone`, `UUID`, `Path`, `complex`, `bytearray`, `array.array`, and the NumPy numeric scalars such as `np.int64`) show a `repr`: any other library `repr` could call hooks of the program (a NumPy print formatter, a `UserList` subclass reading `data`). So `SimpleNamespace(data=list(range(5000)))` and a `re.Pattern` show `<Type>` and their public attributes. It is a partial deviation from PRD F29.
- **Library views have accepted limits (numpy and pandas, Q15).**
  - Index and column names are not shown, and a MultiIndex label shows as list text.
  - A `Period` shows `<Period>`. ndarray subclasses, `pd.Index` and `pd.Timestamp` objects stay opaque cards with their type, and each numpy scalar is its own card.
  - The string `"nan"` and a NaN look alike, since non-finite floats arrive as text.
  - A DataFrame shows its first 50 rows and 20 columns only.
- **Recursion limit.** The program's limit (`sys.setrecursionlimit`) is applied at every call event, with the interpreter limit raised by 100 for the tracer's own frames. The depth is the interpreter's own counter (read at each call event) before Python 3.12, so C wrappers that count there count here too (an `lru_cache` function on 3.11); from 3.12 it is the number of Python frames, as the interpreter counts. Frames that the stdin adapter runs are not traced and do not count. Remaining differences:
  - On 3.11 the interpreter stops counting a `METH_FASTCALL` builtin function (`sum`, `sorted`, `print`) once it has specialized the call, which traced code never does. The tracer therefore does not charge those that are running (a profile hook counts them, `c_levels`; their `PyMethodDef` flags are read with `ctypes`), as a warmed native run: `sum(map(f, ...))` recursing 530 deep passes. Builtins that the interpreter counts even when warm (`METH_O` such as `any` and `all`, `METH_VARARGS` such as `max`, `min` and `functools.reduce`), `lru_cache` wrappers and classes are still charged: their first failing depth equals the native one. Without `ctypes` every C level is charged. Differences: a cold native run charges the `FASTCALL` ones too, so it fails a few levels earlier; and the interpreter's own limit, the program's plus 100, still stops a recursion that needs two interpreter levels per call at about half the program's limit (limit 1000: about 540 levels through `sum`, native 997). The tracer raises that `RecursionError` itself 10 levels before the interpreter's limit (`PROFILE_ROOM`), so that the profile hook never overflows: an overflow would remove the hook and leave `c_levels` wrong for the rest of the run.
  - A transient level that no call event can see (a `==` in the deepest frame before 3.11) is not counted: the program fails one call deeper than natively.
  - Recursion that stays in C code (a deeply nested `repr`) runs under the interpreter limit, which is the program's plus 100.
  - The setter's check (`sys.setrecursionlimit` below the current depth) uses the Python frames of the calling thread only, so on 3.11 it ignores the C wrappers.
- **Test strength.**
  - The `_is_ours` guard in `Encoder._release` and `Encoder._retained_below` has no output-visible test. It only bounds cost.
  - The 16-step young-object recheck window is pinned by tests only loosely (roughly 1 to 24 steps).

## Scaffold and IPC contract phase

- **Doc checks are partly smoke checks.** The checks that every field of StepBatch, Timeline, TimelineBucket, CallsPage and OutputPage appears in backticks anywhere in `docs/ipc.md` (`src/trace/tables.contract.test.ts`) pass if the key occurs elsewhere in the file. Only the RunConfig, RunEvent, FindQuery and Commands checks are scoped to their own section or table.
- **No end-to-end check of the window.** `src/trace/e2e.test.ts` covers the Rust commands to the state reconstruction without a display (it runs `cargo test dump_trace_for_frontend -- --ignored`, so `npm test` needs Rust and the fetched Python). Nothing automated confirms that the window opens, the heading renders and the webview reports no CSP violation. Planned with WebdriverIO and tauri-driver (TDD 8, TDD 10 step 8).
- **Monaco bundle is trimmed.** `src/monaco.ts` imports the core editor, the find widget and Python only, so editor features outside those (folding, bracket matching, and similar contributions) are missing until imported explicitly. `dist` went from about 15 MB to about 4 MB.
- **Opaque attribute forms come from the tracer.** An int beyond 2^53 or a non-finite float as an attribute of an `opaque` object arrives as `{v: "<int>"|"<float>", t: "obj"}`, and a string attribute is cut to 100 chars without `len`. `docs/ipc.md` documents this as the tracer behaves. The tracer (`viewers.summary`) was not changed.

## Rust core phase

- **Old runtime folders stay.** The app copies the bundled Python to `<app_data>/runtime/<version>/python` (about 110 MB per Python version); folders of older versions are never deleted (`src-tauri/src/pyenv.rs`).
- **Conda environments are found only with conda on PATH.** `list_interpreters` lists them with `conda env list --json`. An app started from the desktop menu or the Dock often has no `conda` on its PATH, so those environments are missing from the selector. Nothing changes in 1.0.0: choose "Custom path..." and type the `python` of the environment (for example `~/miniconda3/envs/NAME/bin/python`).
- **Environment of a user interpreter.** The app interpreter runs without `PYTHONHOME` and `PYTHONPATH`. A user interpreter runs without `PYTHONHOME` and keeps the user's `PYTHONPATH` minus its entries under `$APPDIR` (dropped when nothing is left). `$APPDIR` entries are also dropped from `PATH` and `LD_LIBRARY_PATH` for both (`src-tauri/src/pyenv.rs`).
- **Test gaps.** Not asserted:
  - deletion of the WAL sidecars;
  - `clean_python_env` keeping outside PATH entries and removing all-APPDIR variables.

- **Descendants that cannot be found.** Unix stop and close reach children outside the process group through the parent chain: on Linux also through the `STEPSCOPE_RUN` tag in their environment, on macOS from the tracer's pid (`proc_listchildpids`, each pid rechecked by start time before it is signalled). A child that started in its own session (`start_new_session=True`) is stopped as long as its parent chain to the tracer is intact. On macOS an orphan whose parent exited before the stop survives, and so does any descendant on a Unix other than Linux and macOS. On Linux one that also cleared its environment and lost its parent survives too. Retired runs cancel their pipe readers, so a survivor cannot keep the run alive (`src-tauri/src/tree.rs`). The macOS code was tested only by the `native.yml` runner (`tests/runner.rs`, `stop_kills_a_detached_child_within_a_second` and `close_kills_a_detached_child_within_a_second`); an orphan is not covered there.
- **Windows paths are not run.** Job Object setup with a suspended process (`tree.rs`), the deletion retry with an open reader (`runner.rs`) and the `#[cfg(windows)]` tests in `tests/runner.rs` (suspended process contained and resumed, descendant of the first line killed) could not run or be compiled here. The forced containment failure is tested on every platform through `Runner::fail_containment`, but not with a real Job Object error. `tree.rs` was compiled for `x86_64-pc-windows-gnu` in a scratch crate: the full crate does not build for that target without a mingw C compiler for the bundled SQLite.
- **`get_calls` on a very wide parent.** The count and the page filter on `start_step < N` with only `calls_parent(parent, id)`, so each child costs a table row lookup. Measured (release build, 10 cores, five runs) on one parent with 200,000 children: a page of 100 at offset 150,000, with its count and the `child_count` of each row, takes 27 ms (limit 50 ms), so no change was made. With 500,000 children (a module-level loop of 500k calls) the page at offset 400,000 takes about 75 ms. If that is too slow, bound the range by the last readable call id (`id` rises with `start_step`) so the count reads only the index. `tests/trace.rs` keeps a 200,000-child case with a loose time bound.
- **Timeline summary memory.** `get_timeline` keeps 5 bytes per readable step for the life of the run, and the first call on a long trace scans it once (about 240 ms at 3,000,000 steps, release build).

## Frontend phase

- **Quit paths that bypass the close request (macOS).** The Quit menu item and Cmd+Q are routed to the guarded window close (`on_menu_event`, `route_quit` in `src-tauri/src/lib.rs`), covered by unit tests of the routing on both sides. Not covered: Quit from the Dock icon menu and the OS logout or shutdown, which end the app through the platform. The routing was not run on a Mac (the menu is built there only; the Linux tests build the same replacement on a menu with a predefined Quit item).
- **Window close guard and breakpoints are only unit tested.** The close-request handler and the dialog run against a mocked Tauri window, and the breakpoint tracking against a fake Monaco in the pane tests (the stickiness and change events are also tested against real Monaco in `src/editor/breakpoints.test.ts`). A real installed-app check (close with unsaved tabs, insert a line above a breakpoint) belongs to the E2E suite (TDD 10 step 8).
- **Test gaps.** Not checked or asserted:
  - the default CACHE_SIZE of 2000;
  - the 600 ms amber flash;
  - Escape with a non-empty editor selection, which needs the E2E suite (TDD 10 step 8). The fix (a capture-phase listener) is covered only by a jsdom test.
- **Packaged resource path is not unit tested.** The mock app resolver returns fake paths (`/usr/lib/test`), so no Rust test resolves `resource_dir()` of a packaged app. `the_build_places_python_and_tracer_under_resources` checks the layout the build produces (`target/<profile>/resources`) and `the_bundle_ships_exactly_python_and_tracer_as_resources` checks `bundle.resources`. The packaged layout was verified by launching the built AppImage (TDD 9.3).

- **Card size is an estimate.** The layout reserves the room a card needs from its content (`src/viz/size.ts`), calibrated in Chromium on the fixtures' objects. A card that turns out bigger (an unusual font) is drawn over its neighbours instead of pushing them, because positions must not depend on measured sizes. A `<details>` of an opaque object that the user opens is drawn on top of its neighbours until it is closed (attributes are closed and not counted in the estimate). It is only checked against the fixtures and the synthetic heaps of `scripts/browser-check.mjs`.
- **A grown card may jump, and one whose size swings across its home size jumps on every step.** A card that asks for more room than it has and finds it taken (something below a growing list) moves itself to the first free place. It returns to its old place when a step that fits it is shown again, and that old place stays reserved while the object exists, so it may stay empty. A card that grows back to a size it had before never takes the place of an object that is there now: every slot an object remembers stays reserved (the biggest first), so a card that cannot grow in place moves itself. Only if two present objects remember overlapping places (visited in different orders) does the older object keep its place and the other is placed again. Nothing else moves. When the size swings across its home size (a list of 19 items, then 20, 19, 20, ... with a card below it), the card is at its home at the small size and at its other slot at the big one, so it jumps on every step that swings across (forward or back): a card is drawn where the step puts it, not where it was last, so that going back to a step gives the same drawing (F34). Keeping it where it went would break that. The memory keeps one slot per move or growth (see frontend#17). Every slot stays reserved while any object has to be placed in a step, so the layout of a step in which cards move costs time in proportion to the slots they remember: 16 dicts that grow together, one entry per step (each one moves, as the next one is below it), take about 12 ms per step at 100 entries each (the first step is 0.5 ms). A step in which every object keeps its place does not reserve them.
- **The browser check is not part of `npm test`.** `npm run browser-check` needs Chromium and builds the app (about 30 s); it is run by hand. Not measured: the pointer-to-render p95 with a heap of hundreds of objects.
- **Some arrows still cross cards.** Arrows of trees of instances can pass over other cards, as in Python Tutor (F34, TDD 6.2): children go in the first free rows of the column right of their parent and the arrows are computed afterwards, so stability wins over routing. Linked lists are kept clear: a chain that appears already linked runs to the right on one row, and nodes that first appear through a variable (`self` in `__init__`, `n = Node(i)`) stay stacked in the lane of the variables when linked later (F34), with their arrows going down the gap right of the column (also beside the method cards of a class); `scripts/browser-check.mjs` checks both for 0 crossings. An arrow from a variable to a card of a further lane (14 or 60 named lists, or `cur` into the middle of a chain) goes down the gap beside the heap, across the lanes along a gap between two rows where no card is, and into its target from the gutter on its left (`route.ts`; if no such gap exists it stays a curve). Still crossing: the `next` arrows of a chain built through `__init__` that wraps into another lane (`head = Node(i, head)` with 15 nodes: a node keeps its place when linked, so stability wins and this is not chased), arrows from the items of a list or dict (curves, they cross the items before them on the row), arrows between items of a sequence that wraps at 32 columns, and the arrows of trees. Fit shows a long chain or deep tree whole but small (15-node list 30%, depth-4 tree 59%, 621-object grid 8%); see docs/plan-next-steps.md step 8.
- **Layout memory is not bounded.** The layout remembers the slots of every object ever placed for the whole trace (`Memory` in `src/viz/layout.ts`): going back to any step gives the same drawing (F34, TDD 6.2), so forgetting an object that died would move it when the step is shown again. It grows with the number of objects and of distinct slots, not with the number of steps (a second pass over the trace adds nothing; tested in `layout.test.ts`). Measured in Node (forced GC): about 30 MB for 200,000 objects with one slot each, plus up to about 200 bytes for the second slot of an object that grew or moved. Bounding it would change the requirement, so it is not done; the cache of states is bounded separately (frontend#17).
- **A sequence that outgrows its reserved room moves.** It takes a new place and can end up below the next variable.
- **N2 is measured in Chromium only.** It is not measured in WebKitGTK, WebView2 or WKWebView, the engines of the packaged app.
- **Console scrollbar beyond 5,000 chunks.** Past that size the scrollbar covers only the current window of the output, not the whole of it.
- **Console page loads are not coalesced while scrubbing.** Scrubbing the timeline over long output loads each page it passes, not only the one at the newest cursor position.

## Integration phase

- **AppImage size.** The AppImage is about 145 MiB because it bundles the GTK and WebKit libraries. The deb and rpm are about 43 MiB, within PRD N7.
- **Packaging scripts.**
  - `scripts/check-bundle.mjs`:
    - looks in `src-tauri/target/release/bundle` unless given a directory (`node scripts/check-bundle.mjs <dir>`), so `npm run check-bundle` misses `--target` builds;
    - has no timeout on the AppImage mount and child commands;
    - is not part of CI (there is none yet). It is in the local gate, and it fails when an installer holds tracer files that differ from `tracer/`.
  - `scripts/fetch-python.mjs`:
    - its main guard fails silently when the script is started through a symlinked path;
    - its `TAURI_ENV_TARGET_TRIPLE` fallback is unused by the build.
    - bundles the one python-build-standalone release in `PBS_RELEASE` (a tag such as `20261201`), not the latest. Bump it by hand when a newer CPython 3.13 or a fix is wanted: set the new tag, run the script (it fails if the release has no asset for a target) and re-run the gate.
  - `scripts/prepare-resources.mjs` has no test.
- **Tracer rebuild trigger.** `build.rs` lists the tracer `.py` files one by one in `rerun-if-changed`, so a new tracer module does not trigger a resource copy. Use the directory instead.
- **Stale contract note.** `docs/ipc.md` still says the command rules have no tests. They are covered by `src-tauri/tests/runner.rs` and `trace.rs`.
- **E2E data coverage.**
  - `src/trace/e2e.test.ts` compares state parity with `reconstruct.py` only at sampled steps.
  - The real-Rust dump has no object deletion, no caught exception, no `input()` and no second file.
  - No test reads a still-running trace through the real commands.

## Rust review round (rust#0 to rust#10)

- **Threads share one `sys.stdin` buffer (deferred: the PRD runs one thread).** With several threads in `input()` at once, each reply is routed to its request id, but `Stdin._buf` and `stdin.prompt` are shared without a lock (`tracer/stepscope_tracer/ipc.py`, `_fill`). A reply can swap between threads (1 in 3000 in a stress run with a 1 microsecond switch interval) or a request can carry the wrong prompt. `two_threads_in_input_get_their_own_answers` can therefore rarely fail. It only affects `input()` from several threads at the same time.
- **Stale `close` race is guarded by review only.** `close_run` checks the id and takes the run in one lock hold, but no test interleaves a start between the two old steps (there is no pause hook). `a_stale_close_cannot_kill_the_run_that_replaced_its_run` also passes on the old two-step code.
- **Timeline refreshes are serialized, not coalesced.** Concurrent `get_timeline` calls wait for the per-run cache mutex and each still runs its own blocking query. After the first scan the later ones read no new steps (about 0.5 ms at 3,000,000 steps), so serialization is the accepted fix for rust#10.
- **Query benchmark at 971,144 steps only.** The `get_timeline` and module-level step-out timings (240 ms cold, 0.5 ms warm, 0.1 ms step-out at 3,000,000 steps) come from a temporary test that was not kept. `scripts/bench/run_bench.py` times only the tracer; `src-tauri/tests/perf.rs` (ignored, release build) times `get_steps`, `find_step` and the first `get_timeline` on the 971,144-step `fib.py` trace.

## Tracer minor fixes round (tA-1 to tA-5)

- **Direct reads of fd 0 see EOF.** The control channel is private (a duplicate of the Rust pipe), and fd 0 of the program is `/dev/null` (TDD 4.6). `open(0).read()` and `os.read(0, n)` return empty at once, instead of hanging and swallowing protocol messages as before. Natively they would return the data the user types, so a program that reads raw stdin (contest style `open(0).readline()`) gets no input: raw stdin is not supported (TDD 4.6, a documented limit approved by the user). `input()` and `sys.stdin` are not affected. Test: `test_direct_reads_of_fd_zero_end_at_eof_and_leave_the_control_pipe_alone`.
- **`print_diagnostic` has no end-to-end test.** The guard only runs on an internal tracer fault, which no program can trigger. The test calls it directly with an exception that cannot be formatted.
- **pytz and dateutil tests are skipped in the plain gate.** `test_a_library_object_holding_a_datetime_with_a_library_tzinfo_is_hidden_too` needs those packages. `tracer/README.md` lists them in the full test command. No CI job is defined yet (TDD 10 step 7). The test cannot check that the library `__repr__` does not run.
- **Doubled module frame before Python 3.11.** The traceback of a `KeyboardInterrupt` at a limit pause lists the program's frame twice on 3.9 and 3.10 (the exception is raised from the trace function that is called for that frame). Tracer and library frames are dropped on every version.


## Run/save/close minor fixes round (fA-1 to fA-5)

- **Missing-file detection reads the plugin's error text.** `prepareEntry` recreates a clean tab's file only if the read error contains `(os error 2)` or `(os error 3)`. The read is `readFile` of the plugin (`src/fs.ts` `readSourceFile`), which fails with the same text as `readTextFile`. A change of the `tauri-plugin-fs` message would make Run report an error and write nothing (a safe failure). The tests use the plugin 2.8.0 message shape, not a real window.
- **One Escape per modal.** The `defaultPrevented` rule is tested with a prevented event and with a top modal that unmounts between two listeners (`src/components/Modal.test.tsx`, a jsdom emulation with `flushSync`, not a real browser dispatch).

## Frontend final round (layout fallback, playback ownership, modal)

- **Modal Tab test is a weak guard.** For Tab, the `stack.at(-1)` check alone keeps the lower modal out (Tab never unmounts the top one), so `src/components/Modal.test.tsx` fails only when both the `defaultPrevented` and the stack checks are removed.
- **Cancelled `start_run` rejection test is not mutation-checked.** It goes through the same `closePrevious()` calls as the other `run()` failure tests, and no mutant of it was run.

## Traceback scrub round

- **Caught EOFError row keeps tracer frames.** In `try: input() / except EOFError: ...` the stored traceback of the caught `EOFError` row still contains `stepscope_tracer/ipc.py`. Only the `uncaught` row is scrubbed (TDD 4.3). The Problems panel shows this traceback (`get_traceback`), so a caught `EOFError` from `input()` shows those frames there.

## Frontend review round (reload, close, step 0, timeline, console gaps)

- **Carry gap has no test.** The "Loading output..." row in front of a window whose first line starts in a page that is not loaded (`carryBack` with `need` set, `Console.tsx`) is covered only by the existing carried-line tests, which still pass. No test holds that page, because it needs a window past 5,000 chunks.
- **New guard tests are not all mutation-checked.** The tests added in the last round (width change after a failed timeline request, single gap row, path leg of the reload recheck, Escape during a pending save, Run with an unreadable file at the App level) were run green, but each mutant was not run against them.
- **Reload path check is defense in depth.** The dialog cannot change a tab's path while a Reload is pending (Save as and Overwrite call `cancelConflict` first), so the `now.path !== path` check in `reloadTab` guards a state the UI does not reach.

## Tracer exceptions, previews and recursion round

- **Recursion near the limit with stdin reads.** The stdin adapter runs untraced and does not count, but natively the read does. With a limit of 15 and a recursion that ends in `input()`, the first failing depth is 12 natively against 14 traced on 3.9 and 3.10, and 13 against 14 on 3.11 (equal on 3.12-3.14 for a plain loop that retries with growing depth). `sys.stdin.readline()` fails one level earlier natively on every version. At exactly the limit (`print(down(10))` with limit 12 on 3.9 and 3.13) native `input()` raises `RecursionError` after the prompt, while the traced run reads the reply.
- **A `__str__` defined by the program is never used in the report.** The message of an exception is built from its arguments (`Insufficient: (5, 3)` for `super().__init__(amount, balance)` with a custom `__str__`). A class that keeps its message only in an attribute prints the bare type name.
- **The report and a `SystemExit` message always go to the console.** Natively they go to the program's `sys.stderr`, which the program may have replaced (a file, a `StringIO`).

## Storage error and Stop/Close review round

- **Sibling process in the Stop test is not killed on failure.** In `stop_spares_a_process_whose_environment_only_contains_the_marker` the `sleep 300` children are killed only on the success path. A failed assertion leaks them for 5 minutes (std `Child` does not kill on drop). No drop guard yet.
- **Close has no sibling test.** `close_kills_the_run_and_deletes_its_trace` has no unrelated process with the marker inside another variable, although Close calls the same kill as Stop.
- **No reads-after-failed-start test.** After a storage error with `readable == 0`, `get_files`, `get_calls`, `get_exceptions`, `get_exceptions_at`, `get_output`, `find_step`, `get_timeline` and `get_steps` are not asserted against the `docs/ipc.md` rules in a Rust test (checked by hand only).
- **No Rust test with the bundled tracer for a failed database creation.** A directory at `<runs>/<pid>/1.sqlite` makes the real tracer send `Error` ("the trace could not be written ...") and `done{error, steps:0}`, and `get_steps(0..1)` rejects. Checked by hand only. The tracer side is covered in `tracer/tests/test_protocol.py` with `RLIMIT_FSIZE`.

## Cancelled launch, Quit routing and exception origin round

- **`cancel_start` has no command-level refusal test.** `src-tauri/src/lib.rs` only checks that the command answers null and that a later `start_run` runs. Refusal of a pending start is tested on `Runner` (`tests/runner.rs`), because a command call blocks the test thread and a start cannot be held in flight through it.
- **Menu event delivery is not tested.** The mock runtime's event proxy drops menu events, so no test shows that the listener registered by `configure` receives the Quit item's event. `on_menu_event`, `route_quit`, the wiring of the menu and the build of `guarded_default_menu` are tested separately. The text match of `route_quit` (`Quit` after trimming `&`) against the real macOS menu is not.
- **Environment preparation tests wait for the venv folder.** The start and cancel tests in `tests/runner.rs` act once `python -m venv` has created `env/`. It goes on for seconds after that, but there is no hook inside the preparation, so the exact point is not pinned.
- **Origin of other re-raise forms is not tested.** `except E as e: raise e`, and an exception passing through a generator, have no `origins()` test. A bare `raise` in a helper called from the handler (also through another helper) or in `__exit__` keeps the original raise as the origin and all its rows uncaught: the helper frames have no event, so they get no row. It is recognised by the traceback of the arriving exception, which still ends with the one of the frame's last event, and by the frame not being at a raise or a yield; an explicit `raise e` in a helper is a new origin. The intended origin for them is not specified yet (the line of the first raise, or of the re-raise).

## Bundle tracer check round

- **Only `.py` tracer files are compared.** `check-bundle` expects what `prepare-resources.mjs` ships (`run.py` and `stepscope_tracer/**/*.py`). A non-Python file in the tracer package would be neither shipped nor checked.
- **The pacman package is a build side effect.** `"targets": "all"` makes `tauri build` write `bundle/pacman/*.tar.gz` on Linux. `check-bundle` now unpacks it like the other installers; it is not in PRD N8 and was not started or installed.
- **Stub Python in the check-bundle tests.** The tests run `main` on a fake `.tar.gz` with a stub Python, so the real content checks (version, tracing, AppImage mount) are exercised only by `npm run check-bundle` on the built installers.

## Atomic save round

- **Not tested natively on Windows or macOS.** `write_text_file_atomic` is tested on Linux (Rust integration tests with an injected failure after a partial write, and the command in a mock app). Windows needs the rename to replace an existing file, which `std::fs::rename` does; that was not run there.
- **The folder is not synced after the rename.** After a power loss the old file may come back, never a partial one.
- **Only the mode of a replaced file is kept.** Owner and extended attributes of a replaced file are not kept (only the mode is); a hard link to the file is broken by the replacement.
- **A read-only folder, or a file of another user in a sticky folder, is saved in place, without the atomic guarantee.** When no temporary file can be created in the folder (permission denied or read-only filesystem), or the rename of the temporary file over the file is denied (a sticky folder such as `/tmp` with a writable file of another user), and the file itself is writable, the file is truncated and rewritten, with its old bytes kept in memory and put back if the write fails. A crash or power loss in the middle of that write leaves a partial file; no backup can be kept beside the file because the folder is read-only. A new file in such a folder is refused. The tests that need a folder the user cannot write skip when run as root, which writes anywhere; the sticky folder test runs only as root, which it needs to drop to uid 65534; the others inject the failure and run as root too.
- **The command ignores the fs plugin's scope.** It writes any absolute path the window asks for (the plugin limited writes to `$HOME` and dialog picks). The window loads only the app's own pages.

## Source encoding round

- **Only UTF-8 sources open.** `readSourceFile` reads the bytes and refuses a file that is not valid UTF-8, or whose first two lines declare another encoding (PEP 263), even if it is ASCII so far: the editor saves UTF-8, and a later accent under a `latin-1` declaration would change the program. Latin-1 and CP1252 files are not supported, only refused with a message. Supporting them would need the decoder and the encoder of Python's codecs on both sides.
- **The declaration is read from the first 4096 bytes.** A coding comment after a first line longer than that is not seen. The bytes must still be valid UTF-8, so the file is not rewritten with loss.
- **Saving drops a UTF-8 byte order mark.** The text of the tab has no BOM, as before (Monaco keeps the BOM out of its own text, so a BOM in the tab text made a read-only tab dirty without an edit). Python reads the file the same either way. Keeping the BOM would need a flag per tab.
- **A tab typed into an untitled buffer is not checked.** A new buffer that gets `# coding: latin-1` typed in is saved as UTF-8 under that declaration.

## Run bound to the verified source round

- **Only the entry file is bound.** `entry_sha256` covers the file that Run saved or compared. In a project run the other open tabs of the project are saved or compared with the disk before Run (a changed file opens the conflict dialog), but the tracer still reads those files when they are imported, so a file changed in that window, or one that has no tab, is not verified.
- **The traceback text reads the file again.** The source lines in an uncaught exception's traceback come from `linecache`, so a file saved during the run can show other lines there. The stored source, the steps and the output are from the verified bytes.
- **The digest is computed with the WebView's `crypto.subtle`.** It needs a secure context (Tauri's own origin is one). A WebView without it makes Run fail with an error instead of running unchecked.

## Session restore round

- **Files outside `$HOME` are not reopened at start.** The fs scope reads `$HOME/**` plus the files the user picks in a dialog during the same launch (`src-tauri/capabilities/default.json`). A saved tab of a file outside `$HOME` was picked in an earlier launch, so it is skipped at every start and counted in the "could not be reopened" banner.

## Console layout

- **A long input prompt leaves a small console at the minimum window size.** The prompt area is capped at a fixed height (`max-h-28`), so with a long prompt at the minimum window size only a small part of the console output stays visible. The user can drag the panel border to give the console more room.
