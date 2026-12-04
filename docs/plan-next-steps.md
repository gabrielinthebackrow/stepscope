# Plan inputs for the next implementation steps

## Method

Applies to all Stepscope development from now on.

1. **Closed list before starting.** Every phase starts from a fixed list of points, each with its acceptance test (it fails first, passes after the fix). The developer works one point at a time, in order.
2. **Review limited to the list.** Reviewer and tests expert check only the points of the list and regressions caused by those changes. New problems outside the list do not block the phase: they are recorded here as candidates for a later phase (unless they are a crash, data loss or wrong state in an ordinary program).
3. **Small tasks.** A point that does not close in 2 rounds is split into smaller sub-points, each with its own test, instead of more rounds on the same block.
4. **Conflicting requirements.** If a problem keeps coming back in different forms because two PRD/TDD requirements conflict, stop and ask for a decision instead of chasing edge cases.
5. **Save at every closed point** (small commits). A phase that does not pass is saved as WIP: on main if the gate passes, otherwise on a `wip/<phase>` branch, with its open findings written here first.
6. **No PRD or TDD requirement changes without the user's approval.** Implementation details in the TDD may change.

## Decisions

- **Trees (graph view), done (D1):** back to the original PRD/TDD (F34, TDD 6.2 as in commits 075cc4e and 6d566a8). Stability wins: arrows of a tree may pass over other cards, as in Python Tutor. The rule "chains and trees of instances cross no card" added in the Sol2 graph phase is removed from TDD 6.2 and known-issues. Still guaranteed: no overlapping cards, no arrows over other cards for linked lists and variables where this already works, rewind returns cards to their place, N2. `layout()` no longer searches, reserves or rolls back arrow corridors: children go in the first free rows of the column right of the parent. Orthogonal arrows (`corridorOf` in `Viz.tsx`) and the column for instance children stay because the linked lists need them (stacked nodes next to method cards; a 15-node chain on one row).
- **N7** (AppImage about 160 MB) and **F29** (repr only for verified types): approved by the user as they are.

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

- **`open(0)` and a real stdin** (major, `tracer/stepscope_tracer/ipc.py`; `docs/known-issues.md` "Direct reads of fd 0")
  - Problem: fd 0 of the traced process is still the control pipe from Rust. `open(0).readline()` or `os.read(0, n)` hang without an `input_request`, and the next `input` message is swallowed by the router. The console input field of this step would never receive a request for them.
  - Fix: Move the control channel to another descriptor (as was done for fd 1) and give the program a defined stdin: the console input of this step, with EOF. Until then, return EOF at once instead of hanging. Test `open(0).read()`, `os.read(0, n)` and `sys.stdin` against the same input and EOF.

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

- **integration#0** (critical, `src-tauri/tauri.conf.json:26; scripts/check-bundle.mjs` `checkContent`)
  - Problem: The supplied AppImage cannot launch on stock Ubuntu 24.04, even though the bundle check passes. This blocks PRD acceptance criterion 9 for that artifact.
  - Evidence: Extracted the AppImage headlessly. Its executable directly needs the bundled WebKitGTK and JavaScriptCore libraries, both of which import GLIBC_2.44 symbols. Ubuntu 24.04 ships glibc 2.39, and the image contains no replacement glibc. On the build host, `npm run check-bundle` exited 0: it exercises the bundled Python, not the application loader.
  - Fix: Build on a Linux baseline no newer than the oldest supported distribution. Gate the release on a loader and installed-app smoke test on stock Ubuntu 24.04, in addition to the size and Python checks.
  - Note: **Blocks the release.** Build the AppImage on the oldest supported distribution, for example ubuntu-22.04 in CI, and test that the packaged app starts on stock Ubuntu 24.04.
