# Plan inputs for the next implementation steps

Findings from the independent review of commit 8b9a8ab (gpt-6.2-sol) that belong to TDD section 10 steps not started yet. Each item: the problem, the evidence, and the proposed fix as reported.

## Step 4 (console input, step-limit resume, call tree, problems, multi-file)

- **frontend#3** (major, `src/controller.ts:234-235; src/panels/Console.tsx:99-132`)
  - Problem: A Python program that calls input() cannot continue from the UI (F9/F36). This is scheduled in TDD step 4, but blocks a common student program today.
  - Evidence: Ran the real tracer on input('Name? '): it emitted input_request and completed when given a reply. Replayed that event at the frontend IPC boundary: the UI showed Waiting for input, but the console had no textbox or EOF control and discarded the prompt.
  - Fix: Keep the input request and prompt in run state. Show a console field with submit and EOF, scoped to the requesting run, and handle rejection and duplicate submission.
- **frontend#4** (major, `src/controller.ts:237-239, 274-280; src/components/TopBar.tsx:118-137`)
  - Problem: The hard-coded 1,000,000-step threshold pauses a run that the UI cannot resume. Users cannot double or disable the limit as specified by F11.
  - Evidence: Emitted limit_reached at the frontend IPC boundary. The UI showed Paused at step limit; there was no Continue control or settings path, only Stop. No frontend action invokes continue_run.
  - Fix: Offer Double limit, Continue without a limit, and Stop. Keep the pause visible until the backend accepts the requested action, and expose the threshold in settings.
- **frontend#5** (major, `src/controller.ts:274-277, 346-348; src/editor/Editor.tsx:75-89`)
  - Problem: Multiple tabs do not provide multi-file execution (F3). All runs force single_file, and even a project trace cannot display the executing source unless the exact file path already has a tab.
  - Evidence: In the headless project fixture, step 8 executed inside util.py's double(), but Monaco still showed main.py with no current-line arrow. The frontend ignores TraceFile.source; running from the actual UI also always sends single_file:true.
  - Fix: Add project and entry selection, pass the proper project root, and display a read-only trace-source tab by file ID when entering a file not already open. Use the traced source when a disk or editor buffer differs.
- **integration#10, timeline part** (major, `src/timeline/draw.ts:55-63`; F38, acceptance criterion 6)
  - Problem: caught and uncaught exceptions share one red timeline mark, so the student cannot tell the error that ended the run from one the program handled. The editor underline now points at the origin line, and the Problems and Call Tree panels above are step 4; this timeline distinction is the remaining part.
  - Not done in the file-I/O and editor round: `src/timeline/` was off-limits there.
  - Fix: add a caught/uncaught flag to `TimelineBucket` (Rust `get_timeline`, `docs/ipc.md`) and draw uncaught in a distinct style (for example a taller or outlined mark), with a draw test for both. Do it together with the Problems panel, which needs the same caught/uncaught grouping.
  - Tests required when done: `src/timeline/draw.test.ts` (a bucket with an uncaught exception and one with a caught exception produce different mark calls) and `src-tauri/tests/trace.rs` (the per-bucket flag from `get_timeline`). Also `src/editor/Editor.test.tsx` (the marker of a caught step differs from the uncaught origin marker; the test 'the current step of an exception event is marked too' pins the current undistinguished encoding and changes with it). Needed for acceptance criterion 6.
- **integration#3** (major, `src/controller.ts:234-240, 278; src/panels/Console.tsx:99-134`)
  - Problem: Students cannot answer `input()` or resume after the million-step pause. Both events change the status badge, but there is no control to unblock the process. The default threshold cannot be configured or disabled (F9, F11, F36; acceptance criterion 5).
  - Evidence: Rust's real Tauri mock-runtime tests delivered `Ada` through `send_input` and resumed a threshold pause through `continue_run`. Targeted Vitest tests delivered those same events to the frontend: the prompt was discarded and no response field or Continue button appeared. There are no production UI callers of either command.
  - Fix: Retain the pending prompt, wire console submission and EOF to `send_input`, and offer Continue, Continue without a limit, and Stop at the threshold. Test both flows from the UI through real IPC.
