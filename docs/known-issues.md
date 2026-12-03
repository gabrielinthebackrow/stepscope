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
- **Rust-phase rules are not implemented.** The list "Command rules to test in the Rust phase" in `docs/ipc.md` has no test yet (`cargo test` runs 0 tests). The Rust phase must implement each rule, including the kill tests that need a program with a live non-daemon thread after `done`.
- **No end-to-end check of the window.** Nothing automated confirms that the window opens, the heading renders and the webview reports no CSP violation. Planned with WebdriverIO and tauri-driver (TDD 8, TDD 10 step 8).
- **Monaco bundle is trimmed.** `src/monaco.ts` imports the core editor, the find widget and Python only, so editor features outside those (folding, bracket matching, and similar contributions) are missing until imported explicitly. `dist` went from about 15 MB to about 4 MB.
- **Opaque attribute forms come from the tracer.** An int beyond 2^53 or a non-finite float as an attribute of an `opaque` object arrives as `{v: "<int>"|"<float>", t: "obj"}`, and a string attribute is cut to 100 chars without `len`. `docs/ipc.md` documents this as the tracer behaves. The tracer (`viewers.summary`) was not changed.