- **integration#12** (major, `docs/TDD.md:314-332; src-tauri/Cargo.toml:16-28; src-tauri/tauri.conf.json:26-30; README.md:3-7`)
  - Problem: There is no checked-in cross-platform release pipeline, updater, or installation guide. Windows and macOS installs cannot be accepted from this checkout, and GitHub update proposal and installation are not implemented (PRD §9, F43, N8; acceptance criteria 9-10).
  - Evidence: The reviewed commit has no `.github` workflows, updater dependency/configuration, or update UI. Only Linux artifacts were available. The README gives no installer, FUSE, SmartScreen, or Gatekeeper instructions. The bundle checker assumes an untargeted output directory and its Windows/macOS paths only inspect extracted contents.
  - Fix: Add the tagged build and smoke-test matrix with explicit installer targets, signed update artifacts and confirmation UI. Feed the bundle checker the actual artifact paths, bound subprocess waits, and document platform-specific installation steps.

- **Windows and macOS are not testable from this checkout** (only Linux was built and run). The release matrix must run on native runners: the Job Object and SQLite file sharing on Windows, the Quit menu and Cmd+Q routing (`route_quit`) on macOS, and each installer built and started on its own platform. `scripts/check-bundle.mjs` only lists the unpacked msi, nsis and dmg files; it checks their tracer hashes but cannot run their Python.
- **AppImage glibc**: see integration#0 above. The extracted AppImage needs `GLIBC_2.44` (bundled WebKitGTK), so it does not start on Ubuntu 24.04 (glibc 2.39). `check-bundle` does not detect this (it runs only the bundled Python): add a loader check of the AppImage binary (for example `ldd` or `objdump -T` against the oldest supported glibc) to the release gate.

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
  - Fix: Budget the cache by bytes, share heap index structure across snapshots or retain keyframes plus compact patches. Add a long-trace memory regression test. The slot memory of the layout is not bounded (positions for the whole trace are a TDD 6.2 requirement): see "Layout memory is not bounded" in `docs/known-issues.md`.
- **frontend (Fit readability and arrows from variables)**
  - Problem: Fit only scales the whole heap. A tall or wide heap is shown whole but cannot be read: the 621-object grid at 8%, a 15-node linked list at 30%, a depth-4 tree at 21%. An arrow from a variable that points into the middle of an instance chain still crosses the nodes before it.
  - Fix: let Fit keep a readable minimum zoom (or fit to width or height and pan), or pack root lanes to the window's proportions once, at the start of a run. Positions must not depend on the window size within a run (F34). Route arrows from variables to non-lane objects so they enter from above the target's row when that corridor is free. Add the 621 grid, the 15-node list with `cur`, and the depth-4 tree to browser-check, with a minimum zoom (0 crossings for the list; tree arrows may cross, D1).

- **Detached children on macOS and native Windows/macOS tests** (major, `src-tauri/src/tree.rs`; `docs/known-issues.md` "Descendants that cannot be found")
  - Problem: Stop and Close signal only the process group on macOS, so a child started with `start_new_session=True` survives. The Linux fix (the `STEPSCOPE_RUN` tag read from `/proc`) does not exist there. This was confirmed from the source and by the same strategy failing on Linux, not on a Mac. The rest of the Windows and macOS behaviour (Job Object assignment, SQLite cleanup, Quit paths, recent files outside `$HOME`) was also verified only through sources and simulated failures.
  - Fix: Follow the descendants on macOS too (for example the parent chain from `proc_listchildpids` or `sysctl`), or state the limit in the UI until then. Run an E2E test with a detached child on a macOS runner and the Windows/macOS cases above on native runners (step 7 matrix).
  - Sol3 review (minor 10, `src-tauri/src/tree.rs:49-56`), kept here because it cannot be tested on Linux. Evidence: on Linux, signalling only the tracer's process group leaves a `start_new_session` child alive while Close kills it; the macOS branch is that same group-only signal, so the finding comes from the code, not from a native run. Fix as reported: collect the descendants by parent pid while the tracer is alive, and before killing the group recheck each one by pid and creation time, then kill the verified ones that are outside the group. Test (native macOS runner only): a ready child in its own session is killed by Stop and by Close. A child that is already an orphan when Stop or Close runs is not found by this approach unless children are tracked before their parent exits: that limit stays documented. No code change until a macOS runner exists.

