# Known issues

Niche or adversarial cases deliberately not fixed. They do not affect ordinary student programs. Revisit if real users hit them.

## Tracer

- **Finalizer and weakref timing.** An object hidden from the display (for example past the container preview) and kept alive only by the tracer is released by the periodic sweep. That can take up to about 1,400-2,800 steps with about 1,000 other retained lists (TDD 4.5). During that window `weakref.ref(obj)()` still returns the object and `__del__` has not run yet. All pending finalizers run before the trace ends.
- **Uncaught exception formatting.** `traceback.format_exception` in `finish_uncaught` can run user code defined on custom exception classes (for example `__str__`). If it raises, the traceback is built by the tracer instead.
- **Opaque objects holding many objects.** An opaque object that references more than 60 objects shows only its type, not an abbreviated `repr`. This applies to plain data too, for example `SimpleNamespace(data=list(range(5000)))`. It is a partial deviation from PRD F29.
- **Recursion limit.** The program's limit (`sys.setrecursionlimit`) is applied at every call event, counting frames of untraced modules and library callbacks as the same interpreter does. Before Python 3.11 the interpreter's own counter is read, so the C calls it counts are counted. A transient level that no call event can see (a `==` in the deepest frame before 3.11) is not: the program fails one call deeper than natively. Recursion that stays in C code (a deeply nested `repr`) runs under the interpreter limit, which is the program's plus 100. The setter's check uses the frames of the calling thread only.
- **Test strength.**
  - The `_is_ours` guard in `Encoder._release` and `Encoder._retained_below` has no output-visible test. It only bounds cost.
  - The 16-step young-object recheck window is pinned by tests only loosely (roughly 1 to 24 steps).

## Scaffold and IPC contract phase

- **Doc checks are partly smoke checks.** The checks that every field of StepBatch, Timeline, TimelineBucket, CallsPage and OutputPage appears in backticks anywhere in `docs/ipc.md` (`src/trace/tables.contract.test.ts`) pass if the key occurs elsewhere in the file. Only the RunConfig, RunEvent, FindQuery and Commands checks are scoped to their own section or table.
- **No end-to-end check of the window.** `src/trace/e2e.test.ts` covers the Rust commands to the state reconstruction without a display (it runs `cargo test dump_trace_for_frontend -- --ignored`, so `npm test` needs Rust and the fetched Python). Nothing automated confirms that the window opens, the heading renders and the webview reports no CSP violation. Planned with WebdriverIO and tauri-driver (TDD 8, TDD 10 step 8).
- **Monaco bundle is trimmed.** `src/monaco.ts` imports the core editor, the find widget and Python only, so editor features outside those (folding, bracket matching, and similar contributions) are missing until imported explicitly. `dist` went from about 15 MB to about 4 MB.
- **Opaque attribute forms come from the tracer.** An int beyond 2^53 or a non-finite float as an attribute of an `opaque` object arrives as `{v: "<int>"|"<float>", t: "obj"}`, and a string attribute is cut to 100 chars without `len`. `docs/ipc.md` documents this as the tracer behaves. The tracer (`viewers.summary`) was not changed.

## Rust core phase

- **Interrupted app venv creation.** If the app closes while `python -m venv` is running ensurepip, `pyenv` later sees `pyvenv.cfg` and `bin/python` and treats the environment as ready, without pip (`src-tauri/src/pyenv.rs`).
- **`clean_python_env` on user interpreters.** It also runs for user-chosen interpreters, so `PYTHONPATH` and `PYTHONHOME` set in the user's shell are dropped. The intended behavior is not decided or tested.
- **Test gaps.** Not asserted:
  - deletion of the WAL sidecars;
  - `clean_python_env` keeping outside PATH entries and removing all-APPDIR variables;
  - per-bucket output and call flags in `timeline_buckets`;
  - `raw_output` UTF-8 decoding across 8 KB read boundaries.

- **Descendants that cannot be found.** Unix stop and close reach children outside the process group only on Linux, through the `STEPSCOPE_RUN` tag in their environment and the parent chain. On macOS such a child (`start_new_session=True`) survives. On Linux one that also cleared its environment and lost its parent survives too. Retired runs cancel their pipe readers, so a survivor cannot keep the run alive (`src-tauri/src/tree.rs`).
- **Windows paths are not run.** Job Object setup with a suspended process (`tree.rs`), the deletion retry with an open reader (`runner.rs`) and the `#[cfg(windows)]` tests in `tests/runner.rs` (suspended process contained and resumed, descendant of the first line killed) could not run or be compiled here. The forced containment failure is tested on every platform through `Runner::fail_containment`, but not with a real Job Object error. `tree.rs` was compiled for `x86_64-pc-windows-gnu` in a scratch crate: the full crate does not build for that target without a mingw C compiler for the bundled SQLite.
- **Timeline summary memory.** `get_timeline` keeps 5 bytes per readable step for the life of the run, and the first call on a long trace scans it once (about 240 ms at 3,000,000 steps, release build).