- **integration#4** (major, `src/controller.ts:271-282, 346-348; src/components/TopBar.tsx:100-115`)
  - Problem: The desktop app cannot trace a multi-file project. It always sets `single_file: true`, and there is no folder or entry-point selection (F3; acceptance criterion 4). Opening the imported files as extra tabs does not help.
  - Evidence: Ran a project with an entry file and two mutually importing modules using bundled Python. With the UI's flags, SQLite had only the entry file and four steps; in project mode it had all three files and 18 steps. The existing frontend project fixture supplies tabs and a multi-file trace that the real Run action cannot produce.
  - Fix: Add project and entry selection, pass the selected project root with `single_file: false`, and open the traced source when a step enters a file not already in a tab.

## Step 5 (interpreters, packages, numpy/pandas views)

- **tracer#7** (major, `tracer/stepscope_tracer/viewers.py:117-129; docs/PRD.md:87`)
  - Problem: The trace cannot support NumPy section navigation (F27): it permanently omits every section except the first. Empty leading axes can also discard the whole array view.
  - Evidence: `np.arange(24).reshape(2, 3, 4)` recorded only values 0-11 and a `sliceable` flag; there is no section data to retrieve from the finished trace. `np.empty((0, 2, 3))` became type-only opaque because the viewer indexed the empty axis at zero.
  - Fix: Store a bounded, indexed set of sections per snapshot, or revise F27 and clearly mark the view as first-section-only. Retain shape and dtype with an explicit empty preview for zero-sized axes.
- **tracer#8** (major, `tracer/stepscope_tracer/viewers.py:70-78,132-152`)
  - Problem: NumPy and pandas previews can display rounded integers as if they were exact, including integers the program itself still holds exactly.
  - Evidence: The program printed `9007199254740993` from both an `int64` array and a DataFrame with an `int64` column beside a float column. The array put the integer on the wire as a JSON number that rounds in JavaScript. The DataFrame had already recorded `9007199254740992.0` under an `int64` header because `rows.values` coerced the mixed columns.
  - Fix: Extract DataFrame cells column by column without common-dtype coercion. Encode integers outside JavaScript's safe range as decimal strings or tagged cells across NumPy and pandas previews, with a round-trip test.
- **integration#5** (major, `src/controller.ts:271-282; src/viz/objects.tsx:130-143`)
  - Problem: Students cannot use numpy or pandas from their own environment. The app always selects its private Python and provides neither an interpreter selector nor package installation. Higher-dimensional arrays also lack the required slice navigation (F14, F15, F27; acceptance criterion 3).
  - Evidence: Ran the tracer tests with real numpy and pandas in a scratch venv using bundled Python. The headless browser rendered the dedicated grid and table from fixtures. Those working pieces are not connected to a desktop route for choosing the student's venv. The ndarray card explicitly displays only the leading section.
  - Fix: Expose interpreter detection and a custom executable path, plus package management for the bundled environment. Verify an actual user-venv script through the desktop UI, and support selecting ndarray slices.
  - Note: Interpreter selection and package management.
- **rust#4** (major, `src-tauri/src/lib.rs:178-182; src-tauri/src/runner.rs:290-291, 329-334; src-tauri/src/pyenv.rs:51-90`)
  - Problem: Two app instances can concurrently rewrite one persistent venv. The mutex only protects one runner, and two AppImages have different mount paths, so one instance can replace the other's interpreter links or race its venv creation.
  - Evidence: Ran the real `pyenv::ensure` concurrently against two copies of the bundled Python and one initially empty environment. Observed `File exists` and `No such file or directory` initialization failures, and a successful pair where `pyvenv.cfg` named one bundle but the executable resolved to the other. Removing that backing mount made the returned interpreter path unlaunchable.
  - Fix: Use a stable, versioned runtime location outside the AppImage mount and a cross-process lock for venv creation and repair. Keep existing installed packages during migration. Test cold starts from two processes and closing either simulated mount.