## Graph layout: status and open items

Current state after D1 to D8 (the "Sol2 graph" phase, run 19ad5902, and the fixes that followed). The gate passes: typecheck, lint, vitest, build and `npm run browser-check`. What the layout does is in TDD 6.2 and `docs/known-issues.md`; this section lists what each point closed and what stays open on purpose.

Closed (each point has a test that fails without its fix, unless it says that the point was already fixed):
- **D1, trees: stability first.** Back to the original PRD/TDD (F34, TDD 6.2 as in 6d566a8). A child goes in the first free rows of the column right of its parent; no corridor is searched or reserved, and the arrows are computed after the layout, so tree arrows may cross cards, as in Python Tutor. `layout.test.ts` "D1: a child is in the first free rows of the column right of its parent". The rule that chains and trees of instances cross no card was removed.
- **D2, round-6 blocking fixes re-verified after D1.** `corridorOf` with the method cards of a class (`Viz.test.tsx` "arrows of a linked list class with method cards, stepped from step 0"), the older object keeps its remembered place (`layout.test.ts` "an object that was alive at a step keeps its place when it is back with one that took the place while it was dead"), `firstFree` linear for the items of one sequence (`layout.test.ts` "a list of 3000 dict items"), and the caches of `Viz.tsx` (keyed by object identity; a new run gets a new layout memory). One stale-cache bug was found and fixed there: a jump between two steps that differ only in the width of a value before a reference left the arrow where it was (`Viz.test.tsx` "a jump between two steps where nothing changes still moves the arrow").
- **D3, minor findings of round 6** (all closed, none open):
  - D3.1: a card whose size swings across its home size jumps on every step; documented in known-issues (`layout.test.ts` "D3.1: a card whose size swings across its home size").
  - D3.2: a step where every object already has its place does not reserve the other slots of the objects (`layout.test.ts` "D3.2: a step where every object already has its place").
  - D3.3: the rewind check also steps back with ArrowLeft and Home (`scripts/browser-check.mjs`, section 9).
  - D3.4: the malformed TDD sentences are fixed, and the layout memory is not bounded: positions for the whole trace are a TDD 6.2 requirement (known-issues "Layout memory is not bounded", about 30 MB for 200,000 objects with one slot each; the test "D3.4: the memory grows by objects and distinct slots, not by steps").
  - D3.5: tests for the growth factor 1.5 and no growth room for dicts (`layout.test.ts` "D3.5: the room a card asks for"), the culling `MARGIN` (`Viz.test.tsx` "D3.5: a card 200 px outside the viewport is in the DOM and one 400 px outside is not"), the exact x of the corridor, and every cell of an attribute row in browser-check.
  - D3.6: the retargeted-arrow N2 check repeats `RETARGET_RUNS` runs of 100 steps and takes the median of their p95 (`scripts/stats.mjs`). D3.7 to D3.9 found nothing more: D3.7 and D3.9 were the layout-memory bullet (done in D3.4), and the list has no bullet 8.