## Frontend phase

- **Quit that is not a window close request (macOS).** The unsaved-tabs guard hooks `onCloseRequested`. The default macOS app menu's Quit item and Cmd+Q terminate the app through the platform without a close request (reviewer's reading of tauri 2.13 / muda 0.22 / tao 0.38, not run on a Mac), so dirty buffers would be dropped without the dialog. The fix is in Rust (a custom menu whose Quit closes the window, or `RunEvent::ExitRequested` with `prevent_exit` and a question to the frontend) and was outside the file-I/O round's `src-tauri` allowance. Linux and Windows are not affected.
- **Window close guard and breakpoints are only unit tested.** The close-request handler and the dialog run against a mocked Tauri window, and the breakpoint tracking against a fake Monaco in the pane tests (the stickiness and change events are also tested against real Monaco in `src/editor/breakpoints.test.ts`). A real installed-app check (close with unsaved tabs, insert a line above a breakpoint) belongs to the E2E suite (TDD 10 step 8).
- **Test gaps.** Not checked or asserted:
  - i18n template keys;
  - F8/Shift+F8 exact targets;
  - the default CACHE_SIZE of 2000;
  - the 600 ms amber flash;
  - Escape with a non-empty editor selection, which needs the E2E suite (TDD 10 step 8). The fix (a capture-phase listener) is covered only by a jsdom test.
- **Packaged resource path is not unit tested.** The mock app resolver returns fake paths (`/usr/lib/test`), so no Rust test resolves `resource_dir()` of a packaged app. `the_build_places_python_and_tracer_under_resources` checks the layout the build produces (`target/<profile>/resources`) and `the_bundle_ships_exactly_python_and_tracer_as_resources` checks `bundle.resources`. The packaged layout was verified by launching the built AppImage (TDD 9.3).

- **Card size is an estimate.** The layout reserves the room a card needs from its content (`src/viz/size.ts`), calibrated in Chromium on the fixtures' objects. A card that turns out bigger (a `<details>` of an opaque object that the user opens, an unusual font) is drawn over its neighbours instead of pushing them, because positions must not depend on measured sizes. It is only checked against the fixtures and the synthetic heaps of `scripts/browser-check.mjs`.
- **A grown card may jump once.** A card that asks for more room than it has and finds it taken (something below a growing list) moves itself to the first free place and stays there, even if it shrinks again. Nothing else moves.
- **The browser check is not part of `npm test`.** `npm run browser-check` needs Chromium and builds the app (about 30 s); it is run by hand. Not measured: the pointer-to-render p95 with a heap of hundreds of objects.
- **Deep structures wrap, back arrows cross cards.** Objects reached from a variable (linked lists, trees) wrap at 32 columns and continue on the rows below, so an arrow between reached objects can cross other cards. Only the arrow from a variable to its object, up to one lane, crosses no card (TDD 6.2).
- **A sequence that outgrows its reserved room moves.** It takes a new place and can end up below the next variable.
- **N2 is measured in Chromium only.** It is not measured in WebKitGTK, WebView2 or WKWebView, the engines of the packaged app.
- **Console scrollbar beyond 5,000 chunks.** Past that size the scrollbar covers only the current window of the output, not the whole of it.
- **Console page loads are not coalesced while scrubbing.** Scrubbing the timeline over long output loads each page it passes, not only the one at the newest cursor position.

## Integration phase

- **AppImage size.** The AppImage is about 145 MiB because it bundles the GTK and WebKit libraries. The deb and rpm are about 43 MiB, within PRD N7.
- **Packaging scripts.**
  - `scripts/check-bundle.mjs`:
    - looks only in `src-tauri/target/release/bundle`, which misses `--target` builds;
    - has no timeout on the AppImage mount and child commands;
    - is not part of the gate or CI.
  - `scripts/fetch-python.mjs`:
    - its main guard fails silently when the script is started through a symlinked path;
    - its `TAURI_ENV_TARGET_TRIPLE` fallback is unused by the build.
  - `scripts/prepare-resources.mjs` has no test.