- **integration#8** (major, `src-tauri/src/lib.rs:180-182; src-tauri/src/pyenv.rs:64-91`)
  - Problem: Two AppImage instances share one venv but rewrites point it at whichever instance last repaired it. Closing that instance can break subprocess launches from a trace still running in the other one.
  - Evidence: Mounted the real AppImage twice without starting the GUI. Created the shared venv with mount A, held a Python process open, and repeated the app's symlink removal and upgrade with mount B. After B unmounted, the venv Python was dangling even though A remained mounted; the live Python process failed to launch `sys.executable` with `FileNotFoundError`. The Rust `env_lock` is per process.
  - Fix: Use a stable writable runtime location keyed by bundled Python version. Lock initialization across processes and avoid changing the base interpreter of a venv while another process is using it.
- **rust#9** (improvement, `src-tauri/src/pyenv.rs:67-90; docs/known-issues.md:23`)
  - Problem: The known interrupted-venv issue is worth fixing before package management ships: an environment with no pip is permanently accepted as ready, so retrying the app will not fix package installation.
  - Evidence: Created the same partial state using the bundled `python -m venv --without-pip`. The real Rust `ensure()` returned success, but the interpreter's `-m pip --version` failed with `No module named pip`. Ordinary scripts still run; the package-management IPC is not yet implemented.
  - Fix: Verify readiness before writing a completion marker. If the interpreter exists but pip is missing, repair it with the bundled `ensurepip` without clearing installed packages. Test startup from the partial state.
- **integration#13** (minor, `src-tauri/src/pyenv.rs:67-89; docs/known-issues.md:23`)
  - Problem: An interrupted first-run venv may be treated as initialized forever without pip. Plain tracing can still work, but the advertised package workflow will not recover on retry.
  - Evidence: A targeted Rust test built the partial state with bundled `python -m venv --without-pip`. Real `pyenv::ensure` returned success, while the returned interpreter reported `No module named pip`.
  - Fix: Write a readiness marker only after venv creation and a pip check succeed. When it is absent, repair with `ensurepip` or finish initialization without deleting installed packages.

## Step 6 (settings, i18n)

- **integration#11** (major, `src/i18n/index.ts:6-13; src/controller.ts:30-31; src/editor/Editor.tsx:156-173; src/components/TopBar.tsx:138-140`)
  - Problem: Italian and English resources exist, but the interface is not completely localized and users cannot select a language (F40; acceptance criterion 8).
  - Evidence: Headless Chromium selected Italian and rendered `Esegui` and `Terminato`, but Settings was an inert placeholder. Application-generated Rust error strings are displayed verbatim, and editor fallback messages are hardcoded. Matching locale keys do not cover those paths. Python's own output and exception type names need not be translated.
  - Fix: Provide a persistent locale selector and translate application errors using stable error codes and parameters. Check rendered error and fallback paths in both locales.
  - Note: The hard-coded English literals in the editor are fixed in the current round; language selection and translated app errors remain.

## Step 7 (CI, release, updater)

- **integration#0** (critical, `src-tauri/tauri.conf.json:26; scripts/check-bundle.mjs:71-83`)
  - Problem: The supplied AppImage cannot launch on stock Ubuntu 24.04, even though the bundle check passes. This blocks PRD acceptance criterion 9 for that artifact.
  - Evidence: Extracted the AppImage headlessly. Its executable directly needs the bundled WebKitGTK and JavaScriptCore libraries, both of which import GLIBC_2.44 symbols. Ubuntu 24.04 ships glibc 2.39, and the image contains no replacement glibc. On the build host, `npm run check-bundle` exited 0: it exercises the bundled Python, not the application loader.
  - Fix: Build on a Linux baseline no newer than the oldest supported distribution. Gate the release on a loader and installed-app smoke test on stock Ubuntu 24.04, in addition to the size and Python checks.
  - Note: **Blocks the release.** Build the AppImage on the oldest supported distribution, for example ubuntu-22.04 in CI, and test that the packaged app starts on stock Ubuntu 24.04.