- **D4, dict cards overlapped the next card.** The estimate and the table now share one column rule: `pairColumns` in `src/viz/size.ts`, drawn by `PairsTable` in `src/viz/objects.tsx` with fixed column widths; wrapped keys count in the height. `size.test.ts` "an attribute name longer than half the card wraps too, and the estimate counts its lines"; browser-check section 10 (a dict of 5 and one of 10 entries plus the next card).
- **D5, a jump left the arrow on the wrong field.** Already fixed by D2 (the arrows are measured again for objects that are not the ones drawn last); browser-check section 11 now guards it in Chromium.
- **D6, open Attributes panels covered each other.** The attributes of an opaque object open in one inspector panel (`Inspector` in `src/viz/objects.tsx`), outside the heap and the zoomed world, one at a time; no `details` panel is drawn over the cards any more, and no card moves. `Viz.test.tsx` "the attributes are shown by one inspector, not in the card"; browser-check sections 8 and 8b (two panels, both orders).
- **D7, a retarget measured the whole graph.** `measure` in `src/viz/Viz.tsx` keeps the paths of the arrows that start in cards when no card moved and no object with references changed, so a variable that changes object measures its own arrow only. `Viz.test.tsx` "D7: a variable that changes object measures its own arrow only"; browser-check section 1d (30 x 40 grid, median p95 about 12.7 ms against 16 before 23 ms).
- **D8, arrows from variables crossed cards.** An arrow from a variable to a card of a further lane (14 and 60 named lists) goes down the gap beside the heap, across the lanes along a free row boundary (`crossingRow` in `src/viz/route.ts`) and into its target from the gutter on its left. `route.test.ts` "14 named lists: each card of a further lane has a row boundary that no card before it spans"; browser-check sections 6 and 6b (0 crossings, also stepping forward and back).

