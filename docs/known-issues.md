# Known issues

Niche or adversarial cases deliberately not fixed. They do not affect ordinary student programs. Revisit if real users hit them.

## Tracer

- **Finalizer and weakref timing.** An object hidden from the display (for example past the container preview) and kept alive only by the tracer is released by the periodic sweep. That can take up to about 1,400-2,800 steps with about 1,000 other retained lists (TDD 4.5). During that window `weakref.ref(obj)()` still returns the object and `__del__` has not run yet. All pending finalizers run before the trace ends.
- **Uncaught exception formatting.** `traceback.format_exception` in `finish_uncaught` can run user code defined on custom exception classes (for example `__str__`).
- **Opaque objects holding many objects.** An opaque object that references more than 60 objects shows only its type, not an abbreviated `repr`. This applies to plain data too, for example `SimpleNamespace(data=list(range(5000)))`. It is a partial deviation from PRD F29.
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
- **`crashed` after a user-requested kill.** Killing a live run with `close_run` or a new `start_run` makes the old run's control reader emit `done{status:"crashed"}` on the old channel. `docs/ipc.md` defines `crashed` as "process ended without done".
- **Windows job object failure.** If `SetInformationJobObject` or `AssignProcessToJobObject` fails, `Tree::new` returns None. `kill_tree` then does nothing, so stop does not kill even the direct tracer process (`src-tauri/src/tree.rs`, `runner.rs`).
- **`clean_python_env` on user interpreters.** It also runs for user-chosen interpreters, so `PYTHONPATH` and `PYTHONHOME` set in the user's shell are dropped. The intended behavior is not decided or tested.
- **Test gaps.** Not asserted:
  - deletion of the WAL sidecars;
  - `clean_python_env` keeping outside PATH entries and removing all-APPDIR variables;
  - per-bucket output and call flags in `timeline_buckets`;
  - `raw_output` UTF-8 decoding across 8 KB read boundaries.

## Frontend phase

- **Duplicate fetch on cache miss.** `goTo` fetches `target` and `target-1` with two overlapping `get_steps` calls from the same keyframe (`src/controller.ts`, `src/trace/states.ts`).
- **Unordered timeline replies.** An older `get_timeline` reply arriving late can overwrite a newer one. If no further progress comes, the strip stays short (`src/timeline/Timeline.tsx`).
- **Shortcuts active under modal dialogs.** Space toggles playback instead of pressing a focused dialog button. Ctrl+Enter in the Go to step input starts a run.
- **Discard during pending `start_run`.** Discarding the trace while `start_run` is pending never closes that run. The tracer keeps running until the next run or app exit.
- **Stale console for one round trip.** A new run briefly shows the previous run's output until its first `get_output` returns.
- **Untranslated literals.** `Editor.tsx` uses the English literals "Exception" and "SyntaxError" as fallbacks.
- **Test gaps.** Not checked or asserted:
  - i18n template keys;
  - F8/Shift+F8 exact targets;
  - the default CACHE_SIZE of 2000;
  - the 600 ms amber flash;
  - Escape with a non-empty editor selection, which needs the E2E suite (TDD 10 step 8). The fix (a capture-phase listener) is covered only by a jsdom test.
- **Packaged resource path is not unit tested.** The mock app resolver returns fake paths (`/usr/lib/test`), so no Rust test resolves `resource_dir()` of a packaged app. `the_build_places_python_and_tracer_under_resources` checks the layout the build produces (`target/<profile>/resources`) and `the_bundle_ships_exactly_python_and_tracer_as_resources` checks `bundle.resources`. The packaged layout was verified by launching the built AppImage (TDD 9.3).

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
- **Recent files after restart.** The fs scope for picked paths is runtime-only, so reopening a recent file outside `$HOME` after a restart fails with a permission error. The error is shown to the user.
- **E2E data coverage.**
  - `src/trace/e2e.test.ts` compares state parity with `reconstruct.py` only at sampled steps.
  - The real-Rust dump has no object deletion, no caught exception, no `input()` and no second file.
  - No test reads a still-running trace through the real commands.