- **integration#12** (major, `docs/TDD.md:314-332; src-tauri/Cargo.toml:16-28; src-tauri/tauri.conf.json:26-30; README.md:3-7`)
  - Problem: There is no checked-in cross-platform release pipeline, updater, or installation guide. Windows and macOS installs cannot be accepted from this checkout, and GitHub update proposal and installation are not implemented (PRD §9, F43, N8; acceptance criteria 9-10).
  - Evidence: The reviewed commit has no `.github` workflows, updater dependency/configuration, or update UI. Only Linux artifacts were available. The README gives no installer, FUSE, SmartScreen, or Gatekeeper instructions. The bundle checker assumes an untargeted output directory and its Windows/macOS paths only inspect extracted contents.
  - Fix: Add the tagged build and smoke-test matrix with explicit installer targets, signed update artifacts and confirmation UI. Feed the bundle checker the actual artifact paths, bound subprocess waits, and document platform-specific installation steps.

## Step 8 (E2E, performance, hardening)

- **tracer#12** (improvement, `tracer/stepscope_tracer/encoder.py:614-657; docs/known-issues.md:7`)
  - Problem: The documented retention delay changes observable resource cleanup, not just weak-reference inspection.
  - Evidence: Stored a `TemporaryDirectory` just past the default list preview, dropped its direct reference, ran 50 loop steps, then cleared the list. Native Python reported that the directory no longer existed; the traced run reported that it still existed.
  - Fix: Prioritize release checks for entries that can finalize when their known holders disappear, without unbounding the sweep. Document that timing-sensitive resource cleanup should be explicit (`with` or `.close()`) and pin the behavior with a filesystem regression test.
- **tracer#13** (improvement, `tracer/stepscope_tracer/store.py:76-84; src-tauri/src/trace.rs:122-138`)
  - Problem: Console paging bounds rows, not their size; the tracer can produce a single arbitrarily large IPC row or repeatedly copy a growing same-step string.
  - Evidence: A three-step program printing 32 MiB stored all 33,554,433 characters in one row. Printing about the same volume from a built-in `map` in a single step produced only six rows, the largest about 7.6 MB. Each row is returned whole by `get_output`.
  - Fix: Split output into byte-bounded chunks, coalesce only below that bound, and page reads by bytes as well as row count. Expose a clear pause or spill policy if disk space becomes tight.
- **tracer#14** (improvement, `tracer/stepscope_tracer/tracer.py:66-74,303-318; tracer/stepscope_tracer/store.py:94-99`)
  - Problem: A single deep exception stores many overlapping copies of the same traceback, making error storage quadratic in call depth.
  - Evidence: A failing 800-level recursion on the bundled Python stored about 21.3 MB of traceback text across 803 exception rows in a 23.7 MB database. Most of the text was repeated prefixes or suffixes of the same propagation chain.
  - Fix: Store traceback frames or shared propagation chains once and assemble the selected traceback on demand. Add a deep-unwind test that checks both correctness and storage growth.
- **frontend#17** (improvement, `src/trace/states.ts:6-8, 36-54; src/trace/reconstruct.ts:28-39; src/viz/layout.ts:9-10, 102`)
  - Problem: A 2,000-entry cache does not bound retained bytes. Snapshots copy the whole heap index when a single object changes, and layout separately retains each visited object ID for the entire run.
  - Evidence: In a controlled Chromium test with 1,400 live objects and one changed object per delta, filling the exact 2,000-entry StateStore increased retained JS heap by about 99 MB after forced GC. This measured the cache independently of DOM/rendering memory.
  - Fix: Budget the cache by bytes, share heap index structure across snapshots or retain keyframes plus compact patches, and bound or compact historical slot metadata. Add a long-trace memory regression test.