Open on purpose, documented in `docs/known-issues.md` (do not chase; stability first, F34):
- Arrows of trees of instances may cross cards (D1).
- The `next` arrows of a chain built through `__init__` that wraps into another lane (`head = Node(i, head)` with 15 nodes) and an arrow from a variable into the middle of a chain (`cur`) may cross cards.
- Arrows from the items of a list or dict are curves and cross the items before them on the row.
- A card that outgrows its room, or whose size swings across its home size, moves itself and returns when the step is shown again.
- The layout memory is not bounded (positions for the whole trace); the cache of states is not bounded by bytes (frontend#17, step 8).
- Fit shows a long chain or a deep tree whole but small.

## Phase A editor and files: status and candidates

Closed: A1 to A8, all points closed. (This section was rebuilt from the review journal: the developer's own summary was lost.)

Minor findings:
- **Cancellation gap (A4).** `src/controller.ts` around line 430: `entrySha256 = await sha256Hex(source)` runs after the last `live()` check; check `live()` again before `stopPlay()`, `epoch++` and clearing the run.
- **TDD drift (A4).** `docs/TDD.md` around line 174 lists `done` statuses without `source_changed`.
- **Acceptance coverage (A4).** No single test holds `get_app_interpreter`, saves the file externally, releases and expects a conflict; coverage is split between Rust and frontend tests.
- **Atomic save tests (A2).** The partial-write failure is tested on `write_atomic_with` (`src-tauri/tests/atomic_write.rs`), not through the real `write_text_file_atomic` command. The read-only check in `src-tauri/src/atomic_write.rs` looks only at mode bits, not at actual write access.
- **Encoding tests (A3).** `src/controller.encoding.test.tsx` "Save over a file that became Latin-1" passes without the fix, and the "became Latin-1" tests use the CP1252 fixture. `src/fs.ts` `decodeSource` refuses a pure-ASCII file that only declares a non-UTF-8 encoding (it could be saved unchanged). A file with a UTF-8 BOM and a non-UTF-8 declaration is accepted; Monaco can drop a leading BOM on save, unlike what the known-issues entry says.
- **Conflict guard untested (A5).** With the guard in `holdForConflict` (`src/controller.ts:163`) removed, all controller tests pass. The Run + EACCES test already passed before A5 (covered by the A4 `live()` guard).
- **Weak assertions (A6, A7).** The reopen half of "a Save As to another path discards the trace" asserts nothing new. The timeline unit test (`src/timeline/Timeline.test.tsx` around 559-575) parses the inline `minWidth` string (jsdom has no layout; browser-check 12 covers the width). The comment at `src/timeline/Timeline.tsx:128` says "at least the old 7 rem", but the floor is `calc(13ch + 1rem)`.

Candidates (outside the list):
- **Saving into a read-only folder.** The atomic save creates its temp file in the target's folder, so a writable file in a folder the user cannot write to can no longer be saved (the plugin could), and names near NAME_MAX may overflow. Document in known-issues or fall back to an in-place write after a backup.
- **Save after the tab closed.** `write` now drops a save whenever the tab is gone after an await. If a native Save As dialog does not block the window (xdg portal on Wayland), closing the tab during the dialog loses that save.
- **BOM and the entry digest.** `tracer/run.py` `entry_digest` ignores a leading BOM; `src/lib/sha256.ts` hashes the tab text as it is, so a tab text starting with U+FEFF can be refused as changed.
- **Flaky viz tests under load.** `src/viz/Viz.test.tsx` failed about 20 tests under full CPU load (a 5 s timeout, then cascading `act()` calls). The `testTimeout: 30_000` in `vite.config.ts` (phase D) should cover it; confirm under load.

## Phase B tracer: status and candidates

Closed points: B1, B2, B3 (with B3.1), B4, B5, B6, B7, B8, B9. All points closed.

Minor findings and candidates (none blocking):

- Repo hygiene: the main checkout `/home/gabriele/Downloads/stepscope` has an uncommitted copy of the B1 `tracer/stepscope_tracer/ipc.py` change next to unrelated viz work; remove it there so it does not land in the wrong commit.
- Docs, B1: `docs/TDD.md:182` (section 4.6) still says a program reading fd 0 reads the control channel; say that direct fd 0 reads see EOF until raw stdin is supported (step 4). The step 4 entry "`open(0)` and a real stdin" (line 49-51 above) still describes the hang; start it from the current state (EOF at once, only the real stdin is left). `docs/ipc.md:91` says the private descriptors are "not inherited by child processes": true for subprocess/exec, not for `os.fork` or multiprocessing with fork.
- Recursion on 3.11 (`tracer.py:109-117` `uncounted`, `docs/known-issues.md:12`): the FASTCALL rule also skips the charge for a bound method called with keywords (`l.sort(key=w)`) and for star calls (`sum(*[map(w, ...)])`; native fails at 100, traced at 146). Restrict the rule (builtin functions only, no `CALL_FUNCTION_EX`) or document it. Also align the text with measurements (`sorted(key=f)` costs 2 levels per call, `max(genexpr)` 3).
- `PROFILE_ROOM` (`tracer.py:73`, `:338`): the 10-level margin is checked only at Python call events; the tracer's own frames (`Writer.write`) and `Channel.ask` run unchecked. Add a comment naming them, or a debug check that `sys.getprofile()` is still the profile function.
- Test, B3.1 (`tests/test_recursion.py`, last test): it prints `print("", end="")`, which `Writer.write` skips; use `print(n, end=" ")` and compare the trailing lines to cover the deeper path.
- Test, groups (`tests/test_exceptions.py:597-610`): `nest(50)` is the 31st child, so only the 10-per-group cap is tested. Put it first, and add 10 groups of 10, to cover `GROUP_DEPTH` and `GROUP_BUDGET`.
- Test, B6 (`tests/test_stdio.py:313-328`): zero-size reads run only with an empty buffer; add `sys.stdin.read(1)` before one of them.
- `Stdin.closed` (`ipc.py`, `_check` at 138-140): stays False when the program closes only `sys.stdin.buffer` (native True). Add a `closed` property that reads `buffer.closed`.
- Delegated re-raise (B4, `tracer.py:579` `_came_back`, `_on_return`):
  - A helper or `__exit__` that handled another exception before its bare `raise` still gives a new origin at the call line; same for a bare `raise` in `async __aexit__` on 3.9/3.13/3.14. Resolve the chain of other exceptions before the `_came_back` check.
  - An explicit re-raise in untraced library code (`Future.set_exception(e)` then `f.result()`) is treated like a bare `raise`: earlier caught rows flip to caught=0, and a user frame that catches it gets no row. Restrict the match or document it; `known-issues` says explicit `raise e` is a new origin, true only for traced helpers.
  - Steps without a row are more common. `docs/ipc.md:65` ("one row for each user frame") is stale, and `Editor.tsx:166-167` falls back to the generic "Exception" hover. Update the doc or fall back to the row of the same propagation.
- OrderedDict (B5, `encoder.py:53` `ODICT_KEY_TYPES`): tuple keys (LRU memo `cache[(n, k)]`) show no entries and their values leave the graph; consider a bounded check for tuples and frozensets of builtin scalars. When entries are withheld the card reads like ordinary truncation (`src/viz/objects.tsx:92`, "showing 0 of N"); show a reason.
- Fraction (B7, `viewers.py:175-193`): components that cannot be turned into text (`Fraction(10**5000 + 1, 3)` on 3.11+, digit limit) give an empty preview; catch in `fraction_repr` and return `<Fraction>`. The `known-issues` sentence says "an `int` subclass"; it should say any component that is not an exact `int` (`np.int64` too).
- OSError fallback (B8, `tracer.py:661-676`): text differs from CPython in adversarial cases (`filename2` set with `filename` unset prints `: None -> <H>`; `[Errno N]` is used where Windows writes `[WinError N]`; fields assigned after construction can change the layout, e.g. `OSError('x')` with `strerror` set, `URLError` with `filename` set). Cosmetic; clarify in `known-issues`.
- Library `__str__` (out of B8): a trusted library exception whose `__str__` is Python code reading instance attributes still runs program hooks (`URLError.reason`, `HTTPError.msg` set to a hooked object; `tracer.py:653-665` calls `builtin_str`). General problem for non-`OSError` stdlib exceptions too.
- `SystemExit.code` (B9, `tracer.py:31`, `:864`): the tracer reads the built-in slot, so an overridden `code` property is ignored (native uses its value as exit code). Add one line to `docs/known-issues.md`.

## Phase C Rust and IPC: status and candidates

Closed: C1 live refresh no longer sends the exception history (`get_exceptions_at`), C2 Close waits for a cancelled query, C3 no `done` after Close, C4 raw stderr decoding at chunk boundaries, C5 rejected start leaves no cache folder, C6 macOS detached children (documented, not testable here). All points closed.

Minor findings:

- **TDD schema drift.** The schema block in `docs/TDD.md:187-201` (section 4.7) lacks the `exceptions_step` index that `tracer/stepscope_tracer/store.py` now creates.
- **Exception marker test coverage.** The Editor test "a caught exception between the rows of the uncaught one does not move its origin" was removed with `run.exceptions`. No frontend test mocks `get_exceptions_at` with an interleaved caught row (final step `{caught: false, origin: 15}` plus a caught row at 16, marker on line 2 with the IndexError message). The Rust origin test has no interleaved cleanup-block exception either, so that scenario is untested at every layer. No frontend test combines a long history with the selected-step and final-error markers.
- **Marker and colour flicker.** `src/editor/Editor.tsx:154-177`: the current-step underline is drawn only after its `get_exceptions_at` reply, and not at all if the lookup rejects (before: at once, with the `editor.exception` text). `src/panels/Console.tsx:159-175,247`: new stderr spans are muted and italic for one round trip before turning red. Fix: draw with `text: null` while the reply is pending or failed.
- **`errKey` cost.** `src/panels/Console.tsx:161-164` flatMaps every span of the window on each `lines` change, even with no stderr. The Console test "the page cache has a byte budget" went from about 14 s to about 16 s (timeout 20 s). Collect stderr steps only when some exist, or compute them in `buildLines`.
- **Dead `get_exceptions` in controller tests.** `src/controller.test.tsx:182-188,215`: the `holdMeta` comment and filter and the test name still mention `get_exceptions`, which the refresh no longer sends.
- **rustfmt drift.** `src-tauri/src/runner.rs:171-176` (from C2) and `src-tauri/tests/trace.rs` (from C1) fail `cargo fmt --check`. Format is not part of the gate.
- **Timing-based tests.** `src-tauri/tests/runner.rs:1027-1029` (500 ms sleep before Close), `:1065-1094` (300 ms sleep, and it checks only `is_err()`, not the "app is closing" message) and the 20 ms write gaps in `stderr_text_matches_lossy_decoding_of_the_whole_stream` can pass without exercising the race or boundary on a loaded machine. They cannot fail falsely. Wait on an observable condition instead.
- **known-issues wording.** `docs/known-issues.md:36` says that on macOS any orphan whose parent exited survives. Today an orphan still in the tracer's group is killed by `killpg`; only orphans outside the group survive, even after the planned fix.

Candidates (outside the list):

- **Final count read ignores the read guard.** `Run::end` (`src-tauri/src/runner.rs:230-234`) runs `trace::committed_steps` in `spawn_blocking` without the `reads` guard, so `retire` can delete the files under it, the C2 pattern. Harmless on Linux; on Windows deletion gives up after `CLEANUP_WAIT` and leaves the files for the next start. Bounded by the 5 s busy timeout; older than this phase.
- **Stale test gap.** `docs/known-issues.md` "Test gaps" still lists `raw_output` UTF-8 decoding across 8 KB read boundaries as not asserted; C4 added `stderr_text_matches_lossy_decoding_of_the_whole_stream`. Remove or narrow that bullet.

## Phase D object graph: status and candidates

Closed: D1, D2, D3.1, D3.2, D3.3, D3.4, D3.5, D3.6, D3.7, D3.8, D3.9, D4, D5, D6, D7, D8, D9. All points closed.

Minor findings:

- Tests: the random-forest test (300 seeded forests, no overlap, `child.row >= parent.row`, `child.col === parent.col + parent.w`) was dropped with the crossing checks in D1; restore it without `routeClear` (`src/viz/layout.test.ts`). The D1 test does not check that a child takes the first free row.
- Docs: TDD 6.2 "(una riga)" and the known-issues chain entry overclaim: in 44 of 8,207 chain arrows of random heaps (lists before a linked chain) no corridor exists and the arrow curves over a list. Limit the wording to chains built step by step.
- Docs: `docs/known-issues.md:53` gives "19 items, then 20" as the swinging example; with int items 19 and 20 share a slot. Use 14/18 or 15/16.
- Docs: `docs/known-issues.md:52` still says an opened `<details>` is drawn over its neighbours; since D6 the attributes open in the `Inspector`.
- Docs: the TDD 6.2 clause on swinging cards ("salta a ogni passo che oscilla") was not asked for; drop it or keep it. TDD 6.2 line 310 ("le frecce verso corsie successive" may cross) and the `cur` notes in known-issues and browser-check section 7 are stale after D8 (`cur` now has 0 crossings).
- Docs: the plan's frontend#17 still lists layout retention as a problem (`layout.ts:9-10, 102`); mark it as by design (TDD 6.2, known-issues "Layout memory is not bounded").
- Docs: the "Open on purpose ... do not chase" list includes items that Step 8 plans to fix (`cur` into a chain, Fit readability, cache by bytes), and omits arrows between items of a sequence that wraps at 32 columns. The D7 line "median p95 about 12.7 ms against 16 before 23 ms" is garbled; write one before/after pair. "Section 1d" is ambiguous (two sections carry that label).
- Config: `vite.config.ts` has `testTimeout: 30_000`, outside D1; it can hide slow jsdom heap tests. Use per-test timeouts on the big-heap tests or treat it as a separate change.
- Code: `src/viz/Viz.tsx:309` has a stale comment ("Only the children of an instance or a class have a free gap on their left"); say "may have a free line beside them". `Viz.tsx:333` says both effects run only when `boxKey` changes; only the ResizeObserver effect does.
- Code: `Viz.tsx` measures arrows twice in one commit when a step changes a reference inside an object (`shape` effect and `drawn` effect). Skip the second when `shape` changed. The result is correct; N2 passes.
- Code: `Viz.tsx:302` `if (!card && box)`: when culling removed the target card the arrow falls back to a curve that crosses visible cards (60 named lists, 100% zoom, from step 38). Likely fix: drop `&& box`. Not covered by browser-check, which Fits.
- Code: `Viz.tsx:267` says each arrow gets its own vertical line, but `n % 7` cycles and arrows to the same row in different lanes share a horizontal segment (14 shared pairs in a 30-list trace). Fix the comment or the spacing.
- Code: `layout.ts:183` `for (const oid of placed.size < present.length ? present : [])` hides a condition; write `if (...) { for ... }`.
- Tests: the D3.2 `cellsTaken` helper counts `Set.prototype.add` calls, so it passes with 0 if cells stop being stored in a `Set`; add `expect(added).toBeGreaterThan(0)`.
- Tests: D3.4 memory test uses a `recursion` fixture with one slot per object; add a fixture with a grown or moved card to back "memory grows with distinct slots". The known-issues test only checks "whole trace" and `\d+ MB`.
- Tests: the backward checks of D3.5 (`Viz.test.tsx:536-543`, browser-check section 9) pass even if layout memory is wiped. Use a state whose step-0 position differs from a fresh placement. The comment says "Home" but the move is one step back; the `left` assertion cannot fail there.
- Tests: `reaches` has an untested clause (line outside the source and target cards). The culling test pins `MARGIN` only between about 250 and 400; growth factor 1.55 passes because widths are rounded to cells.
- Tests: `RETARGET_RUNS = 5` is hard-coded in the label (`browser-check.mjs:309`), the TDD sentence and a comment; build the label from `${RETARGET_RUNS}`. The fourth test in `scripts/stats.test.ts` is a source-text regex over a 4000-character window.
- Tests: `src/viz/docs.test.ts` is brittle: exact Italian phrases, a narrow regex, `sources()` also reads `docs.test.ts` itself, a no-op `(?! is not)` lookahead (use `not.toContain`), single-word names skipped, the header comment is out of date. D9 checks titles and names only, not section numbers or figures.
- Tests: `src/viz/size.test.ts` hard-codes `BOX_FRAME` (14) though it is exported; one test restates the implementation, and "a key longer than its column wraps" passes without the fix. The real D4 test is browser-check section 10. `size.ts:84` caps the key column at half the card, so dicts with long keys and short values get narrower and taller; the estimate can run one line large.
- Tests: D5 test goes backwards only with Go to step, never ArrowLeft from a wide step to a narrow one.
- Tests: D6 section 8b uses the same `attrs` for both namespaces, so a panel stuck on the first object passes; use different field names. No test closes the inspector on a new run (`Viz.tsx:113-115`) or covers the wheel guard (`Viz.tsx:313`). The inspector is fixed at top right and not tied to the card; the card's "Attributes" button has no selected style. Confirm the placement with the user.
- Tests: the D7 arrow check only asserts that the arrow changed, not where it ends; check the arrow end against the target card rect. Section 1d p95 (about 12.7 ms) has a small margin against 16 ms and can fail on a loaded machine.
- Tests: the D8 section 6b says "no card moves" but compares no positions; `route.test.ts` "first lane" really tests column 0.

Candidates (outside the list):

- `ObjectBox` memo comparator (`objects.tsx:368`) omits `onInspect`, and `inspect` (`Viz.tsx:115`) closes over `runId`. Safe today only because `controller.ts:430` clears `snap` and `run` together; add a comment or make `inspect` independent of `runId`.
- The inspector (`absolute top-3 right-3 w-80 z-10`) can cover an "Attributes" button in a large heap until the user pans or closes it; not tested.