- **Bundle targets.** `tauri.conf.json` uses `"targets": "all"`, which also builds an MSI. TDD 7 lists NSIS only, and the MSI check in check-bundle is unverified. Restrict the targets in the CI/release step (TDD 10 step 7).
- **Tracer rebuild trigger.** `build.rs` lists the tracer `.py` files one by one in `rerun-if-changed`, so a new tracer module does not trigger a resource copy. Use the directory instead.
- **Stale contract note.** `docs/ipc.md` still says the command rules have no tests. They are covered by `src-tauri/tests/runner.rs` and `trace.rs`.
- **E2E data coverage.**
  - `src/trace/e2e.test.ts` compares state parity with `reconstruct.py` only at sampled steps.
  - The real-Rust dump has no object deletion, no caught exception, no `input()` and no second file.
  - No test reads a still-running trace through the real commands.

## Rust review round (rust#0 to rust#10)

- **Threads share one `sys.stdin` buffer.** With several threads in `input()` at once, each reply is routed to its request id, but `Stdin._buf` and `stdin.prompt` are shared without a lock (`tracer/stepscope_tracer/ipc.py`, `_fill`). A reply can swap between threads (1 in 3000 in a stress run with a 1 microsecond switch interval) or a request can carry the wrong prompt. `two_threads_in_input_get_their_own_answers` can therefore rarely fail. It only affects `input()` from several threads at the same time.
- **Stale `close` race is guarded by review only.** `close_run` checks the id and takes the run in one lock hold, but no test interleaves a start between the two old steps (there is no pause hook). `a_stale_close_cannot_kill_the_run_that_replaced_its_run` also passes on the old two-step code.
- **Timeline refreshes are serialized, not coalesced.** Concurrent `get_timeline` calls wait for the per-run cache mutex and each still runs its own blocking query. After the first scan the later ones read no new steps (about 0.5 ms at 3,000,000 steps), so serialization is the accepted fix for rust#10.
- **No benchmark in the repo.** The `get_timeline` and module-level step-out timings (240 ms cold, 0.5 ms warm, 0.1 ms step-out at 3,000,000 steps) come from a temporary test that was not kept. `scripts/bench/run_bench.py` times only the tracer.

## Tracer minor fixes round (tA-1 to tA-5)

- **Direct reads of fd 0.** `open(0)` or `os.read(0, n)` read the control pipe from Rust, which the tracer does not isolate (only `sys.stdin.fileno()`, `sys.stdin.buffer.fileno()` and `sys.__stdin__.fileno()` refuse; TDD 4.6). The program hangs without an `input_request`, and a later `input` message is swallowed by the router. Moving the control input off fd 0, as was done for fd 1, would fix it.
- **`print_diagnostic` has no end-to-end test.** The guard only runs on an internal tracer fault, which no program can trigger. The test calls it directly with an exception that cannot be formatted.
- **pytz and dateutil tests are skipped in the plain gate.** `test_a_library_object_holding_a_datetime_with_a_library_tzinfo_is_hidden_too` needs those packages. `tracer/README.md` lists them in the full test command. No CI job is defined yet (TDD 10 step 7). The test cannot check that the library `__repr__` does not run.
- **Doubled module frame before Python 3.11.** The traceback of a `KeyboardInterrupt` at a limit pause lists the program's frame twice on 3.9 and 3.10 (the exception is raised from the trace function that is called for that frame). Tracer and library frames are dropped on every version.


## Run/save/close minor fixes round (fA-1 to fA-5)

- **Missing-file detection reads the plugin's error text.** `prepareEntry` recreates a clean tab's file only if the read error contains `(os error 2)` or `(os error 3)`. A change of the `tauri-plugin-fs` message would make Run report an error and write nothing (a safe failure). The tests use the plugin 2.8.0 message shape, not a real window.
- **One Escape per modal.** The `defaultPrevented` rule is tested with a prevented event and with a top modal that unmounts between two listeners (`src/components/Modal.test.tsx`, a jsdom emulation with `flushSync`, not a real browser dispatch).

## Frontend final round (layout fallback, playback ownership, modal)

- **Modal Tab test is a weak guard.** For Tab, the `stack.at(-1)` check alone keeps the lower modal out (Tab never unmounts the top one), so `src/components/Modal.test.tsx` fails only when both the `defaultPrevented` and the stack checks are removed.
- **Cancelled `start_run` rejection test is not mutation-checked.** It goes through the same `closePrevious()` calls as the other `run()` failure tests, and no mutant of it was run.

## Traceback scrub round

- **Caught EOFError row keeps tracer frames.** In `try: input() / except EOFError: ...` the stored traceback of the caught `EOFError` row still contains `stepscope_tracer/ipc.py`. Only the `uncaught` row is scrubbed (TDD 4.3). No UI code reads `exceptions.traceback`.
