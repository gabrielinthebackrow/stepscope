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

### Step 4 decisions (approved by the user on 4/12: Q1 and Q4-Q18 as written, Q2 with the TDD 4.6 change, Q3 with the default 10,000)

- Q1 Typed reply to `input()` is echoed in the console, recorded as stdout of the step (T1).
- Q2 Raw stdin (`open(0)`, `os.read(0, n)`) stays at EOF, a documented limit. No work in step 4. The user approved the TDD 4.6 change: it no longer promises raw stdin.
- Q3 Step limit lives in the store (default 10,000, PRD F11 changed with the user's approval; 0 = none), no editing UI in step 4 (F42 is step 6).
- Q4 Pause at the limit: a strip above the timeline, visible on every bottom tab, with "Double the limit" (2 x steps at the pause), "Continue without a limit" and "Stop".
- Q5 Input field: Enter submits (empty line too), EOF button plus Ctrl+D; Esc in the field does not stop the run; the field shows whatever the cursor position.
- Q6 On `input_request`: switch to the Console tab; focus the field only if focus is not in the editor or another text field.
- Q7 Auto-switch to Console on input only; no switch to Problems when a run fails, but its tab shows a count badge.
- Q8 Call tree row `func  line  -> ret` (step on hover); click jumps to `start_step`; highlight the current call if loaded, plus a "Reveal current call" button (R4, N4); no auto-follow; live refresh of expanded nodes throttled to 500 ms.
- Q9 Problems: one row per propagation (grouped by origin), uncaught pinned first, caught below and paged; click goes to the origin step; traceback on selection; live `caught=false` rows read "propagating" until `done`. Exception steps without a row are ignored.
- Q10 Caught = same red, dashed, thin, 55% alpha; uncaught = solid red wavy marker. Timeline: caught = short tick, uncaught = full bar with outline. Never amber (PRD 8.2).
- Q11 While live, every exception draws as caught on the timeline; uncaught is set once the run ends with an uncaught exception.
- Q12 "Open folder" opens a project; the entry is pinned from the sidebar ("Set as entry"), else the active tab; the Run tooltip names the file. Opening a folder keeps dirty tabs and closes the clean untitled sample. Before Run, other dirty project tabs are saved (usual conflict dialog).
- Q13 A file stepped into without a tab opens as a read-only "(trace)" tab with the traced source, closed when the trace is discarded; reopened when a step enters it again.
- Q14 F10 (per-file arguments) is step 6.
- Q15 No reverse step over/out.
- Q16 A jump that finds nothing (F8, line click, step out) shows a short status text in the timeline area.
- Q17 Line click (F21) jumps only on a click without a selection (a drag to copy does not jump).
- Q18 Save in a read-only folder: in-place write fallback with in-memory rollback on failure; residual crash risk in known-issues.
- A product choice not covered here or by PRD/TDD: stop and ask (CONFLICT), proposing one option.

### Step 4 closed list

Each point has its acceptance test; it must fail before the change. Q16 and Q17 are points E4 and E5.


**Already done, so not points:**
- Breakpoint gutter, F8 and the timeline breakpoint flags (F5, F17, F20).
- Step back, forward, first, last and go-to (F16).
- Step over and step out (F22).
- Line-click jump (F21), the current/previous line arrows (F23), and live navigation (F8).
- Play and speed (F19), the depth band (F18), and Stop (F12).
- Console paging and highlight (F36, output part only).
- Rust `send_input`, `continue_run`, `get_calls`, `get_exceptions` and `get_exceptions_at` are implemented and tested (`src-tauri/tests/runner.rs`, `trace.rs`, `lib.rs:731,764`). No frontend code calls `send_input`, `continue_run`, `get_calls` or `get_exceptions`.
- Project mode in the tracer and Rust (`--single-file` flag; `tracer/tests/test_project.py`; `tests/runner.rs:760`).

**Execution plan.** Two stages; inside a lane the points go one after another, one commit per point.
- Stage 1, four lanes in parallel worktrees from main:
  - Lane 1 Rust and tracer: P2, R1, R2, R3, R4, R6, R5, T1, T2.
  - Lane 2 console and input: P1, C1, C3, C5, C2, C4, C6.
  - Lane 3 panels: N0, N1, N2, N3.
  - Lane 4 editor and navigation: E3, E2, E5, E4, M1, M4, M5, M3.
- The lanes merge into the integration branch `step4` in the order 1, 3, 2, 4, with the full gate after each merge.
- Stage 2, three lanes from `step4`: lane 5 panels (N5, N6, N4, N7), lane 6 editor (E1, M2, M6) and lane 7 E2E (X1, X2, X3, X4). A point whose dependency did not close is skipped and reported.
- Then the stage-2 lanes merge into `step4` (full gate after each; from the lane 7 merge on, the full gate also runs `npm run e2e`), and `step4` fast-forwards main.
- Gates on the VPS: `STEPSCOPE_N2_SCALE=3` for browser-check (approved by the coordinator; see Step 8). Lane 2 also runs RUST (C5 changes `src-tauri/tests/ipc.rs`). Lane 7 runs `FE && browser-check && RUST && npm run e2e`.
- P0 (before the lanes, on main): the Console byte-budget test made faster without weakening it, eslint no longer parses `docs/workflows/`, and the `STEPSCOPE_N2_SCALE` budget in browser-check.
- `src/controller.ts` and `src/store.ts` are hot spots (lanes 2 and 4). New input and limit actions go in `src/runIo.ts`, with one-line calls from `controller.ts`. New panels go in `src/panels/*`.
- Every Rust IPC point also updates `src/trace/types.ts`, `key-tables.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts` and the contract tests.
- Dependencies: R1 before E1; R2 before N5; R3 before N6; R4 before N4; R6 before M2; C1 before C2; C3 before C4; N0 before N1 to N6; M4 before M5 and M6; C1 and C2 before X4; X1 before X2 to X4.

---

#### P1: Cancellation gap after `await sha256Hex(source)`
- **Source:** plan Phase A candidates ("Cancellation gap (A4)"); TDD 6.1 "File e finestra" (a launch is cancelled by Stop, Esc or tab close; Stop during preparation keeps the trace on screen).
- **Current state:** `src/controller.ts:439` `entrySha256 = await sha256Hex(source)` runs after the last `live()` check (`:431`). Lines `:441-446` then call `stopPlay()`, `epoch++`, `states = null`, `navToken++`, `previous = get().run?.id` and `set({run: null, cur: null, ...})`.
  - If Stop, Esc, a newer Run or a tab close hits during the hash, the old trace on screen is wiped.
  - `closePrevious()` then closes its id at `:451`, which contradicts docs/ipc.md ("Stop during that preparation keeps the trace that is still shown").
- **What to do:** after the hash, add `if (!live()) return;` before `stopPlay()`. Nothing is cleared, and `previous` stays unset so nothing is closed.
- **Acceptance test:** `src/controller.test.tsx`. Mock `@/lib/sha256` with a deferred promise.
  1. Show a finished run.
  2. Call `run()`.
  3. While the hash is pending, call `stop()`, which runs `cancelLaunch`.
  4. Resolve the hash.
  - Assert that `get().run` and `cur` are unchanged, `close_run` was not called, `start_run` was not called, and `playing` was not touched.
  - It fails now because `run` becomes null and `close_run` is sent.
  - Add a second case with a newer `run()` in place of `stop()`.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.

#### P2: Atomic save for a writable file in a read-only folder
- **Source:** plan Phase A candidate ("Saving into a read-only folder", "Atomic save tests (A2)"); PRD F2. The old plugin write worked here, so this is a regression.
- **Current state:** `src-tauri/src/atomic_write.rs:42-46` creates the temp file with `create_new` in the target's folder (fails with PermissionDenied in a folder the user cannot write).
  - The read-only check at `:36-38` looks only at `permissions().readonly()`, i.e. mode bits. A file the user cannot write but whose folder is writable (other owner, mode 0644) is silently replaced by the rename.
  - The temp name `.{name}.{pid}.{n}.tmp` can exceed NAME_MAX for names near 255 bytes.
- **What to do (recommended: fallback with rollback, not a message):**
  1. Test real write access first: `OpenOptions::new().write(true).open(&target)` with no truncate. A PermissionDenied refuses the save, replacing the mode-bit check.
  2. Cap the temp name length (a fixed prefix plus the counter, with no copy of the long name).
  3. If creating the temp file fails with PermissionDenied or ReadOnlyFilesystem and the target is writable, fall back to an in-place write. Read the old bytes into memory. Open with write and truncate, then write and `sync_all`. On any failure, rewrite the old bytes and return the error.
  - A disk backup beside the file is impossible here because the folder is read-only. State the residual risk (a crash mid-write) in `docs/known-issues.md` and `ipc.md`.
- **Acceptance test:** `src-tauri/tests/atomic_write.rs`. Skip the tests if running as root.
  - (a) The folder is 0555 and the file 0644: `write_atomic` succeeds, the content is new, and no temp file exists. It fails now with PermissionDenied.
  - (b) The same layout with a failure injected halfway (a fallback variant of `write_atomic_with`) leaves the old content.
  - (c) The folder is writable and the file is not writable by us (mode 0444, or another owner): it is refused and the file is unchanged.
  - (d) A 250-character file name saves.
  - Add one case through the real `write_text_file_atomic` command in `src-tauri/src/lib.rs` tests.
- **Area:** rust.
- **Files:** `src-tauri/src/atomic_write.rs`, `src-tauri/tests/atomic_write.rs`, `src-tauri/src/lib.rs` (test only), `docs/ipc.md`, `docs/known-issues.md`.

---

**Lane TRACER**

#### T1: Echo the typed reply into the console output
- **Source:** PRD F9, F36, criterion 5; TDD 4.6.
- **Current state:** `tracer/stepscope_tracer/ipc.py` `_ask` and `stepscope_input` (`:244-300`) write the prompt to stdout but never the reply. Reply text is not recorded in `output`, so the console reads `Name? ` followed by the next line, unlike a terminal.
- **What to do:** after a non-EOF reply to `input()` or `sys.stdin`, record the reply plus `\n` as a stdout chunk of the current step. Write it to the `output` table only, not to the program's `sys.stdout`. Use the same step as the prompt (the step before the input). Add no new stream value.
- **Acceptance test:** `tracer/tests/test_stdio.py`. Run `n = input("Name? "); print(n)` with reply `Ada`. The reconstructed output up to the end is `Name? Ada\nAda\n`. It currently gives `Name? Ada\n`, because the typed `Ada` is missing. Also cover EOF (no echo) and `sys.stdin.readline()`.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/ipc.py`, `tracer/tests/test_stdio.py`, `docs/TDD.md` 4.6.

#### T2: Stdin minors from phase B
- **Source:** plan Phase B candidates (`Stdin.closed`, test B6).
- **Current state:** `ipc.py` `Stdin.closed` (`_check` at `:138-140`) stays False when the program closes only `sys.stdin.buffer`. `tests/test_stdio.py:313-328` runs zero-size reads only with an empty buffer.
- **What to do:** add a `closed` property that reads `buffer.closed`. Add `sys.stdin.read(1)` before one of the zero-size reads.
- **Acceptance test:** `tracer/tests/test_stdio.py`. `sys.stdin.buffer.close()` then `sys.stdin.closed` is True, as natively. Also the zero-size read after a buffered read. The first fails now.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/ipc.py`, `tracer/tests/test_stdio.py`.


---

**Lane RUST (sequential: all edit `trace.rs`, `lib.rs`, `types.ts` and `ipc.md`)**

#### R1: Caught vs uncaught flag in the timeline buckets
- **Source:** PRD F17, F38, criterion 6; TDD 5.1 (`get_timeline` "flag di eccezione"); plan integration#10 (timeline part); known-issues test gap "per-bucket output and call flags".
- **Current state:** `trace.rs:312-315` marks event 3 and 4 as one `EXCEPTION` flag, and `TimelineBucket` has only `exception`. The `exceptions.caught` column changes until `done`, so it cannot live in the per-step summary cache, which is extended only with new steps.
- **What to do:** add `uncaught: bool` to `TimelineBucket`, true if the bucket holds a step of the final uncaught propagation (the `caught=0` rows once the last step has event 4).
  - Compute it once per `get_timeline` call when the last step is event 4, via `SELECT step FROM exceptions WHERE caught = 0 AND step < ?`, and cache it in `TimelineCache`. While the run is live it is false.
  - `exception` stays true for both.
  - Update `types.ts`, `key-tables.ts`, `ipc.md` and `mock.ts`.
- **Acceptance test:** `src-tauri/tests/trace.rs`. Use two traces, one that ends with an uncaught `IndexError` and one with a caught one. For the first, the bucket with the origin or final step has `uncaught: true`. For the second, no bucket does, and `exception` is true. It also asserts the `call` and `output` flags per bucket, which closes the known test gap. `src/trace/types.contract.test.ts` and `tables.contract.test.ts` fail until the new key is documented. Fails now because the field does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `src-tauri/tests/trace.rs`, `src/trace/types.ts`, `src/trace/key-tables.ts`, `docs/ipc.md`, `src/trace/mock.ts`, contract tests.

#### R2: Problem groups, paged, without tracebacks
- **Source:** PRD F38, TDD 6.1 `panels/` (Problemi) and 5.1; plan Step 4 ("Problems"), plan Phase B candidate (rows are missing for some steps).
- **Current state:** the only list is `get_exceptions`, which returns every row with its traceback (megabytes on a run with many caught exceptions, per `ipc.md`). The frontend never calls it. A propagation is one row per user frame, and the first row has `origin == rowid`. `exceptions` has an index on `step` only (`store.py:21`).
- **What to do:** add `get_problems(runId, offset, limit) -> {groups, total, uncaught}`.
  - A group is one propagation: `{origin, first_step, last_step, type, message, caught, frames}`. Its `caught` comes from the last row. `uncaught` is the final group, only when the last step is event 4.
  - Page by `WHERE rowid = origin`.
  - Add `CREATE INDEX exceptions_origin ON exceptions(origin)` in `tracer/stepscope_tracer/store.py`, and add it to TDD 4.7, which also lacks `exceptions_step`.
  - Cap `limit` at 10000, and return empty results at `N = 0`.
- **Acceptance test:** `src-tauri/tests/trace.rs`. Build rows with two interleaved propagations (a cleanup-block exception between rows of the uncaught one) and one caught group. Assert grouping by origin, the `caught` of each group, `total`, paging, `uncaught`, and empty results at `N = 0`. A tracer test in `tests/test_exceptions.py` checks the index exists. Fails now because the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `src-tauri/src/lib.rs`, `tracer/stepscope_tracer/store.py`, `tracer/tests/test_exceptions.py`, `types.ts` and contract files, `docs/ipc.md`, `docs/TDD.md` 4.7.

#### R3: Traceback of one problem group on demand
- **Source:** PRD F38 ("eccezione con traceback"); TDD 5.1.
- **Current state:** the traceback exists only inside `get_exceptions`.
- **What to do:** add `get_traceback(runId, origin) -> string | null`, returning the traceback of the last row of that group (the full one, per `ipc.md`). Reject an unknown `runId`; return `null` for an unknown origin.
- **Acceptance test:** `src-tauri/tests/trace.rs`. For the fixture, the traceback of the uncaught group equals the one in `get_exceptions` for its last row, and `null` for an origin that does not exist. Fails now because the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `lib.rs`, `types.ts`, contract tests, `ipc.md`.

#### R4: Locate a call in the tree
- **Source:** PRD F37; TDD 5.1 `get_calls`.
- **Current state:** `get_calls` lists the children of a parent only. The ancestors of the call under the cursor are in `snap.frames` (`fid` equals `call_id`), but the page offset of a call among its siblings is unknown.
- **What to do:** add `locate_call(runId, call_id) -> [{id, parent, offset}]`, from the root to the call. `offset` is the number of siblings with a smaller id. Return `[]` for an unknown id or a module-scope frame id.
- **Acceptance test:** `src-tauri/tests/trace.rs`. On a recursion trace, the offsets agree with the page position that `get_calls` returns for the same parent. A module-scope fid returns `[]`. Fails now because the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `lib.rs`, `types.ts`, contract tests, `ipc.md`.

#### R5: `get_calls` cost on a very wide parent (measure first)
- **Source:** PRD F37, N1; criterion 1 (500,000 calls).
- **Current state:** `trace.rs:490-537`: both the `COUNT(*)` and the page query filter on `start_step < n` and then probe `child_count` per row. With `calls_parent(parent, id)` only, the filter needs a table row per child. A loop that makes 500k calls at module level gives one parent with 500k children, and each page then pays the count.
- **What to do:** measure at 200k siblings. If a page plus its count takes more than 50 ms in a release build, make the bound an index range (`id` rises with `start_step`) or cache the count per run. Otherwise record the number in known-issues and close.
- **Acceptance test:** `src-tauri/tests/trace.rs` with 200k generated sibling calls. Assert a page at offset 150k answers within a generous bound, or that `EXPLAIN QUERY PLAN` of the count uses only the index. Record the measured time in the commit.
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `src-tauri/tests/trace.rs`.

#### R6: List the project files for the sidebar
- **Source:** PRD F3, 8.1; TDD 2 (`src/` has no file tree yet); plan frontend#5 and integration#4.
- **Current state:** no directory listing exists. `capabilities/default.json` grants only `fs:allow-read-file` under `$HOME/**`.
- **What to do:** add `list_project_files(root) -> {files: string[], truncated: bool}`.
  - It returns the `.py` files under `root` as relative paths, sorted.
  - It skips the tracer's default exclusions (`.venv`, `venv`, `env`, `site-packages`, `__pycache__`; TDD 4.2) and also `.git` and `node_modules`.
  - It does not follow symlinks out of `root`, and caps at 5000 entries.
  - It rejects a relative `root`.
- **Acceptance test:** new case in `src-tauri/tests/trace.rs` (or a new `tests/project.rs`) on a temp folder holding `main.py`, `pkg/mod.py`, `.venv/x.py`, `__pycache__/y.py` and a symlink to a folder outside. Assert the exact list and the cap. Fails now because the command does not exist.
- **Area:** rust.
- **Files:** new `src-tauri/src/project.rs`, `src-tauri/src/lib.rs`, `types.ts`, contract tests, `ipc.md`, `capabilities/default.json` only if needed.

---

**Lane CONSOLE/INPUT**

#### C1: Keep input requests in run state and answer them
- **Source:** PRD F9, F36, criterion 5; TDD 4.6, 6.1 `panels/`; plan frontend#3 and integration#3.
- **Current state:** `controller.ts:365-367` only sets `status: "input"`. The event's `prompt` is thrown away. No code calls `send_input`. The mock rejects it (`mock.ts:189`). `progress` sets `status: "running"` while a reply is pending (`:358-362`).
- **What to do:** add `inputs: string[]` (a queue of prompts) to `RunInfo`. Add `submitInput(text)` and `sendEof()` actions in a new `src/runIo.ts`. Both call `send_input` once.
  - On success, shift the queue and set the status from the queue.
  - On rejection, keep the queue and call `reportFor`.
  - Ignore a second submit while one is in flight.
  - Clear the queue on `done`, Stop, close and a new run.
  - Answers are scoped to the `runId` that requested them.
  - Derive the field's visibility from the queue, not from `status`.
- **Acceptance test:** `src/controller.test.tsx`, with the mocked backend.
  1. Emit `input_request`; assert the queue is `["Name? "]`.
  2. Call `submitInput("Ada")` twice quickly; assert one `send_input` call `{runId, value: "Ada"}`, and the queue empty after it resolves.
  3. `sendEof()` sends `value: null`.
  4. A rejected send keeps the queue and sets `error`.
  5. `done` and a new run clear the queue, and a late reply from an old run changes nothing.
  - Fails now because the actions and the queue do not exist.
- **Area:** frontend-console-input.
- **Files:** `src/runIo.ts` (new), `src/controller.ts`, `src/store.ts`, `src/controller.test.tsx`, `src/test-support.ts`.

#### C2: Console input field with Enter and EOF
- **Source:** PRD F9, F36, criterion 5; TDD 6.1.
- **Current state:** `Console.tsx` renders output only; there is no textbox or EOF control. `focusContext` treats an `INPUT` as "input", so arrows and Space do not drive the timeline while it has focus.
- **What to do:** add `src/panels/InputField.tsx`, shown below the console output while `run.inputs.length > 0`.
  - A text input with the pending prompt as its accessible name (the prompt is already printed in the output).
  - Enter submits, including an empty line. An EOF button and Ctrl+D send `null`. The field is disabled while a send is in flight.
  - After a send resolves, keep focus in the field if another request is pending.
  - It never steals focus from the editor on its own (see Q6).
- **Acceptance test:** `src/panels/Console.test.tsx` and `src/App.test.tsx`, flow through the real store.
  1. Emit `input_request`; assert a textbox and an EOF button appear.
  2. Type `Ada` and press Enter; assert `send_input` is called with `Ada` and the field disappears.
  3. Press the EOF button; assert `null`.
  4. A rejection keeps the field and shows the error.
  - Also assert that Space and arrows typed in the field do not reach the timeline.
  - Fails now because the field does not exist.
- **Area:** frontend-console-input.
- **Files:** `src/panels/InputField.tsx` (new), `src/panels/Console.tsx` (mount point), `src/i18n/en.json`, `it.json`, tests.

#### C3: Step-limit pause actions in the controller
- **Source:** PRD F11, criterion 5 (resume path); TDD 4.8; plan frontend#4 and integration#3.
- **Current state:** `controller.ts:368-371` records `status: "paused"` and `steps`, and nothing more. No code calls `continue_run`. The mock rejects it (`mock.ts:190`).
- **What to do:** add `resumeRun("double" | "unlimited")` in `runIo.ts`.
  - "double" sends `limit = 2 * run.steps` (the absolute count; `ipc.md`).
  - "unlimited" sends 0.
  - The paused state stays visible until `continue_run` resolves, then the status becomes `running`. On rejection the pause stays and the error is reported.
  - Ignore a second click while one is in flight.
  - Stop at the pause already works (`stop()` calls `stop_run`).
- **Acceptance test:** `src/controller.test.tsx`.
  1. Emit `limit_reached{steps: 1000}`; call `resumeRun("double")`; assert `continue_run {runId, limit: 2000}` and that the status stays `paused` until it resolves.
  2. `"unlimited"` sends 0.
  3. A rejection keeps `paused` and sets `error`.
  4. A double click sends once.
  - Fails now because the action does not exist.
- **Area:** frontend-console-input.
- **Files:** `src/runIo.ts`, `src/controller.ts`, `src/controller.test.tsx`.

#### C4: Pause banner with Double, No limit and Stop
- **Source:** PRD F11; plan frontend#4.
- **Current state:** the top bar shows only the "Paused at step limit" badge (`TopBar.tsx:118-122`) plus Stop.
- **What to do:** a banner (recommended: a strip above the timeline, visible whatever the bottom tab) shown while `status === "paused"`. It reads "Stopped at N steps" with the buttons "Double the limit", "Continue without a limit" and "Stop". It is keyboard reachable.
- **Acceptance test:** `src/App.test.tsx`.
  1. Emit `limit_reached`; assert the banner and three buttons.
  2. Click "Double the limit"; assert `continue_run` with the doubled count.
  3. Click "Continue without a limit"; assert 0.
  4. Click "Stop"; assert `stop_run`.
  5. The banner is gone after `progress`.
  - Fails now because the banner does not exist.
- **Area:** frontend-console-input.
- **Files:** `src/components/LimitBanner.tsx` (new), `src/App.tsx` (one mount line), `src/i18n/*.json`, tests.

#### C5: Step limit comes from state, not a constant
- **Source:** PRD F11 ("configurabile", "si può disattivare"), F42 (the settings window is step 6); plan frontend#4 ("expose the threshold").
- **Current state:** `controller.ts:457` hard-codes `limit: 1_000_000`.
- **What to do:** add `limit: number` (default 10,000 per PRD F11, changed from 1,000,000 with the user's approval; 0 means none) to the store, and put it in `RunConfig.limit`. No UI to edit it in step 4: the settings dialog (F42) is step 6, and this point only gives it a place to write. A value is always an integer greater than or equal to 0. Update `fixtures/ipc/run-config.json` (`limit: 10000`) and the Rust contract test that reads it (`src-tauri/tests/ipc.rs:194`). Check that no other test depends on 1,000,000 (for example a test program longer than 10,000 steps that now pauses).
- **Acceptance test:** `src/controller.test.tsx`. With the default, `startRun` gets `limit: 10000`. After `useApp.setState({limit: 0})`, it gets 0. `fixtures/ipc/run-config.json` stays equal to the default config. Both cases fail now.
- **Area:** frontend-console-input.
- **Files:** `src/store.ts`, `src/controller.ts`, `src/controller.test.tsx`, `fixtures/ipc/run-config.json`, `src-tauri/tests/ipc.rs`.

#### C6: Stderr colour flicker and `errKey` cost in the console
- **Source:** plan Phase C candidates ("Marker and colour flicker", "errKey cost"); PRD F36, F38.
- **Current state:** `Console.tsx:159-175` marks new stderr spans muted and italic until `get_exceptions_at` answers, then turns the failing ones red. The `errKey` memo flat-maps every span of the window on every `lines` change, even with no stderr (`:161-164`).
- **What to do:** draw spans of unknown state in the neutral style, not muted italic, until the reply arrives (or fails). Compute the stderr steps only when `lines` contain a stream-2 span, or compute them in `buildLines`.
- **Acceptance test:** `src/panels/Console.test.tsx`.
  - (a) With `get_exceptions_at` held pending, a stderr span has no `text-muted italic` class and no `text-danger`. It currently has `text-muted italic`.
  - (b) A window with no stderr never calls `get_exceptions_at`.
- **Area:** frontend-console-input.
- **Files:** `src/panels/Console.tsx`, `src/panels/lines.ts`, `src/panels/Console.test.tsx`.

---

**Lane PANELS (N0 first; the others touch new files, then merge into the tab strip)**

#### N0: Bottom tab strip (Console, Call tree, Problems)
- **Source:** PRD 8.1 (pannello inferiore a schede); TDD 6.1 `panels/`; N9.
- **Current state:** `App.tsx:96-103` renders one hard-coded "Console" tab, with no switching.
- **What to do:** a real `role="tablist"` with three tabs (arrow keys move between tabs, `aria-selected`, `aria-controls`). Keep Console mounted and hidden when inactive, so its page cache and scroll position survive. Store the active tab in the store. The Call tree and Problems tabs show placeholders until N1 to N6 land. An input request switches to the Console tab (see Q7).
- **Acceptance test:** `src/App.test.tsx`.
  - Three tabs exist.
  - Clicking "Call tree" shows its panel and hides the console, but the console DOM node is still mounted (its scroll position is kept).
  - ArrowRight on a focused tab moves the selection.
  - An `input_request` selects Console again.
  - Fails now because only one tab exists.
- **Area:** frontend-panels.
- **Files:** `src/App.tsx`, new `src/components/BottomTabs.tsx`, `src/store.ts` (one field), `src/i18n/*.json`, tests.

#### N1: Call tree data layer (lazy, paged, live)
- **Source:** PRD F37; TDD 5.1 `get_calls`, 6.1 (Albero delle chiamate, virtualizzato, a richiesta); `docs/ipc.md` (re-query calls on every `progress`).
- **Current state:** nothing in `src/` calls `get_calls`.
- **What to do:** add a module `src/panels/calls.ts` with a store of loaded pages per parent (page size 200).
  - Expanded parents are re-queried on `progress`, throttled to 500 ms and done once more at `done`, because `end_step` and `ret` change until then.
  - A new run or discard clears it.
  - A reply for an old run is dropped.
  - A failure goes through `reportFor`.
  - The root is `parent = 0`.
- **Acceptance test:** `src/panels/calls.test.ts`.
  - Opening a parent loads one page.
  - Page 2 loads on demand.
  - A `progress` refreshes expanded parents once within the throttle.
  - A late reply of a replaced run is ignored.
  - Fails now because the module does not exist.
- **Area:** frontend-panels.
- **Files:** `src/panels/calls.ts` (new), `src/panels/calls.test.ts`.

#### N2: Call tree rendering (virtualized) and jump to a call
- **Source:** PRD F37 ("clic su un nodo per saltare a quella chiamata"), N1, N9; TDD 3 (`@tanstack/react-virtual`, "to add with the panel") and 6.1.
- **Current state:** the package is not in `package.json`.
- **What to do:** add `@tanstack/react-virtual`. Render the flattened visible rows as `role="tree"` with `treeitem` rows.
  - A row shows the function name, the line, and `→ ret` (running calls show a marker; `end_step` set with `ret` null shows "raised", per `ipc.md`).
  - Clicking a row calls `goTo(call.start_step)`.
  - An expander shows for `child_count > 0`.
  - The keyboard works: Up and Down move, Left and Right collapse and expand, Enter jumps.
  - Rows are virtualized (a 100k-row tree has a bounded DOM).
- **Acceptance test:** `src/panels/CallTree.test.tsx` with the recursion fixture.
  - Rows show `fact` at the right depth with return values.
  - Clicking a node moves `cur` to its `start_step`.
  - With 100k mocked children, fewer than 100 rows are in the DOM.
  - The keyboard path expands and jumps.
  - Fails now because the component does not exist.
- **Area:** frontend-panels.
- **Files:** `package.json`, `src/panels/CallTree.tsx` (new), `src/panels/CallTree.test.tsx`, `src/i18n/*.json`.

#### N3: Highlight the call that owns the current step
- **Source:** PRD F37; TDD 4.4 (`call_id` equals the frame `fid` and `CallRow.id`).
- **What to do:** mark the row whose `id` equals `snap.meta.call_id` (`aria-current`) when that node is loaded. A node that is not loaded shows no highlight (R4/N4 covers reveal).
- **Acceptance test:** `src/panels/CallTree.test.tsx`. After `goTo` inside the second `fact` call, exactly one row has `aria-current`, and it is that call. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, test.

#### N4: "Reveal current call" (needs R4)
- **Source:** PRD F37 (recursion).
- **What to do:** a button that calls `locate_call`, expands the path, scrolls the row into view and selects it. No auto-follow (decision Q8).
- **Acceptance test:** `src/panels/CallTree.test.tsx`. With a collapsed tree and `cur` in a depth-4 call, clicking "Reveal" opens the four ancestors (at the offsets that `locate_call` returned, including a page beyond the first) and the row has `aria-current`. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/panels/calls.ts`, tests.

#### N5: Problems panel, list and jump (needs R2)
- **Source:** PRD F38, criterion 6; TDD 6.1 (Problemi).
- **Current state:** no panel.
- **What to do:** a list of groups from `get_problems`, paged on scroll. Each row shows the type, the message, and a caught or uncaught badge, which is distinguished by shape and text as well as colour (N9).
  - Uncaught is pinned first.
  - Clicking a row goes to the group's `first_step` (the origin).
  - Caught state is final only when `caught` is true or the run is `done`. A live `caught=false` row shows "propagating" (`ipc.md`: the flag can change until `done`).
  - Refresh on `progress` (throttled) and at `done`.
  - A badge with the uncaught count on the tab.
- **Acceptance test:** `src/panels/Problems.test.tsx`. With the exception fixture (one caught `IndexError`, one uncaught), assert two rows, the badges, the uncaught row first, and that clicking each moves `cur` to its origin. Live with `caught=false` shows "propagating", and after `done` shows uncaught. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx` (new), test, `src/i18n/*.json`, `src/store.ts` (badge only if needed).

#### N6: Traceback detail in the Problems panel (needs R3)
- **Source:** PRD F38, criterion 6 ("mostrato con il traceback").
- **What to do:** selecting a row loads `get_traceback(origin)` and shows it in a monospaced block. The block has a copy button.
- **Acceptance test:** `src/panels/Problems.test.tsx`. Selecting the uncaught row shows the `IndexError` traceback text (`Traceback`, the file lines). A failed request is reported. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx`, test.

#### N7: Dead `get_exceptions` helpers in controller tests
- **Source:** plan Phase C candidate ("Dead `get_exceptions` in controller tests").
- **Current state:** `src/controller.test.tsx:182-188,215` still mention `get_exceptions`, which the refresh no longer sends.
- **What to do:** rename the `holdMeta` filter and test names; drop the dead branch.
- **Acceptance test:** tidy-up. A grep test or review: no `get_exceptions` string is left in `controller.test.tsx` except where used.
- **Area:** frontend-panels.
- **Files:** `src/controller.test.tsx`. Do it after C1/C3 to avoid merge conflicts.

---

**Lane EDITOR/NAV**

#### E1: Timeline draws uncaught differently from caught (needs R1)
- **Source:** PRD F17, F38, criterion 6; plan integration#10.
- **Current state:** `draw.ts:55-63` paints every `exception` bucket with a full-height red bar.
- **What to do:**
  - Caught: a short tick (3 px) in danger at 55% alpha.
  - Uncaught: the full-height bar plus an outline (so it differs by shape, not by colour alone, N9).
  - The uncaught bar is drawn after the caught ones, so it stays visible when they share a bucket.
- **Acceptance test:** `src/timeline/draw.test.ts`. A bucket `{exception: true, uncaught: true}` and one `{exception: true, uncaught: false}` produce different `fillRect` or `strokeRect` calls. A bucket with both flags draws the uncaught style. Fails now because both are drawn alike.
- **Area:** frontend-editor-nav.
- **Files:** `src/timeline/draw.ts`, `src/timeline/draw.test.ts`.

#### E2: Editor marks a caught exception differently from the uncaught origin
- **Source:** PRD F38, criterion 6; TDD 6.1 (`editor/`, sottolineatura delle eccezioni); plan integration#10 and Phase C candidates ("Exception marker test coverage", "Marker and colour flicker").
- **Current state:** `Editor.tsx:179-189`: every event-3 step and the uncaught origin get the same `MarkerSeverity.Error`. The step underline waits for its `get_exceptions_at` reply and is missing if that fails. The existing test "the current step of an exception event is marked too" pins the undistinguished encoding.
- **What to do:**
  - `here` already carries `caught`. Mark a caught step with a different style from the uncaught origin (see Q10 for the style).
  - Draw the underline with `text: null` while the reply is pending or has failed, instead of drawing nothing.
  - A caught step with `caught=false` while the run is live is shown as provisional (the same style as caught, until `done`).
- **Acceptance test:** `src/editor/Editor.test.tsx`.
  - (a) The marker (or decoration) of a caught step differs from the uncaught origin marker.
  - (b) The marker is drawn at once when `get_exceptions_at` is pending, and stays when it rejects.
  - (c) The scenario from Phase C: the final step `{caught: false, origin: 15}` plus an interleaved caught row at 16 gives the origin marker on line 2 with the `IndexError` message and the caught step as a caught marker.
  - Fails now because the severity is the same.
- **Area:** frontend-editor-nav.
- **Files:** `src/editor/Editor.tsx`, `src/editor/theme.ts` and `src/index.css` (the style), `src/editor/Editor.test.tsx`.

#### E3: Pin the exact targets of F8 and Shift+F8
- **Source:** PRD F20; `known-issues.md` "Test gaps: F8/Shift+F8 exact targets".
- **Current state:** `controller.test.tsx:374-424` tests `jumpBreakpoint` through the controller, and `shortcuts.test.ts` maps the keys. No test goes from the key to the `find_step` query and the final `cur`.
- **What to do:** add the test. No code change expected.
- **Acceptance test:** `src/App.test.tsx`. With breakpoints on two lines of the recursion fixture, F8 from step 0 lands on the first hit after it, and F8 again on the next. Shift+F8 goes back to the exact previous hit, with the `find_step` query `{direction: "prev", ...}`. Check it fails against two mutants: directions swapped, and `from` ignored.
- **Area:** frontend-editor-nav.
- **Files:** `src/App.test.tsx`.

#### M1: Open a folder as a project and run it in project mode
- **Source:** PRD F3, criterion 4; TDD 4.1, 4.2 and 6.1; plan frontend#5, integration#4.
- **Current state:** `controller.ts:455` always sends `single_file: true` and `root: dirName(entry)`. There is no project state, no "open folder", no entry choice. `@tauri-apps/plugin-dialog` is installed (it can pick a directory).
- **What to do:** add `project: {root: string, entry: string | null} | null` to the store, and an "Open folder" action: `open({directory: true, recursive: true})` (so the dialog also grants fs read access outside `$HOME`). `run()` sends `single_file: false` and `root = project.root` when the entry file is inside the project root. Otherwise it runs as today. The entry is the pinned file, or the active tab (Q12).
- **Acceptance test:** `src/controller.test.tsx`.
  - (a) With a project open and the active tab inside it, `startRun` gets `single_file: false`, `root` equal to the project root and `entry` equal to the tab path.
  - (b) A tab outside the project root still runs as a single file.
  - (c) `fixtures/ipc/run-config.json` is unchanged for single-file runs.
  - Fails now because the flag is always true.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/store.ts`, `src/components/TopBar.tsx` (one button), `src/controller.test.tsx`, `src/i18n/*.json`.

#### M2: File tree sidebar (needs R6)
- **Source:** PRD F3, 8.1 ("barra laterale dei file solo quando è aperto un progetto"); TDD 6.1.
- **What to do:** a left panel, shown only when `project` is set. It lists the files from `list_project_files` as a collapsible tree. A click opens (or activates) the file as a tab. "Set as entry" (a context action) pins the entry, shown with a marker. A project with a truncated list shows a notice.
- **Acceptance test:** `src/App.test.tsx`. With a project open, the sidebar lists `main.py` and `pkg/mod.py` (but not `.venv` files). A click opens a tab. "Set as entry" makes `run()` use that file. With no project there is no sidebar. Fails now.
- **Area:** frontend-editor-nav.
- **Files:** `src/components/FileTree.tsx` (new), `src/App.tsx` (one panel, coordinate with N0), `src/controller.ts`, tests.

#### M3: Save and check the other project files before Run
- **Source:** PRD F3, F6; TDD 6.1 ("File e finestra") and the known-issues "Only the entry file is bound" (the other modules are read from disk by the tracer).
- **Current state:** `prepareEntry` (`controller.ts:~395-425`) saves or checks only the entry tab.
- **What to do:** in project mode, for every other open tab inside the project root: if dirty, save it (the same conflict logic as for the entry); if clean, compare it with the disk. A file the user must decide on stops the run with the conflict dialog.
- **Acceptance test:** `src/controller.test.tsx`. A project with `main.py` and a dirty `util.py`: `write_text_file_atomic` is called for `util.py` before `start_run`. A `util.py` changed on disk opens the conflict dialog and nothing starts. Fails now because `util.py` is never written.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.

#### M4: Show the traced source of a file that has no tab
- **Source:** PRD F3, criterion 4; plan frontend#5 (display a read-only trace-source tab).
- **Current state:** `controller.ts:555-559` `show()` activates a tab only if one has the file's path. The frontend ignores `TraceFile.source`. The project fixture test steps into `util.py` while Monaco keeps showing `main.py`.
- **What to do:** when the stepped file has no tab (or its tab text differs from `TraceFile.source`), open a read-only "trace source" tab built from `TraceFile.source`, named after the file, marked as such. These tabs are closed when the trace is discarded. They are never saved and not dirty.
- **Acceptance test:** `src/controller.test.tsx` and `src/editor/Editor.test.tsx`, with the project fixture and only `main.py` open. `goTo` at a step inside `util.py` creates a read-only tab with the file's source, activates it, and the editor shows the current-line decoration on the right line. `discardTrace` removes it. Fails now because the editor stays on `main.py`.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/store.ts` (the `Tab` kind), `src/editor/Editor.tsx`, `src/components/TopBar.tsx`, tests.

#### M5: Breakpoints and line jumps in trace-source tabs
- **Source:** PRD F5, F20, F21.
- **Current state:** `breakpointLines()` (`controller.ts:310`) and `jumpToLine` map tabs to file ids through `tab.path`; a tab without a path gets no file id.
- **What to do:** let a trace-source tab carry its `file_id`, so `fileIdOf`, `breakpointLines` and `jumpToLine` use it. Breakpoint toggles on these tabs are kept for the run.
- **Acceptance test:** `src/controller.test.tsx`. A breakpoint on a line of a trace-source tab appears in the `breakpoints` argument of `get_timeline` and in F8's `find_step` query. A line click in it sends the right `file_id`. Fails now because the tab has no id mapping.
- **Area:** frontend-editor-nav.
- **Files:** `src/store.ts`, `src/controller.ts`, tests.

#### M6: Acceptance criterion 4, end to end
- **Source:** PRD criterion 4.
- **What to do:** a test (no new code expected) that runs the real tracer on two modules that import each other, through Rust, and shows both files in the UI.
- **Acceptance test:** `src-tauri/tests/runner.rs` (project run, `single_file: false`, two files in `get_files`, steps in both) and an `App.test.tsx` case with that trace: stepping from `a.py` into `b.py` switches the editor and the arrow. Fails now at the UI half (M4).
- **Area:** cross.
- **Files:** `src-tauri/tests/runner.rs`, `src/App.test.tsx`, `fixtures/`.

---

#### E4: Feedback when a jump finds nothing (Q16)
- **Source:** PRD F8, F20, F21, F22; decision Q16.
- **Current state:** `jumpBreakpoint`, `jumpToLine` and step out return silently when `find_step` finds nothing.
- **What to do:** show a short status text in the timeline area ("No earlier run of this line", "No next breakpoint hit", ...), cleared on the next navigation. i18n en and it.
- **Acceptance test:** `src/App.test.tsx`: F8 with no later hit shows the text and `cur` is unchanged; the next successful step clears it. Fails now.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/timeline/*`, `src/i18n/*.json`, tests.

#### E5: Line click jumps only without a selection (Q17)
- **Source:** PRD F21; decision Q17.
- **Current state:** any mouse-down on the code text jumps, so a drag-select jumps too.
- **What to do:** jump on mouse-up only when the selection is empty (a plain click); a drag that selects text does not jump.
- **Acceptance test:** `src/editor/Editor.test.tsx`: a click without selection calls the jump; a mouse-down/up with a non-empty selection does not. Fails now.
- **Area:** frontend-editor-nav.
- **Files:** `src/editor/Editor.tsx`, test.

---

**Lane E2E (stage 2; the user moved part of TDD 8 E2E into step 4)**

Common to X1-X4: the real app, driven by WebdriverIO through `tauri-driver` (installed at `~/.cargo/bin/tauri-driver`) and `WebKitWebDriver` (`/usr/bin/WebKitWebDriver`, package `webkitgtk-webdriver`), on Linux under `xvfb-run` when there is no display. Native file dialogs cannot be driven: a spec opens its test program through an existing path, for example a file written under a scratch folder in `$HOME`, put in the recent list (`localStorage` key `stepscope.recent`) and opened from the Recent menu. No product behavior is added for the tests. If `tauri-driver` or `WebKitWebDriver` cannot drive the app on the VPS, stop with CONFLICT and one proposed option; the other lanes go on.

#### X1: E2E harness and the main flow
- **Source:** TDD 8 (E2E row: "Apri esempio, Esegui, naviga, verifica variabile e freccia"); user decision of 4/12.
- **Current state:** no E2E test exists; TDD 8 names WebdriverIO and tauri-driver.
- **What to do:** add WebdriverIO (local runner, mocha) as dev dependencies, `e2e/wdio.conf.*` and `npm run e2e`, which builds the app without a bundle (debug is enough), starts `tauri-driver`, runs `e2e/*.spec.*` and stops every process it started. Spec: the app opens with the sample tab, Run, the run ends, step forward and back with the keyboard, then at a chosen step a variable shows its value and an arrow goes from a variable to its object card.
- **Acceptance test:** `npm run e2e` passes. Show that the spec fails when its expectation is wrong (for example the expected value of the variable changed in a scratch copy), so it really reads the app.
- **Area:** e2e.
- **Files:** `package.json`, `package-lock.json`, `e2e/*` (new), `docs/TDD.md` section 8 (implementation details only).

#### X2: E2E save a file
- **Source:** PRD F2; user decision of 4/12 ("salva un file").
- **What to do:** a spec that opens a file (see the common note), edits it in the editor, presses Ctrl+S, and reads the file on disk.
- **Acceptance test:** the file on disk has the edited text and the tab is no longer dirty. Fails if the save is not done (show it with the save key removed from the spec).
- **Area:** e2e.
- **Files:** `e2e/*`.

#### X3: E2E Stop on an infinite loop
- **Source:** PRD criterion 2, F12; TDD 8.
- **What to do:** a spec that runs `import time` / `while True: time.sleep(0.01)` (about 100 steps per second, so the 10,000-step limit is not reached first), waits until the step count grows while live, presses Stop.
- **Acceptance test:** the status shows the run stopped, no tracer process of the run is left (find it through the app's process tree or the run's `STEPSCOPE_RUN` tag, not by name alone: other lanes run tracers on the same machine), and stepping back over the committed steps works.
- **Area:** e2e.
- **Files:** `e2e/*`.

#### X4: E2E `input()` from the console (needs C1, C2)
- **Source:** PRD F9, F36, criterion 5; TDD 8.
- **What to do:** a spec that runs `n = input("Name? ")` / `print("Hi", n)`, waits for the console input field, types `Ada` and Enter.
- **Acceptance test:** the run ends with `Hi Ada` in the console; with T1 merged the console also shows `Name? Ada`. Fails without the input field.
- **Area:** e2e.
- **Files:** `e2e/*`.

### Step 4 recovery run

Run 2716a813 (first VPS run) closed and merged lanes 1 (P2, R1-R6, T1, T2) and 5 (N6) into main (636893f). It also closed lane 2 P1, C1, C3, C5; lane 4 E3, E2, E5, E4, M1, M4, M5, M3; lane 6 E1; lane 7 X1. Those four lanes did not merge: the workflow runtime commits a snapshot after every agent turn, so the merge developer's resolution of the `docs/plan-next-steps.md` conflicts was committed by the snapshot and the script then rolled it back. The same snapshots left every commit named "pi-extensible-workflows runtime snapshot". Lane 2 stopped at C2 (CONFLICT), lane 3 at N0 (gate: a P1 test of lane 2 had landed in lane 3's worktree without its fix and hangs there), lane 7 at X2 (CONFLICT on Ctrl+S).

Decisions for the recovery run:
- C2: the pending prompt is shown as a visible label in front of the field, and stays its accessible name; `visibleUpto` does not change.
- X2: the Ctrl/Cmd+S shortcut added in lane 7 is approved by the user as implemented (same `saveTab` path as the Save button, active with the editor focused, off with an in-app dialog open; TDD 6.4 row "Salva | Ctrl/Cmd+S").

New points: C3.1 (status `input`, not `running`, after `resumeRun` with input requests pending; the C3 minor) and X1.1 (two `npm run e2e` at once on one machine: free ports for tauri-driver and WebKitWebDriver). N0 restarts from the saved attempt (`step4r-lane3-base`, without the foreign P1 tests) and addresses its two review findings.

Plan (`docs/workflows/step4r.js`, points in `docs/workflows/step4r-points.json`): stage A runs lanes 2 (C2, C3.1, C4, C6), 3 (N0-N3) and 7 (X1.1, X2, X3) from their branches while lanes 4 and 6 merge into `step4`; then lanes 2, 3 and 7 merge; stage B runs from `step4` lanes 5 (N5, N4, N7), 6 (M2, M6) and 8 (X4); then they merge and main fast-forwards. A point that cannot close is parked on `wip/<lane>-<id>`, the coordinator is told at once, and the lane goes on with the points that do not depend on it. Merge commits list the points they bring.

### Step 4 re-review of the points of run 2716a813

In run 2716a813 the reviewers saw only the uncommitted diff, often empty because of the runtime snapshots, so its blocking=0 results were not reliable. A review-only pass (reviewer + tests-expert, same rules, limited to each point) checked P2, R1-R6, T1, T2, N6, P1, C1, C3, C5, E3, E2, E5, E4, M1, M4, M5, M3, E1 and X1 against the real diff of their lane, and checked that they still hold on main (d0d5d61). 23 points: no blocking finding. M4: one blocking finding, which becomes M4.1. Its minors and candidates are recorded in "Step 4 fix lane: status and candidates". Plan (`docs/workflows/step4f.js`, points in `docs/workflows/step4f-points.json`): one lane from main closes M4.1 with the usual gate and review, then the full gate with E2E, then main fast-forwards.

#### M4.1: A BOM makes a trace-source tab dirty
- **Source:** re-review of run 2716a813 (blocking finding on M4); M4 "They are never saved and not dirty".
- **Current state:** `tabShowing` (`src/controller.ts`, around 673-676) copies `TraceFile.source` into the trace tab text unchanged. The tracer keeps a leading UTF-8 BOM (`tracer.py` reads the module with `decode("utf-8", "replace")`). Monaco drops the BOM from `getValue()` and @monaco-editor/react calls `setValue` on the read-only editor, so the change reaches `onChange`, then `editTab(trace-N, text without the BOM)` (`Editor.tsx` around 255-263); `editTab` (`controller.ts` around 96-98) has no trace guard. The tab becomes dirty (`rev` 1). Reproduced in Chromium on the bench bundle: the `project` fixture with a BOM added to `util.py`, Run, 7 x ArrowRight: `util.py (trace)` shows the "Unsaved changes" dot. Closing the window then opens the Quit dialog whose "Save all" does nothing (`saveTab` returns null for a trace tab), and the tab's X opens the Close dialog whose Save does nothing.
- **What to do:** build the trace tab text without the BOM (`plain(file.source)`, as `fs.ts` does for file tabs), and make `editTab` ignore trace tabs so no editor change can make one dirty.
- **Acceptance test:** `src/controller.test.tsx`: a trace whose `util.py` source starts with a BOM; `goTo` into `util.py` opens the trace tab; its text has no BOM; `editTab` on it (what the editor's `onChange` does after `setValue`) leaves it not dirty, and closing the window does not ask to save. Fails now: the tab text keeps the BOM and `editTab` makes the tab dirty. (The fake Monaco cannot show the `setValue` path, so the test drives `editTab` directly.)
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.

### Not in step 4

- T3 raw stdin (`open(0)`, `os.read(0, n)`): stays EOF (Q2); TDD 4.6 updated with the user's approval.

**Belongs to later steps**
- F10 args per file, F11 and F30/F32/F35 editing UI, F40 to F42, F44 shortcut list in settings, F39 export, F45 session and project restore: step 6.
- F13 to F15 interpreters, packages and the selector; F27 to F29 numpy and pandas views; tracer#7, tracer#8, integration#5, rust#4, rust#9, integration#8 and integration#13 (venv issues): step 5.
- F43 updater, N7, N8, CI, release matrix, integration#0 and integration#12: step 7.
- N1/N2 measurements at 1M steps and criteria 1, 2, 3, 8, 9 and 10 (verification across systems); E2E (TDD 8, including an E2E `input()` test); tracer#12, tracer#13 (huge output rows), tracer#14 (deep traceback storage), frontend#17 (cache by bytes), Fit readability; macOS detached children: step 8.
- Console known issues "scrollbar beyond 5,000 chunks" and "page loads not coalesced while scrubbing": step 8, already accepted in known-issues.
- Windows and macOS runs of the above: native runners.

**Already done**
- Criterion 7 (aliasing), criterion 2 (Stop on a loop), and F5, F7, F8, F12, F16 to F23 and the F36 output part (see the list at the top).
- Rust commands `send_input`, `continue_run`, `get_calls`, `get_exceptions` and `get_exceptions_at`, with their tests.
- `source_changed` handling, and the B1 EOF for fd 0.

**Phase candidates excluded (not step-4 features)**
- Phase A: TDD drift on `done` statuses, the split acceptance test for conflicts, A3 encoding tests, A5 conflict-guard test, A6/A7 weak assertions, "Save after the tab closed", "BOM and the entry digest" (only a pasted U+FEFF), and the flaky viz tests.
- Phase B: recursion on 3.11 (`uncounted`, `PROFILE_ROOM`, B3.1 test), group tests, OrderedDict, Fraction, OSError text, library `__str__`, `SystemExit.code`, delegated re-raise origins, "Repo hygiene" (a note for the owner).
- Phase C: rustfmt drift, timing-based tests, "Final count read ignores the read guard", stale test-gap wording.
- Phase D: all viz and layout items.
- `known-issues`: threads sharing one `sys.stdin` buffer (the PRD runs one thread), `Tracer exceptions` minors, tracer recursion near the limit with stdin reads.
- Docs minor "TDD drift: `source_changed`" (the exceptions index drift is covered by R2).

**Not in the PRD**
- Run to cursor, step back over and out (Q15), conditional breakpoints, and searching inside the trace. (The F1 "ricerca" is Monaco's find widget, already there.)
- Breakpoints that pause a live run: F5 and F20 define them as markers and navigation targets over the recorded trace.

### Source items (from the reviews, merged into the list above)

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

- **`open(0)` and a real stdin** (major, `tracer/stepscope_tracer/ipc.py`; `docs/known-issues.md` "Direct reads of fd 0"). Closed by decision Q2: fd 0 stays at EOF (no hang), a documented limit in TDD 4.6.
  - Problem: fd 0 of the traced process is still the control pipe from Rust. `open(0).readline()` or `os.read(0, n)` hang without an `input_request`, and the next `input` message is swallowed by the router. The console input field of this step would never receive a request for them.
  - Fix: Move the control channel to another descriptor (as was done for fd 1) and give the program a defined stdin: the console input of this step, with EOF. Until then, return EOF at once instead of hanging. Test `open(0).read()`, `os.read(0, n)` and `sys.stdin` against the same input and EOF.

## Step 5 (interpreters, packages, numpy/pandas views)

### Step 5 decisions (approved by the user on 5/12: Q1-Q19 as written; Q10 with N10 read as "no automatic connection", no PRD change)

- Q1 Stable runtime for the app venv: on first use Rust copies the bundled Python to `<app_data>/runtime/<version>/` on every platform (about 110 MB on disk; N7 counts only the installer) and builds `<app_data>/env` from that copy. An existing env is re-pointed once and keeps its packages. Older runtime folders are left in place. TDD 5.2 changes only as an implementation detail.
- Q2 The chosen interpreter is a store field `interpreter` (null = the Stepscope environment), global, session only until the settings of F42 (step 6) persist it. A project `.venv` is listed, never selected by itself.
- Q3 Selector: a native `<select>` in the top bar left of Run (PRD 8.1): "Stepscope (Python 3.13)" first, then the detected interpreters, the custom path if any, "Custom path..." (a dialog with a text input and Browse) and "Refresh". Detection runs on the first focus and on Refresh, is kept for the session, and never runs at startup.
- Q4 Detection follows TDD 5.1 exactly: `python3` and `python` on PATH, `py -0p` on Windows, `.venv`/`venv` in the root, `conda env list --json`. The root is the project root, else the folder of the active file. Probes run in parallel with a 5 s timeout each; versions below 3.9 and Pythons without `sqlite3` are dropped; paths are never canonicalized; duplicates are found by `(sys.prefix, version)`.
- Q5 A user interpreter that is missing, unusable or older than 3.9 makes `start_run` reject with a clear message in the error banner. The choice is kept; there is no silent fallback to the Stepscope environment.
- Q6 Environment of a run: the Stepscope interpreter as today; a user interpreter keeps the user's `PYTHONPATH` minus `$APPDIR` entries; `PYTHONHOME` is always removed (closes known-issues "`clean_python_env` on user interpreters").
- Q7 Packages UI: a fourth bottom tab "Packages" (installed list, install field, streamed output, Cancel). It always targets the Stepscope environment (F15), with a note when another interpreter is chosen. No uninstall, upgrade or environment reset.
- Q8 Accepted package specs: one or more PEP 508 names separated by spaces, with optional extras and version specifiers; no options, URLs, paths, `@` or `;`; at most 200 characters; always passed to pip after `--`.
- Q9 One install at a time. `pip_install` is refused while a run is live or starting, and `start_run` with the Stepscope interpreter is refused while an install runs. A new command `pip_cancel` (beyond the TDD 5.1 list) and closing the app kill pip's process tree. pip runs with `--retries 1 --timeout 15` and a 10 minute limit.
- Q10 N10 ("no network connection except the update check") is read as "no automatic connection": an install is a connection the user starts, which F15 requires. No PRD change. If the user reads N10 strictly, F15 and N10 conflict and need a PRD decision.
- Q11 F27 route A: the sections of an array of 3 or more dimensions are stored in its ndarray record, in C order, up to 2,048 cells per array (a constant, no setting). Beyond that the card says how many sections were recorded. A separate table read on demand (route B) only if step 8 measurements need it. Route C (first section only) would change F27 and is not proposed.
- Q12 Section control: Previous and Next buttons with the label `[i, j, :, :]` and `k of M`. The chosen section is kept per object for the run and reset by a new run. Changing it never moves a card.
- Q13 An integer above 2^53 in an ndarray, DataFrame or Series preview (cells and index) is sent as its decimal string and shown as written.
- Q14 `datetime64` and `timedelta64` cells show numpy's text for the element; DataFrame cells keep their column's type; `pd.NA` shows `<NA>`; NaN stays `nan` and NaT `NaT`.
- Q15 Accepted limits, written in known-issues, no work: index and column names are not shown; MultiIndex labels show as list text; a `Period` shows `<Period>`; ndarray subclasses, `pd.Index` and `pd.Timestamp` stay opaque cards with their type; each numpy scalar is its own card (the approved F29 rule); the string `"nan"` and a NaN look alike; a DataFrame shows its first 50 rows and 20 columns only.
- Q16 A pinned entry whose file is gone is unpinned when Run cannot find it, with an error that says so; the next Run takes the active tab (Q12 of step 4).
- Q17 In project mode the working directory stays the project root, as `docs/ipc.md` documents for `start_run` ("like `python file.py` run from the project"). No change in step 5.
- Q18 A call with no end step in a finished run (Stop, step limit, error) shows "interrupted" (it: "interrotta") instead of "running" in the call tree. No result or exception is shown for it (S21).
- Q19 The call tree indentation stops growing at about 40% of the width of the tree. A row deeper than that shows its real depth as a small number before the function name (S11).
- A product choice not covered here or by PRD/TDD: stop and ask (CONFLICT), proposing one option.

### Step 5 closed list

Each point has its acceptance test; it must fail before the change. The points cover PRD F13-F15, F27-F29 and criterion 3, TDD 4.4, 5.1, 5.2 and 8, the seven review findings below, the step 5 candidates of the status sections, the ordinary-program wrong-state items still open from step 4 (F1-F4), and the 24 findings of the independent verification of step 4 (gpt-6.2-sol, snapshot 6a50e2f: S1-S24; S17 merged into F4). There are 51 points.

**Already done, so not points:**
- F13: the bundled CPython 3.13 is the default interpreter (`get_app_interpreter`, `src-tauri/src/lib.rs:29-34`; `src/controller.ts:538`; the app venv, `src-tauri/src/pyenv.rs:67-105`; `src-tauri/tests/pyenv.rs`).
- F27 for 0-d, 1-d and 2-d arrays: a grid with shape and dtype chips, capped at 50x20 (`tracer/stepscope_tracer/viewers.py:220-232`, `src/viz/objects.tsx:110-157`, `src/viz/Viz.test.tsx:196-251`).
- F28 apart from the cell values fixed by V3-V4: DataFrame and Series tables with headers, index and one dtype per column (`viewers.py:235-256`, `objects.tsx:159-196`).
- F29: an opaque card with the type, a `repr` for verified types only and the public attributes in the inspector (`viewers.py:182-217`, `objects.tsx:201-216`, D6), approved by the user as it is (see Decisions; known-issues "Opaque objects show only their type").
- numpy and pandas are recognized without importing them, and a failing builder gives a type-only card (`tracer/stepscope_tracer/encoder.py:245-257`, `:306-308`; `tracer/tests/test_libs.py`).
- A user venv inside the project is not traced: its `site-packages` folder is excluded by name (`tracer/stepscope_tracer/tracer.py:75`, `:360-371`; verified by run in the candidates scout).
- `start_run` accepts any absolute interpreter path and prepares the app venv only for the app interpreter (`src-tauri/src/runner.rs:644-652`); `cancel_start` covers that preparation.

**Execution plan.** Two stages; inside a lane the points go one after another, one commit per point.
- Gates. FE, RUST, PY_FAST and PY_FULL are the commands of `docs/handoff-regia.md` "Gate commands". The gate names used below:
  - G_UI = FE + `npm run browser-check`.
  - G_UI_RUST = G_UI + RUST.
  - G_RUST_PY = FE + RUST + PY_FAST.
  - G_PY = FE + PY_FULL (includes the numpy/pandas job).
  - G_UI_PY = G_UI + PY_FAST.
  - G_ALL_FAST = G_UI_RUST + PY_FAST.
  - G_E2E = G_UI_RUST + `npm run e2e`.
  - Full gate after every merge: FE + `npm run browser-check` + RUST + PY_FULL, plus `npm run e2e` from the lane 8 merge on.
  - browser-check runs with `STEPSCOPE_N2_SCALE=2` (32 ms) in this run, approved by the coordinator on 5/12: on OVH the 30 x 40 grid check measured 16.3 ms idle and up to 18.3 ms under load at 16 ms. Env only: 16 ms stays the requirement and the step 8 reference-hardware check; at the end of step 5 browser-check runs once at scale 1 on an idle server. Gates run under `nice -n 10`.
- Pre-launch checks: on the new server, run `npm run browser-check` and `npm run e2e` on main once before the run (E2E was not yet tried there). If the N2 timing checks fail at the default 16 ms budget, or the E2E harness does not start, report it to the coordinator before launching; it is not a lane fix.
- Stage 1, five lanes in parallel worktrees from main:
  - Lane 1 Rust env, interpreters, packages and E2E launcher (G_RUST_PY): S24, I1, I2, I3, I4, I5, I6, K1, K2, K3, K4.
  - Lane 2 tracer viewers (G_PY, it needs the numpy/pandas job of PY_FULL): V1, V2, V3, V4, V5.
  - Lane 3 run state, project and interpreter choice (G_UI_PY, because S1 changes `tracer.py`): S1, S4, S15, F1, F2, F3, U1, U2.
  - Lane 4 editor, timeline and console input (G_UI): S2, S12, S19, S13, S5, S16, S6, S7.
  - Lane 5 call tree and Problems (G_UI): S9, S20, S10, S22, S21, S23, S11.
- The lanes merge into the integration branch `step5` in the order 3, 4, 5, 2, 1 (the step 4 fixes land first, the longest lane last), with the full gate after each merge.
- Stage 2, four lanes from `step5`:
  - Lane 6 tracer and run-end fixes (G_ALL_FAST, because S14 changes Rust and the timeline frontend): F4, S8, S18, S3, S14.
  - Lane 7 interpreter detection and E2E (G_E2E): U3, X1.
  - Lane 8 package UI and E2E (G_E2E): U4, U5, X2.
  - Lane 9 frontend viz cards (G_UI): W1, W2.
- They merge into `step5` in the order 6, 9, 8, 7 (full gate after each; from the lane 8 merge on, the full gate also runs `npm run e2e`), then `step5` fast-forwards main. A point whose dependency did not close is skipped and reported.
- Every Rust IPC point (I6, K2, K3, K4) also updates `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts` and the command count of `every_frontend_command_is_registered` (20 today, `src-tauri/src/lib.rs:554`). K3 removes `ReservedCommand` and the reserved-names test (`src/trace/types.ts:479`, `commands.contract.test.ts:36-40`, `:133-139`, `docs/ipc.md:51`). S14 changes no IPC type.
- Package tests need no network: `PIP_NO_INDEX=1` and `PIP_FIND_LINKS=<folder with a hand-built wheel>` in the environment of the Rust test binary or of `tauri-driver` (pip reads both; `clean_python_env` keeps them; verified by the UI scout).
- After I2 the app copies about 110 MB on its first start. Each `npm run e2e` run starts with an empty data folder under `/tmp` and pays it once.
- S24 lets the E2E gates work with a shared or non-standard `CARGO_TARGET_DIR`; it is in stage 1, so it is merged before any E2E gate runs. It copies the binary and the resources into the run's scratch folder under a lock next to the effective target folder, because concurrent E2E lanes may share that folder.

**Hot files (one lane per stage).**

| File | Stage 1 | Stage 2 |
|---|---|---|
| `src/controller.ts`, `src/runIo.ts` | lane 3 | none |
| `src/store.ts` | lane 3 | lane 8 |
| `tracer/stepscope_tracer/tracer.py` | lane 3 (S1 commit only) | lane 6 |
| `src/editor/Editor.tsx`, `src/panels/InputField.tsx` | lane 4 | none |
| `src/panels/CallTree.tsx`, `src/panels/Problems.tsx` | lane 5 | none |
| `src-tauri/src/lib.rs`, `e2e/run.mjs` | lane 1 | none |

Shared files that are not on the hot list are edited in separate places:
- `src-tauri/src/runner.rs`: lane 1 in stage 1, S14 in stage 2.
- `src/timeline/draw.ts`: S13 in stage 1, S14 in stage 2.
- `e2e/wdio.conf.mjs`: S24 in stage 1, X2 in stage 2.
- `src/App.tsx`: F3 and U2 (lane 3) edit the file tree mount, the dialog flag and the dialog mount; S6 and S7 (lane 4) the bottom panel.
- `scripts/browser-check.mjs`: lanes 4 and 5 each add their own sections in stage 1, lane 9 in stage 2.
- `src/trace/types.ts` (lane 1 `Commands`, lane 2 `NdarrayObject` and `Cell`), `docs/ipc.md`, `docs/TDD.md` and `docs/known-issues.md` (different sections).
- `src/i18n/*.json`: each lane adds keys in its own group (`interp.*` lane 3, `console.*` lane 4, `callTree.*` and `problems.*` lane 5, `packages.*` lane 8, `viz.*` lane 9).
- Lane 7 keeps the detected list in `src/interpreters.ts`.

**Dependencies:** I1 before I2, I2 before I3; I5 before I6; I1 before K2; K1 and K2 before K3; K3 before K4; V1 before V2; V3 before V4, V4 before V5; U1 before U2; S15 before F2; S5 before S16; S6 before S7; S9 before S20; S12 before S19; S13 before S14 (met by stage order); I6 and U2 before U3; U1 and U2 before X1; K2 before U4; K3, K4 and U4 before U5; U5 before X2; V2 and W1 before W2.

Common to X1 and X2: the step 4 harness (`npm run e2e`, `e2e/run.mjs`, `e2e/wdio.conf.mjs`; TDD 8). Native dialogs cannot be driven: a spec opens its program from a file written under a scratch folder in `$HOME`, put in `localStorage` (`stepscope.recent`) and opened from the Recent menu, and types paths into text inputs. No product behavior is added for the tests. If a spec cannot run on the server, stop with CONFLICT and one proposed option; the other lanes go on.

---

**Lane 1 Rust env, interpreters, packages and E2E launcher (stage 1; sequential: every point edits `pyenv.rs`, `runner.rs`, `lib.rs` or `e2e/*`, and the IPC points also `types.ts` and `ipc.md`; S24 first)**

#### S24: E2E runs with any Cargo target folder
- **Source:** Sol verification of step 4, minor 11 (launcher, X1; evidence: `sol4-summary.md` section 4 item 11).
- **Current state:** `e2e/run.mjs:71` builds into Cargo's effective target folder (`CARGO_TARGET_DIR` when set), but `e2e/wdio.conf.mjs:31` hard-codes `src-tauri/target/debug/stepscope`. Pointing WebDriver at the built binary is not enough: Tauri finds the bundled resources (`src-tauri/src/lib.rs:325`, `resource_dir()?.join("resources")`) only when the binary sits under `target/<profile>` with `resources/` beside it, so the app then looks for Python under `/usr/lib/Stepscope`. Sol: with `CARGO_TARGET_DIR=<other>`, all four specs failed to open a session; with binary and resources staged in a scratch `target/debug` all 14 tests and the concurrent check passed. The build lock (`node_modules/.e2e-build.lock`, `run.mjs:13`) is per worktree, so two worktrees that share one `CARGO_TARGET_DIR` can build over the binary that the other is about to launch.
- **What to do:**
  - After the build, `run.mjs` reads the effective target folder from `cargo metadata --format-version 1 --no-deps` (`target_directory`; it honors `CARGO_TARGET_DIR`).
  - It copies `<target>/debug/stepscope` (`stepscope.exe` on Windows) and `<target>/debug/resources` into `<scratch>/target/debug/`, where `<scratch>` is the run's scratch folder (`stepscope-e2e-*` in the temp folder; `run.mjs` makes it and passes it in `STEPSCOPE_E2E_SCRATCH`, which `wdio.conf.mjs` then uses instead of making its own and still removes at the end).
  - The build and the copy happen under a second lock, `<target>/.stepscope-e2e.lock` (same create-exclusive file and stale-pid test as the build lock), so concurrent E2E lanes that share one target folder neither overwrite a binary during the copy nor copy a half-built one. The per-worktree lock stays (vite).
  - `run.mjs` hands the staged path to `wdio.conf.mjs` (`STEPSCOPE_E2E_APP`; the default stays `src-tauri/target/debug/<exe>` for `wdio run` by hand).
- **Acceptance test:** `CARGO_TARGET_DIR=<fresh folder> npm run e2e`, with no `src-tauri/target` and no installed Stepscope resources: the specs pass. Run it also as two overlapping runs that share that folder (the pattern of `e2e/concurrent-check.mjs`): both pass. The gate of lane 1 (G_RUST_PY) does not run E2E, so the developer runs these commands by hand and records the result in the commit. Fails now: no WebDriver session starts.
- **Area:** e2e.
- **Files:** `e2e/run.mjs`, `e2e/wdio.conf.mjs`, `docs/TDD.md` section 8 (implementation detail: where the app under test is staged).

#### I1: The app venv is ready only with pip, and is repaired in place
- **Source:** rust#9, integration#13; `docs/known-issues.md:29` ("Interrupted app venv creation"); PRD F15; TDD 5.2.
- **Current state:** `src-tauri/src/pyenv.rs:68-71` returns the env as ready when `bin/python` exists and `made_from` is true. There is no pip check and no marker. A venv left by an interrupted `python -m venv` (no pip) is accepted forever, so every later `pip_install` would fail with `No module named pip` (reproduced on main, scout-env section 2). When `pyvenv.cfg` is missing, `pyenv.rs:87-89` runs `venv --clear`, which deletes a `site-packages` that is still there.
- **What to do:**
  - Write a marker `<env>/.stepscope-ready` only after the venv exists and `<env python> -m pip --version` succeeds. Ready means: the python exists, `made_from` is true, and the marker exists.
  - Without the marker, when `pyvenv.cfg` and the python exist, run `<env python> -m ensurepip --upgrade --default-pip` (the bundled distribution ships `ensurepip/_bundled/pip-*.whl`), then the pip check, then write the marker. Never `--clear` a folder that has a `pyvenv.cfg`.
  - Remove the known-issues entry; say in TDD 5.2 that the env is ready only with pip (implementation detail).
- **Acceptance test:** `src-tauri/tests/pyenv.rs`.
  1. Build the partial state: `<bundled> -m venv --without-pip <env>`, and put `fakepkg.py` in its purelib (as `moved_bundle_repairs_the_environment_and_keeps_packages` does).
  2. Call `pyenv::ensure`.
  - Assert that `<env python> -m pip --version` exits 0, `import fakepkg` still works, and the marker exists.
  - A second `ensure` on the ready env leaves `pyvenv.cfg` unchanged (same modification time).
  - Fails now: `ensure` returns Ok and pip is missing.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/tests/pyenv.rs`, `docs/known-issues.md`, `docs/TDD.md` 5.2.

#### I2: The app venv is built from a stable copy of the bundled Python
- **Source:** integration#8, rust#4 (stable location part); TDD 5.2, 9.3; decision Q1.
- **Current state:** the env base is the bundled Python at its current path. `made_from` (`pyenv.rs:52-62`) compares `pyvenv.cfg` `home` with that path, and an AppImage mounts at a new path on every launch, so each launch from another mount re-points the interpreter links (`pyenv.rs:74-86`). Reproduced on main with two copies of `resources/python` as two mounts: after `ensure(B)` and deleting B, the venv python of instance A dangles (scout-env section 2). The env folder is `app_data_dir()/env` (`src-tauri/src/lib.rs:326`).
- **What to do:**
  - Copy `resources/python` once to `<app_data>/runtime/<bundled version>/python` (copy into a temporary sibling folder, then rename, so a half copy is never used), and build or re-point `<app_data>/env` from that copy. The version key comes from probing the bundled Python (`sys.version_info`).
  - An env made by the current code from a mount is re-pointed once to the copy with `venv --upgrade`, keeping `site-packages`.
  - Older runtime folders are left in place; one line in `docs/known-issues.md` says so.
  - `Runner::new` and `setup` take the app data folder instead of the env folder (`lib.rs:204-219`, `:322-327`; `runner.rs:534-556`); update the Rust tests that build env paths (`lib.rs:363`, `:730`, `:897`, `tests/common/mod.rs`).
  - Record in the commit the RUST gate time before and after: every test that creates an env now also copies about 110 MB.
- **Acceptance test:** `src-tauri/tests/pyenv.rs`, with two copies A and B of `resources/python` as two mounts.
  - (a) `ensure(A)`, then `ensure(B)`, then delete B: the env python runs `import sys` and the `fakepkg.py` put in its purelib after the first `ensure` still imports. Delete A too: it still runs. Fails now: the env python dangles after B is deleted.
  - (b) Migration: an env made directly from A with `<A python> -m venv` plus `fakepkg.py`, then `ensure(B)`: `fakepkg` imports and `pyvenv.cfg` `home` is under `<app_data>/runtime/`.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/pyenv.rs`, `src-tauri/tests/common/mod.rs`, `docs/TDD.md` 5.2, `docs/known-issues.md`.

#### I3: A cross-process lock around the runtime copy and the venv
- **Source:** rust#4, integration#8 (lock part); TDD 5.2.
- **Current state:** the only lock is `Runner.env_lock`, a per-process tokio mutex (`src-tauri/src/runner.rs:519`, `:571-575`). Two app instances that start cold race: on main, `tokio::join!` of two `ensure` calls on one empty env failed once in 6 rounds with `[Errno 17] File exists`, and other rounds left `pyvenv.cfg` naming one mount while the python resolved to the other (scout-env section 2).
- **What to do:** take an exclusive lock on `<app_data>/env.lock` with `std::fs::File::lock` (stable since Rust 1.89, the toolchain is 1.100; no new crate) while copying the runtime and creating or repairing the env. Check readiness again after taking the lock. Do not hold it while a run or an install is going on. Keep `env_lock` for the threads of one process.
- **Acceptance test:** `src-tauri/tests/pyenv.rs`. Helper processes re-run the test binary (`std::env::current_exe()` with `--exact <helper> --ignored`, the folders passed by environment variables).
  - (a) The test holds `env.lock`; a helper process calls `ensure` on an empty app data folder. After 2 s the helper has not finished and `env/` does not exist. After the release the helper succeeds. Fails now: the helper creates the env at once.
  - (b) 8 rounds of two helper processes starting cold from two mounts: every `ensure` succeeds, the env python runs, and `pyvenv.cfg` `home` is under `<app_data>/runtime/`.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/tests/pyenv.rs`.

#### I4: A user interpreter keeps the user's PYTHONPATH
- **Source:** `docs/known-issues.md:30` ("`clean_python_env` on user interpreters", intended behavior not decided); decision Q6.
- **Current state:** `spawn` (`src-tauri/src/runner.rs:740-743`) calls `pyenv::clean_python_env` for every interpreter. It removes `PYTHONHOME` and `PYTHONPATH` (`pyenv.rs:33`) and drops `$APPDIR` entries from `PATH` and `LD_LIBRARY_PATH` (`pyenv.rs:34-48`). A user venv whose imports rely on the user's `PYTHONPATH` loses them.
- **What to do:** for an interpreter other than the app one, keep `PYTHONPATH` minus its entries under `$APPDIR` (removed when nothing is left), and still remove `PYTHONHOME`. The app interpreter, `ensure` and pip keep today's cleaning. Replace the known-issues entry with the rule, and say it in `docs/ipc.md` (`start_run`).
- **Acceptance test:** `src-tauri/tests/pyenv_env.rs` (its own test binary, it sets process variables). With `PYTHONHOME=/nonexistent/home`, `APPDIR=/tmp/appdir-test` and `PYTHONPATH=/user/lib:/tmp/appdir-test/usr/lib`:
  - a run with a user interpreter (a second venv made from the bundled Python in a temp folder, so not the app python) prints `PYTHONPATH` `/user/lib` and `PYTHONHOME` `None`;
  - a run with the app interpreter prints `None None`, as today.
  - Fails now: the user run prints `None` for `PYTHONPATH`.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/src/runner.rs`, `src-tauri/tests/pyenv_env.rs`, `docs/known-issues.md`, `docs/ipc.md`.

#### I5: `start_run` refuses a missing, unusable or too old interpreter
- **Source:** PRD F14 ("Versione minima supportata: 3.9"); TDD 5.2; decision Q5.
- **Current state:** `start` (`src-tauri/src/runner.rs:644-652`) only checks that `cfg.interpreter` is absolute; a non-app interpreter is not checked. A missing path resolves and gives `error` + `done{error}` events (`runner.rs:785`, `docs/ipc.md` start_run). The candidates scout ran `run.py` on CPython 3.8 to `done ok`, so 3.9 is enforced nowhere, and a Python without `sqlite3` fails with a raw traceback (`tracer/run.py:11` imports it).
- **What to do:**
  - Add `src-tauri/src/interpreters.rs` with `probe(path) -> Res<Probe>`: runs `<path> -c "import sys, sqlite3; print(sys.version_info[:3], sys.prefix)"` (or an equivalent one-line form) with the same environment cleaning as a run, a 5 s timeout, the child killed on timeout.
  - In `start`, for an interpreter that is not the app python and before the venv wait: a path that does not exist rejects `interpreter not found: <path>`; a failed probe rejects `<path> is not a usable Python: <reason>`; a version below 3.9 rejects `<path> is Python 3.8.20; Stepscope needs Python 3.9 or newer`.
  - Add these rejections to the `start_run` paragraph of `docs/ipc.md`. The frontend already reports a rejected `start_run`.
- **Acceptance test:** `src-tauri/tests/runner.rs` (`#[cfg(unix)]` for the scripts).
  - (a) A nonexistent absolute path: `start` rejects with `interpreter not found`. Fails now: it resolves and sends `error`.
  - (b) A shell script that prints the probe output of 3.8.20: `start` rejects with a message naming 3.9. Fails now: the script is spawned.
  - (c) A venv made from the bundled Python in a temp folder (not the app env) runs a program to `done ok`.
- **Area:** rust.
- **Files:** `src-tauri/src/interpreters.rs` (new), `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs` (`pub mod` only), `src-tauri/tests/runner.rs`, `docs/ipc.md`.

#### I6: `list_interpreters`: the app env, PATH, project venv and conda
- **Source:** PRD F14; TDD 5.1 (`list_interpreters()`), 5.2 (probe and 3.9 cut); integration#5; decision Q4.
- **Current state:** no command. The name is reserved only: `src/trace/types.ts:479`, `docs/ipc.md:51`, `src/trace/commands.contract.test.ts:36-40` and `:133-139`. The registration test counts 20 commands (`src-tauri/src/lib.rs:554`).
- **What to do:**
  - Add `list_interpreters({root: string | null}) -> Interpreter[]`, with `Interpreter = {path: string, version: [number, number, number], source: "app" | "path" | "project" | "conda" | "py"}`.
  - Order: the app env first (path `Runner::app_python`, version from probing the bundled Python, listed even while the env is being prepared); then `python3` and `python` in each `PATH` folder; on Windows the paths of `py -0p`; then `<root>/.venv` and `<root>/venv`; then the prefixes of `conda env list --json` (each command with a timeout).
  - Probe every candidate in parallel with I5's `probe`; drop failures and versions below 3.9; drop a Windows `...\WindowsApps\python.exe` alias without probing it.
  - Paths stay as found (absolute, never canonicalized: a venv `bin/python` resolves to its base). Deduplicate by the probed `(sys.prefix, version)` pair, keeping the first.
  - Keep the discovery testable: a function that takes the `PATH` value, `root` and the conda command.
  - Update `types.ts` (also shrink `ReservedCommand`), `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `commands.contract.test.ts`, the count in `lib.rs`, and TDD 5.1 (the `root` argument, an implementation detail).
- **Acceptance test:** `src-tauri/tests/interpreters.rs` (its own test binary). A temp `PATH` with: a folder holding a symlink `python3` to the bundled Python; a second folder that is a symlink to the first; a `python3` script printing 3.8.20; a `python` script that sleeps 60 s. A temp `root` with a `.venv` made from the bundled Python. A fake `conda` printing JSON with the prefix of another venv.
  - The app entry is first; the `.venv` entry has the `.venv` path, not its base; the conda env is listed; the two `PATH` folders give one entry; no 3.8 entry; the call returns within 8 s despite the sleeping script.
  - Unit tests: parsing of a captured `py -0p` output, and the WindowsApps filter.
  - The contract tests fail until the command is documented. Fails now: the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/interpreters.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/interpreters.rs` (new), `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`, `docs/TDD.md` 5.1.

#### K1: Package specs are checked before pip sees them
- **Source:** TDD 5.1 (`pip_install(name)`); scout-env section 5: with the bundled pip 26.3, `pip install -r /etc/hostname` read the file, and `--` blocks options but still accepts URLs, paths and `name @ url`; decision Q8.
- **Current state:** no package code exists.
- **What to do:** add `src-tauri/src/packages.rs` with `parse_spec(&str) -> Res<Vec<String>>`. Split on whitespace. Each item is a PEP 508 name (`[A-Za-z0-9]` at both ends, `._-` inside), optional extras in `[...]`, and optional version specifiers (`==`, `!=`, `>=`, `<=`, `~=`, `<`, `>` with version characters, comma-separated). Refuse an empty spec, more than 200 characters, a leading `-`, and any `@`, `/`, `\`, `:` or `;`. The caller passes the items after `--`.
- **Acceptance test:** unit tests in `src-tauri/src/packages.rs`.
  - Accepted: `numpy`, `numpy pandas`, `numpy==2.1`, `pandas[performance]>=2,<3`.
  - Refused: an empty string, `-r /etc/hostname`, `--index-url=http://x`, `foo @ http://h/f.whl`, `./pkg`, `C:\pkg`, `https://h/p.whl`, 201 characters.
  - Fails now: the module does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs` (new), `src-tauri/src/lib.rs` (`pub mod` only).

#### K2: `pip_list`: the packages of the app env
- **Source:** PRD F15 ("lista dei pacchetti installati"); TDD 5.1 (`pip_list()`).
- **Current state:** no command; reserved only (`types.ts:479`, `docs/ipc.md:51`).
- **What to do:** add `pip_list() -> PipPackage[]` with `PipPackage = {name: string, version: string}`. It waits for `ensure_env` (the same locks), runs `<app python> -m pip list --format=json --disable-pip-version-check` with the app environment cleaning and a 30 s timeout (child killed on timeout), and parses the JSON. A failure rejects with pip's last error line. Update `types.ts` (shrink `ReservedCommand`), `docs/ipc.md`, `mock.ts`, `test-support.ts`, the contract tests and the count in `lib.rs`.
- **Acceptance test:** `src-tauri/tests/packages.rs` (new): on a `Harness` with a real env, the result contains `pip` with a version. A `lib.rs` mock-app case `call(&w, "pip_list", json!({}))` returns an array. The contract tests fail until the command is documented. Fails now: the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/packages.rs`, `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`.

#### K3: `pip_install` with streamed output, one at a time, never during a run
- **Source:** PRD F15 ("campo installa pacchetto"); TDD 5.1 ("output in streaming sul Channel"); decision Q9; scout-env section 5 (a run started during an install can import a half-written package; a dead index took 8.6 s with pip's default retries).
- **Current state:** no command; reserved only.
- **What to do:**
  - Add `pip_install({spec, onEvent: Channel<PipEvent>}) -> PipResult`, with `PipEvent = {t: "line", text: string}` and `PipResult = {status: "ok" | "failed" | "cancelled", code: number | null, message: string | null}`.
  - It rejects an invalid spec (K1), a second install while one runs, and an install while a run is live or a `start_run` is pending. It waits for `ensure_env`.
  - It runs `<app python> -m pip install --disable-pip-version-check --no-input --progress-bar off --retries 1 --timeout 15 -- <items>` inside the process tree of `tree.rs` (as runs are), with a 10 minute limit, and streams stdout and stderr lines. On failure `message` is pip's last `ERROR:` line.
  - `start_run` with the app interpreter rejects while an install runs: `a package installation is running`.
  - A test seam on the `Runner` (like `fail_containment`) may set extra environment for pip.
  - Update `types.ts` (remove `ReservedCommand` and the reserved-names test, the three names are now commands), `docs/ipc.md`, `mock.ts`, `test-support.ts`, the contract tests, the count in `lib.rs`, and TDD 5.1 (`spec`, the result, an implementation detail).
- **Acceptance test:** `src-tauri/tests/packages.rs`, offline: `PIP_NO_INDEX=1` and `PIP_FIND_LINKS=<temp folder>` holding a hand-built `stepscope_probe-1.0-py3-none-any.whl` (zip with `METADATA`, `WHEEL`, `RECORD` and one module; pip reads both variables itself).
  - Installing `stepscope-probe` returns `ok`, sends lines, `pip_list` then contains it, and a run with the app interpreter that imports it prints its value.
  - `not-there` returns `failed` with a message containing `No matching distribution`.
  - `-r x` rejects; a second install during the first rejects; `start_run` with the app interpreter during an install rejects; an install while a run is live rejects.
  - Fails now: the command does not exist.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/packages.rs`, `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`, `docs/TDD.md` 5.1.

#### K4: `pip_cancel`, and closing the app kills an install
- **Source:** PRD F15; TDD 5.3 (closing the app kills what it started); decision Q9; scout-env section 5 (quitting during an install leaves pip and a half-installed env).
- **Current state:** after K3 an install can only end by itself. `Runner::shutdown` (`src-tauri/src/runner.rs:596-609`) retires runs only.
- **What to do:** add `pip_cancel() -> null`: it kills the process tree of the running install, whose `pip_install` then resolves `cancelled`; with no install it does nothing. `shutdown` also kills a running install. Update `types.ts`, `docs/ipc.md`, `mock.ts`, `test-support.ts`, the contract tests and the count in `lib.rs`.
- **Acceptance test:** `src-tauri/tests/packages.rs`. A local TCP listener that accepts and never answers, used as the index through the K3 seam (`PIP_INDEX_URL`, no `PIP_NO_INDEX`), keeps pip waiting.
  - `pip_cancel` after 1 s: the install resolves `cancelled` within 2 s and no process of its tree is left (checked by pid).
  - `shutdown` during an install: the same.
  - Fails now: the command does not exist and shutdown leaves pip running.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/packages.rs`, `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`.

---

**Lane 2 tracer viewers (stage 1; edits `viewers.py`, not `tracer.py`)**

#### V1: An array with an empty leading axis keeps its view
- **Source:** tracer#7 (second half); PRD F27.
- **Current state:** `tracer/stepscope_tracer/viewers.py:227-230` indexes `(0,) * (ndim - 2)`. For `np.empty((0, 2, 3))` that raises `IndexError`, and `encoder.py:306-308` turns the array into `{"k": "opaque", "type": "numpy.ndarray"}`: shape and dtype are lost (reproduced on 3.9 and 3.13). `(3, 0, 2)` and `(0, 5)` work.
- **What to do:** when any leading axis has size 0, the preview is `[]` without indexing. `shape`, `dtype` and `sliceable` stay as for any array.
- **Acceptance test:** `tracer/tests/test_libs.py`: `np.empty((0, 2, 3))` gives `{"k": "ndarray", "shape": [0, 2, 3], "dtype": "float64", "preview": [], "sliceable": true}`; `(3, 0, 2)` and `(0, 5)` keep their records. Fails now: the record is opaque.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`.

#### V2: The trace stores the sections of an array of 3 or more dimensions
- **Source:** tracer#7, integration#5 (slices); PRD F27; TDD 4.4; decision Q11.
- **Current state:** `viewers.py:227-230` stores only the section at index 0 of every leading axis, cropped to 50x20. `sliceable` is a flag only (`src/trace/types.ts:125-127`: "other sections are not included in the payload"). `np.arange(24).reshape(2, 3, 4)` records the values 0-11 and nothing else, so no viewer can show the rest after the run.
- **What to do:**
  - For ndim > 2 add `sections`: the following sections (index 1 on, C order over the leading axes), each cropped to 50x20 like the preview, while the cells stored for the array (preview included) stay within `SECTION_CELLS = 2048`. Section 0 stays in `preview`. No `sections` key for ndim <= 2.
  - Update TDD 4.4 (ndarray row, an implementation detail), `src/trace/types.ts` (`NdarrayObject`, the `sliceable` doc), `src/trace/key-tables.ts` (`sections` optional), `docs/ipc.md`, `tracer/README.md:65-66`, and regenerate `fixtures/traces/libs.json` (`uv run --no-project --python 3.13 --with numpy --with pandas python scripts/gen_fixtures.py libs`).
- **Acceptance test:** `tracer/tests/test_libs.py`.
  - `np.arange(24).reshape(2, 3, 4)`: `preview` is the 3x4 grid of 0-11 and `sections` is `[[[12, 13, 14, 15], [16, 17, 18, 19], [20, 21, 22, 23]]]`.
  - `(2, 2, 3, 4)` gives 3 sections; `np.zeros((10, 50, 20))` stores 2 sections in all (preview plus 1); a 2-D array has no `sections`.
  - Changing a value in section 1 only changes the record in the delta.
  - `src/trace/types.contract.test.ts`: the 3-D cube of the `libs` fixture has `sections`, and every ndarray stays within the cell budget.
  - Fails now: there is no `sections` key.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`, `src/trace/types.ts`, `src/trace/key-tables.ts`, `src/trace/types.contract.test.ts`, `fixtures/traces/libs.json`, `docs/TDD.md` 4.4, `docs/ipc.md`, `tracer/README.md`.

#### V3: Integers beyond 2^53 in previews arrive as exact text
- **Source:** tracer#8; TDD 4.4 (inline ints beyond 2^53 are already marked); decision Q13.
- **Current state:** `scalar` (`viewers.py:143-148`) passes any `int` through; `MAX_SAFE_INT` (`viewers.py:16`) is only used by `summary`. The JSON text is exact, but the webview parses it: `JSON.parse("[9007199254740993]")` gives 9007199254740992. So an all-int `int64` array, a `uint64` max, a Series and an index value above 2^53 show rounded (scout-viewers section 2).
- **What to do:** in `scalar`, an `int` whose absolute value is above `MAX_SAFE_INT` becomes its decimal string. It covers previews, sections, rows and the index. Say it in the `Cell` doc of `types.ts`, `docs/ipc.md` and TDD 4.4. `CellView` (`src/viz/values.tsx:44-50`) already shows a string as it is, so the frontend needs no change.
- **Acceptance test:** `tracer/tests/test_libs.py`: `np.array([9007199254740993, 1])` gives the preview `["9007199254740993", 1]`; `np.array([2**64 - 1], dtype=np.uint64)` gives a string; `pd.Series([2**53 + 1])` gives the row `["9007199254740993"]` and an index value `2**53 + 1` gives a string; `2**53` stays a number. Fails now: the values are JSON numbers.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`, `src/trace/types.ts` (doc only), `docs/ipc.md`, `docs/TDD.md` 4.4.

#### V4: DataFrame cells keep the dtype of their column
- **Source:** tracer#8 (mixed columns); PRD F28; decisions Q14, Q15.
- **Current state:** `viewers.py:243` takes `rows.values.tolist()`, which converts mixed columns to one common dtype. An `int64` column beside a `float64` one records `9007199254740992.0` under the `int64` header; a nullable `Int64` column with a missing value gives `1.0` and `"nan"`; `pd.NA` shows `<NAType>` (scout-viewers sections 2 and 4).
- **What to do:** build the rows column by column (each previewed column's own `tolist()`, then transposed), so every cell keeps its column's type. `pd.NA` (`NAType` of pandas) becomes `"<NA>"`, in DataFrames and Series. `columns`, `dtypes` and `index` stay. Add to `docs/known-issues.md` the accepted limits of Q15.
- **Acceptance test:** `tracer/tests/test_libs.py`:
  - `pd.DataFrame({"a": [2**53 + 1, 2], "b": [0.5, 1.5]})` gives rows `[["9007199254740993", 0.5], [2, 1.5]]` with dtypes `["int64", "float64"]`;
  - `pd.DataFrame({"n": pd.array([1, None], dtype="Int64")})` gives `[[1], ["<NA>"]]`, and the same values as a Series give `[[1], ["<NA>"]]`.
  - The hostile-object tests of `test_libs.py` stay green.
  - Fails now: the first gives `9007199254740992.0` and the second `1.0` and `"nan"`.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`, `docs/known-issues.md`.

#### V5: datetime64 and timedelta64 arrays show dates and durations, not integers
- **Source:** scout-viewers section 2 ("Related defects", same cause as tracer#8); PRD F27; decision Q14.
- **Current state:** `ndarray` (`viewers.py:220-232`) uses `tolist()`, which turns `datetime64[ns]` and `timedelta64[ns]` values into raw integers (`1577836800000000001`, above 2^53 too) on 3.9 and 3.13. `datetime64[D]` already gives `"2020-01-01"`.
- **What to do:** for an array whose `dtype.kind` is `M` or `m`, store each previewed cell (preview and sections) as the text numpy prints for that element (`str` of the element), never the integer. `NaT` stays `"NaT"`.
- **Acceptance test:** `tracer/tests/test_libs.py`: `np.array(["2020-01-01T00:00:00.000000001"], dtype="datetime64[ns]")` gives `["2020-01-01T00:00:00.000000001"]`; a one-second `timedelta64[ns]` gives a string, not `1000000000`; `datetime64[D]` still gives `"2020-01-01"`. Fails now on 3.13 (the numpy job of PY_FULL): the cells are integers.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`.

---

**Lane 3 run state, project and interpreter choice (stage 1; the only stage-1 lane that edits `src/controller.ts`, `src/runIo.ts` and `src/store.ts`; its S1 commit also edits `tracer.py`)**

#### S1: A step-limit pause stays until its own Continue is accepted
- **Source:** Sol verification of step 4, major 1 (Console/run, C3/C4; `sol4-summary.md` section 3 item 1).
- **Current state:**
  - Tracer: `_commit_every` (`tracer/stepscope_tracer/tracer.py:767-774`) tests `self.store.dirty()` outside `store.lock`, and `commit` (`:760-765`) always sends `progress`. So `progress(N)` can follow `limit_reached(N)` (`_pause`, `:776-779`) while Python still waits for Continue. Sol reproduced the order with a real single-threaded loop and a barrier in the committer, on 3.13 and 3.14; Rust forwards both events.
  - Controller: `onEvent` (`src/controller.ts:414-418`) sets the status to running (or input) on every `progress`, and `input_request` (`:421-423`) sets it to input. The paused status goes away with the Double and No limit buttons, and only Stop is left. `resumeRun` (`src/runIo.ts:43-51`) and `answer` (`:17-22`) change the status after a reply without asking which pause the reply answered.
  - In native WebKit a worker thread asking for input during a pause left the badge on Running and the counter at 1 / 10,000 after the answer.
- **What to do:**
  - Tracer: in `_commit_every`, take `self.store.lock` (an `RLock`), test `dirty()` inside it and commit there, so a pass with nothing new to write sends no `progress`. No `progress` carries the paused count between `limit_reached` and the continue message. State it in `docs/ipc.md` (`limit_reached`).
  - Controller: a `progress` whose steps are not above the paused count keeps `paused`; a larger count means the program resumed, so the status follows it. `input_request` while paused only appends the prompt and keeps `paused`. A `continue_run` reply clears only the pause it answered (same step count), and a late reply after a newer pause (20,000) changes nothing. `done` clears everything, as today. Put the logic in `src/runIo.ts` with one-line calls from `controller.ts`.
- **Acceptance test:**
  - `src/controller.test.tsx`, through the real store and controller:
    - `limit_reached(10000)` then `progress(10000)`: status stays paused, the banner shows, Double sends `continue_run` with `limit: 20000`.
    - `limit_reached(10000)`, `input_request`, answer "Ada": still paused.
    - `progress(10100)` before the held reply: status running; the late reply then changes nothing.
    - A reply for the pause at 10,000 that arrives after `limit_reached(20000)`: the pause at 20,000 stays.
  - `tracer/tests/test_protocol.py`: a barrier in place of `Store.dirty` holds the committer between its check and the lock while the tracer reaches the limit; between `limit_reached` and the continue message the harness sees no `progress` with the paused count.
  - Fails now: the status becomes running and the banner goes away; the tracer sends `progress(N)` after `limit_reached(N)`.
- **Area:** cross.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_protocol.py`, `src/controller.ts`, `src/runIo.ts`, `src/controller.test.tsx`, `docs/ipc.md`.

#### S4: Trace markers and jumps only on the revision that ran
- **Source:** Sol verification of step 4, major 4 (editor/project, M4/Q13; `sol4-summary.md` section 3 item 4); the integration report of the same review found it in the real app.
- **Current state:** `tabFileId` (`src/store.ts:147-148`) finds the trace file by path only (`fileIdOf`, `:142-144`). Its users take any saved tab with that path: the arrow and the markers (`src/editor/Editor.tsx:83`, `:97-98`, `:185-208`), the breakpoints sent to the search (`breakpointLines`, `src/controller.ts:365-370`) and the line jump (`jumpToLine`, `:784`). Only `tabShowing` (`:663-670`) compares the text, with `plain` and `sameText` (`:655-657`: BOM and line endings do not count). Sol: after ten lines were added to `partner.py` on disk, the newer tab opened from the sidebar got the arrow and the underline on a comment.
- **What to do:** in `src/store.ts` only (no edit to `Editor.tsx`, which lane 4 owns): move `plain` and `sameText` from `controller.ts` to `store.ts` (export them; `controller.ts` imports them) and make `tabFileId` return, for a tab that is not a trace tab, the file at its path only when `sameText(tab.text, file.source)`. A trace tab keeps `trace.file_id`. A newer revision stays open for browsing and gets no trace decorations, and none of its breakpoints is a search target.
- **Acceptance test:** `src/controller.test.tsx` and `src/editor/Editor.test.tsx` (new tests are appended; no existing test is rewritten). Run a two-file project to a step in `util.py`, then open a newer `util.py` tab (extra comment lines on top) while the cursor is still on the old step:
  - the newer tab has no current-line arrow and no exception marker;
  - a breakpoint set on it is not in `breakpointLines()`;
  - `jumpToLine` on it sends no `find` command;
  - selecting the problem origin opens the trace tab, which has the markers and a working jump;
  - the same text with a BOM or CRLF still matches.
  - Fails now: the newer tab gets the old trace's arrow and markers, and its breakpoints are search targets.
- **Area:** frontend-editor-nav.
- **Files:** `src/store.ts`, `src/controller.ts`, `src/controller.test.tsx`, `src/editor/Editor.test.tsx`.

#### S15: Esc cancels Run while it reopens the pinned file
- **Source:** Sol verification of step 4, minor 2 (controller, regression; `sol4-summary.md` section 4 item 2).
- **Current state:** `run()` (`src/controller.ts:484-494`) reads a pinned entry whose tab was closed (`await load(entry)`) before the launch ticket is taken (`:503-505`, `++launching`) and before `starting` is set. Stop stays disabled and Esc does nothing during that read. Sol held the read, pressed Esc, released it: the tab reopened and `start_run` was sent.
- **What to do:** take the ticket and set the cancellable pending state first, then read the pinned file, and check `live()` again after the read before publishing the tab or going on. A cancelled launch opens no tab and prepares nothing. A newer Run supersedes it as for any launch.
- **Acceptance test:** `src/controller.test.tsx`. A project with a pinned entry whose tab is closed; hold `readSourceFile` on a deferred promise; call `run()`; call `stop()` (the Esc path); release the read. No tab is opened for the entry and `start_run` is not called. A second case replaces the first Run by a newer one during the read. Fails now: the tab reopens and `start_run` is sent.
- **Area:** frontend-editor-nav.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.

#### F1: Opening a file twice quickly gives one tab
- **Source:** plan "Step 4 recovery lane 6 editor" minor (double click opens two tabs) and "Step 4 fix lane" M4 note; ordinary-program wrong state: two tabs of one file can each be saved over the other.
- **Current state:** `load` (`src/controller.ts:121-128`) looks for a tab with the path before `await readSourceFile(path)` (`:124`). Two calls while the read is pending both add a tab (confirmed by the lane in a scratch test). `run()` reopens a pinned entry through the same `load` (`:487-495`).
- **What to do:** after the read, look for the tab again; if one exists now, activate it and drop the read text.
- **Acceptance test:** `src/controller.test.tsx`: `readSourceFile` held on a deferred promise; `openPath(p)` twice; resolve. Exactly one tab has path `p`, and it is active. Fails now: two tabs.
- **Area:** frontend-interpreter.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.

#### F2: A pinned entry that is gone is unpinned instead of blocking every Run
- **Source:** plan "Step 4 recovery lane 6 editor" candidate (pinned file deleted or renamed outside the app); scout-candidates section 2 item 2; decision Q16. Comes after S15, which moves that read under the launch ticket.
- **Current state:** `run()` (`src/controller.ts:484-495`) loads a pinned entry that has no tab; a failed read reports and returns. Only `openFolder` clears `project.entry` (`:157`) and the sidebar has no "clear entry" action, so after the file is renamed every Run fails.
- **What to do:** when that read fails because the file is missing (the `(os error 2)` / `(os error 3)` test of `readDisk`, `controller.ts:206-213`), clear `project.entry` and report an error that says the entry was unpinned. Other read errors keep the pin. The next Run takes the active tab (Q12).
- **Acceptance test:** `src/controller.test.tsx`. A project with a pinned entry and no tab for it; the read rejects with `... (os error 2)`. `run()` shows the error, `project.entry` is null and `start_run` is not called; a second `run()` starts the active tab. A permission error keeps the pin. Fails now: the pin stays and the second Run fails again.
- **Area:** frontend-interpreter.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`, `src/i18n/en.json`, `src/i18n/it.json`.

#### F3: Opening the same folder again reloads the file list
- **Source:** plan "Step 4 recovery lane 6 editor" minor and candidate (stale file list); scout-candidates section 2 item 5.
- **Current state:** `FileTree` (`src/components/FileTree.tsx:38-40`) loads the list only when the `root` string changes. `openFolder` (`src/controller.ts:151-158`) sets a new project with the same root, so a file created outside the app or by Save As never shows, and `collapsed` (`FileTree.tsx:36`) survives a change of project.
- **What to do:** `openFolder` clears `projectFiles` and loads the list again even for the same root; mount `FileTree` with `key={root}` so its folder state resets with the project.
- **Acceptance test:** `src/App.test.tsx`. Open folder `/p` (dialog mocked): `list_project_files` is called once. The mock then lists one more file; open `/p` again: a second call is made and the new file is in the sidebar. A folder collapsed before is expanded after opening another project. Fails now: no second call.
- **Area:** frontend-interpreter.
- **Files:** `src/controller.ts`, `src/components/FileTree.tsx`, `src/App.tsx`, `src/App.test.tsx`.

#### U1: Run uses the chosen interpreter
- **Source:** PRD F14 (choose an interpreter); F42 (step 6 persists it); integration#5; decision Q2.
- **Current state:** `src/controller.ts:537-538` always sends `get_app_interpreter`, with the NOTE "interpreter discovery (F14) arrives with TDD step 5". The store has no interpreter field (`src/store.ts:63-110`).
- **What to do:** add `interpreter: string | null` to the store (null means the app environment; session only, with the same "the settings dialog (F42) writes it" note as `limit`). In `run()`, use `get().interpreter ?? await command("get_app_interpreter", {})`, keeping the `launch !== epoch || !live()` check right after it. Reset the field in `src/test-support.ts`.
- **Acceptance test:** `src/controller.test.tsx`. By default `get_app_interpreter` is called and `startRun` gets `interpreter: "/app/python"`. After `useApp.setState({interpreter: "/home/u/venv/bin/python"})`, `startRun` gets that path and `get_app_interpreter` is not called. The existing cancellation tests around `get_app_interpreter` (`controller.test.tsx:1896-1960`) stay green. Fails now: the store value is ignored.
- **Area:** frontend-interpreter.
- **Files:** `src/store.ts`, `src/controller.ts`, `src/controller.test.tsx`, `src/test-support.ts`.

#### U2: Interpreter selector in the top bar, with a custom path
- **Source:** PRD 8.1 (`[Python 3.13 v]` between the tabs and Run), F14 (custom path); decision Q3.
- **Current state:** the top bar has no selector (`src/components/TopBar.tsx:121-145`). `Modal`'s Tab trap only collects buttons and inputs (`src/components/Modal.tsx:35`), and `App.tsx:61` makes the workspace inert from an explicit list of dialog flags.
- **What to do:**
  - `src/components/InterpreterSelect.tsx`: a native `<select>` with an accessible name, left of Run. Options: "Stepscope (Python 3.13)" (sets `interpreter` to null), the custom path when one is set, and "Custom path...".
  - "Custom path..." opens `src/components/InterpreterDialog.tsx`, a `Modal` with a text input for an absolute path, a Browse button (`open` of `@tauri-apps/plugin-dialog`), OK and Cancel. OK is disabled for an empty or relative path. OK sets `interpreter`; Cancel and Esc change nothing.
  - Add the dialog flag to the store and to `App.tsx:61`; mount the dialog next to `GoToDialog`. i18n keys under `interp.*` in `en.json` and `it.json`.
- **Acceptance test:** `src/components/InterpreterSelect.test.tsx` and `src/App.test.tsx`, through the real store and controller (`backendFor`).
  - The select shows the Stepscope entry selected.
  - Choosing "Custom path..." opens the dialog; typing `/home/u/venv/bin/python` and OK sets `interpreter`, the select shows the path, and Run sends it in `RunConfig.interpreter`.
  - Esc keeps the old choice; a relative path keeps OK disabled; the workspace is inert while the dialog is open.
  - Fails now: there is no selector.
- **Area:** frontend-interpreter.
- **Files:** `src/components/InterpreterSelect.tsx` (new), `src/components/InterpreterDialog.tsx` (new), `src/components/TopBar.tsx`, `src/App.tsx`, `src/store.ts`, `src/i18n/en.json`, `src/i18n/it.json`, tests.

---

**Lane 4 editor, timeline and console input (stage 1; the only stage-1 lane that edits `Editor.tsx` and `InputField.tsx`)**

#### S2: Read-only tab switches keep Undo and never mark an untouched file as edited
- **Source:** Sol verification of step 4, major 2 (editor, regression; `sol4-summary.md` section 3 item 2).
- **Current state:** `Editor.tsx:232-235` gives the wrapper `path={tab.id}` and `value={tab.text}`. In `@monaco-editor/react` 4.7.0 (`dist/index.mjs`) the value effect calls `setValue(value)` whenever the editor is read-only (and `executeEdits` plus `pushUndoStop` otherwise). So a read-only tab switch during a trace clears the Undo stack, and the model emits a change with the line endings normalized, which `onChange` (`Editor.tsx:255-262`) turns into `editTab`. The tab is then dirty, and the next Run saves it (`prepareProject`, `src/controller.ts:471-479`). Sol: Ctrl+Z did nothing after Run, switch back and discard; merely viewing a CRLF/LF-mixed `util.py` during a trace made the next Run send `write_text_file_atomic` for it.
- **What to do:** one Monaco model per tab (the `path` is the tab id), kept across tab switches. The model text is replaced only when the tab text really differs from the model text (an external change, a discard of the trace, a reload from disk), with the change callback suppressed for that replacement. A read-only switch never calls `setValue`. The fix stays inside `Editor.tsx` (`controller.ts` is not edited).
- **Acceptance test:** `src/editor/Editor.monaco.test.tsx` (real Monaco).
  - Edit one character in tab A, Run (the tab becomes read-only), switch to tab B and back, discard the trace: the undo command restores the text before the character.
  - A project tab with mixed CRLF and LF text, opened during a trace, stays clean (`dirty` false), and the next `run()` sends no `write_text_file_atomic` for it.
  - Fails now: Undo does nothing, and the file is marked edited and written.
- **Area:** frontend-editor-nav.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.monaco.test.tsx`.

#### S12: A caught and an uncaught exception on one line look different
- **Source:** Sol verification of step 4, major 12 (editor, E2/Q10; `sol4-summary.md` section 3 item 12; the editor and panels reports found it twice, a major and a minor, as one problem).
- **Current state:** `Editor.tsx:186` always adds the permanent marker of the uncaught origin, so on a line shared by a caught and a later uncaught exception the solid error marker is painted over the dashed caught underline (`:211-225`). In the `exception` fixture the steps with index 7 (caught) and 15 (uncaught) both show the solid underline on line 2.
- **What to do:** when the current step has a caught exception (`hereCaught`) at the file and line of the uncaught origin, leave out the origin marker (Q10: the dashed underline alone); restore it when the step changes. Other lines and files are unchanged.
- **Acceptance test:** `src/editor/Editor.monaco.test.tsx` with the `exception` fixture, real Monaco: at index 7 the dashed decoration is there and the error marker is not; at index 9 (different lines) both appear, each on its own line; at index 15 the solid marker is there and no dashed decoration. Fails now: index 7 shows both.
- **Area:** frontend-editor-nav.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.monaco.test.tsx`.

#### S19: The same line number in two files keeps both markers
- **Source:** Sol verification of step 4, minor 6 (editor; `sol4-summary.md` section 4 item 6).
- **Current state:** `Editor.tsx:188-189` removes duplicates with `problems.findIndex((q) => q.line === p.line) === i` before the file test is applied to the surviving entries, so two markers with the same line in different files count as one. Sol: origin at `util.py:2` and propagation at `main.py:2`; in `main.py` only the arrow showed.
- **What to do:** keep the problems of this file first (`p.file_id === fileId`), then remove duplicates by line.
- **Acceptance test:** `src/editor/Editor.monaco.test.tsx`: a two-file trace with the origin at `util.py:2` and the propagation step at `main.py:2`. At the propagation step `main.py` has its marker on line 2; `util.py` keeps its own. Fails now: no marker in `main.py`.
- **Area:** frontend-editor-nav.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.monaco.test.tsx`.

#### S13: The final uncaught bar stays visible under the cursor
- **Source:** Sol verification of step 4, major 13 (timeline, E1; `sol4-summary.md` section 3 item 13). It is the last-step bar that the step 4 fix lane listed as a candidate.
- **Current state:** `draw.ts:74-80` draws an uncaught bar at `i * bw` with width `max(2, bw)`, so the last bucket spills past the canvas (100 buckets on 100 px: x from 99 to 101). The cursor (`:95-100`, a 2 px rectangle at `curX - 1` plus a handle) is painted after it and covers what is left. On a 7,207-step trace the Last command removed the only full-height red mark.
- **What to do:** clamp the bar inside the canvas (`x + w <= width`) and, when the cursor falls on the bar, keep part of the bar visible beside the cursor (for example widen it on the side away from the edge, or draw the cursor shorter over the strip). The step positions of the other buckets do not change.
- **Acceptance test:** `src/timeline/draw.test.ts` with the recorder mock: 100 buckets on 100 px, the last one uncaught, cursor on the last step. Every red fill rectangle lies inside `[0, 100]`, and at least one red rectangle has a part outside the cursor rectangle and below the handle. Existing bar tests stay green. Fails now: the bar runs from x=99 to 101 and the cursor covers it.
- **Area:** frontend-panels.
- **Files:** `src/timeline/draw.ts`, `src/timeline/draw.test.ts`.

#### S5: The first input prompt takes the focus
- **Source:** Sol verification of step 4, major 5 (console, C2/Q6; `sol4-summary.md` section 3 item 5).
- **Current state:** Q6 says to focus the field unless focus is in the editor or another text field, but nothing focuses it when it appears (`src/panels/InputField.tsx:15-21` only restores focus after a send). After a click on Run the focus stays on the Run button: typing goes nowhere and Enter starts the program again (Chromium and WebKit; Playwright saw a second `start_run` and no `send_input`). The existing test `Console.test.tsx:586` pins "does not take the focus" for a request with focus on the body.
- **What to do:** in `InputField.tsx` only (not at `controller.ts:421-424`), focus the field when it mounts, unless `document.activeElement` is inside Monaco or is another text field (`input`, `textarea`, `select`, content-editable). Replace the focus assertion of `Console.test.tsx:586` with the rule. The Console tab is already selected by the controller.
- **Acceptance test:** `src/App.test.tsx` (real store and `backendFor`): click Run, emit `input_request`, type `Ada` and press Enter with no other click: one `start_run` and one `send_input` with `Ada`. With focus already in the editor (or the go-to text field) the field is not focused and that element keeps the focus. Fails now: the second Enter sends another `start_run`.
- **Area:** frontend-console-input.
- **Files:** `src/panels/InputField.tsx`, `src/App.test.tsx`, `src/panels/Console.test.tsx`.

#### S16: A late reply does not take the focus back
- **Source:** Sol verification of step 4, minor 3 (console; `sol4-summary.md` section 4 item 3).
- **Current state:** `send` (`InputField.tsx:23-30`) records at send time whether the field had the focus (`refocus`), and the effect at `:15-21` focuses it again when the send ends, even if the user clicked into Monaco meanwhile. Sol: with the first reply held and a second prompt queued, a click in Monaco and the release of the reply moved the focus back to the field.
- **What to do:** refocus only if the focus was lost because the field was disabled: when the send ends, `document.activeElement` is the body (or null). If it is another element, leave it there.
- **Acceptance test:** `src/panels/Console.test.tsx`, reply held, a second prompt queued: (a) after a focus move to another element, releasing the reply leaves the focus there; (b) with no move, the field has the focus when the next prompt shows (the existing "keeps the focus" test stays green). Fails now: in (a) the focus moves back to the field.
- **Area:** frontend-console-input.
- **Files:** `src/panels/InputField.tsx`, `src/panels/Console.test.tsx`.

#### S6: The input field and EOF stay reachable at 1000x640
- **Source:** Sol verification of step 4, major 6 (console layout; `sol4-summary.md` section 3 item 6).
- **Current state:** the bottom panel is `<Panel defaultSize="26%" minSize="8%" maxSize="60%">` (`src/App.tsx:128`). At 1000x640 8% is less than the tab strip plus the input row, so the divider can hide both controls: the badge says "Waiting for input" while a hit test at the field and EOF positions lands on the timeline canvas and the step counter.
- **What to do:** a minimum height in pixels (react-resizable-panels 4.27 reads a number as pixels) that fits the tab strip and the input row, measured in the browser. Keep the percent `maxSize`. `App.tsx` is edited only at this line (U2 edits the dialog flag and mount elsewhere in the file).
- **Acceptance test:** a new section of `scripts/browser-check.mjs` at 1000x640: emit an input request, drag the divider to its minimum, hit-test the centers of the field and of EOF (`elementFromPoint` returns the input and the button), click the field and answer; at the next prompt use EOF. Fails now: the hit test lands on the timeline.
- **Area:** frontend-console-input.
- **Files:** `src/App.tsx`, `scripts/browser-check.mjs`.

#### S7: The whole input prompt is readable before answering
- **Source:** Sol verification of step 4, major 7 (console, C2; `sol4-summary.md` section 3 item 7). Replaces the "multi-line prompt label" that the step 6 list held.
- **Current state:** the pending prompt is a one-line label, `max-w-[40%] truncate` (`InputField.tsx:43-47`), and the console shows output only up to the step before the current one, so the rest of a menu is nowhere (`visibleUpto`, `Console.tsx:18-20`). Sol: a four-option menu showed 390 px of 798 px and an ellipsis in option 1 (Chromium); a three-option menu in WebKit showed the first line only.
- **What to do:** show the prompt above the input row with its line breaks, wrapped, in an area of bounded height that scrolls (the label of the field keeps the accessible name). The field and EOF stay visible and `visibleUpto` is not changed. If the S6 minimum needs more room for a prompt area of two lines, raise that minimum here.
- **Acceptance test:** `src/panels/Console.test.tsx`: a four-line menu prompt shows all four lines in the document (not truncated), and the field is still named by the prompt. A section of `scripts/browser-check.mjs` at 1000x640 with the divider at its minimum: scroll the prompt area to the last option, then type `3` and Enter: `send_input` gets `3`. Fails now: the label is truncated.
- **Area:** frontend-console-input.
- **Files:** `src/panels/InputField.tsx`, `src/App.tsx` (the S6 minimum, if raised), `src/panels/Console.test.tsx`, `scripts/browser-check.mjs`.

---

**Lane 5 call tree and Problems (stage 1; the only stage-1 lane that edits `CallTree.tsx` and `Problems.tsx`)**

#### S9: The traceback of the selected problem shows without scrolling the list
- **Source:** Sol verification of step 4, major 9 (Problems, N6; `sol4-summary.md` section 3 item 9). It is the N6 placement that the step 4 fix lane listed as a candidate.
- **Current state:** `Problems.tsx:103-149` renders the traceback block (`:130-149`) inside the scrolling list, after every loaded row, and `onScroll` (`:92-99`) loads the next page when the list is scrolled near its end. With 1,200 caught groups and a final `IndexError` (7,207 steps) the traceback was over 4,300 px below the panel, and five trips toward it loaded more rows first.
- **What to do:** split the panel into the list (the scroller that pages) and a separate detail area below it with a bounded height of its own (it scrolls inside), holding the traceback and the Copy button. Selecting a row shows the detail without any scrolling and without a new `get_problems`.
- **Acceptance test:**
  - `src/panels/Problems.test.tsx` with 1,200 caught groups (pages of 200) and one uncaught group: select the pinned uncaught row; the `data-traceback` element and the Copy button are not inside the list scroller, and no `get_problems` call is made beyond the first page.
  - A section of `scripts/browser-check.mjs` at 1280x800 with the same data: the traceback and Copy boxes lie inside the visible panel without any scroll.
  - Fails now: the traceback is inside the list, after the rows.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx`, `src/panels/Problems.test.tsx`, `scripts/browser-check.mjs`.

#### S20: Problems mounts only the visible rows, and a slow refresh does not leave it empty
- **Source:** Sol verification of step 4, minor 7 (Problems, N5; `sol4-summary.md` section 4 item 7). Also absorbs the step 4 recovery lane 5 minor "Problems tab stays empty while slow refreshes overtake each other" (`docs/plan-next-steps.md`, "Step 4 recovery lane 5 panels"), which was a step 8 item.
- **Current state:**
  - `Problems.tsx:105-128` mounts a button for every loaded group, so paging bounds the answer but not the DOM: 5,001 groups left 35,008 elements mounted, and later pages took 107-140 ms from scroll to paint in the production build.
  - `load` (`:40-50`) drops every reply that is not the `newest` request, and the throttled effect (`:52-64`) starts a new load every 500 ms while `progress` arrives. If `get_problems` takes longer than that, no reply is applied before `done` (reproduced in the recovery lane: 700 ms delay, `progress` every 100 ms for 4 s, 0 rows).
- **What to do:**
  - Virtualize the list like the call tree does (`@tanstack/react-virtual`), keeping the group key (`g.origin`), the selection and the paging trigger. The pinned uncaught row stays first.
  - Apply a reply when its request is newer than the last reply applied (drop only older replies and replies of another run), instead of only when it is the newest request.
- **Acceptance test:**
  - `src/panels/Problems.test.tsx` with 5,001 groups: scroll to the last group; it is reached, the mounted rows stay below a bound (the visible rows plus overscan, not 5,001), and the selection made earlier is kept.
  - Same file, fake timers: `get_problems` answers after 700 ms and `progress` arrives every 100 ms for 4 s: rows show before `done`; an older reply that arrives after a newer one is dropped.
  - A section of `scripts/browser-check.mjs` on the production build: page through 5,001 groups and count the mounted rows.
  - Fails now: all rows are mounted, and the live list stays empty until `done`.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx`, `src/panels/Problems.test.tsx`, `scripts/browser-check.mjs`.

#### S10: Keyboard focus in the call tree survives a page load
- **Source:** Sol verification of step 4, major 10 (call tree, N2; `sol4-summary.md` section 3 item 10).
- **Current state:** the placeholder of a child whose page is not loaded has the key `g<parent>:<i>` (`src/panels/CallTree.tsx:35`); the real row that replaces it has `c<id>` (`:39`). `activeKey` is one of them, and `active` (`:61`) falls back to index 0 (the module) when the key is no longer in `entries`. Sol: with 650 `identity()` calls, End and then the arrival of the last page left the tree scrolled to the last row but `aria-activedescendant` on the module, and Enter jumped to index 0 instead of 3249.
- **What to do:** key the focus by parent and position among siblings (`<parent>:<i>`) for both the placeholder and the real row, so the key does not change when the page arrives. Reveal (`:125-131`, which sets the key `c<id>`) finds the entry by call id and then takes its position key. Keep the element ids (`calltree-<key>`) in step with it.
- **Acceptance test:** `src/panels/CallTree.test.tsx`: a parent with 650 children, the last page held. Press End: the active row is the placeholder of the last child. Release the page: `aria-activedescendant` is the real last row, and Enter calls `goTo` with that call's `start_step`. Fails now: the active row is the module and Enter seeks 0.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/panels/CallTree.test.tsx`.

#### S22: The module call opens when its first child arrives
- **Source:** Sol verification of step 4, minor 9 (call tree; `sol4-summary.md` section 4 item 9).
- **Current state:** `CallTree.tsx:73-77` sets `opened.current = runId` before it tests `root.child_count > 0`, so a first page that arrives with no children uses up the one automatic opening of the module. Sol: with the tab opened before the program called `square(5)`, the child stayed hidden even at the final refresh until the module was opened by hand.
- **What to do:** record the automatic opening only when it is issued, that is when the root has a child. A later collapse by the user stays collapsed after a refresh.
- **Acceptance test:** `src/panels/CallTree.test.tsx`: a live root with 0 children, then a refresh with 1: the module opens and the child shows. The user collapses the module and a later refresh keeps it collapsed. Fails now: the child stays hidden.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/panels/CallTree.test.tsx`.

#### S21: Calls that were stopped do not read running
- **Source:** Sol verification of step 4, minor 8 (call tree; `sol4-summary.md` section 4 item 8); decision Q18.
- **Current state:** `CallTree.tsx:241-242` shows "running" for every call with `end_step === null`, also after the run is over. After Stop at an `input()` the module and the function still read "running" next to the Stopped badge.
- **What to do:** when the run is done (Stop, step limit, error), a call without an end step shows "interrupted" (it: "interrotta"), without any result or exception (Q18). A call that has ended keeps its result. The text is a new key `callTree.interrupted` in `en.json` and `it.json`.
- **Acceptance test:** `src/panels/CallTree.test.tsx`: a run with one finished call and one active call; while the run is live both behave as before (the active one reads running); after Stop (`done` with status stopped) the finished one still shows its result and the active one reads "interrupted". Fails now: the active call reads "running".
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/i18n/en.json`, `src/i18n/it.json`, `src/panels/CallTree.test.tsx`.

#### S23: Hovering a call shows its first step
- **Source:** Sol verification of step 4, minor 10 (call tree, Q8; `sol4-summary.md` section 4 item 10).
- **Current state:** the call row (`CallTree.tsx:213-247`) has no title. Hovering the `fact` row showed the line and the result but no step; the click went to index 4 correctly.
- **What to do:** set the row's `title` to a translated "Step N" with `N = start_step + 1`, as the timeline numbers steps from 1 (key `callTree.step` in `en.json` and `it.json`).
- **Acceptance test:** `src/panels/CallTree.test.tsx`: the `fact` row (start step 4) has the title "Step 5", and a click still calls `goTo(4)`. Fails now: the row has no title.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/i18n/en.json`, `src/i18n/it.json`, `src/panels/CallTree.test.tsx`.

#### S11: Reveal shows the name of a deep call
- **Source:** Sol verification of step 4, major 11 (call tree, N4; `sol4-summary.md` section 3 item 11); decision Q19.
- **Current state:** a row is indented `8 + depth * INDENT` px (`CallTree.tsx:194`, `INDENT = 14`). Reveal scrolls the row into view vertically (`:79-87`) but not horizontally: at depth 402 (`count(400)`, 1,280x800) the name started at x=5,644 and only the selection stripe was visible.
- **What to do:** cap the indentation at about 40% of the width of the tree (measure it with a `ResizeObserver`), and for a row deeper than the cap show its real depth as a small number before the function name (Q19). `aria-level` keeps the real depth.
- **Acceptance test:**
  - `src/panels/CallTree.test.tsx` with a mocked width: a row at depth 402 has its padding at the cap, shows the depth number, and a row at depth 3 is indented as before.
  - A section of `scripts/browser-check.mjs` with a `count(400)` call chain at 1280x800: Reveal from a closed tree; the box of the selected function name intersects the visible box of the tree.
  - Fails now: the padding runs off-screen.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/panels/CallTree.test.tsx`, `scripts/browser-check.mjs`.

---

**Lane 6 tracer and run-end fixes (stage 2; the only stage-2 lane that edits `tracer.py`)**

#### F4: A project opened at a filesystem root is traced, and the library folders are not
- **Source:** plan "Step 4 lane 4 editor and navigation" minor (M1, project at a filesystem root); scout-candidates section 2 item 4; Sol verification of step 4, minor 4 (Tracer, M1; `sol4-summary.md` section 4 item 4). A USB stick opened as `E:\` is the ordinary case.
- **Current state:** `tracer/stepscope_tracer/tracer.py:251` sets `self.root = real(opts.root)`; `_check_user_file` (`:360-371`) tests `path.startswith(self.root + os.sep)`, which is `"//"` for `/` (and a doubled separator for a drive root on Windows), and `:370` cuts `len(self.root) + 1` characters. `--root /` gives a trace with 0 steps and no message (Sol: 0 steps with `/`, 7 with the containing folder; reproduced again on 3.9, 3.13 and 3.14). Fixing the prefix alone makes `--root /` trace the standard library: with only the separator fixed, steps were recorded in the interpreter's `json/__init__.py` and `json/encoder.py`. Nothing in `_check_user_file` excludes library folders (`DEFAULT_EXCLUDES`, `:75`, covers `site-packages` but not the standard library folder or a conda `envs/` folder). The same happens today when `$HOME` is opened as a project and the chosen Python lives under it (conda, uv, pyenv), and step 5 makes that common.
- **What to do:**
  - Compute once in `__init__` a root prefix that ends with exactly one separator, and use it in `:366` and `:370`.
  - Treat a file under the running interpreter's `sysconfig` folders `stdlib`, `platstdlib`, `purelib` and `platlib` (each also as its real path; `viewers.LIB_DIRS` already lists three of them) as not a user file, in project mode, whatever the root.
- **Acceptance test:** `tracer/tests/test_project.py`: a two-file project in a temp folder run with `--root /` (the entry imports the second file and calls `json.dumps`): steps are recorded in both project files and in no file under the interpreter's library folders. A unit case with a root that already ends with a separator. Fails now: 0 steps; with only the separator fixed, steps in standard library files. The Windows drive-root form is reasoned from the code and not run here.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_project.py`.

#### S8: Successful `yield from` and `await` are not problems
- **Source:** Sol verification of step 4, major 8 (tracer/Problems, R2; `sol4-summary.md` section 3 item 8).
- **Current state:** `_on_exception` (`tracer/stepscope_tracer/tracer.py:547-578`) records every exception event, including the StopIteration that CPython raises as the synthetic completion of a delegation: the normal end of a `yield from` and of an `await`. On 3.9 to 3.14 (Sol; reproduced on 3.9 and 3.14 when this plan was reviewed) one `yield from` and two `await`s gave three caught rows with an empty traceback; the generator row also came out of `get_problems`.
- **What to do:** skip only that synthetic completion: a `StopIteration` with no user traceback, raised in a frame whose current instruction is the delegation opcode of that Python version (found with `dis`; it differs across 3.9-3.14). A `StopIteration` raised by the program, for example by `next()` on an exhausted generator and caught, stays recorded.
- **Acceptance test:** `tracer/tests/test_exceptions.py` on 3.9-3.14 (the `await` case runs through `asyncio.run`): a generator that returns 2, delegated to with `yield from`, and a coroutine awaited twice (one `asyncio.sleep(0)`) produce no exception rows and no exception flag on any step; `next()` on an exhausted generator caught by the program still gives one caught row. Fails now: three rows.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_exceptions.py`.

#### S18: What is left after `except*` jumps back to the original raise
- **Source:** Sol verification of step 4, minor 5 (tracer/Problems, R2; `sol4-summary.md` section 4 item 5).
- **Current state:** the tracer follows an exception by identity (`entry.exc is exc`, `tracer.py:552`; `exc is propagating`, `_resolve_chain` `:627-642`; `finish_uncaught`, `:811-827`). After `except* ValueError` the group that continues is a new `ExceptionGroup` holding the remaining children, so it is not the pending one. Sol (3.11-3.14, reproduced): `raise ExceptionGroup("two", [ValueError("a"), TypeError("b")])` with only `ValueError` handled gave a caught group at step 3 and a separate uncaught group with its own origin at step 7, so the Problems jump went to step 7 although the final traceback pointed to the raise.
- **What to do:** link the leftover group to the pending group when its children are the same objects as the unhandled children of the pending group and its traceback continues that propagation; the uncaught group then keeps the origin of the original raise, and its traceback shows only the unhandled children. A group newly raised inside a handler keeps its own origin.
- **Acceptance test:** `tracer/tests/test_exceptions.py`, only on 3.11 and later (the source is kept in a string so that 3.9 and 3.10 still parse the file): the uncaught group's origin is the step of the original raise (step 3 in Sol's program) and its traceback names only `TypeError`; a group raised anew inside the `except*` handler has its own origin row. Fails now: the origin is the step 7 row.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_exceptions.py`.

#### S3: Project modules run from their current source, not from a stale .pyc
- **Source:** Sol verification of step 4, major 3 (tracer, M1; `sol4-summary.md` section 3 item 3).
- **Current state:** `tracer/run.py:43-45` puts the entry's folder on `sys.path`, and the imports of project modules (the entry is run at `:98-103`) go the normal way, which accepts a `.pyc` whose recorded size and mtime second match. The tracer stores the source later, as it reads the file at the first step in it (`tracer.py:373-385`). Sol (3.9-3.14): a same-length edit within the same mtime second still printed `10` and traced line 2, while the stored source had `return 20` on line 3. Stepscope never writes that `.pyc`, since Rust sets `PYTHONDONTWRITEBYTECODE=1` for every run (`src-tauri/src/runner.rs:770`); the stale file comes from a run outside Stepscope (terminal, IDLE) or from a filesystem with coarse timestamps (FAT: 2 s).
- **What to do:** in project mode, load the modules whose source file is under the project root with a loader that reads the bytes now, compiles them (no `.pyc` read) and registers those same bytes as the stored source of the file (used by `_file_id` instead of reading the file again). Imports of files outside the root (standard library, site-packages) stay unchanged.
- **Acceptance test:** `tracer/tests/test_project.py` on 3.9-3.14. Write `util.py` as `def f():\n    return 10\n\n`, import it once with a plain `python` (no `PYTHONDONTWRITEBYTECODE`) so that `__pycache__` holds its `.pyc`; rewrite it as `def f():\n\n    return 20\n` (the same length) and restore its mtime with `os.utime`. Run the tracer with `PYTHONDONTWRITEBYTECODE=1`, as the app does: the program prints `20`, the step is on line 3, and the stored source of `util.py` is the new text. Fails now: it prints `10` and the step is on line 2.
- **Area:** tracer.
- **Files:** `tracer/run.py`, `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_project.py`.

#### S14: Uncaught timeline bars appear only after done(exception)
- **Source:** Sol verification of step 4, minor 1 (runner/timeline, R1/Q11; `sol4-summary.md` section 4 item 1). Also absorbs the step 4 fix lane note "`get_timeline` panics when a request carries an older `n`" (`docs/plan-next-steps.md`, "Step 4 fix lane"), which was a step 8 item and is rewritten by this point.
- **Current state:**
  - `get_timeline` (`src-tauri/src/trace.rs:343-358`) marks the exception rows uncaught as soon as the last stored event has the FINAL flag. The tracer writes that event, then runs threading's shutdown and the `atexit` handlers (`tracer.py:880-893`) before `done`, so the timeline already shows solid uncaught bars while the run still says Running. Sol: a real `get_timeline` returned `uncaught: true` while an `atexit` callback waited.
  - `Run::timeline` and `query` (`src-tauri/src/runner.rs:158-196`) pass only the readable count; `end` (`:223-251`) sets `readable` at `done` and publishes no status. The frontend (`Timeline.tsx:94-109`, `draw.ts:62-80`) draws whatever the buckets say.
  - Older `n` (`trace.rs:360-362`): cached uncaught steps at or above `n` give a bucket index at or above the bucket count and a panic that poisons the cache mutex. Ordinary use does not hit it (one request in flight).
- **What to do:**
  - Rust: store the terminal status next to `readable` (set in `end`, under the same lock) and pass it to `get_timeline`; uncaught buckets are reported only when it is `exception`. Skip uncaught steps at or above `n`. No IPC type changes.
  - Frontend: draw the uncaught style only when `run.done?.status === "exception"` (before that the bucket gets the caught tick), and redraw at `done` even if the buckets and the step count did not change. `draw.ts` is edited here after S13 (a flag in `DrawArgs`).
- **Acceptance test:**
  - `src-tauri/tests/runner.rs`: a program that raises and has an `atexit` handler that calls `input()`: while the handler waits, no bucket is `uncaught`; after the reply and `done(exception)`, the uncaught bucket is there; after Stop in the handler, none.
  - `src-tauri/tests/trace.rs`: one `TimelineCache` reused with a smaller `n` does not panic and ignores steps at or above `n`.
  - `src/timeline/Timeline.test.tsx`: before `done` the final exception bucket draws only a tick; after `done(exception)` the full bar, with the same step count.
  - Fails now: `uncaught: true` before `done`.
- **Area:** cross.
- **Files:** `src-tauri/src/runner.rs`, `src-tauri/src/trace.rs`, `src-tauri/tests/runner.rs`, `src-tauri/tests/trace.rs`, `src/timeline/Timeline.tsx`, `src/timeline/draw.ts`, `src/timeline/Timeline.test.tsx`, `src/timeline/draw.test.ts`.

---

**Lane 7 interpreter detection and E2E (stage 2; edits neither `src/controller.ts` nor `src/store.ts`)**

#### U3: The selector lists the detected interpreters
- **Source:** PRD F14 (PATH, project venv, conda); TDD 5.1; decisions Q3, Q4.
- **Current state:** after U2 the selector lists the app environment and a custom path only. `list_interpreters` exists after I6.
- **What to do:**
  - On the first focus of the selector, and on a "Refresh" option, call `list_interpreters({root})` with `root` = the project root, else the folder of the active tab's file, else null.
  - Show each entry as `<source>: <path> (Python x.y.z)`; the Stepscope entry takes its version from the result. Choosing one sets `interpreter` (the Stepscope entry sets null).
  - Keep the result for the session in a new module `src/interpreters.ts`, not in `src/store.ts` or `src/controller.ts` (lane 8 edits the store in the same stage). A failed call is reported and the Stepscope and custom entries stay; a chosen path that is not in the list stays as the custom entry.
- **Acceptance test:** `src/components/InterpreterSelect.test.tsx` with the mocked backend. The first focus sends one `list_interpreters` with the project root; the options show the `.venv` and conda entries with their versions; choosing the `.venv` makes Run send its path; a second focus sends nothing; "Refresh" sends one more. Fails now: the command is never called.
- **Area:** frontend-interpreter.
- **Files:** `src/components/InterpreterSelect.tsx`, `src/interpreters.ts` (new), `src/i18n/en.json`, `src/i18n/it.json`, tests.

#### X1: E2E acceptance criterion 3: numpy and pandas from a user venv chosen in the UI
- **Source:** PRD criterion 3; integration#5 ("Verify an actual user-venv script through the desktop UI"); TDD 8.
- **What to do:** `e2e/numpy-venv.spec.mjs`, on the step 4 harness (see the common E2E note).
  1. `before` (own timeout, 300 s): `uv venv --python 3.13 <scratch>/venv` and `uv pip install --python <scratch>/venv/bin/python numpy pandas`. A missing `uv` fails with a clear message.
  2. Write `ac3.py` under the `$HOME` scratch folder, outside the venv folder: `a = np.arange(6).reshape(2, 3)` and `df = pd.DataFrame({"x": [1, 2], "y": [0.5, 1.5]})`. Open it through the Recent menu.
  3. In the selector choose "Custom path...", type the venv python path as created (not resolved), OK.
  4. Run, wait for Finished, go to the last step.
  5. Assert the ndarray card (chips `(2, 3)` and `int64`, `td.num` cells 0 to 5) and the DataFrame card (`thead th` with `x`/`int64` and `y`/`float64`).
  6. Negative control: choose the Stepscope entry, Run: the run ends with `ModuleNotFoundError: No module named 'numpy'`.
- **Acceptance test:** `npm run e2e` passes. Show that the spec fails with a wrong expectation (for example `(3, 2)` in a scratch copy), so it reads the app.
- **Area:** e2e.
- **Files:** `e2e/numpy-venv.spec.mjs` (new), `docs/TDD.md` section 8 (implementation detail: `uv` is needed for this spec).

---

**Lane 8 package UI and E2E (stage 2; the only stage-2 lane that edits `src/store.ts`)**

#### U4: Packages tab with the installed packages of the app env
- **Source:** PRD F15 ("lista dei pacchetti installati"); TDD 5.1 `pip_list`; decision Q7.
- **Current state:** `BOTTOM_TABS` (`src/store.ts:61`) and `BottomTabs` (`src/components/BottomTabs.tsx:11-66`) have three tabs. No package UI exists.
- **What to do:**
  - Add a fourth tab "Packages": `BOTTOM_TABS`, the `LABEL` map and a panel in `BottomTabs`.
  - `src/panels/Packages.tsx`: a heading that names the Stepscope environment, a name/version table from `pip_list` loaded the first time the tab is shown, a Refresh button, and the error text on failure.
  - When `interpreter` is not null, a note: runs use that interpreter, and packages installed here go to the Stepscope environment.
- **Acceptance test:** `src/panels/Packages.test.tsx` and `src/App.test.tsx`. Four tabs, and the arrow keys move over all four; opening Packages sends one `pip_list` and shows its rows; a rejection shows the error; with `interpreter` set the note shows. Fails now: there is no Packages tab.
- **Area:** frontend-packages.
- **Files:** `src/store.ts`, `src/components/BottomTabs.tsx`, `src/panels/Packages.tsx` (new), `src/i18n/en.json`, `src/i18n/it.json`, `src/test-support.ts`, tests.

#### U5: Install a package from the Packages tab, with output and Cancel
- **Source:** PRD F15 ("campo installa pacchetto"); TDD 5.1 (streaming on the Channel); decisions Q8, Q9.
- **Current state:** after U4 the tab only lists packages.
- **What to do:**
  - A text field and an Install button. A `pipInstall(spec, onEvent)` helper in `src/trace/client.ts`, like `startRun`.
  - Streamed lines in a monospaced log (the last 2,000 lines). A Cancel button sends `pip_cancel`.
  - `ok` shows "Installed" and reloads the list; `failed` shows `message`; `cancelled` shows "Cancelled"; a rejection shows its text.
  - Install is disabled for an empty field, while an install runs, and while a run is live or starting.
- **Acceptance test:** `src/panels/Packages.test.tsx`. Type `numpy` and Install: `pip_install` gets `{spec: "numpy"}`, the lines appear, `ok` sends `pip_list` again. Cancel sends `pip_cancel`. With a live run Install is disabled. A rejected install shows its text. Fails now: there is no field.
- **Area:** frontend-packages.
- **Files:** `src/panels/Packages.tsx`, `src/trace/client.ts`, `src/i18n/en.json`, `src/i18n/it.json`, tests.

#### X2: E2E: install a package offline and import it in a run
- **Source:** PRD F15; TDD 8.
- **What to do:** `e2e/packages.spec.mjs`. `e2e/wdio.conf.mjs` passes `PIP_NO_INDEX=1` and `PIP_FIND_LINKS=<scratch>/wheels` in the `tauri-driver` environment (the app inherits it). The spec's `before` writes a hand-built `stepscope_probe-1.0-py3-none-any.whl` there. Open the Packages tab, type `stepscope-probe`, Install, wait for "Installed"; the list shows `stepscope-probe 1.0`. Then run a file `import stepscope_probe; print(stepscope_probe.VALUE)` with the Stepscope entry: the console shows the value.
- **Acceptance test:** `npm run e2e` passes. Show that the spec fails with a wrong expectation. No network is used.
- **Area:** e2e.
- **Files:** `e2e/packages.spec.mjs` (new), `e2e/wdio.conf.mjs`, `docs/TDD.md` section 8 (implementation detail).

---

**Lane 9 frontend viz cards (stage 2)**

#### W1: The ndarray card of 3 or more dimensions names the right axes
- **Source:** scout-viewers section 1 (found by reading); PRD F27.
- **Current state:** for ndim >= 3 the preview is the last two axes, but `Grid` (`src/viz/objects.tsx:117`) and the estimate (`src/viz/size.ts:192`) compare it with `shape[0]` and `shape[1]`, and the section note (`objects.tsx:153`) prints `shape.slice(0, 2)`. For `(2, 3, 4)` the note reads "Leading 2x3 section only" under a 3x4 grid; for `(100, 60, 30)` the cut note reads "Showing 50 x 20 of 100 x 60"; for `(0, 2, 3)` (after V1) it reads "Showing 1 x 0 of 0 x 2".
- **What to do:** for ndim >= 2 use the last two axes in the cut note and the estimate; the section note names the section (`[0, :, :]`) instead of a shape; an array with no cells shows no cut note.
- **Acceptance test:** `src/viz/Viz.test.tsx` with hand-built records: `(2, 3, 4)` shows `[0, :, :]` and no cut note; `(100, 60, 30)` with a 50x20 preview shows "Showing 50 x 20 of 60 x 30"; `(0, 2, 3)` with preview `[]` shows no "Showing" text. `src/viz/size.test.ts`: the estimate counts the cut note for `(100, 60, 30)` and not for `(2, 3, 4)`. Fails now.
- **Area:** frontend-viz.
- **Files:** `src/viz/objects.tsx`, `src/viz/size.ts`, `src/i18n/en.json`, `src/i18n/it.json`, `src/viz/Viz.test.tsx`, `src/viz/size.test.ts`.

#### W2: Section navigation in the ndarray card
- **Source:** tracer#7, integration#5 ("support selecting ndarray slices"); PRD F27, N2, N9, F34; decision Q12.
- **Current state:** the ndarray card (`src/viz/objects.tsx:142-157`) has no control; V2's `sections` are not read.
- **What to do:**
  - For ndim > 2, a control row in the card: Previous and Next buttons (with accessible names) and the label `[i, j, :, :]` plus `k of M`, over the stored sections (`preview`, then `sections`). When fewer sections are stored than the array has, a note: `M of N sections recorded`.
  - The chosen index lives in `Viz` in a map keyed by oid, cleared on a new run like the inspector (`src/viz/Viz.tsx:134-138`), so it survives steps and card remounts; it is clamped when a later step stores fewer sections.
  - The estimate (`size.ts`) uses the widest stored section plus the control row, so changing the section never changes the card's slot (F34).
- **Acceptance test:**
  - `src/viz/Viz.test.tsx` with the regenerated `libs` fixture: the cube shows `[0, :, :]`; Next shows 12 to 23 and `[1, :, :]`; a step forward and back keeps `[1, :, :]`; a new run shows `[0, :, :]`; the card's position is the same after Next.
  - `scripts/browser-check.mjs`, a new section: clicking Next moves no card; with four 50x20 arrays in view, one changing per step, the cached-step p95 stays within the N2 budget of 16 ms.
  - Fails now: there is no control.
- **Area:** frontend-viz.
- **Files:** `src/viz/objects.tsx`, `src/viz/Viz.tsx`, `src/viz/size.ts`, `src/i18n/en.json`, `src/i18n/it.json`, `src/viz/Viz.test.tsx`, `src/viz/size.test.ts`, `scripts/browser-check.mjs`.

---

### Not in step 5

**Belongs to later steps**
- Settings window and persistence of the interpreter choice (F42, which includes the F14 settings), session restore (F45), a "Preparing environment" status text while Run waits for the venv, a "Clear entry" action and a sidebar refresh after Save As: step 6.
- Translated error text from interpreters and pip (integration#11, stable error codes): step 6.
- Native checks that cannot run on this server: conda activation on Windows (`Library\bin` DLLs), `py -0p`, the WindowsApps alias, the macOS `/usr/bin/python3` installer prompt, the real AppImage mounted twice (TDD 9.3), E2E on Windows: step 7 matrix and step 8 native runners.
- Route B for sections (a table read on demand) and a cell budget per snapshot, only if trace size needs them; N2 at 16 ms on reference hardware (the release check on Windows and macOS): step 8.
- torch and other library objects with real libraries (torch was not run here; the claim that a tensor shows its type only comes from reading the code): step 8 verification.
- Step 4 minors and candidates, as assigned in scout-candidates section 3 (the C2 multi-line prompt, the N6 traceback placement and the E1 last-step bar of the step 4 fix lane are now S7, S9 and S13). Step 6: limit validation, locale of counts, the Italian plural badge, the E4 notice. Step 7: rustfmt drift, the cfg-gated `Running` dead code, bundle targets, e2e scratch left on SIGINT. Step 8: timing-based tests and weak assertions, `get_calls` and `get_problems` paging, the `Run::end` read guard, stale `pressed`, right or middle click jumps, a trace tab next to a file tab of the same file, no tab for a file not yet in `run.files`.
- Saving over another user's writable file in a sticky folder (EPERM at the rename, P2 candidate): step 8; not an ordinary student case, and the save fails with an error, it loses nothing.
- Doc pass: known-issues "No UI code reads `exceptions.traceback`" (false since the Problems panel), the "F8/Shift+F8 exact targets" and "raw_output decoding across 8 KB" test gaps, the "tests skip as root" wording: done by H18 (steps 6 and 7).

**Accepted, no work (Q15, Q17)**
- Index and column names, MultiIndex labels, `Period`, ndarray subclasses, `pd.Index` and `pd.Timestamp` cards, numpy scalars as separate cards, `"nan"` versus NaN, DataFrame head only: known-issues entries written by V4.
- The working directory of a project run is the project root.

**Not in the PRD**
- Uninstall, upgrade or reset of the Stepscope environment; installing into a user's own environment; the tail of a DataFrame.

### Source items (from the reviews, merged into the list above)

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

**Sol verification of step 4 (evidence: /root/.cache/stepscope-work/sol4/sol4-summary.md)**
- Major 1, pause lost at the limit: `tracer.py:767-779`, `controller.ts:414-427`, `runIo.ts:43-51` (S1).
- Major 2, Undo lost and untouched files rewritten: `Editor.tsx:232-262`, `controller.ts:471-479` (S2).
- Major 3, stale .pyc runs: `run.py:43-45,101-103`, `tracer.py:373-385` (S3).
- Major 4, trace shown on a newer revision: `store.ts:141-148`, `Editor.tsx:83-119,185-208`, `controller.ts:663-670` (S4).
- Major 5, first prompt not focused: `controller.ts:421-424`, `InputField.tsx:15-21,64-67` (S5).
- Major 6, input row hidden at 1000x640: `App.tsx:127-130`, `InputField.tsx:42-59` (S6).
- Major 7, multi-line menu truncated: `InputField.tsx:43-47`, `Console.tsx:18-20` (S7).
- Major 8, `yield from` and `await` as problems: `tracer.py:547-578` (S8).
- Major 9, traceback below the list: `Problems.tsx:92-105,130-149` (S9).
- Major 10, keyboard target lost on page load: `CallTree.tsx:31-39,61,148-164` (S10).
- Major 11, deep reveal offscreen: `CallTree.tsx:79-85,190-201` (S11).
- Major 12, caught and uncaught on one line: `Editor.tsx:173-189,211-225` (S12).
- Major 13, final bar under the cursor: `draw.ts:74-80,95-100` (S13).
- Minor 1, uncaught before done: `trace.rs:343-363`, `runner.rs:185-195`, `Timeline.tsx:94-109`, `draw.ts:62-80` (S14).
- Minor 2, Esc during pinned reopen: `controller.ts:484-505` (S15).
- Minor 3, late reply steals focus: `InputField.tsx:15-29` (S16).
- Minor 4, filesystem-root project: `tracer.py:360-371` (F4; S17 is not used).
- Minor 5, `except*` remainder origin: `tracer.py:627-640,811-827` (S18).
- Minor 6, same line in two files: `Editor.tsx:186-189` (S19).
- Minor 7, Problems DOM unbounded: `Problems.tsx:78-83,103-129` (S20).
- Minor 8, "running" after Stop: `CallTree.tsx:241-244` (S21).
- Minor 9, module not opened on first child: `CallTree.tsx:71-77` (S22).
- Minor 10, no step on hover: `CallTree.tsx:213-247` (S23).
- Minor 11, E2E with a non-standard CARGO_TARGET_DIR: `e2e/run.mjs:69-79`, `wdio.conf.mjs:31`, `lib.rs:321-326` (S24).

## Steps 6 and 7 (one run, with Step 8 items pulled forward)

### Decisions (approved)

The user approved Q1-Q23 as recommended, including Q8, Q14 and Q17 (coordinator, 6/12 14:38). The PRD and TDD texts that Q8 (criterion 8) and Q17 (TDD 7 and 8) need are written; Q14's TDD 7 sentence was written by UP6.

- Q1 Settings dialog: a modal dialog opened by the gear button, with Save and Cancel (Esc cancels). A change applies on Save and from the next Run: a live run, its pause and the trace on screen do not change. No "Reset to defaults" button.
- Q2 Bounds: the step limit is a whole number >= 0 (0 = no limit); the number of container items shown (F30) is a whole number from 1 to 10,000; the editor font size is a whole number from 10 to 24 px (default 13). An invalid value keeps Save disabled with a message.
- Q3 Interpreter: F42 puts the F14 settings in the settings window; our reading is that the interpreter stays chosen in the top-bar selector only (where step 5 put it). The choice and the last custom path are remembered across restarts. The settings dialog shows the current interpreter as read-only text with a hint to change it in the top bar. A remembered interpreter that is gone stays chosen and Run shows the step 5 Q5 error.
- Q4 Shortcuts (F44): a read-only list in the settings dialog; no remapping.
- Q5 Program arguments (F10): one line per file, typed in the settings dialog for the file that Run would run (pinned entry, else the active tab), written like a command line (double quotes group words), remembered across restarts. An unsaved tab has none.
- Q6 Language (F40): System (default), English, Italiano; applies at once, no restart. Monaco's own menus (find box, right-click menu) stay English.
- Q7 Theme (F41): System (default), Light, Dark; applies at once.
- Q8 Translated errors (criterion 8): the app's own messages a student can meet are translated: Python not found, not usable or too old; install refused because a run or an install is active; invalid package name; save failed; project folder unreadable. Python output, tracebacks, pip output and the operating system's text stay as they are. Also translated: the first-Run environment preparation failure and a failed update download or signature check. Other internal messages (for example a trace storage error or a broken IPC reply) stay in English: criterion 8 is read as "the messages a student meets in normal use".
- Q9 Export (F39): two buttons, PNG and SVG, next to zoom and Fit. The file shows the whole view (frames, all cards, arrows) at 100%, on the current theme's background, without the inspector and the dot grid. The SVG is the browser kind (it opens in browsers, not in Inkscape or Illustrator). A very large PNG is scaled down to 8,192 px on its longest side; nothing is refused.
- Q10 Session restore (F45): at start the app reopens the saved tabs (in order, with the active one), the open folder and the pinned entry. It does not restore unsaved or never-saved text, traces, breakpoints, the interpreter (a setting, Q3) or panel sizes. Files that are gone, or outside `$HOME` (the fs scope reads only `$HOME` without a dialog), are skipped with one message. No run starts.
- Q11 Update check (F43, N10): once per launch of an installed build, in the background. A failed check (offline) shows nothing. No manual "Check for updates" and no off switch.
- Q12 Update offer: a badge in the top bar opens a dialog with the new version and its notes, "Install and restart" and "Later". No dialog pops up at start.
- Q13 Unsaved files before an update: "Install and restart" is disabled, with "Save your files first", while a tab has unsaved changes.
- Q14 deb and rpm installs: the dialog shows the release page address with a Copy button instead of Install (TDD 7). The plugin could install deb and rpm with admin rights; not used. TDD 7's sentence on supported formats is corrected.
- Q15 Release: the workflow creates a draft release; you publish it after the testers' checks. Release notes come from the 1.0.0 section of `CHANGELOG.md`, in English; the README stays in English.
- Q16 Proof of criterion 10 before 1.0.0: a throwaway public test repository with its own key and two tags (v0.0.1, then v0.0.2); the installed 0.0.1 must propose and install 0.0.2 (UT1 prepares both versions).
- Q17 E2E on Windows: by hand before the release, from the written list of DOC3; CI runs E2E on Linux only. TDD 7 and 8 ("e2e su Linux e Windows") are amended.
- Q18 macOS detached children: Stop and Close also end a process the program started in its own session, as on Linux (fix plus a test on a macOS runner). If no macOS run is possible, the limit is stated in known-issues instead.
- Q19 Readable first view (Step 8 "Fit readability"): the first state of a run opens at the larger of the fit zoom and 30%, anchored top left. The Fit button keeps fitting the whole heap (TDD 6.2 unchanged).
- Q20 A file open both as a trace tab and as a real tab: when the real file is opened with the same text that ran, the trace tab closes and its breakpoints move to the real tab. With different text both stay.
- Q21 Saving over another user's writable file in a shared sticky folder (`/tmp`-like): fall back to writing in place, like a read-only folder (step 4 Q5).
- Q22 The manual Refresh button of the Packages tab (built in step 5 without a decision): keep it.
- Q23 Conda environments when the app starts from the desktop menu (conda not on PATH): no change in 1.0.0; the custom path covers it; one known-issues entry.
- A product choice not covered here or by PRD/TDD: stop and ask (CONFLICT), proposing one option.

### Closed list

Each point has its acceptance test; it must fail before the change. The points cover PRD F10, F11, F14 persistence, F30, F32, F35, F39-F45, criteria 8 and 10 (criterion 9 up to the installers and their smoke start), N7-N10 where they apply, TDD 6.1, 6.3, 7 and 10 steps 6-7; the plan sections "Step 6" (integration#11), "Step 7" (integration#0, integration#12, native-runner tests), the step 6 and step 7 items of "Not in step 5" and of the status sections; the "Step 8" items that do not need the finished product (tracer#12-14, frontend#17, Fit readability, the Step 8 leftovers and the doc pass); the coordinator's W2 N2 point (W3, first); and the 6 majors and 13 minors of the Sol verification of step 5 (snapshot 3b1b100, `sol5-summary.md`: T1-T19). There are 120 points in 24 lanes.

**Already done, so not points:**
- The store plugin is wired: `tauri-plugin-store` (`src-tauri/Cargo.toml:19`, registered at `src-tauri/src/lib.rs:371`), `store:default` (`src-tauri/capabilities/default.json:13`), `@tauri-apps/plugin-store` (`package.json:26`). No code uses it yet.
- F40 default: Italian when `navigator.language` starts with "it", else English (`src/i18n/index.ts:6-7`, tested in `src/i18n/i18n.test.ts`); key parity and placeholder parity of the two languages are tested (`i18n.test.ts`).
- F41 "system" theme: CSS tokens with `prefers-color-scheme` (`src/index.css:21-59`), Monaco theme derived from the tokens (`src/editor/theme.ts:17`), canvas colors read from the tokens (`src/timeline/draw.ts:19-23`), bundled fonts (`src/main.tsx:3-6`).
- The run options reach the tracer: `RunConfig` has `args`, `limit`, `preview`, `primitives`, `show_stdlib`, `exclude` (`src/trace/types.ts`, `src-tauri/src/runner.rs:32-48`); only the frontend sends constants (`src/controller.ts:30`, `:575-579`).
- F44 shortcuts themselves: `src/shortcuts.ts` and `src/App.tsx` match TDD 6.4 (only the visible list is missing).
- "Arrows from variables" of the Step 8 Fit item: done by D8 (`crossingRow`, `src/viz/route.ts:15`); on main browser-check measures 0 crossings for the 15-node list with `cur` (scout-step8; only the stale allowance and texts remain, H15).
- Closed since the Step 8 text was written: the double tab on a quick double open (F1), the `get_timeline` older `n` panic, the Problems live-refresh starvation, the F8/Shift+F8 exact-target tests (`src/App.test.tsx:325-361`), the stderr 8 KB decoding test, the empty-root project (F4), E2E with any `CARGO_TARGET_DIR` (S24).
- Release building blocks: `scripts/check-bundle.mjs` (budgets, installer discovery, tracer SHA-256, bundled Python run on Linux, AppImage read-only mount) with `scripts/check-bundle.test.ts`; `scripts/fetch-python.mjs` (checksum against SHA256SUMS); `scripts/prepare-resources.mjs`; icons; the Windows Job Object and its tests (`src-tauri/tests/runner.rs:1522-1560`); `route_quit` mock-runtime tests.
- FM1 (rustfmt drift): done before the run by the orchestrator, `ae2ca59` (`cargo fmt --all` on 15 files, format only, clippy green); P0 installed rustfmt 1.11.0 and actionlint 1.7.12. Line numbers in the points below were read before that commit: in `src-tauri/` find the code by name.
- N10 holds today: the CSP allows no external origin (`src-tauri/tauri.conf.json:23`); pip is the only network use and is started by the user (step 5 Q10).

**Execution plan.** Two stages; inside a lane the points go one after another, one commit per point; point-by-point review, split after 2 rounds, CONFLICT parking and the full gate after each merge as in step 5.
- Gates: G_UI, G_UI_RUST, G_RUST_PY, G_PY, G_UI_PY, G_ALL_FAST and G_E2E as defined in the Step 5 execution plan. **FE only** = FE (`npm run typecheck && npm run lint && npm test && npm run build`) for lanes 10, 21 and 22, whose points touch only `scripts/` (vitest-tested), `.github/` or docs; lanes 21, 22 and 24 add `actionlint` and a GitHub run (below). RUST includes `cargo fmt --all -- --check` (main is formatted since `ae2ca59`), and every lane gate runs `uvx --no-config ruff@0.13.3 check --config ruff.toml` on the `.py` files the lane changed and `actionlint` on the workflow files it changed, so formatting and lint do not drift before CI1. Agent shells and gates have `CARGO_BUILD_JOBS=4` (coordinator, 6/12: twelve lanes build at once beside production). Lane and merge gates run browser-check at `STEPSCOPE_N2_SCALE=6` under `nice -n 10` (coordinator, 6/12: load 60-100 at the stage 1 start); the real N2 check (scale 1, idle server, 5 runs) is made by the orchestrator outside the gates at the end of the run, as for W3. Full gate after every merge: FE + `npm run browser-check` + RUST + PY_FULL (with the full ruff command from the lane 6 merge on), plus `npm run e2e` from the lane 11 merge on.
- GitHub Actions points (lanes 21, 22, 24): the developer runs `actionlint` locally, then triggers a run by pushing a snapshot of the working copy without committing in it (`git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>`): `ci.yml` and `native.yml` run on every branch push (run branch `gh-run/step67-laneNN`), and `release.yml` runs a dry run on a push to `release-dry-run/**` (run branch `release-dry-run/step67-lane22`); a `workflow_dispatch` run needs the file on the default branch, so it cannot test a new workflow. The developer follows the run with `gh run list --branch <run branch>`, `gh run watch <id> --exit-status` and quotes the job log lines; the reviewer reads the same run with `gh run view <id> --log`. The orchestrator deletes the run branches at the end of the lane. Checked through the API: the repository is public, Actions are on with all actions allowed, and the token has the `workflow` scope. A point is done when its named job is green and its log shows the stated check. If a run cannot start, CONFLICT for that point; the other points go on.
- Post-merge release dry run: after lane 22 merges, the orchestrator pushes `step67` to `release-dry-run/step67` and checks in the logs the GitHub evidence of RC2 (no `msi`), RC3 (`12.0`), RC4 (`Signature=adhoc`), BS6 (the bundled Python line on both Mac legs) and UP6 (RL7 green). A missing item is reported as a failed point of its lane.
- W3 is done when section 17 of browser-check passes at scale 1 on the idle server, 5 runs in a row, measured by the orchestrator outside any gate (the lane gate runs at scale 3).
- Pre-launch (orchestrator): P0 and FM1 done (above); `npm run browser-check` and `npm run e2e` once on main. A1 (the public key) is needed by UP6 in stage 1 and A2 (secrets) before stage 2: from UP6 on, every release build signs.
- Stage 1, twelve lanes in parallel worktrees from main (59 points):
  - Lane 1 viz cards and small UI fixes (G_UI): W3, T1, LG3, H17, RN1.
  - Lane 2 export and view checks (G_UI_RUST, because the capability file is validated by the Rust build): EX1, EX2, EX3, EX4, H15.
  - Lane 3 run and tabs in the controller (G_UI): T3, H13, H12, CA2, CA4b.
  - Lane 4 settings core (G_UI): ST1, ST2, ST3, ST4, SR1.
  - Lane 5 theme, language and editor font (G_UI): TH1, TH2, TH3, LG1, LG2.
  - Lane 6 tracer storage (G_RUST_PY): H1, H2, H3, H4, LT1.
  - Lane 7 Rust pip and run end (G_RUST_PY): T8, T9, T18, H5.
  - Lane 8 updater core (G_RUST_PY): UP1, UP2, UP3, UP4, UP6.
  - Lane 9 frontend memory and panels (G_UI): H8, H9, T13, T17, H14.
  - Lane 10 bundle checks (FE only): BS1, BS2, BS3, BS4, BS5.
  - Lane 11 E2E harness and release scripts (G_E2E): EH1, EH2, EH3, RS1, RS2.
  - Lane 12 error codes and discovery (G_RUST_PY): EC1, T16, EC3, T5, EC5.
- Stage 1 merge order into the integration branch `step67`: 1, 10, 11, 12, 6, 7, 8, 9, 5, 3, 4, 2 (W3 first; small and independent lanes early; the lanes that share the frontend shell last).
- Stage 2, twelve lanes from `step67` after stage 1 (60 points):
  - Lane 13 session restore, run options and notices (G_UI): ST6, SR2, SR3, LG4, LG5.
  - Lane 14 settings: appearance, shortcuts, interpreter (G_UI): AP1, AP2, ST7, ST8, T12.
  - Lane 15 top bar and update dialog (G_E2E): T10, CA1, CA4a, UP7, UP8.
  - Lane 16 console, Problems, sidebar and banner layout (G_E2E): T6, CA7, T14, CA3, T11.
  - Lane 17 editor clicks, first view, README and changelog (G_UI): H10, H11, H16, DOC1, DOC2.
  - Lane 18 Rust env, pip gating and env errors (G_RUST_PY): T7, T2, CA6, CA8, EC4.
  - Lane 19 Rust tests, package codes, strings and doc pass (G_RUST_PY): H7, EC2, T19, LG6, H18.
  - Lane 20 tracer viewers, iteration end, manual checks, update test (G_PY): T4, T15, CA5, DOC3, UT1.
  - Lane 21 CI workflow (FE only + actionlint + push run): CI1, CI2, CI3, CI4, BS6.
  - Lane 22 release workflow (FE only + actionlint + dry run): RL1, RL6, RL2, RL7, RL4.
  - Lane 23 release configuration and restart (G_RUST_PY): RC1, RC2, RC3, RC4, UP5.
  - Lane 24 native runners and process lifecycle (G_RUST_PY + actionlint + push run of `native.yml`): CI5, CG1, MC1, MC2, H6.
- Stage 2 merge order: 20, 19, 18, 21, 24, 23, 22, 13, 14, 17, 16, 15; then `step67` fast-forwards main. Lane 22 runs beside lane 23: its points need only stage 1 (RS1, RN1, UP6, BS1-BS5) and the A2 secrets; lane 23's release configuration is checked together with it by the post-merge release dry run. Lanes 15 and 16 add their specs' sections to `docs/manual-checks.md` (DOC3) when they merge. A point whose dependency did not close is skipped and reported.

**Hot files (one lane per stage).**

| File | Stage 1 | Stage 2 |
|---|---|---|
| `src/controller.ts` | lane 3 | lane 13 |
| `src/store.ts` | lane 4 | lane 13 |
| `src/components/TopBar.tsx` | lane 4 | lane 15 |
| `src/App.tsx` | lane 4 | lane 16 |
| `src/App.test.tsx` | lane 3 | lane 15 |
| `src/components/SettingsDialog.tsx` (new), `src/main.tsx`, `src/settings/settings.ts` (new) | lane 4 | lane 14 |
| `src/session.ts` (new) | lane 4 | lane 13 |
| `src/viz/Viz.tsx`, `scripts/browser-check.mjs`, `package.json`, `package-lock.json`, `src-tauri/capabilities/default.json` | lane 2 | lane 17 (`Viz.tsx`, `browser-check.mjs`); lane 23 (`package.json`, `package-lock.json`) |
| `src/viz/objects.tsx`, `src/viz/size.ts` | lane 1 | none |
| `src/i18n/i18n.test.ts` | lane 1 | lane 19 |
| `src/editor/Editor.tsx`, `src/timeline/Timeline.tsx`, `src/index.css`, `src/i18n/index.ts` | lane 5 | lane 17 (`Editor.tsx`); lane 13 (`Timeline.tsx`) |
| `src/panels/InputField.tsx`, `src/panels/Problems.tsx`, `src/panels/CallTree.tsx` | lane 9 | lane 16 (`InputField.tsx`, `Problems.tsx`) |
| `src/components/FileTree.tsx` | lane 3 | lane 16 |
| `src/errors.ts` (new) | lane 12 | none |
| `tracer/stepscope_tracer/tracer.py`, `store.py`, `encoder.py` | lane 6 | lane 20 (`tracer.py`) |
| `tracer/stepscope_tracer/viewers.py` | none | lane 20 |
| `src-tauri/src/lib.rs`, `src-tauri/src/update.rs` (new), `src-tauri/tests/updater.rs` (new) | lane 8 | lane 23 |
| `src-tauri/src/tree.rs` | none | lane 24 |
| `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` | lane 8 | lane 23 |
| `src-tauri/tauri.{windows,linux,macos}.conf.json` (new) | none | lane 23 |
| `src-tauri/src/packages.rs` | lane 7 | lane 19 |
| `src-tauri/src/pyenv.rs` | lane 7 | lane 18 |
| `src-tauri/src/interpreters.rs` | lane 12 | lane 18 |
| `src-tauri/src/atomic_write.rs`, `src-tauri/tests/atomic_write.rs` | lane 12 | lane 24 |
| `src-tauri/src/trace.rs` | lane 6 | none |
| `scripts/check-bundle.mjs` | lane 10 | lane 21 |
| `scripts/config.test.ts` (new) | lane 8 | lane 23 |
| `e2e/wdio.conf.mjs`, `e2e/run.mjs` | lane 11 | none |
| `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/workflows/native.yml` (new) | none | lane 21, lane 22, lane 24 |
| `README.md`, `CHANGELOG.md` (new) | none | lane 17 |
| `docs/manual-checks.md` (new) | none | lane 20 (lanes 15 and 16 add their sections at merge) |

Shared files that are not on the hot list are edited in separate places:
- `src-tauri/src/runner.rs`: stage 1 lane 7 (`Run::end`, `pip_install` and `pip_cancel`; lane 8 (one new `Runner::busy` method placed right after `cancel_start`) and lane 12 (T5: the interpreter probe call sites, `:829-833`, `:959`); stage 2 lane 18 (`start`, `pip_install` entry checks, `shutdown`) only.
- `src-tauri/tests/runner.rs`: H5 (stage 1, a new test at the end); stage 2: H7 (lane 19, the existing sleeps) and MC1 (lane 24, two new macOS tests at the end). `src-tauri/tests/trace.rs`: H2 (new tests at the end). `src-tauri/tests/packages.rs`: lane 7 in stage 1; stage 2: T2 and CA6 (lane 18, new tests at the end) and T19 (lane 19, the `hang_pip` helper only); EC2's tests are unit tests in `packages.rs`. `src-tauri/tests/interpreters.rs`: lane 12 only in stage 1 (EC1, T16, T5).
- `src/test-support.ts`, `src/test-setup.ts`: lane 4 adds the store-plugin mock and the settings and session resets; lane 8 adds the two update commands to the command mocks.
- `src/trace/types.ts`, `src/trace/mock.ts`, `src/trace/commands.contract.test.ts`: lane 8 only (the update commands).
- `src/i18n/en.json` and `it.json`: each lane adds keys only in its own group: `viz.*` (lanes 1, 2, 17), `settings.*` (lanes 4, 14), `top.*` (lane 4 in stage 1, lane 15 in stage 2), `files.*` (lane 3, lane 16), `errors.*` (lane 3 `errors.entryRenamed`, lane 13 `errors.sessionSkipped`), `codes.*` (lane 12), `timeline.notice.*` (lane 13), `status.*` and `update.*` (lane 15), `problems.*` (lane 1 plural), `console.*` (lane 16). New groups go at the end of the file: `codes.*` in stage 1 (lane 12), `update.*` in stage 2 (lane 15).
- `docs/TDD.md`, `docs/ipc.md`, `docs/known-issues.md`: different sections; H18 (the doc pass) merges last in its lane and re-reads the files.

**IPC checklist.** Two new commands, both in UP3 and UP4 (lane 8): `get_update_status` and `install_update`. Each updates `src/trace/types.ts` (`Commands`), `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts` and the count of `every_frontend_command_is_registered` (`src-tauri/src/lib.rs:606`, 24 today, 26 after UP4). The coded errors (EC1-EC5, UP4, T2, LG4) add no command and keep `Result<_, String>`: a coded rejection is the JSON text `{"code":..,"params":{..},"message":".."}` (the Rust helper is added by EC1; UP4 writes the same format inline; LG4 documents it in `docs/ipc.md` and adds the contract test from the codes to the `codes.*` keys). Export writes files through the fs plugin (`fs:allow-write-file`, EX4), not a new command.

**Dependencies:** W3 before T1; EX1 before EX2 and EX3, EX2 and EX3 before EX4; ST1 before ST2, ST2 before ST3 and ST4, ST1 before SR1; TH1 before TH2; H2 before H3; T8 before T9 and T18; UP1 before UP2, UP3 and UP6, UP2 before UP4; H8 before H9; BS4 before BS5; EC1 before EC3 and EC5; stage 1 before stage 2 for: ST3 and ST4 before ST6; SR1 and EH1 before SR2 and SR3; EC5 before LG4 and UP7; LG1 and ST2 before AP1; TH1, TH3 and ST2 before AP2; ST2 before ST7; ST1 and EH1 before ST8, ST8 before T12; UP3 and UP4 before UP7, UP7 before UP8; T6 before CA7; H10 before H11; T7 and EC1 before T2, T2 before CA6; EC1 before EC2 and EC4; LT1 before CI1, CI1 before CI2, CI3 and CI4; CI5 before CG1, CG1 before MC1, MC1 before MC2; RS1, RN1 and BS1-BS3 before RL1, RL1 before RL6 and RL2, BS5 before RL2, RL6, RL2 and UP6 before RL7, RL6 and RL2 before RL4; RS1 before RC1 and UT1, RC1 before RC2, RC2 before RC3 and RC4; UP2 and UP4 before UP5; H18 last in its lane. User actions: A1 before UP6; A2 before lane 22's runs.

Common to the E2E points (EH1, EX4, T6, CA7, T10, T11, T14): the step 4 harness (`npm run e2e`); a spec opens its program from a file written under a scratch folder in `$HOME` and opened from the Recent menu (`stepscope.recent`), and sets the window size with WebDriver. No product behavior is added for the tests. If a spec cannot run on the server, CONFLICT with one proposed option.

---

**Lane 1: viz cards and small UI fixes** (stage 1, G_UI; W3 first, then T1 on the same files; RN1 is independent)

#### W3: An ndarray grid row is one text node, so four 50 x 20 cards update a cached step under 16 ms
- **Source:** coordinator's approved W2 N2 point; step 5 lane 9 minors (section 17 p95 17.4 ms); PRD N2; TDD 6.2. The requirement and the timing check stay unchanged.
- **Current state:** `scripts/browser-check.mjs:1383-1440` (section 17) measures p95 16.8-17.8 ms at scale 1 on the idle server (scouts: 16.4-21.6 ms; `bc.log` of scout-step8: p50 11.0, p95 17.4). The fixture changes two cards per step (the new one and the one that reverts), about 2,000 `<td>` per step. `Grid` (`src/viz/objects.tsx:110-142`) renders one `<td>` plus a `CellView` per cell (1,000 per card); the time is the forced layout in `Viz.tsx` `measure` and the text commits. CSS changes and row memo do not help (measured); a prototype with one padded text node per row gave p95 4.6-5.9 ms.
- **What to do:**
  - In `Grid`, each row keeps its `<tr>` and `<th>` index and gets ONE `<td className="num whitespace-pre">` whose text is the row's cells, each padded to its column width (`padStart` for numbers, `padEnd` for text cells), separated by two spaces, in the monospace font.
  - Column widths come from the widths `estimate()` computes (`src/viz/size.ts:211-231`): the widest cell of each column over the preview and every stored section, so the drawn width equals the slot width and stays the same across sections (this also closes the W2 minor "drawn width follows the section"). Recalibrate the ndarray `table()` width in `size.ts` to the monospace character width and keep the section 10 estimate checks green.
  - Any dtype works: a cell's text is what `CellView` shows today (`None`, `nan`, `<NA>`, dates, exact big integers as text). The card keeps its header chips, section control and look; only the per-cell borders inside a row go.
  - DataFrame and Series tables are not changed (F28 needs per-column headers).
- **Acceptance test:**
  1. `src/viz/Viz.test.tsx`: a 50 x 20 ndarray card has at most 50 `td` in its table (now 1,000); the text of row 3 equals its cells padded and joined; Next shows the second section's cells; for an array whose sections have different cell widths, every row text has the same length in every section (now the widths follow the section). Fails now.
  2. Orchestrator, outside the gate: section 17 at `STEPSCOPE_N2_SCALE=1`, idle server, `nice -n 10`: p95 under 16 ms in 5 runs in a row. Fails now (16.8-17.8).
  3. Section 17 "Next moves no card and changes no card size" stays green (lane gate, scale 3).
- **Area:** frontend-viz.
- **Files:** `src/viz/objects.tsx`, `src/viz/size.ts`, `src/viz/Viz.test.tsx`, `src/viz/size.test.ts`.
- **Depends on:** none.

#### T1: A 1-D object array whose first cell is a list keeps the UI alive
- **Source:** Sol verification of step 5, major 1 (`sol5-summary.md` section 3 item 1).
- **Current state:** the rank of an ndarray preview is deduced from its first cell (`src/viz/objects.tsx:110-127`, `src/viz/size.ts:215-231`). `np.array([[10, 20], 30], dtype=object)` made the whole UI (editor and navigation too) disappear in two desktop sessions; three structured records gave a false "cut" note by the same cause.
- **What to do:** one shared normalization from `shape` (1-D: one row; 2-D: rows of cells; a cell that is a list is shown as its text) used by `Grid` and by `estimate()`. Never infer the rank from a cell.
- **Acceptance test:** `src/viz/Viz.test.tsx`: the snapshot of a 1-D object array `[[10, 20], 30]` renders one row with the cells `[10, 20]` and `30`, no cut note, and the timeline and editor siblings are still mounted (no thrown render error); a 1-D array of three structured records shows three cells and no cut note. `src/viz/size.test.ts`: the estimate of both equals one row. Fails now (render throws or shows the false note).
- **Area:** frontend-viz.
- **Files:** `src/viz/objects.tsx`, `src/viz/size.ts`, `src/viz/Viz.test.tsx`, `src/viz/size.test.ts`.
- **Depends on:** W3.

#### LG3: The Problems badge uses plural forms
- **Source:** step 4 recovery lane 5 candidate (Italian plural badge); "Not in step 5" (step 6).
- **Current state:** `src/i18n/it.json:166` `"badge": "{{count}} non catturate"`, used as the `aria-label` in `src/panels/BottomTabs.tsx:56`; one problem reads "1 non catturate".
- **What to do:** `problems.badge_one` and `problems.badge_other` in both files (i18next plurals); the key-parity test accepts the `_one`/`_other` pair as one key.
- **Acceptance test:** `src/panels/BottomTabs.test.tsx` (or the existing panel test): in Italian the label is "1 non catturata" for 1 and "2 non catturate" for 2; in English "1 uncaught", "2 uncaught". Fails now.
- **Area:** i18n.
- **Files:** `src/i18n/en.json`, `src/i18n/it.json`, `src/panels/BottomTabs.tsx`, `src/i18n/i18n.test.ts`, the panel test.
- **Depends on:** none.

#### H17: Two layout tests that cannot fail are made to fail on their mutant
- **Source:** Step 8 "timing-based tests and weak assertions"; Phase D "Tests: D3.2 `cellsTaken`".
- **Current state:** `src/viz/layout.test.ts:489` compares `cellsTaken(...)` of two runs (equal when both are 0) and `:499` accepts `added / cells < 1.5` with `added = 0` (the helper counts `Set.prototype.add`, `:465-480`); if the cells stop being kept in a `Set`, both pass.
- **What to do:** assert `added > 0` in both tests. Nothing else from the weak-assertion lists without a mutation run first.
- **Acceptance test:** the mutant (cells kept in an array instead of a `Set` in `src/viz/layout.ts`) turns both tests red; the unmutated code passes. The commit records the mutant.
- **Area:** frontend tests.
- **Files:** `src/viz/layout.test.ts`.
- **Depends on:** none.

#### RN1: A script cuts one version's section out of the changelog
- **Source:** decision Q15 (release notes from the 1.0.0 section of `CHANGELOG.md`); RL1 uses it.
- **Current state:** no script, no changelog (DOC2 adds it).
- **What to do:** `scripts/release-notes.mjs <version> [file]`: prints the body of `## <version>` up to the next `## ` heading; exits 1 when the section is missing or empty.
- **Acceptance test:** `scripts/release-notes.test.ts` (new) on a fixture text: `1.0.0` returns its bullets without the `0.9.0` section; `2.0.0` exits 1; an empty section exits 1. Fails now (no script).
- **Area:** scripts.
- **Files:** `scripts/release-notes.mjs` (new), `scripts/release-notes.test.ts` (new).
- **Depends on:** none.

---

**Lane 2: export and view checks** (stage 1, G_UI_RUST; owns `Viz.tsx`, `browser-check.mjs`, `package.json` and the capability file in stage 1)

#### EX1: The current step renders as a standalone SVG with the theme colors resolved
- **Source:** PRD F39; TDD 3 ("html-to-image, PNG e SVG"); decision Q9.
- **Current state:** no export code; `html-to-image` is not a dependency. Measured by the export scout: a naive `toSvg` draws every arrow as a black filled shape and makes a 15.6 MB SVG for 9 cards (about 14 MB of inherited custom properties); 90 MB for the 621-object grid.
- **What to do:**
  - Add `html-to-image` 1.11.x. New `src/viz/export.ts` with `renderSvg(world: HTMLElement): Promise<string>`.
  - Before the capture, copy the computed `fill`, `stroke`, `stroke-width` and `opacity` of each `path.arrow` and marker path onto presentation attributes; remove them after.
  - Pass a curated `includeStyleProperties` list (no `--*` custom properties); embed only the `@font-face` rules in use; background = computed `--background`; capture at scale 1 (`transform: none`) with a margin.
- **Acceptance test:** browser-check, new section after section 17: open `class_instances`, call `renderSvg` on the world, parse the text as SVG, draw it in an `<img>` (it loads), count the cards and arrows in the SVG equal to the DOM, every `path.arrow` has `fill="none"`, and the SVG is under 600 KB. Fails now (no module).
- **Area:** frontend-viz.
- **Files:** `src/viz/export.ts` (new), `package.json`, `package-lock.json`, `scripts/browser-check.mjs`.
- **Depends on:** none.

#### EX2: PNG from the same render, scaled down past 8,192 px
- **Source:** PRD F39; decision Q9.
- **Current state:** nothing.
- **What to do:** `renderPng(world): Promise<Blob>` draws the EX1 SVG on a canvas at the screen's pixel ratio, scaled down so the longest side is at most 8,192 px (never cut). An empty result or a refused canvas rejects with the key `errors.exportFailed`.
- **Acceptance test:** browser-check (same section): the PNG of `class_instances` decodes to the world size times the pixel ratio; a world taller than the cap (the 621 grid at pixel ratio 2) gives a PNG whose longest side is 8,192. Fails now.
- **Area:** frontend-viz.
- **Files:** `src/viz/export.ts`, `scripts/browser-check.mjs`, `src/i18n/*.json` (`errors.exportFailed`).
- **Depends on:** EX1.

#### EX3: The export contains every card, whatever the zoom and pan
- **Source:** PRD F39; culling in `src/viz/Viz.tsx` (`shown`, cards in the viewport plus 300 px).
- **Current state:** at 100% zoom on a big heap only the cards near the viewport are in the DOM, so an export of the world would miss cards and their arrows would end at empty slots.
- **What to do:** an `exporting` state in `Viz`: while on, the range is all cards and the world transform is the identity; after two animation frames (render and arrow measure) call the renderer, then restore. A normal step does not touch this path (no change to `shown`, `cardsShape` or the layout memo when not exporting).
- **Acceptance test:** `src/viz/export.test.tsx` (new, vitest): with a small viewport and a heap whose slots are far outside it, export mode mounts all cards (`[data-oid]` count equals the heap size) and the count goes back after. browser-check: the 621 grid exported at 100% zoom contains 621 cards in under 10 s. Fails now (only the visible cards).
- **Area:** frontend-viz.
- **Files:** `src/viz/Viz.tsx`, `src/viz/export.test.tsx` (new), `scripts/browser-check.mjs`.
- **Depends on:** EX1.

#### EX4: PNG and SVG buttons save the file
- **Source:** PRD F39; decision Q9.
- **Current state:** the viz control box (`src/viz/Viz.tsx`, zoom and Fit) has no export; the capability file grants only `fs:allow-read-file`.
- **What to do:** two buttons "PNG" and "SVG" in the control box, disabled without a snapshot and busy during a capture. Each asks for a path with the dialog plugin's `save` (filter by extension, default name `<tab name>-step-<n>.<ext>`) and writes with `writeFile` (PNG bytes) or `writeTextFile` (SVG) of `@tauri-apps/plugin-fs`; the path picked in the dialog is in the fs scope. Add `fs:allow-write-file` and `fs:allow-write-text-file` to `src-tauri/capabilities/default.json`. A cancelled dialog does nothing; a failure goes to the error banner. Outside Tauri (dev mock, browser-check) the file downloads through an anchor. Keys `viz.exportPng`, `viz.exportSvg`, `viz.exporting`.
- **Acceptance test:** vitest: with `save` mocked to `/h/a.svg`, a click on SVG calls `writeTextFile` once with that path and a text starting `<svg`; PNG calls `writeFile` with bytes starting with the PNG signature; `save` returning null calls nothing; both buttons are disabled with no snapshot. RUST (lane gate): the app builds with the new permissions. WebKitGTK: `e2e/export.spec.mjs` (new) wraps `window.__TAURI_INTERNALS__.invoke` from the spec so `plugin:dialog|save` returns a path in the scratch `$HOME`, runs a program, clicks PNG, then SVG: the PNG file starts with the PNG signature and its IHDR size is not 0, the SVG starts with `<svg` (html-to-image draws through `<foreignObject>`, which WebKit has tainted before). The lane gate has no E2E: the developer runs `npm run e2e -- --spec e2e/export.spec.mjs` and records the result; the full gate after the lane 2 merge runs it. Fails now.
- **Area:** frontend-viz.
- **Files:** `src/viz/Viz.tsx`, `src/viz/export.ts`, `src/viz/export.test.tsx`, `e2e/export.spec.mjs` (new), `src-tauri/capabilities/default.json`, `src/i18n/*.json`.
- **Depends on:** EX2, EX3.

#### H15: The stale "arrows from variables" allowance and texts are corrected, with minimum-zoom lines
- **Source:** Step 8 "Fit readability and arrows from variables" (arrow part done by D8).
- **Current state:** on main browser-check reports the 15-node list with `cur`: 15 cards at 30%, 16 arrows, 0 crossings, yet it allows 1 (`scripts/browser-check.mjs:932-945`); the header says "cur into a chain, deferred" (`:10`, `:910`); `docs/known-issues.md:61` says "Still crossing: ... `cur`" and "depth-4 tree 21%" while main measures 59% (scout-step8).
- **What to do:** allow 0 crossings for the `cur` case; correct the three texts and the numbers; add explicit minimum-zoom lines for the 15-node list (>= 30%), the depth-4 tree (>= 55%) and the 621 grid (>= 8%).
- **Acceptance test:** browser-check passes with 0 allowed and the three zoom lines; mutation: with `crossingRow` disabled in `src/viz/route.ts` the `cur` check fails (now it passes with 1 allowed). The commit records the mutant.
- **Area:** frontend-viz (check), docs.
- **Files:** `scripts/browser-check.mjs`, `docs/known-issues.md`, `docs/TDD.md` 6.2 (numbers only).
- **Depends on:** none.

---

**Lane 3: run and tabs in the controller** (stage 1, G_UI; owns `controller.ts`, `FileTree.tsx` and `App.test.tsx` in stage 1)

#### T3: A pinned file renamed outside the app is neither recreated nor run
- **Source:** Sol verification of step 5, major 3 (F2/Q16).
- **Current state:** `src/controller.ts:462-475` saves dirty tabs before Run and `:499-523` reopens the pinned entry. With `util.py` pinned and open, after an external rename Run rewrote the old path and ran it; with the tab closed the pin was removed (`isMissing`, `:522-523`).
- **What to do:** before the autosave of a pinned tab, check that its file still exists (`readSourceFile`/`isMissing`, `:215`). If it is gone: keep the buffer, unpin, do not write, stop Run with the banner `errors.entryRenamed` (the path). The next Run prepares only the files that exist and runs the active tab.
- **Acceptance test:** `src/controller.test.tsx`: pin `/p/util.py` with a clean buffer, make the mock report it missing, `run()`: no `write_text_file_atomic`, no `start_run`, `project.entry === null`, the banner names the path, the tab text is unchanged. Same with a dirty buffer. A second `run()` starts the active tab and still writes nothing to `/p/util.py`. Fails now (it writes and starts).
- **Area:** frontend-controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`, `src/i18n/*.json` (`errors.entryRenamed`).
- **Depends on:** none.

#### H13: A file that reaches `run.files` after its step gets its tab
- **Source:** Step 4 fix lane minor (M4); "Not in step 5" (step 8).
- **Current state:** `tabShowing` returns `undefined` when `run.files` lacks the file (`src/controller.ts:688`); `refreshMeta` only patches `files` (`:415`); during a live run the editor keeps another file's text under the current line.
- **What to do:** after `patchRun(id, { files })`, when a snapshot is current and `tabShowing(snap.meta.file_id)` now returns a tab other than the active one, activate it (the rule of `show`, `:677-681`).
- **Acceptance test:** `src/controller.test.tsx`: the live-run mock answers `get_files` first with file 0 only; step to a step in file 1; release a reply with both files: the active tab becomes the tab of file 1. Fails now.
- **Area:** frontend-controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** none.

#### H12: Opening the real file closes its trace tab when the text is the same
- **Source:** Step 4 fix lane minor (M4, two tabs for one file); "Not in step 5" (step 8); decision Q20.
- **Current state:** `load` finds only `t.path === path` (`src/controller.ts:122-129`); a trace tab has `path: null` (`:699-707`), so opening `util.py` after the run stepped into it gives two tabs and `breakpointLines()` counts both.
- **What to do:** after a tab with a path is opened or its text changes, close the trace tab of the same file when `sameText(tab.text, file.source)`, moving its breakpoints to the real tab (same lines). Different text keeps both.
- **Acceptance test:** `src/controller.test.tsx`: run a project fixture, step into the second file (trace tab), set a breakpoint on its line 3, `openPath` that file with the traced text: one tab with that name, breakpoint on line 3 once; with a different text: two tabs. Fails now.
- **Area:** frontend-controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** none.

#### CA2: "Clear entry" on the pinned file
- **Source:** step 4 recovery lane 6 candidate; "Not in step 5" (step 6).
- **Current state:** the pinned flag replaces the "Set as entry" button (`src/components/FileTree.tsx:88-101`); only opening a folder clears `project.entry`.
- **What to do:** a "Clear entry" button on the pinned row calls a new `clearEntry()` in the controller (`entry: null`). Key `files.clearEntry`.
- **Acceptance test:** `src/App.test.tsx`: pin `a.py`, click "Clear entry": `project.entry === null`, and Run runs the active tab. Fails now.
- **Area:** frontend-sidebar.
- **Files:** `src/components/FileTree.tsx`, `src/controller.ts`, `src/App.test.tsx`, `src/i18n/*.json`.
- **Depends on:** none.

#### CA4b: Opening a folder closes the untouched untitled sample
- **Source:** step 4 Q12 (decided, not built), lane 4 minor.
- **Current state:** `openFolder` (`src/controller.ts:157-170`) only sets `project`; the clean `untitled.py` sample tab stays.
- **What to do:** after a folder opens, close the untitled tab when it is the sample and is not dirty. A dirty or edited untitled tab stays.
- **Acceptance test:** `src/controller.test.tsx`: with only the clean sample open, `openFolder` (dialog mocked): no untitled tab remains; with the sample edited: it stays. Fails now.
- **Area:** frontend-controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** none.

---

**Lane 4: settings core** (stage 1, G_UI; owns `store.ts`, `TopBar.tsx`, `App.tsx`, `main.tsx`, `SettingsDialog.tsx`, `settings.ts`, `session.ts` in stage 1)

#### ST1: Settings module: schema, validation and persistence
- **Source:** PRD F42; TDD 6.1 (`settings/`, `tauri-plugin-store`); step 5 Q2; plan "Limit not validated (C5)"; decision Q2.
- **Current state:** no `src/settings/`; nothing imports the store plugin; `limit` is checked nowhere (`src/store.ts:105` comment only).
- **What to do:**
  - `src/settings/settings.ts`: a `Settings` type with every setting of this run (limit, preview, primitives, showStdlib, interpreter, customInterpreter, args per path, language, theme, editorFontSize), `DEFAULTS`, a pure `sanitize(raw)` (Q2 bounds; a bad field falls back to its default), `loadSettings()` and `saveSettings(patch)`, plus a small `storage(name)` helper reused by the session (SR1).
  - Inside Tauri it uses `@tauri-apps/plugin-store` (`settings.json` in the app data folder); outside Tauri `localStorage` (`stepscope.settings`) so browser-check and the dev build work.
  - `src/main.tsx` awaits `loadSettings()` before the first render and puts the values in the store (new fields with their defaults in `src/store.ts`).
  - Check that `store:default` allows load, get, set and save; if not, CONFLICT (the capability file belongs to lane 2 in this stage).
- **Acceptance test:** `src/settings/settings.test.ts` (plugin mocked in `src/test-setup.ts`): `sanitize({limit:-5, preview:1.5, primitives:"x", editorFontSize:99})` gives the defaults; `sanitize({limit:"7"})` gives 10,000; `saveSettings({limit:500})` calls `set("limit",500)` and `save()`; a load of `{limit:500}` sets `useApp.limit` to 500. Fails now (no module).
- **Area:** frontend-settings.
- **Files:** `src/settings/settings.ts` (new), `src/settings/settings.test.ts` (new), `src/store.ts`, `src/main.tsx`, `src/test-setup.ts`, `src/test-support.ts`.
- **Depends on:** none.

#### ST2: The gear button opens the settings dialog
- **Source:** PRD F42 and 8.1; integration#11 ("Settings was an inert placeholder"); decision Q1.
- **Current state:** `src/components/TopBar.tsx:144` has no `onClick` and the title `top.settingsSoon`.
- **What to do:** `settingsOpen` in the store, included in the `dialog` condition of `App.tsx` (workspace `inert`); `src/components/SettingsDialog.tsx` on `Modal` with sections Run, Visualization and Shortcuts (filled by ST3 and ST7), Save and Cancel; Esc cancels. The button gets `top.settings` as title; `top.settingsSoon` is removed from both files.
- **Acceptance test:** `src/components/SettingsDialog.test.tsx` (renders `App`; `App.test.tsx` belongs to lane 3 in this stage): click "Settings": a dialog named "Settings" opens, the workspace wrapper is `inert`, Esc closes it. Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/SettingsDialog.tsx` (new), `src/components/SettingsDialog.test.tsx` (new), `src/components/TopBar.tsx`, `src/App.tsx`, `src/store.ts`, `src/i18n/*.json` (`settings.*`).
- **Depends on:** ST1.

#### ST3: Edit and keep the step limit, items shown, simple values and imports
- **Source:** PRD F11, F30, F32, F35, F42; decisions Q1, Q2.
- **Current state:** no UI edits these values (`src/controller.ts:30`, `:576-579` use constants or the session `limit`).
- **What to do:** in the dialog: the limit (number, 0 = none, with a "No limit" checkbox), the number of items shown (F30), "Simple values inside frames" (checked = inline) and "Show imported modules and builtins". Save sanitizes, writes the store and calls `saveSettings`; an invalid value disables Save with an inline message. The dialog says the change applies from the next Run.
- **Acceptance test:** `SettingsDialog.test.tsx`: type `-3` in the limit: Save disabled; `250` and Save: `useApp.limit === 250` and `set("limit",250)` ran; untick simple values and Save: `useApp.primitives === "heap"`; a live run is untouched (`run.id` unchanged, no command sent). Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/SettingsDialog.tsx`, `src/components/SettingsDialog.test.tsx`, `src/settings/settings.ts`, `src/i18n/*.json`.
- **Depends on:** ST2.

#### ST4: Arguments of the file that Run would run (F10)
- **Source:** PRD F10; step 4 Q14 (step 6); decision Q5.
- **Current state:** `src/controller.ts:575` sends `args: []`; no place to type them.
- **What to do:** a Run-section field "Arguments for <file name>" for the pinned entry, else the active tab; hidden for a tab without a path. Saved per absolute path in `settings.args`. A pure `splitArgs(line)` splits on spaces with double quotes grouping (`a "b c"` -> `["a","b c"]`); an unclosed quote disables Save.
- **Acceptance test:** `src/settings/settings.test.ts`: `splitArgs('a "b c" d')` is `["a","b c","d"]`, `splitArgs('"x')` is an error. `SettingsDialog.test.tsx`: with `/p/main.py` active, typing `1 2` and Save stores `args["/p/main.py"] === "1 2"`; an untitled tab shows no field. Fails now.
- **Area:** frontend-settings.
- **Files:** `src/settings/settings.ts`, `src/settings/settings.test.ts`, `src/components/SettingsDialog.tsx`, `src/components/SettingsDialog.test.tsx`, `src/i18n/*.json`.
- **Depends on:** ST2.

#### SR1: The session is recorded when tabs, the active tab or the project change
- **Source:** PRD F45; TDD 6.1; decision Q10.
- **Current state:** nothing records tabs or the project; `initTabs` (`src/controller.ts:55-65`) always builds the sample tab.
- **What to do:** `src/session.ts`: a `Session` shape (version, project `{root, entry}` or null, active path, tab paths in order), `saveSession()` through `storage("session")` of ST1, called from a debounced `useApp.subscribe` started in `main.tsx`. Tabs without a path and trace tabs are not recorded; with only the clean sample nothing is stored. `resetApp` in `src/test-support.ts` clears it.
- **Acceptance test:** `src/session.test.ts` (new): open two saved files, pin one, advance the debounce: the record lists both paths in order, the active one and the pin; with only the sample tab the key is absent; a trace tab is never recorded; two tests in a row do not see each other's record. Fails now.
- **Area:** frontend-session.
- **Files:** `src/session.ts` (new), `src/session.test.ts` (new), `src/main.tsx`, `src/test-support.ts`.
- **Depends on:** ST1.

---

**Lane 5: theme, language and editor font** (stage 1, G_UI; mechanisms only; the controls come in lane 14)

#### TH1: Light, dark and system themes drive the CSS tokens
- **Source:** PRD F41, N9; TDD 6.3; decision Q7.
- **Current state:** dark tokens exist only inside `@media (prefers-color-scheme: dark)` (`src/index.css:40`); no `data-theme`.
- **What to do:** token sets under `:root[data-theme="light"]` and `:root[data-theme="dark"]`; with no attribute ("system") the media query applies as today. `src/theme.ts`: `applyTheme("system"|"light"|"dark")` sets or removes the attribute and `color-scheme`.
- **Acceptance test:** `src/theme.test.ts` (new): `applyTheme("dark")` sets `<html data-theme="dark">` while `matchMedia` says light; `"system"` removes it. A contrast test reads the light and dark token values from `src/index.css` and checks ratio >= 4.5 for `--foreground`/`--background`, `--muted`/`--surface` and `--accent-fg`/`--accent` (N9); if a pair fails today the point fixes the token value. Fails now (no attribute rules, no `theme.ts`).
- **Area:** frontend-theme.
- **Files:** `src/index.css`, `src/theme.ts` (new), `src/theme.test.ts` (new).
- **Depends on:** none.

#### TH2: Monaco and the timeline follow the chosen theme, not only the system
- **Source:** TDD 6.3; PRD F41.
- **Current state:** three places read `matchMedia` directly: `src/editor/theme.ts:17`, `src/editor/Editor.tsx:91`, `src/timeline/Timeline.tsx:93`.
- **What to do:** `isDark()` and `onThemeChange(cb)` in `src/theme.ts` (attribute first, then the media query; fires on `applyTheme` and on media changes); the three places use them.
- **Acceptance test:** `src/editor/theme.test.ts`: after `applyTheme("dark")` with `matchMedia` light, `applyMonacoTheme` selects `stepscope-dark`; `Timeline.test.tsx`: `applyTheme` triggers one redraw. Fails now.
- **Area:** frontend-theme.
- **Files:** `src/theme.ts`, `src/editor/theme.ts`, `src/editor/Editor.tsx`, `src/timeline/Timeline.tsx`, tests.
- **Depends on:** TH1.

#### TH3: The editor font size can change at run time
- **Source:** PRD F41; decision Q2.
- **Current state:** `src/editor/Editor.tsx:268` fixes `fontSize: 13` with `lineHeight: 20`.
- **What to do:** `src/editor/font.ts` with `editorFontSize` state (default 13) and `setEditorFontSize(n)`; the editor mounts with it, `lineHeight = round(n * 1.54)`, and applies a change through `updateOptions`; the glyph-margin decorations (`src/index.css:92-110`) scale with the line height.
- **Acceptance test:** `src/editor/Editor.test.tsx` (fake editor): after `setEditorFontSize(16)` the mount options have `fontSize: 16, lineHeight: 25`; a later `setEditorFontSize(18)` calls `updateOptions({fontSize: 18, lineHeight: 28})`. Fails now.
- **Area:** frontend-editor.
- **Files:** `src/editor/font.ts` (new), `src/editor/Editor.tsx`, `src/editor/Editor.test.tsx`, `src/index.css`.
- **Depends on:** none.

#### LG1: The UI language can change at run time
- **Source:** PRD F40, criterion 8; integration#11; decision Q6.
- **Current state:** `src/i18n/index.ts:6-13` fixes the language from `navigator.language` at load; `index.html:2` has `lang="en"`.
- **What to do:** `setLanguage("system"|"en"|"it")` in `src/i18n/index.ts`: resolves "system" as today, calls `i18n.changeLanguage`, sets `document.documentElement.lang`. The initial language comes from an optional argument (lane 14 passes the saved value).
- **Acceptance test:** `src/i18n/language.test.ts` (new; `i18n.test.ts` belongs to LG3 in this stage): on an it-IT system `setLanguage("en")` makes `TopBar` show "Run" and `<html lang>` `en`; `setLanguage("system")` goes back to "Esegui" and `it`. Fails now.
- **Area:** frontend-i18n.
- **Files:** `src/i18n/index.ts`, `src/i18n/language.test.ts` (new), `index.html`.
- **Depends on:** none.

#### LG2: Counts use the UI language everywhere
- **Source:** step 4 recovery lane 2 candidate (locale of counts); "Not in step 5" (step 6).
- **Current state:** `src/components/LimitBanner.tsx:12` and `src/components/GoToDialog.tsx:29` call `toLocaleString()` (host locale); `src/timeline/Timeline.tsx:82` uses `i18n.language`.
- **What to do:** one `formatCount(n)` in `src/i18n/` using `i18n.language`, used by the three places.
- **Acceptance test:** with the UI in Italian and the host locale en-US, `LimitBanner` for 1000 steps shows "1.000" and the GoTo label "1.000"; in English "1,000". Fails now.
- **Area:** frontend-i18n.
- **Files:** `src/i18n/format.ts` (new), `src/components/LimitBanner.tsx`, `src/components/GoToDialog.tsx`, `src/timeline/Timeline.tsx`, tests.
- **Depends on:** none.

---

**Lane 6: tracer storage** (stage 1, G_RUST_PY; H2 before H3: the reader learns the new format before the writer uses it)

#### H1: A stored console row has at most 16,384 characters
- **Source:** tracer#13 (Step 8); Phase C note "Console paging bounds rows, not their size".
- **Current state:** reproduced: three `print("x" * 11 MiB)` store 3 rows, the largest 11,534,337 characters. `Store.add_output` appends to the last row of the same step and stream with `+=` (`tracer/stepscope_tracer/store.py:79-87`), so a row has any size and same-step writes recopy a growing string; `get_output` returns rows whole (`src-tauri/src/trace.rs:150-180`), 200 rows per Console page.
- **What to do:** `ROW_CHARS = 16_384`: coalesce into the last row only while it stays within the bound; split a longer write into rows of the bound, in order, same step and stream. No schema or Rust change. Note in TDD 4.7 and `docs/ipc.md` that one step can have many rows of at most `ROW_CHARS`.
- **Acceptance test:** `tracer/tests/test_stdio.py`: `print("x" * (1 << 20))` and `print("é" * 40000, end="")`: every row has `len(text) <= 16384`, the concatenation per step equals the output, order kept; 10,000 `print(i, end="")` in one step (through `map`) still coalesce: the step has about `total / 16384` rows, not 10,000. Fails now (one row of 1,048,577).
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/store.py`, `tracer/tests/test_stdio.py`, `docs/TDD.md` 4.7, `docs/ipc.md`.
- **Depends on:** none.

#### H2: Rust assembles a traceback from stored segments
- **Source:** tracer#14 (Step 8), reader side.
- **Current state:** row k of an exception group stores the whole traceback text from frame k to the raise (`tracer/stepscope_tracer/tracer.py:625-626`); `get_traceback` returns the text of the last readable row of the group (`src-tauri/src/trace.rs:787-805`; this rule has no test); `get_exceptions` returns every traceback (`trace.rs:624-649`).
- **What to do:** a row whose traceback starts with a segment marker (format chosen here and written in TDD 4.7) holds only the part new at that row; `get_traceback` (and `get_exceptions`) return the join of the group's segments up to that row; a row without the marker is read as today, so old traces still read. Keep the `[Previous line repeated N more times]` collapse and the chained-exception text identical.
- **Acceptance test:** `src-tauri/tests/trace.rs`: a hand-built database with segment rows gives the joined text; a 40-level unwind traced by the current tracer gives byte-for-byte the text committed as a golden fixture (made from main), also for a caught-and-reraised group and an `ExceptionGroup`; `get_traceback` at a step between the origin and the last row returns the text up to that row. Fails now (segments are returned raw).
- **Area:** rust.
- **Files:** `src-tauri/src/trace.rs`, `src-tauri/tests/trace.rs`, `src-tauri/tests/fixtures/` (golden texts), `docs/TDD.md` 4.7.
- **Depends on:** none.

#### H3: The tracer stores each traceback segment once
- **Source:** tracer#14 (Step 8), writer side.
- **Current state:** an 800-level mutual recursion ending in `ValueError` stores 803 rows with 23,612,963 characters of traceback (longest 67,439), a 26.1 MB database: quadratic in depth.
- **What to do:** the first row of a group stores the full text as today; each later row stores only its new part with the H2 marker. Total stored text becomes linear in depth.
- **Acceptance test:** `tracer/tests/test_exceptions.py`: the 800-level mutual recursion: `sum(length(traceback)) <= 3 * longest assembled length` (now about 350x); the assembled text of the last row (joined in the test as H2 does) equals the full text of the current tracer for the same program. The H2 golden tests stay green. Fails now.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/stepscope_tracer/store.py`, `tracer/tests/test_exceptions.py`.
- **Depends on:** H2.

#### H4: A hidden object freed by a displayed container is released at once
- **Source:** tracer#12 (Step 8); `docs/known-issues.md:7`; TDD 4.5.
- **Current state:** reproduced: a `TemporaryDirectory` placed as item 151 of a displayed list (past the preview of 100), its name dropped, then `big.clear()`: native Python prints `exists: False`, the traced run `True`; the finalizer waits for the periodic sweep (`tracer/stepscope_tracer/encoder.py:605-632`). Only entries that left the display (`_forget_undisplayed`, `:600-621`) and the youngest 64 (`_recheck_young`, `:578-590`) are rechecked early.
- **What to do:** when a displayed container re-encodes with a different length or cut part, put the retained entries it held beyond its preview (found with the bounded `_retained_below`, `:556-576`, within `DROP_WORK`) into `self.pending` for that step's `_free_unheld`. Per-step work stays bounded. known-issues: cleanup that matters must be explicit (`with`, `.close()`).
- **Acceptance test:** `tracer/tests/test_encoder.py`: the program with a class whose `__del__` prints `gone`: `gone` is printed no later than one step after the line after `big.clear()`; the `TemporaryDirectory` variant prints `False`; the existing per-step work test (`test_encoder.py:98-134`) passes with 1,000 retained lists. Fails now (`gone` at the sweep or the end).
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/encoder.py`, `tracer/tests/test_encoder.py`, `docs/known-issues.md`, `docs/TDD.md` 4.5.
- **Depends on:** none.

#### LT1: Python lint passes on tracer, scripts and e2e
- **Source:** `ruff.toml:1` ("Lint rule set used by CI (TDD 7)"); TDD 7.
- **Current state:** `uvx --no-config ruff@0.13.3 check --config ruff.toml tracer scripts e2e` exits 1 with 15 E501 errors (`store.py:32`, `tracer.py:94,204,308,330,840`, tests and `scripts/gen_fixtures.py:9`; line numbers move after H1-H4).
- **What to do:** wrap the long lines; no behavior or expectation change.
- **Acceptance test:** the command above exits 0 (ruff pinned at 0.13.3, the version CI1 uses). Fails now (15 errors).
- **Area:** tracer, scripts.
- **Files:** the files ruff lists.
- **Depends on:** none (last in the lane).

---

**Lane 7: Rust pip and run end** (stage 1, G_RUST_PY)

#### T8: pip, venv and ensurepip never import modules from the launch folder
- **Source:** Sol verification of step 5, minor 2 (I1/K2/K3).
- **Current state:** `src-tauri/src/packages.rs:98-103,143-155` and `src-tauri/src/pyenv.rs:252-258` run pip, venv and ensurepip with the app's working directory; a `pip.py` there corrupted the list, faked a successful install and let a venv without pip be marked ready.
- **What to do:** run these processes with the isolated flag (`-I`) where it keeps them working, and a neutral working directory (the app data folder) in every case.
- **Acceptance test:** `src-tauri/tests/packages.rs` and `tests/pyenv.rs`: with a `pip.py` that writes a marker file in the test process's working directory: repairing a venv without pip installs real pip (marker absent, `-m pip --version` works); `pip_list` returns JSON; an offline install of a missing package fails; the marker file is never created. Fails now (the local `pip.py` runs).
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/src/pyenv.rs`, `src-tauri/tests/packages.rs`, `src-tauri/tests/pyenv.rs`.
- **Depends on:** none.

#### T9: pip cannot be redirected outside the Stepscope venv
- **Source:** Sol verification of step 5, minor 3 (K3).
- **Current state:** `src-tauri/src/packages.rs:143-151`: both `PIP_TARGET` and `[install] target` in `pip.conf` gave a successful install that did not land in the venv.
- **What to do:** remove the inherited install-destination settings: unset `PIP_TARGET`, `PIP_PREFIX`, `PIP_ROOT`, `PIP_USER` and pass `--no-user`; set `PIP_CONFIG_FILE` to an empty file of the app so no `pip.conf` applies, then pass index and offline settings (`PIP_INDEX_URL`, `PIP_EXTRA_INDEX_URL`, `PIP_NO_INDEX`, `PIP_FIND_LINKS`) through the environment as today.
- **Acceptance test:** `src-tauri/tests/packages.rs`: install a hand-built wheel offline with `PIP_TARGET=<dir>` set, then with a `pip.conf` (`PIP_CONFIG_FILE`) holding `[install] target=<dir>`: `<dir>` stays empty and the Stepscope Python imports the package; `PIP_NO_INDEX` and `PIP_FIND_LINKS` still work. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/tests/packages.rs`.
- **Depends on:** T8.

#### T18: pip's temporary folders are removed after Cancel and on close
- **Source:** Sol verification of step 5, minor 12.
- **Current state:** `src-tauri/src/packages.rs:143-155`, `src-tauri/src/runner.rs:680-713`: cancelling an offline build left pip's install and build folders in the temp folder.
- **What to do:** each install gets its own folder under the app data folder as `TMPDIR`/`TEMP`/`TMP`; it is removed after pip's process tree has exited, also on Cancel and at app close.
- **Acceptance test:** `src-tauri/tests/packages.rs`: a slow offline build (a source package whose `setup.py` sleeps) cancelled: result `Cancelled` and the install folder is gone; the same with `Runner::shutdown` during the build. Fails now (folders stay).
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`, `src-tauri/src/runner.rs`, `src-tauri/tests/packages.rs`.
- **Depends on:** T8.

#### H5: The final count read in `Run::end` takes the read guard
- **Source:** Phase C candidate "Final count read ignores the read guard" (Step 8 leftover).
- **Current state:** `src-tauri/src/runner.rs:230-234` runs `trace::committed_steps` in `spawn_blocking` without `self.reads` (`query_with`, `:176-197`, and `retire`, `:308`, take it), so `retire` can delete the files while `end` still reads. Not reproduced (race).
- **What to do:** take `self.reads.clone().read_owned().await` before the `spawn_blocking` and move the guard into it, as `query_with` does.
- **Acceptance test:** `src-tauri/tests/runner.rs` with a test-only seam that holds `reads.write()`: start a short fake run, hold the write lock while the process ends: `done` is not emitted while the lock is held and is emitted after release. Fails now (`done` arrives under the lock).
- **Area:** rust.
- **Files:** `src-tauri/src/runner.rs`, `src-tauri/tests/runner.rs`.
- **Depends on:** none.

---

**Lane 8: updater core** (stage 1, G_RUST_PY; owns `lib.rs`, `update.rs`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json` in stage 1; IPC checklist for UP3 and UP4)

#### UP1: Rust finds a newer version in a manifest
- **Source:** PRD F43, criterion 10; TDD 7 (`tauri-plugin-updater`); decision Q11.
- **Current state:** no updater crate (`src-tauri/Cargo.toml:15-25`), not registered (`src-tauri/src/lib.rs:369-372`).
- **What to do:**
  - Add `tauri-plugin-updater = "2.14"` (resolves 2.14.1 with tauri 2.13.0) for desktop targets; register it in `run()`.
  - New `src-tauri/src/update.rs`: `find_update(updater) -> Res<Option<UpdateInfo>>`, `UpdateInfo { version, notes, date, installable }`; `installable` is false when `tauri::utils::platform::bundle_type()` is Deb or Rpm (Q14). Production builds the updater with `app.updater()`, tests with `updater_builder().endpoints(..).pubkey(..)`.
  - Add `plugins.updater` to `tauri.conf.json` with the endpoint `https://github.com/gabrielinthebackrow/stepscope/releases/latest/download/latest.json` and `pubkey`: the user's public key if A1 has arrived, else `""`. The section is required: Tauri passes a missing plugin section as null (`tauri-2.13.0/src/plugin.rs:1011`) and the plugin's config requires `pubkey` (`tauri-plugin-updater-2.14.1/src/config.rs:169`), so without it the app, debug and E2E builds included, does not start. An empty key only fails signature checks; UP6 puts the real key.
- **Acceptance test:** `src-tauri/tests/updater.rs` (new): a `TcpListener` thread serves `/latest.json` with version 1.0.1, the Linux keys and a signature made with a test-only key: `find_update` returns `Some("1.0.1")`; a 204 reply returns `None`; a manifest with the current version returns `None`. Fails now (module missing).
- **Area:** rust-updater.
- **Files:** `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/src/lib.rs`, `src-tauri/src/update.rs` (new), `src-tauri/tests/updater.rs` (new), `src-tauri/tests/fixtures/updater/` (new, test-only key).
- **Depends on:** none.

#### UP2: A downloaded update is verified before it replaces the AppImage
- **Source:** PRD criterion 10 ("installato"); TDD 7 (signed artifacts).
- **Current state:** nothing.
- **What to do:** commit a test-only minisign key pair (empty password, named `test-only`, never referenced by `tauri.conf.json`) and a signed plain `.AppImage` fixture with its `.sig` (the files `createUpdaterArtifacts: true` makes; `.AppImage.tar.gz` exists only with `"v1Compatible"`); `update.rs` downloads, verifies and installs to the executable path given by the caller (Linux path of the plugin).
- **Acceptance test:** `src-tauri/tests/updater.rs` (Linux): `installs_a_signed_appimage_over_the_executable_path`: a scratch file holding `old` holds the payload after the install; `refuses_a_tampered_package`: served bytes differ from the signed ones: an error, and the file still holds `old`. Fails now.
- **Area:** rust-updater.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/tests/updater.rs`, `src-tauri/tests/fixtures/updater/*`.
- **Depends on:** UP1.

#### UP3: An installed build checks once at start; `get_update_status` returns the result
- **Source:** PRD F43, N10, N3; decisions Q11, Q12.
- **Current state:** `src-tauri/src/lib.rs:252-266` (setup) only starts the env task.
- **What to do:** in `setup`, when `should_check_at_start(cfg!(debug_assertions))` (false for debug builds, so dev and E2E never connect), spawn `find_update` and keep the result in managed state; errors are logged, never shown. New command `get_update_status` returns the cached `UpdateInfo` or null. IPC checklist (count 24 -> 25).
- **Acceptance test:** `src-tauri/tests/updater.rs`: `should_check_at_start(true)` is false and `(false)` true; `get_update_status` through `call(&w, ...)` returns null before any check. `commands.contract.test.ts` lists the command. The count test fails until it is registered. Fails now.
- **Area:** rust-updater, IPC.
- **Files:** `src-tauri/src/lib.rs`, `src-tauri/src/update.rs`, `src-tauri/tests/updater.rs`, `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`.
- **Depends on:** UP1.

#### UP4: `install_update` is refused while a run or an install is active
- **Source:** step 5 Q9 (one thing at a time); TDD 5.3.
- **Current state:** no install command; `Runner` has no public "busy" query (the check is inside `pip_install`, `src-tauri/src/runner.rs:661-676`).
- **What to do:** add `Runner::busy()` (a run starting or live, or pip running) right after `cancel_start`; new command `install_update` checks it and rejects with the coded text (format of EC1: `{"code":..,"params":{..},"message":..}`, written inline here with a `//NOTE:` because EC1's helper is in a parallel lane) `run_active` or `install_running` before downloading; a failed download or signature check rejects with `update_failed {detail}`; otherwise UP2's download and install. IPC checklist (count 25 -> 26).
- **Acceptance test:** `src-tauri/tests/updater.rs`: with a live run of `while True: time.sleep(0.05)` from the `Harness`, `install_update` rejects with code `run_active` and makes no request to the local server; with no run it reaches the server. Fails now.
- **Area:** rust-updater, IPC.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/runner.rs` (one method), `src-tauri/src/lib.rs`, `src-tauri/tests/updater.rs`, `src/trace/types.ts`, `docs/ipc.md`, `src/trace/mock.ts`, `src/test-support.ts`, `src/trace/commands.contract.test.ts`.
- **Depends on:** UP2.

#### UP6: Release builds make signed update files and know the real public key
- **Source:** PRD F43, criterion 10; TDD 7 (minisign key, `latest.json`); decision Q14 (TDD 7 sentence on deb and rpm).
- **Current state:** no `createUpdaterArtifacts` (`src-tauri/tauri.conf.json:26-30`); `plugins.updater.pubkey` may be the `""` placeholder of UP1.
- **What to do:** `bundle.createUpdaterArtifacts: true`; `plugins.updater.endpoints` the GitHub `releases/latest/download/latest.json` address and `pubkey` the content the user sends (A1). Correct TDD 7's sentence: the plugin could install deb and rpm; the app shows the notice by choice (Q14). From this point a bundling `tauri build` needs `TAURI_SIGNING_PRIVATE_KEY` (Tauri CLI; the developer confirms with one local build); the gates do not bundle (`e2e/run.mjs:97` uses `--no-bundle`); the handoff's gate notes say how to bundle locally without the key (`--config '{"bundle":{"createUpdaterArtifacts":false}}'`).
- **Acceptance test:** `scripts/config.test.ts`: `createUpdaterArtifacts === true`, one HTTPS endpoint, `pubkey` decodes from base64 to text starting `untrusted comment: minisign public key` and is not the test-only key of UP2. Fails now. GitHub evidence: RL7 (`.sig` next to the `-setup.exe`, the `.AppImage` and the `.app.tar.gz`, and the signatures in `latest.json`). Without A1, CONFLICT for this point only.
- **Area:** release, updater.
- **Files:** `src-tauri/tauri.conf.json`, `scripts/config.test.ts` (new), `docs/TDD.md` 7, `docs/handoff-regia.md` (gate notes).
- **Depends on:** UP1; user action A1 (public key).

---

**Lane 9: frontend memory and panels** (stage 1, G_UI; owns `InputField.tsx`, `Problems.tsx`, `CallTree.tsx` in stage 1)

#### H8: The state cache is bounded by an estimate of its bytes
- **Source:** frontend#17 (Step 8), part 1.
- **Current state:** `CACHE_SIZE = 2000` entries (`src/trace/states.ts:6-8`); `LruCache` (`src/trace/cache.ts`) has no weight. Reproduced in Node: 1,400 live objects, 2,000 steps with one change each: +31.8 MB retained with tiny objects (the review measured 99 MB with real ones).
- **What to do:** `LruCache` takes an optional weight function and a maximum weight; `StateStore` weighs a snapshot by heap-index keys times a constant plus the size of the objects its batch brought; budget 64 MB of estimate; `CACHE_SIZE` stays the count cap. Steps within `PREFETCH` of the focus are never evicted (N2 for cached steps).
- **Acceptance test:** `src/trace/states.test.ts`: a fake `fetchSteps` with 1,400 objects and 2,000 steps: after loading all, `stats().weight <= budget` and `size < 2000` (now size 2000, no weight); the steps around the cursor are still `peek`-able; an evicted step fetched again shows the same state. Fails now.
- **Area:** frontend-trace.
- **Files:** `src/trace/cache.ts`, `src/trace/states.ts`, `src/trace/states.test.ts`.
- **Depends on:** none.

#### H9: A step shares the heap index of the previous step
- **Source:** frontend#17 (Step 8), part 2.
- **Current state:** `src/trace/reconstruct.ts:37-44` copies the whole heap index per delta (`{ ...heap, ...d.hset }`, and again for `hdel`): O(objects) per step.
- **What to do:** keep the `Heap` type for readers (`Viz.tsx`, `diff.ts`, `layout.ts`); store a step as a patch over a shared base with a full copy only every keyframe interval, materialized on read. A cached step still renders under 16 ms and `diff.ts` still receives two plain heaps.
- **Acceptance test:** `scripts/heap-memory.test.ts` (vitest, runs in FE): the 1,400 x 2,000 case built through `reconstruct` keeps fewer than 12 MB measured with `process.memoryUsage().heapUsed` after `global.gc` (vitest run with `--expose-gc` for this file), and every step equals the full-copy result. Now 31.8 MB. Fails now.
- **Area:** frontend-trace.
- **Files:** `src/trace/reconstruct.ts`, `src/trace/reconstruct.test.ts`, `scripts/heap-memory.test.ts` (new), `vite.config.ts` (only if the gc flag needs a pool option).
- **Depends on:** H8.

#### T13: A new prompt does not inherit the scroll of the previous one
- **Source:** Sol verification of step 5, minor 7.
- **Current state:** `src/panels/InputField.tsx:35-41,58-63,83-85`: in Chromium and WebKit the second queued menu opened already scrolled to the end.
- **What to do:** reset the prompt area's `scrollTop` to 0 when the request identity changes, without remounting the field or moving the focus.
- **Acceptance test:** `src/panels/InputField.test.tsx`: two identical prompts queued, the first scrolled down, the reply confirmed late: when the second shows, the prompt area has `scrollTop === 0` and the focused element is still the reply field. Fails now.
- **Area:** frontend-console.
- **Files:** `src/panels/InputField.tsx`, `src/panels/InputField.test.tsx`.
- **Depends on:** none.

#### T17: The call tree keeps unloaded calls as ranges, not one object each
- **Source:** Sol verification of step 5, minor 11.
- **Current state:** `src/panels/CallTree.tsx:24-42,57,67` creates a JS entry per child of a parent; with 500,000 sibling calls only 11 rows mount but the main thread works 56-105 ms per update.
- **What to do:** keep the unloaded parts of a child list as ranges, resolve a row by its virtual index, and keep the key of a row (parent, position) stable when its page loads.
- **Acceptance test:** `src/panels/CallTree.test.tsx`: a parent with 500,000 children (mocked `get_calls` pages): the number of JS child entries is the loaded pages times the page size plus the ranges (now 500,000); End then Enter reaches the exact last call (`call_id` of index 499,999) and jumps to its step. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/CallTree.tsx`, `src/panels/CallTree.test.tsx`.
- **Depends on:** none.

#### H14: A Problems refresh asks for the loaded rows in one request
- **Source:** Step 4 recovery lane 5 minor (`get_problems` paging); "Not in step 5" (step 8).
- **Current state:** `src/panels/Problems.tsx:48` sends one `get_problems` per loaded page of 200 (`PAGE`, `:13`) on every 500 ms refresh, each with its own `COUNT(*)`. Keyset paging is not needed (offset 199,900 took 84 ms on 200,000 groups).
- **What to do:** one request `{offset: 0, limit: min(pages * PAGE, 10000)}` per refresh; the page grid for scrolling stays.
- **Acceptance test:** `src/panels/Problems.test.tsx`: after loading 3 pages, a refresh sends exactly one `get_problems` (now 3) and the rows are the same. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx`, `src/panels/Problems.test.tsx`.
- **Depends on:** none.

---

**Lane 10: bundle checks** (stage 1, FE only; only `scripts/`; owns `check-bundle.mjs` in stage 1)

#### BS1: check-bundle never waits forever on a subprocess
- **Source:** integration#12 ("bound subprocess waits").
- **Current state:** a fake `.AppImage` that runs `sleep 100` made `node scripts/check-bundle.mjs <dir>` hang past 20 s: no timeout at `scripts/check-bundle.mjs:38` (extract), `:96` (tracer run), `:123-127` (mount).
- **What to do:** timeouts: 120 s for extraction, 30 s for the Python and tracer runs, 30 s for the mount (then kill the child); a timeout is a FAIL line naming the step.
- **Acceptance test:** `scripts/check-bundle.test.ts`: a fake `.AppImage` script that sleeps 100 s (POSIX only, skipped on Windows), with the timeouts lowered through an option: `main()` settles to failure within the test timeout. Fails now (never settles).
- **Area:** scripts.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-bundle.test.ts`.
- **Depends on:** none.

#### BS2: The macOS update archive is not checked as an installer
- **Source:** TDD 7 (check-bundle opens every installer); updater artifacts with `createUpdaterArtifacts: true` (UP6): `X.AppImage.sig`, `X-setup.exe.sig`, `Stepscope.app.tar.gz` and its `.sig`.
- **Current state:** `main` keeps files whose suffix is in the budget table (`scripts/check-bundle.mjs:19`, `:148`), so `.sig` files are already skipped but `macos/Stepscope.app.tar.gz` matches `.tar.gz`; demonstrated (scout): such a bundle prints `FAIL ... missing the bundled Python`.
- **What to do:** skip `.app.tar.gz` (the macOS update archive) as an installer.
- **Acceptance test:** `scripts/check-bundle.test.ts`: a bundle with `macos/Stepscope.app.tar.gz` and its `.sig` only makes `main` report "no installer found"; adding `deb/x.deb` with `deb/x.deb.sig` checks only the deb. Fails now (FAIL on the archive).
- **Area:** scripts.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-bundle.test.ts`.
- **Depends on:** none.

#### BS3: check-bundle fails when an expected installer kind is missing
- **Source:** integration#12 ("feed the bundle checker the actual artifact paths").
- **Current state:** `main()` (`scripts/check-bundle.mjs:147`) checks whatever installers it finds; one `.deb` in a Linux bundle passes.
- **What to do:** `main(bundle, repoDir, { expect })` and CLI `--expect appimage,deb,rpm`; a missing kind fails with its name.
- **Acceptance test:** `scripts/check-bundle.test.ts`: a bundle with only `deb/` and `expect = ["deb","rpm"]` fails naming rpm; with both present it passes. Fails now (no option; passes).
- **Area:** scripts.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-bundle.test.ts`.
- **Depends on:** none.

#### BS4: A script reports the highest glibc version an ELF tree needs
- **Source:** integration#0 (AppImage needs GLIBC_2.44; loader check against the oldest supported glibc); PRD criterion 9.
- **Current state:** no ELF check; check-bundle runs only the bundled Python (`scripts/check-bundle.mjs:101-116`).
- **What to do:** `scripts/check-glibc.mjs <dir> [--max 2.35]`: `objdump -T` on each ELF file, highest `GLIBC_x.y` (skip `GLIBC_PRIVATE`); exit 1 printing file and version when above max. Export a `checkGlibc(dir, max)` function.
- **Acceptance test:** `scripts/check-glibc.test.ts` (new): a copy of `/bin/sh` in a temp tree: with `max` one minor below its own highest version (read in the test) it fails; with that version it passes. Fails now (no script).
- **Area:** scripts.
- **Files:** `scripts/check-glibc.mjs` (new), `scripts/check-glibc.test.ts` (new).
- **Depends on:** none.

#### BS5: The AppImage check runs the glibc check
- **Source:** integration#0 fix ("loader check ... in addition to the size and Python checks").
- **Current state:** the AppImage branch of `checkContent` (`scripts/check-bundle.mjs:101`) extracts and runs Python only.
- **What to do:** in that branch call `checkGlibc(squashfs-root, glibcMax)`; `main` takes `glibcMax` (default 2.35, the glibc of Ubuntu 22.04) and the CLI `--glibc-max`.
- **Acceptance test:** `scripts/check-bundle.test.ts`: a fake AppImage tree holding a copy of `/bin/sh` and `glibcMax` one minor below its need: `main` fails with a glibc line. Fails now (passes).
- **Area:** scripts.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-bundle.test.ts`.
- **Depends on:** BS4.

---

**Lane 11: E2E harness and release scripts** (stage 1, G_E2E; owns `wdio.conf.mjs` and `e2e/run.mjs`; EH1 before session restore and the persisted interpreter, which are in stage 2)

#### EH1: Each E2E spec starts with empty settings and session
- **Source:** step 6 settings and session persistence (ST1, SR1-SR3, ST8) make specs depend on what the previous spec left; TDD 8.
- **Current state:** `e2e/wdio.conf.mjs:43-55` gives the whole run one data folder (`XDG_DATA_HOME`, `XDG_CONFIG_HOME` under the scratch folder); every spec reuses its WebKit storage and app data, so a recorded session or a remembered interpreter of one spec would reach the next.
- **What to do:** in a `beforeSession` hook, remove everything in the app's folders under the scratch data and config folders (WebKit storage and every store file, whatever names ST1 and SR1 choose) except `runtime/` and `env/` (the 110 MB Python copy is paid once per run). Note it in TDD 8.
- **Acceptance test:** two new specs that run in order, `e2e/isolation-a.spec.mjs` sets `localStorage["stepscope.probe"]` and writes a file `probe.json` (from the spec's Node side) into the app's config folder next to the store files; `e2e/isolation-b.spec.mjs` asserts both are gone and `env/` is still there. Fails now (both survive).
- **Area:** e2e.
- **Files:** `e2e/wdio.conf.mjs`, `e2e/isolation-a.spec.mjs` (new), `e2e/isolation-b.spec.mjs` (new), `docs/TDD.md` 8.
- **Depends on:** none.

#### EH2: E2E runs in English whatever the host language
- **Source:** step 4 lane 7 minor; LG1 adds a language setting.
- **Current state:** the tauri-driver environment (`e2e/wdio.conf.mjs:46-54`) sets no `LANG`; the specs look for "Run" and "Finished".
- **What to do:** an exported `driverEnv(base)` (in `e2e/env.mjs`, used by `wdio.conf.mjs`) that returns `base` with `LANG=C.UTF-8`, `LC_ALL=C.UTF-8`, `LANGUAGE=en`; TDD 8 note.
- **Acceptance test:** `scripts/e2e-env.test.ts` (new): `driverEnv({LANG:"it_IT.UTF-8", LC_ALL:"it_IT.UTF-8", LANGUAGE:"it"})` returns the three English values and keeps the other keys; `wdio.conf.mjs` passes its result to tauri-driver (asserted by reading the config's exported `driverEnv` use). Fails now (no function; the host values reach the driver). A run with an Italian host locale is not possible here (no `it_IT` locale installed).
- **Area:** e2e.
- **Files:** `e2e/wdio.conf.mjs`, `e2e/env.mjs` (new), `scripts/e2e-env.test.ts` (new), `docs/TDD.md` 8.
- **Depends on:** none.

#### EH3: The E2E launcher cleans its scratch folder on Ctrl+C
- **Source:** plan X1 (SIGINT) and the step 7 leftover "e2e scratch left on SIGINT".
- **Current state:** `e2e/run.mjs:87-88` removes the scratch folder (binary and resources, 100 MB or more) and `:68` releases the lock on `exit` only; Node runs no `exit` handler on SIGINT (verified).
- **What to do:** `process.once("SIGINT", () => process.exit(130))` and SIGTERM (143) near the top, so the `exit` handlers run.
- **Acceptance test:** `scripts/e2e-run.test.ts` (new, POSIX only): with stub `npx` (sleeps) and `cargo` (prints a `target_directory`) on PATH and `TMPDIR` under a temp folder, start `node e2e/run.mjs`, wait for the `stepscope-e2e-*` folder, send SIGINT: no scratch folder and no `node_modules/.e2e-build.lock` remain. Fails now.
- **Area:** e2e.
- **Files:** `e2e/run.mjs`, `scripts/e2e-run.test.ts` (new).
- **Depends on:** none.

#### RS1: A release tag must match the app version
- **Source:** TDD 7 (tags `v*`).
- **Current state:** no check.
- **What to do:** `scripts/check-version.mjs <tag> [root]`: reads the version of `package.json`, `package-lock.json` (root entries), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (the `stepscope` entry) and `src-tauri/tauri.conf.json`; exits 1 when they differ from each other or from the tag without `v`.
- **Acceptance test:** `scripts/check-version.test.ts` (new) on temp fixture trees: all 1.0.0 with `v1.0.0` exits 0; `v1.0.1` exits 1; one file at 0.1.0 exits 1 naming it. Fails now (no script).
- **Area:** scripts.
- **Files:** `scripts/check-version.mjs` (new), `scripts/check-version.test.ts` (new).
- **Depends on:** none.

#### RS2: The bundled Python comes from one pinned release
- **Source:** TDD 3 and 5.2 (python-build-standalone 3.13 `install_only_stripped`).
- **Current state:** `scripts/fetch-python.mjs:91` reads `latest-release.json`, so every build may bundle a different Python; the checksum (`:92`) only guards the download.
- **What to do:** a `PBS_RELEASE` constant (the release that main fetches today, read from the marker written at `:84`) used to build the URLs; bumped by hand per release (known-issues line).
- **Acceptance test:** `scripts/fetch-python.test.ts`: the URL built for the pinned release contains the tag and not `latest-release`. Fails now.
- **Area:** scripts.
- **Files:** `scripts/fetch-python.mjs`, `scripts/fetch-python.test.ts`, `docs/known-issues.md`.
- **Depends on:** none.

---

**Lane 12: error codes and discovery** (stage 1, G_RUST_PY; owns `interpreters.rs`, `atomic_write.rs`, `project.rs`, `src/errors.ts` in stage 1)

#### EC1: Interpreter errors carry a code and parameters
- **Source:** integration#11 (stable error codes); "Not in step 5" (translated interpreter errors); decision Q8.
- **Current state:** `src-tauri/src/interpreters.rs:40-72` returns free English text (not found, not usable with the probe reason, unexpected output, too old, timed out), shown verbatim.
- **What to do:** a helper `pub(crate) fn coded(code, params, message) -> String` in `src-tauri/src/interpreters.rs` (a new module would need `lib.rs`, which lane 8 owns in this stage; EC2 and EC3 import it from there; `//NOTE:` says so). It returns the JSON text `{"code":..,"params":{..},"message":".."}`. Codes: `interpreter_not_found {path}`, `interpreter_unusable {path, detail}`, `interpreter_too_old {path, version, min}`, `interpreter_timeout {path}`. Rust tests that matched the text match `message`.
- **Acceptance test:** `src-tauri/tests/interpreters.rs` (or the module tests): a missing path rejects with a JSON text whose `code` is `interpreter_not_found` and `params.path` the path; a fake `python` printing 3.8 gives `interpreter_too_old` with `version` "3.8" and `min` "3.9". Fails now (plain text).
- **Area:** rust.
- **Files:** `src-tauri/src/interpreters.rs`, `src-tauri/tests/interpreters.rs`, `docs/ipc.md`.
- **Depends on:** none.

#### T16: Relative PATH entries are searched for interpreters
- **Source:** Sol verification of step 5, minor 10 (I6/Q4).
- **Current state:** `src-tauri/src/interpreters.rs:147-154` skips a relative `PATH` entry that holds a working Python.
- **What to do:** resolve a relative entry against the app's launch folder; return the absolute executable path without canonicalizing it (Q4 of step 5).
- **Acceptance test:** Rust test: `PATH` contains a relative entry pointing at a real venv's `bin`: discovery returns that venv's executable as an absolute, non-canonicalized path. Fails now (not listed).
- **Area:** rust.
- **Files:** `src-tauri/src/interpreters.rs`, `src-tauri/tests/interpreters.rs`.
- **Depends on:** none.

#### EC3: Save and project-folder errors carry a code
- **Source:** integration#11; decision Q8.
- **Current state:** `src-tauri/src/atomic_write.rs:41,46` and `src-tauri/src/project.rs:28-36` return English text with the OS reason.
- **What to do:** with the EC1 helper: `save_failed {path, detail}` (every user-facing failure of the atomic write) and `project_unreadable {path, detail}`; the OS text stays in `detail`.
- **Acceptance test:** `src-tauri/tests/atomic_write.rs`: a write into a missing folder rejects with code `save_failed` and the path; a project listing of a missing folder rejects with `project_unreadable`. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/atomic_write.rs`, `src-tauri/src/project.rs`, `src-tauri/tests/atomic_write.rs`, `src-tauri/tests/` (project test).
- **Depends on:** EC1.

#### T5: Interpreter probes run from the project root
- **Source:** Sol verification of step 5, major 5 (I5/I6).
- **Current state:** `src-tauri/src/interpreters.rs:46-50`, `src-tauri/src/runner.rs:829-833,959` (the probe call sites only; lane 7 edits `Run::end`, `pip_install`, `pip_cancel`): a pyenv-style shim with `.python-version` and a real CPython 3.12 works when the app starts in the project and is refused (or reported with a wrong version) when it starts elsewhere.
- **What to do:** run the probes of Run and of discovery with the project root as working directory (else the active file's folder), without changing the executable path and with `-I` so no student module is imported.
- **Acceptance test:** Rust test: a fake shim script that runs the Python named in `./.python-version` of its working directory; the app's working directory elsewhere: discovery reports 3.12, `start_run` with the shim finishes, and a `sitecustomize.py`/`encodings` trap in the project root is not imported. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/interpreters.rs`, `src-tauri/src/runner.rs`, `src-tauri/tests/interpreters.rs`.
- **Depends on:** none.

#### EC5: The frontend turns a coded error into a sentence in the UI language
- **Source:** integration#11; PRD criterion 8; decision Q8.
- **Current state:** no frontend code reads coded errors; EC1 and EC3 start sending them.
- **What to do:** `src/errors.ts` with `translateError(e)`: a JSON text with a known `code` gives `t("codes.<code>", params)`; an unknown code gives its `message`; any other value is returned as text. Keys `codes.*` in both files for every code named in this plan: `interpreter_not_found`, `interpreter_unusable`, `interpreter_too_old`, `interpreter_timeout`, `save_failed`, `project_unreadable` (EC1, EC3), `package_spec_invalid` with its reasons (EC2), `run_active`, `install_running` (T2, UP4), `update_failed` (UP4), `env_failed` (EC4). LG4 wires it into the UI and adds the contract test.
- **Acceptance test:** `src/errors.test.ts` (new): `interpreter_too_old` with `version` 3.8 and `min` 3.9 gives the Italian sentence containing 3.9 in Italian and the English one in English; an unknown code gives its message; a plain string and an `Error` give their text. Fails now (no module).
- **Area:** frontend-i18n.
- **Files:** `src/errors.ts` (new), `src/errors.test.ts` (new), `src/i18n/*.json` (`codes.*`).
- **Depends on:** EC1.

---

**Lane 13: session restore, run options and notices** (stage 2, G_UI; owns `controller.ts`, `store.ts`, `session.ts`, `Timeline.tsx` in stage 2)

#### ST6: Run sends the saved options and the file's arguments
- **Source:** PRD F10, F11, F30, F32, F35; plan "Limit not validated (C5)".
- **Current state:** `src/controller.ts:30` `PREVIEW = 100`; `:575-579` send `args: []`, the session `limit`, `primitives: "inline"`, `show_stdlib: false`.
- **What to do:** `run()` sends `preview`, `primitives`, `show_stdlib` from the store, `args` = `splitArgs(settings.args[path])` of the file it runs, and a limit that is not a whole number >= 0 replaced by 10,000 (defence behind ST1). `PREVIEW` goes.
- **Acceptance test:** `src/controller.test.tsx`: with `preview:5, primitives:"heap", showStdlib:true` and `args["/p/main.py"] = 'a "b c"'`, running `/p/main.py` makes `start_run` receive `preview:5, primitives:"heap", show_stdlib:true, args:["a","b c"]`; another file gets `args: []`; `limit:-1`, `1.5` or `NaN` send 10,000. Fails now.
- **Area:** frontend-controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** ST3, ST4.

#### SR2: Saved tabs reopen at start
- **Source:** PRD F45; decision Q10.
- **Current state:** `initTabs` (`src/controller.ts:55-65`) builds the sample tab; `load` (`:122-133`) calls `remember`, which reorders the recent files.
- **What to do:** in `initTabs`, under Tauri and with a session record: open the recorded paths in order with the same read as `load` but without `remember`; activate the recorded active tab; skip a missing or unreadable file and show one banner with the count (`errors.sessionSkipped`); if no tab opens, the sample tab. No run starts. SR1's recording starts only after the restore finished, so the sample state at start never overwrites the record. A file outside `$HOME` reopens only if the fs scope allows it (`src-tauri/capabilities/default.json` reads `$HOME/**` plus dialog picks of the same launch): such tabs are skipped at every start; a known-issues line says so.
- **Acceptance test:** `src/controller.test.tsx`: a record with 3 paths, one missing: 2 tabs in order, the recorded active tab selected, `recent` unchanged, one banner naming 1 skipped file, `start_run` not called, `run` null; restart round trip: start with a record, let the restore and the debounce finish, start again: the same tabs come back and the stored record is unchanged (before the restore it is never replaced by the sample state). Fails now (one sample tab, and the record is removed).
- **Area:** frontend-session.
- **Files:** `src/controller.ts`, `src/session.ts`, `src/controller.test.tsx`, `src/i18n/*.json`, `docs/known-issues.md`.
- **Depends on:** SR1, EH1.

#### SR3: The project folder and the pinned entry come back at start
- **Source:** PRD F45; step 5 Q16; decision Q10.
- **Current state:** `project` is set only by `openFolder` (`src/controller.ts:157-170`).
- **What to do:** at restore, call `list_project_files` for the recorded root; on success set `project` (no dialog) and the entry when its file still exists, else entry null; on failure no project, counted in the SR2 banner.
- **Acceptance test:** `src/controller.test.tsx`: a record with root `/p` and entry `/p/main.py`: the store has both and `list_project_files` was called once; root rejected: no project and the banner counts it; entry missing: project kept, `entry === null`. Fails now.
- **Area:** frontend-session.
- **Files:** `src/controller.ts`, `src/session.ts`, `src/controller.test.tsx`.
- **Depends on:** SR1, EH1.

#### LG4: Coded errors are shown in the UI language
- **Source:** integration#11; PRD criterion 8; decision Q8.
- **Current state:** `report()` (`src/controller.ts:32-34`) and the `error` event (`:455-456`) store the raw text; `src/panels/Packages.tsx:39,56,58` shows rejections raw. EC5 gives `translateError` and the `codes.*` keys.
- **What to do:** `report()`, the `error` event and the Packages rejections go through `translateError`. A contract test reads every code passed to the Rust helper and to the inline coded texts (`coded("<code>"` and `"code":"<code>"` in `src-tauri/src/*.rs`) and requires `codes.<code>` in both languages. `docs/ipc.md` documents the coded rejection format.
- **Acceptance test:** `src/controller.test.tsx`: a rejected `start_run` with `{"code":"interpreter_too_old","params":{"path":"/x","version":"3.8","min":"3.9"},..}` shows the Italian sentence in Italian and the English one in English; a rejected `pip_install` with `install_running` in Packages likewise; a plain string still shows verbatim. `src/errors.contract.test.ts` (new): removing `codes.run_active` from `it.json` fails it. Fails now (the JSON text is shown; no contract test).
- **Area:** frontend-i18n.
- **Files:** `src/controller.ts`, `src/panels/Packages.tsx`, `src/controller.test.tsx`, `src/errors.contract.test.ts` (new), `docs/ipc.md`.
- **Depends on:** EC5.

#### LG5: Timeline notices: F8 with no breakpoints, true texts during a live run
- **Source:** step 4 lane 4 minors and Q16 (E4 notice); "Not in step 5" (step 6).
- **Current state:** `jumpBreakpoint` returns silently without breakpoints (`src/controller.ts:799-801`); "No caller to step out to" and "No next breakpoint hit" show during a live run where the target is only not traced yet; `notice` is a plain string (`src/store.ts:102`) rendered with `t(notice)`, and the `role="status"` node mounts already holding its text (`src/timeline/Timeline.tsx:135-142`); the comment at `Timeline.tsx:133` ("at least the old 7 rem") is stale.
- **What to do:** type `notice` as a union of its keys; keep the status node mounted and empty; `timeline.notice.noBreakpoints` for F8/Shift+F8 with none set; during a live run use `timeline.notice.notYet` instead of the two false texts; fix the comment.
- **Acceptance test:** `src/controller.test.tsx`: F8 with no breakpoints sets `noBreakpoints`; step out in a live run with no traced caller sets `notYet`, not `stepOut`; `Timeline.test.tsx`: the status node exists before any notice. A mistyped key fails `tsc`. Fails now.
- **Area:** frontend-timeline.
- **Files:** `src/store.ts`, `src/controller.ts`, `src/timeline/Timeline.tsx`, tests, `src/i18n/*.json` (`timeline.notice.*`).
- **Depends on:** none.

---

**Lane 14: settings: appearance, shortcuts, interpreter** (stage 2, G_UI; owns `SettingsDialog.tsx`, `settings.ts`, `main.tsx`, `InterpreterSelect.tsx`, `InterpreterDialog.tsx`, `src/interpreters.ts` in stage 2)

#### AP1: Language setting
- **Source:** PRD F40; decision Q6.
- **Current state:** LG1 gives `setLanguage`; nothing lets the user pick or keeps the choice.
- **What to do:** an Appearance section with Language (System, English, Italiano); Save applies it at once with `setLanguage` and stores it; `main.tsx` applies the saved language before the first render.
- **Acceptance test:** `SettingsDialog.test.tsx`: choose Italiano and Save: the Run button reads "Esegui" without reload and `set("language","it")` ran; a load with `language:"en"` on an it-IT system renders "Run". Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/SettingsDialog.tsx`, `src/components/SettingsDialog.test.tsx`, `src/main.tsx`, `src/i18n/*.json`.
- **Depends on:** LG1, ST2.

#### AP2: Theme and editor font size settings
- **Source:** PRD F41; decisions Q2, Q7.
- **Current state:** TH1 and TH3 give `applyTheme` and `setEditorFontSize`; no controls.
- **What to do:** Theme (System, Light, Dark) and Editor font size (10-24) in Appearance; Save applies and stores them; `main.tsx` applies the saved theme before the first render (no flash).
- **Acceptance test:** `SettingsDialog.test.tsx`: choose Dark and Save: `<html data-theme="dark">`; font 16 and Save: `setEditorFontSize(16)` ran; 30 disables Save. A load with `theme:"dark"` sets the attribute before `createRoot` renders. Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/SettingsDialog.tsx`, `src/components/SettingsDialog.test.tsx`, `src/main.tsx`, `src/i18n/*.json`.
- **Depends on:** TH1, TH3, ST2.

#### ST7: The shortcuts list in the settings dialog
- **Source:** PRD F44; TDD 6.4; decision Q4.
- **Current state:** `src/shortcuts.ts` has the actions (`ShortcutAction`, `:4`) but no labels or key text; the list is shown nowhere.
- **What to do:** a `SHORTCUTS` table in `shortcuts.ts` (action, label key, key text) with one row for every `ShortcutAction`; the Shortcuts section renders it read-only.
- **Acceptance test:** `src/shortcuts.test.ts`: every `ShortcutAction` (exported list) has a row; `SettingsDialog.test.tsx`: the list shows every row, including "Alt+→" for step over and "F8". Fails now.
- **Area:** frontend-settings.
- **Files:** `src/shortcuts.ts`, `src/shortcuts.test.ts`, `src/components/SettingsDialog.tsx`, `src/components/SettingsDialog.test.tsx`, `src/i18n/*.json`.
- **Depends on:** ST2.

#### ST8: The interpreter choice is remembered across restarts
- **Source:** step 5 Q2 ("session only until F42"); PRD F14, F42; decision Q3.
- **Current state:** `store.interpreter` (`src/store.ts:107`) is set by `InterpreterSelect` and `InterpreterDialog` and lost at exit.
- **What to do:** save `interpreter` when it changes, load it at start (ST1); no detection at start (step 5 Q3). The selector shows a loaded custom path as the custom entry; the dialog shows the current interpreter read-only in the Run section.
- **Acceptance test:** choosing a custom path calls `set("interpreter", path)`; a start with `{interpreter:"/x/python"}` has `useApp.interpreter === "/x/python"`, the select shows it, and `list_interpreters` is not called; choosing Stepscope stores null. Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/InterpreterSelect.tsx`, `src/components/InterpreterDialog.tsx`, `src/settings/settings.ts`, `src/components/SettingsDialog.tsx`, tests.
- **Depends on:** ST1, EH1.

#### T12: The last custom interpreter path is kept when another one is chosen
- **Source:** Sol verification of step 5, minor 6 (U2/Q3).
- **Current state:** `src/components/InterpreterSelect.tsx:19-23,40`, `InterpreterDialog.tsx:13-21`: switching to Stepscope lost a custom path not found by detection.
- **What to do:** keep the custom path apart from the active choice (`customInterpreter`, saved with ST1's settings), listed once (not twice when detection also finds it); cancelling a replacement leaves it.
- **Acceptance test:** `InterpreterSelect.test.tsx`: choose custom `/x/python`, switch to Stepscope, then to a detected one, then back to the custom entry: Run receives `/x/python`; cancelling the custom dialog keeps it; a detected path equal to it is listed once. Fails now.
- **Area:** frontend-settings.
- **Files:** `src/components/InterpreterSelect.tsx`, `src/components/InterpreterDialog.tsx`, `src/interpreters.ts`, tests.
- **Depends on:** ST8.

---

**Lane 15: top bar and update dialog** (stage 2, G_E2E; owns `TopBar.tsx`, `App.test.tsx` and the new `UpdateDialog.tsx`, `src/update.ts` in stage 2)

#### T10: Save and Recent stay visible at 1000x640
- **Source:** Sol verification of step 5, minor 4.
- **Current state:** `src/components/TopBar.tsx:70-121,135`: at 1000x640 with three tabs and an exception badge, Save was cut and Recent hidden.
- **What to do:** only the tab strip scrolls (min-width 0, overflow-x auto); the file commands keep their size.
- **Acceptance test:** `e2e/topbar.spec.mjs` (new): window 1000x640, three tabs open, a run with an uncaught exception: the Save and Recent buttons are displayed and clickable (WebDriver `isClickable`) without scrolling the bar. Fails now.
- **Area:** frontend-shell.
- **Files:** `src/components/TopBar.tsx`, `e2e/topbar.spec.mjs` (new), `docs/manual-checks.md` (its section, see DOC3).
- **Depends on:** none.

#### CA1: "Preparing environment" while Run waits for the venv
- **Source:** "Not in step 5" (step 6).
- **Current state:** while `starting` is set and no run exists the badge shows nothing (`src/components/TopBar.tsx:59`, `:123-133`); the first Run copies about 110 MB.
- **What to do:** badge `status.preparing` in that state.
- **Acceptance test:** `src/App.test.tsx`: with `start_run` held on a deferred promise, the badge reads "Preparing environment" (and the Italian text in Italian); after it resolves the badge is gone. Fails now.
- **Area:** frontend-shell.
- **Files:** `src/components/TopBar.tsx`, `src/App.test.tsx`, `src/i18n/*.json`.
- **Depends on:** none.

#### CA4a: The Run tooltip names the file that will run
- **Source:** step 4 Q12 (decided, not built).
- **Current state:** `src/components/TopBar.tsx:136`: `${t("top.run")} (Ctrl+Enter)`.
- **What to do:** the title names the pinned entry, else the active tab (`top.runFile`).
- **Acceptance test:** `src/App.test.tsx`: with `a.py` active the Run title contains "a.py"; after pinning `main.py` it contains "main.py". Fails now.
- **Area:** frontend-shell.
- **Files:** `src/components/TopBar.tsx`, `src/App.test.tsx`, `src/i18n/*.json`.
- **Depends on:** none.

#### UP7: Update badge and dialog: version, notes, install and restart, Later
- **Source:** PRD F43, criterion 10; TDD 7; decisions Q11, Q12.
- **Current state:** no update UI; the top bar has the settings button only (`src/components/TopBar.tsx:144`).
- **What to do:** `src/update.ts` calls `get_update_status` once; when an update is known the top bar shows a badge; the badge renders `UpdateDialog` (on `Modal`, mounted from the top bar, so `App.tsx` is not touched): version, notes, "Install and restart" (calls `install_update`, shows progress, then the error through `translateError` of EC5) and "Later". Keys `update.*`.
- **Acceptance test:** `src/components/UpdateDialog.test.tsx` (new): status 1.0.1 shows the badge; the dialog shows "1.0.1" and the notes; Later closes it without a call; Install calls `install_update` once; a rejected install with `update_failed` shows the translated text; a rejected status call shows no badge and no error. Fails now.
- **Area:** frontend-updater.
- **Files:** `src/update.ts` (new), `src/components/UpdateDialog.tsx` (new), `src/components/UpdateDialog.test.tsx` (new), `src/components/TopBar.tsx`, `src/i18n/*.json` (`update.*`).
- **Depends on:** UP3, UP4, EC5.

#### UP8: Install waits for saved files; deb and rpm get the release address
- **Source:** decisions Q13, Q14; TDD 7 (deb and rpm: notice with the link).
- **Current state:** UP7's dialog always offers Install.
- **What to do:** while a tab is dirty, Install is disabled with `update.saveFirst`; when `installable` is false, the dialog shows the release page address with a Copy button instead of Install.
- **Acceptance test:** `src/components/UpdateDialog.test.tsx`: a dirty tab disables Install and shows the hint, saving enables it; `installable:false` shows the address, Copy writes it to the clipboard (mocked), and there is no Install button. Fails now.
- **Area:** frontend-updater.
- **Files:** `src/components/UpdateDialog.tsx`, `src/components/UpdateDialog.test.tsx`, `src/i18n/*.json` (`update.*`).
- **Depends on:** UP7.

---

**Lane 16: console, Problems, sidebar and banner layout** (stage 2, G_E2E; owns `App.tsx`, `InputField.tsx`, `Problems.tsx`, `FileTree.tsx` in stage 2)

#### T6: A long prompt can be read with the keyboard in WebKit
- **Source:** Sol verification of step 5, major 6 (S7).
- **Current state:** `src/panels/InputField.tsx:58-63` (prompt area `max-h-28`, no `tabIndex`): in WebKit at 1000x640 with the panel at its minimum, Shift+Tab skipped the prompt and PageDown left its scroll at 0.
- **What to do:** when the prompt overflows, the prompt area gets `tabIndex=0`, `role="region"` and an accessible name (`console.prompt`); the reply field keeps the initial focus.
- **Acceptance test:** `e2e/prompt-keyboard.spec.mjs` (new, real WebKitGTK): window 1000x640, divider dragged to its minimum, a program asks `input()` with a 30-line menu: from the reply field Shift+Tab focuses the prompt, PageDown until the last option is in view (its rect inside the prompt's rect), Tab back to the field, type and Enter: the program receives the value. Fails now (Shift+Tab skips the prompt).
- **Area:** frontend-console.
- **Files:** `src/panels/InputField.tsx`, `e2e/prompt-keyboard.spec.mjs` (new), `src/i18n/*.json` (`console.prompt`), `docs/manual-checks.md` (its section, see DOC3).
- **Depends on:** none.

#### CA7: A multi-line prompt leaves room for the console
- **Decided (coordinator, 6/12):** no layout change, the 60 px acceptance is dropped, and the limit is recorded in `docs/known-issues.md`. The text below is the original point and is not built; the code on `wip/step67-lane16-CA7` is not used.
- **Source:** step 5 lane 4 minor (S7): the console shrinks to about 16 px at the default panel height.
- **Current state:** the prompt area is capped at `max-h-28` (`src/panels/InputField.tsx:60`) whatever the panel height.
- **What to do:** cap it at 40% of the bottom panel instead of a fixed height.
- **Acceptance test:** `e2e/prompt-keyboard.spec.mjs`: at 1000x640 with the default panel height and a 6-line prompt, the console output area is at least 3 lines tall (60 px). Fails now (about 16 px).
- **Area:** frontend-console.
- **Files:** `src/panels/InputField.tsx`, `e2e/prompt-keyboard.spec.mjs`.
- **Depends on:** T6.

#### T14: The first traceback line of the selected problem is readable at the minimum height
- **Source:** Sol verification of step 5, minor 8 (S9).
- **Current state:** `src/panels/Problems.tsx:148-163`: at the minimum height with 1,200 groups, 6.2 px of a 20 px traceback line showed.
- **What to do:** put Copy beside the traceback (not above it) and reserve at least one full line for the traceback text.
- **Acceptance test:** `e2e/problems-layout.spec.mjs` (new): a program with 1,200 distinct uncaught-in-thread problems (or caught groups), divider at its minimum, select one: the first traceback line's rect is fully inside the detail area and Copy is visible, with the list not scrolled and no extra `get_problems` page requested. Fails now.
- **Area:** frontend-panels.
- **Files:** `src/panels/Problems.tsx`, `e2e/problems-layout.spec.mjs` (new), `docs/manual-checks.md` (its section, see DOC3).
- **Depends on:** none.

#### CA3: The sidebar lists a file saved into the project
- **Source:** "Not in step 5" (step 6), F3 candidate.
- **Current state:** `src/components/FileTree.tsx:38-40` reloads the listing only when `root` changes; `saveTab` (`src/controller.ts:241`) does not refresh it.
- **What to do:** `FileTree` reloads the listing (`loadProjectFiles(root)`) when an open tab's path is inside the root and not in the listing.
- **Acceptance test:** `src/components/FileTree.test.tsx` (new; `App.test.tsx` belongs to lane 15 in this stage): with project `/p` open, Save As of a new tab to `/p/new.py`: `list_project_files` is called again and the sidebar shows `new.py`; a save outside `/p` causes no call. Fails now.
- **Area:** frontend-sidebar.
- **Files:** `src/components/FileTree.tsx`, `src/components/FileTree.test.tsx` (new).
- **Depends on:** none.

#### T11: The reason a Python is refused is readable
- **Source:** Sol verification of step 5, minor 5 (Q5).
- **Current state:** `src/App.tsx:102-104`: at 1000x640 the banner for Python 3.8 showed only the start of the path, not the 3.9 minimum.
- **What to do:** the banner wraps long paths (`break-words`/`overflow-wrap:anywhere`) and scrolls vertically past a few lines.
- **Acceptance test:** `e2e/banner.spec.mjs` (new): choose a custom interpreter with a 200-character path that does not exist, Run: the whole banner text is displayed (its `scrollWidth <= clientWidth`, the path's last segment visible). Fails now.
- **Area:** frontend-shell.
- **Files:** `src/App.tsx`, `e2e/banner.spec.mjs` (new), `docs/manual-checks.md` (its section, see DOC3).
- **Depends on:** none.

---

**Lane 17: editor clicks, first view, README and changelog** (stage 2, G_UI; owns `Editor.tsx`, `Viz.tsx`, `browser-check.mjs`, `README.md`, `CHANGELOG.md` in stage 2)

#### H10: A press released outside the editor does not jump later
- **Source:** Step 4 fix lane minor (E5, stale `pressed`); "Not in step 5" (step 8).
- **Current state:** `pressed` is set at `src/editor/Editor.tsx:322` and cleared only by the next mouse-down or mouse-up inside the editor (`:310-313`, `:326-328`); a press released outside Monaco leaves it set, and the next mouse-up Monaco sees jumps to the old line.
- **What to do:** clear `pressed` on the editor's mouse-leave and on a window `pointerup` and `blur` (listeners removed on dispose).
- **Acceptance test:** `src/editor/Editor.test.tsx` (fake editor): mouse-down on line 5 during a run, mouse-leave, then a mouse-up on line 9 with an empty selection: `find_step` is not called. Fails now (asks for line 5).
- **Area:** frontend-editor.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.test.tsx`.
- **Depends on:** none.

#### H11: Right and middle clicks do not jump
- **Source:** Step 4 fix lane candidate (E5).
- **Current state:** `onMouseDown`/`onMouseUp` (`src/editor/Editor.tsx:310-330`) ignore the button.
- **What to do:** set `pressed` only for `e.event.leftButton`; ignore the mouse-up of another button.
- **Acceptance test:** `src/editor/Editor.test.tsx`: right and middle clicks (`rightButton`/`middleButton` true) call no `find_step`; a left click still jumps. Fails now.
- **Area:** frontend-editor.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.test.tsx`.
- **Depends on:** H10.

#### H16: The first view of a run is readable
- **Source:** Step 8 "Fit readability"; decision Q19.
- **Current state:** the automatic fit on the first state of a run (`src/viz/Viz.tsx:220-225`) uses the whole-heap rule of the button (`clampZoom(min(1, vw/w, vh/h))`, `:212-218`): the 621 grid opens at 8%.
- **What to do:** the first state of a run opens at `max(fit, 30%)` anchored top left; the Fit button is unchanged; positions do not change (F34).
- **Acceptance test:** browser-check, new section: the 621 grid opens at 30% with the first frame in view, and Fit then gives about 8%; a small heap opens at its fit. Fails now (opens at 8%).
- **Area:** frontend-viz.
- **Files:** `src/viz/Viz.tsx`, `scripts/browser-check.mjs`.
- **Depends on:** none.

#### DOC1: README explains download, install and updates for unsigned builds
- **Source:** PRD section 9 (SmartScreen, macOS), N10; TDD 10 step 7; integration#12; decisions Q11, Q14, Q15.
- **Current state:** `README.md:1-7`: name, status, license.
- **What to do:** English sections: Download (file per platform: NSIS `.exe`, DMG for Apple Silicon and Intel, AppImage, deb, rpm); Windows (SmartScreen: "More info", then "Run anyway"); macOS (first open blocked: System Settings > Privacy & Security > "Open Anyway"; ad hoc signed, not notarized); Linux AppImage (FUSE 2: `libfuse2t64` on Ubuntu 24.04, or `--appimage-extract-and-run`), deb (`sudo apt install ./file.deb`) and rpm (`sudo dnf install ./file.rpm`), which are not updated by the app; Updates (checked once per start, the only automatic connection, no telemetry); Python not needed.
- **Acceptance test:** `scripts/readme.test.ts` (new): README contains "Run anyway", "Open Anyway", "libfuse2t64", "--appimage-extract-and-run", "apt install", "dnf install", "telemetry". Fails now.
- **Area:** docs.
- **Files:** `README.md`, `scripts/readme.test.ts` (new).
- **Depends on:** none.

#### DOC2: CHANGELOG.md has the 1.0.0 section
- **Source:** decision Q15 (release notes from the changelog); the update dialog shows these notes (UP7).
- **Current state:** no changelog.
- **What to do:** `CHANGELOG.md` (Keep a Changelog style) with `## 1.0.0` listing the PRD features in English.
- **Acceptance test:** `scripts/readme.test.ts`: `CHANGELOG.md` has a `## 1.0.0` heading followed by at least one bullet. Fails now.
- **Area:** docs.
- **Files:** `CHANGELOG.md` (new), `scripts/readme.test.ts`.
- **Depends on:** none.

---

**Lane 18: Rust env, pip gating and env errors** (stage 2, G_RUST_PY; owns `pyenv.rs`, `interpreters.rs` and the `runner.rs` functions `start`, `pip_install` entry and `shutdown` in stage 2; new tests at the end of `tests/packages.rs`)

#### T7: Closing during the venv bootstrap ends it before the lock is released
- **Source:** Sol verification of step 5, minor 1 (I3).
- **Current state:** `src-tauri/src/pyenv.rs:96-106,223-256`, `src-tauri/src/runner.rs:767-781`: reopening at once after closing during the bootstrap showed two venv/ensurepip trees on the same env.
- **What to do:** at shutdown, block new preparations, then wait for (or kill and reap) the bootstrap processes before `env.lock` is released.
- **Acceptance test:** `src-tauri/tests/pyenv.rs`: a held bootstrap (a fake Python whose `-m venv` waits on a file) in Runner A, `shutdown` A while it waits, then Runner B's `ensure_env`: B does not start writing until A's process has exited (B's first write is after A's process exit time). Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/src/runner.rs`, `src-tauri/tests/pyenv.rs`.
- **Depends on:** none.

#### T2: Two app instances cannot run pip and a Stepscope run on one venv at once
- **Source:** Sol verification of step 5, major 2 (K3/Q9).
- **Current state:** `src-tauri/src/runner.rs:661-676,800-806`, `src-tauri/src/pyenv.rs:207-211`: two real instances on one data folder allowed Run during pip and pip during Run; two Runner processes allowed two installs at once.
- **What to do:** a per-env use lock file, separate from `env.lock`: shared from the start to the exit of a run that uses the Stepscope Python, exclusive from the start of pip to its exit and cleanup. A conflict is refused at once (no waiting) with the coded errors `run_active` and `install_running` (EC1 helper). A run with a user interpreter takes no lock.
- **Acceptance test:** `src-tauri/tests/packages.rs` with two `Runner`s on one data folder: install in A refuses Run (Stepscope) in B; a Stepscope run in A refuses install in B; install in A refuses install in B; a run with a user venv in B is allowed; after Stop or Cancel each refused action works. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/runner.rs`, `src-tauri/src/pyenv.rs`, `src-tauri/tests/packages.rs`.
- **Depends on:** T7, EC1.

#### CA6: Installing right after a run finished is not refused
- **Source:** step 5 lane 1 candidate.
- **Current state:** `pip_install` refuses while `Run::is_live` (`src-tauri/src/runner.rs:670`), which stays true until the process exit is reaped although the UI already shows `done`; the K3 test uses a retry loop as a workaround.
- **What to do:** when the current run is `done`, wait for its exit with the existing bounded wait (`EXIT_WAIT`) before deciding.
- **Acceptance test:** `src-tauri/tests/packages.rs` (new test at the end): a program whose process outlives the `done` event by 1 s (an `atexit` sleep if the tracer emits `done` before the `atexit` handlers, else a child the process waits for; the developer shows the event order in the commit), install called at the `done` event: refused in 10 of 10 runs before the change, accepted in 10 of 10 after; the K3 test drops its retry loop.
- **Area:** rust.
- **Files:** `src-tauri/src/runner.rs`, `src-tauri/tests/packages.rs`.
- **Depends on:** T2.

#### CA8: A half-copied runtime folder is removed
- **Source:** step 5 lane 1 minor (interrupted first copy leaves up to about 110 MB).
- **Current state:** `src-tauri/src/pyenv.rs:150` copies into `python.tmp-<pid>` and never cleans one left by a killed process.
- **What to do:** under `env.lock`, before copying, remove `python.tmp-*` folders whose pid is not alive.
- **Acceptance test:** `src-tauri/tests/pyenv.rs`: a `runtime/<v>/python.tmp-999999` folder (dead pid) is gone after `ensure`; one with the test's own pid stays. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/tests/pyenv.rs`.
- **Depends on:** none.

#### EC4: A failed environment preparation carries a code
- **Source:** integration#11; PRD criterion 8; decision Q8 (a student meets it on the first Run).
- **Current state:** `src-tauri/src/pyenv.rs` returns English text for venv, ensurepip and copy failures; `start_run` passes it to the banner.
- **What to do:** with the EC1 helper: `env_failed {step, detail}` (`step` one of `copy`, `venv`, `ensurepip`, `lock`), the OS or Python text in `detail`.
- **Acceptance test:** `src-tauri/tests/pyenv.rs`: a fake bundled Python whose `-m venv` exits 1 makes `ensure` reject with code `env_failed` and step `venv`. Fails now (plain text).
- **Area:** rust.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/tests/pyenv.rs`.
- **Depends on:** EC1.

---

**Lane 19: Rust tests, package codes, strings and doc pass** (stage 2, G_RUST_PY; owns `packages.rs`, `src/i18n/i18n.test.ts` in stage 2; H18 last)

#### H7: Rust timing tests wait for the condition, not a fixed sleep
- **Source:** Phase C "Timing-based tests"; "Not in step 5" (step 8).
- **Current state:** fixed sleeps stand in for ordering in `src-tauri/tests/runner.rs` (`:1079`, `:1116`, `:1150`, `:1169`, `:1206`, `:1539`, `:1650`, `:1700`, `:1755`, `:1767-1770`; lines move after stage 1).
- **What to do:** replace each by a bounded poll of the condition it guesses (a file, `is_live()` false, `stopping` set, an event seen), as `wait_for_file` does.
- **Acceptance test:** for each converted test, its mutant (the `st.stopping` check in `end`, the `reads` guard in `query_with`, and the others named in the commit) fails 5 of 5 runs under `taskset -c 0 nice -n 19`; unmutated, the tests pass 20 of 20. The commit lists the mutants.
- **Area:** rust tests.
- **Files:** `src-tauri/tests/runner.rs`.
- **Depends on:** none.

#### EC2: Package-name errors carry a code
- **Source:** integration#11; "Not in step 5" (translated pip errors); decision Q8.
- **Current state:** `src-tauri/src/packages.rs:33-56` returns English text for refused specs (K1).
- **What to do:** with the EC1 helper: `package_spec_invalid {spec, reason}` with a fixed set of reasons (`empty`, `too_long`, `option`, `url_or_path`, `marker`, `name`). pip's own output stays verbatim.
- **Acceptance test:** unit tests in `src-tauri/src/packages.rs` (`tests/packages.rs` gets new tests from lane 18 in this stage): the spec check of `"-r x"` rejects with code `package_spec_invalid` and reason `option`; a 201-character spec gives `too_long`. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/packages.rs`.
- **Depends on:** EC1.

#### T19: The cancel tests do not depend on the caller's pip settings
- **Source:** Sol verification of step 5, minor 13.
- **Current state:** `src-tauri/tests/packages.rs:165-176` (`hang_pip`): with `PIP_NO_INDEX=1` in the parent, 2 of 8 tests failed because pip exited before the cancel.
- **What to do:** `hang_pip` clears the inherited `PIP_*` settings of the child and points it only at the loopback test index.
- **Acceptance test:** `PIP_NO_INDEX=1 cargo test --test packages` passes all tests with no external network. Fails now (2 failures).
- **Area:** rust tests.
- **Files:** `src-tauri/tests/packages.rs`.
- **Depends on:** none.

#### LG6: No missing strings in either language, dynamic keys included
- **Source:** PRD criterion 8; `docs/known-issues.md:51` (dynamic keys untested).
- **Current state:** `src/i18n/i18n.test.ts` checks parity and literal `t("...")` keys only; dynamic families are unchecked: `status.done.${status}` (`TopBar.tsx:132`), `problems.${kind}` (`Problems.tsx:139`), `viz.genState.${state}` (`objects.tsx:310`), the notice keys.
- **What to do:** test each dynamic family against its type union; render `App` (with a run, Problems and the settings dialog open) in Italian and in English with `fallbackLng: false` and fail on any text equal to a key. Remove the known-issues line.
- **Acceptance test:** deleting `status.done.crashed` from `it.json` fails the test; deleting any key used by the rendered App fails it. Fails now (deleting the dynamic key passes).
- **Area:** frontend-i18n tests.
- **Files:** `src/i18n/i18n.test.ts`, `docs/known-issues.md`.
- **Depends on:** none.

#### H18: The stale doc entries and the command tables are corrected
- **Source:** "Not in step 5" doc pass (step 8); Phase C and Step 4 notes; decision Q23.
- **Current state:** `docs/known-issues.md:115` "No UI code reads `exceptions.traceback`" is false (`src/panels/Problems.tsx:77` uses `get_traceback`); `:52` F8/Shift+F8 and `:39` 8 KB decoding gaps are covered; "The tests skip when run as root" is true only for the real-permission tests; the TDD 5.1 table (`docs/TDD.md:235-252`) lacks `get_problems`, `get_traceback`, `locate_call`, `list_project_files` (and now the two update commands); `docs/ipc.md:15` lists the `N = 0` commands without three of them; the Step 8 text still calls layout retention a problem.
- **What to do:** fix those lines; add the conda known-issues entry (Q23); remove from the "Step 8" section what this run closed.
- **Acceptance test:** `src/trace/tables.contract.test.ts` extended: each command of `lib.rs` `invoke_handler` appears in the TDD 5.1 table and in `docs/ipc.md`. Fails now (four commands missing).
- **Area:** docs.
- **Files:** `docs/known-issues.md`, `docs/TDD.md`, `docs/ipc.md`, `docs/plan-next-steps.md`, `src/trace/tables.contract.test.ts`.
- **Depends on:** none (last in the lane).

---

**Lane 20: tracer viewers, iteration end, manual checks, update test** (stage 2, G_PY; the numpy/pandas job of PY_FULL; owns `viewers.py` and `tracer.py` in stage 2; DOC3 and UT1 touch only docs and scripts)

#### T4: Section enumeration of an array does work bounded by the stored sections
- **Source:** Sol verification of step 5, major 4 (V2).
- **Current state:** `tracer/stepscope_tracer/viewers.py:245-251`: `itertools.product` over the leading axes builds the indices before the 2,048-cell limit; a broadcast view with 32 bytes of data allocated about 40 MB to store 512 sections.
- **What to do:** generate only the admitted indices, in C order, stopping at the limit.
- **Acceptance test:** `tracer/tests/test_libs.py` (numpy): broadcast views with a leading axis of 10,000 and of 1,000,000: the indices and values of all stored sections are correct and equal for both, and the peak allocation (`tracemalloc`) differs by less than 1 MB between them. Fails now (the second allocates tens of MB more).
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`.
- **Depends on:** none.

#### T15: NumPy integers inside object cells keep all their digits
- **Source:** Sol verification of step 5, minor 9 (V3).
- **Current state:** `tracer/stepscope_tracer/viewers.py:145-160`: an `object` ndarray, DataFrame or Series cell holding `np.uint64(9223372036854775809)` shows `<uint64>`.
- **What to do:** convert NumPy integer scalars to `int` before the existing exact-decimal rule; a lone numpy scalar keeps its own card (F29 rule).
- **Acceptance test:** `tracer/tests/test_libs.py` with real numpy and pandas: mixed `object` ndarray, DataFrame column and Series, and an `object` index, holding that value: the payload has the string "9223372036854775809" in each. Fails now.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/viewers.py`, `tracer/tests/test_libs.py`.
- **Depends on:** none.

#### CA5: The end of an iteration is not a problem
- **Source:** step 5 lane 6 candidates; reproduced by the candidates scout on 3.14.
- **Current state:** `async for` over an async generator leaves a caught `StopAsyncIteration` row; `for x in g()` where `g` returns 5 leaves a caught `StopIteration('5')` row: fake Problems entries and caught marks in ordinary programs.
- **What to do:** record no row for the exception that ends a `for` over a generator (FOR_ITER) or an `async for` (END_ASYNC_FOR), as S8 did for `yield from` and `await`.
- **Acceptance test:** `tracer/tests/test_exceptions.py`: the two programs leave no `exceptions` rows, on every supported version (PY_FULL); an explicit `next(g)` past the end that is caught still records its row. Fails now.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_exceptions.py`.
- **Depends on:** none.

#### DOC3: A written list of the checks done by hand on Windows and macOS
- **Source:** decision Q17 (Windows E2E by hand); TDD 8 (macOS checklist before each release); user action A7 (testers).
- **Current state:** the E2E specs are WebdriverIO code (`e2e/*.spec.mjs`); no document a tester can follow.
- **What to do:** `docs/manual-checks.md`: one section per spec with its steps and expected result in plain English, grouped under fixed headings ("Run and editor", "Top bar and updates", "Console and panels"), plus the macOS list of TDD 8 (Cmd+Q and Dock Quit with an unsaved tab, detached child and Stop) and the update check of A6. Lanes 15 and 16 add their specs' sections when they merge (the test below fails the full gate otherwise).
- **Acceptance test:** `scripts/manual-checks.test.ts` (new): every `e2e/*.spec.mjs` file name appears in the document and the macOS section names Cmd+Q. Fails now (no document).
- **Area:** docs.
- **Files:** `docs/manual-checks.md` (new), `scripts/manual-checks.test.ts` (new).
- **Depends on:** none.

#### UT1: A script prepares the throwaway update-test repository
- **Source:** decision Q16; PRD criterion 10; user action A6.
- **Current state:** proving an update on GitHub needs two versions with another endpoint and key; by hand that means editing five version sources, the endpoint and the key for each tag, and RS1's version check refuses a mismatch.
- **What to do:** `scripts/prepare-update-test.mjs <checkout> <version> <owner/repo> <pubkey file>`: sets the version in the five sources RS1 reads (the locks through `npm install --package-lock-only` and `cargo update -p stepscope --offline`), the updater endpoint to `https://github.com/<owner/repo>/releases/latest/download/latest.json` and the public key. The orchestrator runs it on a scratch clone and pushes `v0.0.1`, then `v0.0.2`, to the test repository; the user only makes the key, sets its secrets and publishes the drafts.
- **Acceptance test:** `scripts/prepare-update-test.test.ts` (new) on a temp copy of the manifests: after running with `0.0.2`, `check-version.mjs v0.0.2 <copy>` exits 0, the endpoint contains the test repository and the key equals the file. Fails now (no script).
- **Area:** scripts, release.
- **Files:** `scripts/prepare-update-test.mjs` (new), `scripts/prepare-update-test.test.ts` (new).
- **Depends on:** RS1.

---

**Lane 21: CI workflow** (stage 2, FE only; + actionlint + a push run; owns `.github/workflows/ci.yml` and `scripts/check-bundle.mjs` in stage 2)

Common to the lane: every point is checked with (1) `actionlint .github/workflows/ci.yml` exiting 0 locally and (2) a snapshot push to `gh-run/step67-lane21` (Execution plan; `ci.yml` runs on every branch push; a `workflow_dispatch` run would need the file on the default branch first), then `gh run list --branch gh-run/step67-lane21 --workflow ci.yml`, `gh run watch --exit-status` and the job log. Before the lane no run appears for a push. Actions are pinned by major tag (`actions/checkout@v5`, `actions/setup-node@v5`, `dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`, `astral-sh/setup-uv@v7`); explicit runner labels (`ubuntu-24.04`, `windows-2025`, `macos-15`), never `-latest`.

#### CI1: ci.yml runs the frontend, Rust and Python lint gates
- **Source:** TDD 7 CI (lint ruff, eslint, clippy; vitest; cargo test); TDD 2 (`.github/workflows/ci.yml`); integration#12.
- **Current state:** no `.github/` folder; `docs/handoff-regia.md` "There are no CI runners yet".
- **What to do:** `ci.yml` on `push` to every branch (tags excluded), `pull_request` and `workflow_dispatch` (a dispatch needs the file on the default branch, so lane runs come from pushes); `permissions: contents: read`; `concurrency` with cancel-in-progress. Job `frontend` (ubuntu-24.04): Node 22, Rust stable, the Tauri apt packages (`libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`), `npm ci`, `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs` (`npm test` runs `cargo test` for `src/trace/e2e.test.ts`), then the FE gate. Job `rust`: same setup, `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`. Job `lint-python`: `uvx --no-config ruff@0.13.3 check --config ruff.toml tracer scripts e2e`.
- **Acceptance test:** GitHub Actions push run of the lane branch: `frontend`, `rust` and `lint-python` green; the `rust` log shows the fmt and clippy steps. Negative check: a scratch branch with one failing vitest assertion turns `frontend` red (branch deleted after). Before: no run appears for the push.
- **Area:** CI.
- **Files:** `.github/workflows/ci.yml` (new).
- **Depends on:** LT1.

#### CI2: Tracer tests on Python 3.9-3.14 on the three OSes, plus numpy and pandas
- **Source:** TDD 7 ("pytest su Python 3.9-3.14 x tre sistemi operativi"); PRD 11.
- **Current state:** the full matrix runs on Linux only, in the local gate (`docs/handoff-regia.md` "Gate commands").
- **What to do:** job `python`: matrix `os: [ubuntu-24.04, windows-2025, macos-15]` x `python: ["3.9" ... "3.14"]`, `fail-fast: false`, step `uv run --no-project --python ${{ matrix.python }} --with pytest python -m pytest -q tracer/tests`. Job `python-libs` (ubuntu-24.04, 3.13, `--with numpy --with pandas`). A Windows or macOS leg that fails on a real tracer bug is not fixed in the lane: CONFLICT with the failing test named, and the leg is marked `continue-on-error` only with that CONFLICT approved.
- **Acceptance test:** GitHub Actions push run of the lane branch: all 18 `python` legs and `python-libs` green. Before: no job.
- **Area:** CI.
- **Files:** `.github/workflows/ci.yml`.
- **Depends on:** CI1.

#### CI3: browser-check runs in CI at scale 3
- **Source:** TDD 8 (performance row); plan Step 8 (scale 3 on slow machines; scale 1 on reference hardware stays in Step 8).
- **Current state:** `scripts/browser-check.mjs:45-51` looks only for `chromium_headless_shell-*`; `:103-105` reads `STEPSCOPE_N2_SCALE`.
- **What to do:** job `browser-check` (ubuntu-24.04): `npm ci`, `npx playwright-core install --with-deps --only-shell chromium` (the repository's `playwright-core` ^1.65.1, not the unpinned `playwright` package), `STEPSCOPE_N2_SCALE=3 npm run browser-check`.
- **Acceptance test:** GitHub Actions push run of the lane branch: `browser-check` green and its log ends with the check summary. Before: no job.
- **Area:** CI.
- **Files:** `.github/workflows/ci.yml`.
- **Depends on:** CI1.

#### CI4: E2E runs on Linux in CI
- **Source:** TDD 7 and 8 (E2E); decision Q17 (Windows by hand).
- **Current state:** `e2e/run.mjs:115-116` uses `xvfb-run` without a display; needs `tauri-driver`, `webkit2gtk-driver`, `xvfb` and uv (`numpy-venv.spec`).
- **What to do:** job `e2e` (ubuntu-24.04): the Tauri apt packages plus `xvfb webkit2gtk-driver`; `cargo install tauri-driver --locked` with a cache; `astral-sh/setup-uv`; `npm ci`; fetch and prepare; `npm run e2e`. Amend TDD 7 and 8 ("e2e su Linux e Windows": Linux in CI, Windows by hand before the release, Q17).
- **Acceptance test:** GitHub Actions push run of the lane branch: `e2e` green; the log lists every spec as passed. Before: no job.
- **Area:** CI, e2e.
- **Files:** `.github/workflows/ci.yml`, `docs/TDD.md` 7 and 8.
- **Depends on:** CI1.

#### BS6: The DMG check runs the bundled Python and tracer
- **Source:** TDD 7 (the checker opens every installer); PRD N7.
- **Current state:** `scripts/check-bundle.mjs:111` returns after the hash check for `.dmg` and Windows files; the bundled Python never runs for them.
- **What to do:** on macOS (an option `platform`, default `process.platform`, lets the test choose the branch), mount the DMG read-only (`hdiutil attach -nobrowse -readonly -mountpoint <tmp>`, detach in `finally`, 30 s timeout as BS1), then run the bundled Python version check and the tracer on a one-line program, as `checkTracer` does on Linux.
- **Acceptance test:** `scripts/check-bundle.test.ts`: with `platform: "darwin"` and an `hdiutil` stub on PATH that "mounts" a fake app tree whose Python prints 3.12, `main` fails with the version line; with a Python printing 3.13 and a tracer stub it passes (POSIX only). Fails now (DMG not run). GitHub evidence: the post-merge release dry run shows the Python line on both macOS legs.
- **Area:** scripts, release.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-bundle.test.ts`.
- **Depends on:** none (BS1's timeouts are in stage 1).

---

**Lane 22: release workflow** (stage 2, FE only; + actionlint + a dry run; owns `.github/workflows/release.yml` in stage 2)

Common to the lane: `actionlint .github/workflows/release.yml` locally, then a snapshot push to `release-dry-run/step67-lane22` (Execution plan) (the dry-run trigger: installers go to a throwaway draft named `dry-run-<run id>`, which RL7 deletes), `gh run watch --exit-status` and reads the logs. `tauri-apps/tauri-action` pinned to an exact release tag (the latest at the time, read on its releases page). Before the lane the workflow does not exist.

#### RL1: release.yml builds the Windows installer into a draft release
- **Source:** TDD 7 (release on `v*` tags, draft release with `latest.json`); PRD 9; decision Q15.
- **Current state:** no workflow.
- **What to do:** `release.yml` on `push: tags: ["v*"]`, `workflow_dispatch`, and `push: branches: ["release-dry-run/**"]` (the dry run; a dispatch needs the file on the default branch). Job `version` runs `node scripts/check-version.mjs "$GITHUB_REF_NAME"` on tags (RS1). Leg `windows-2025`: `npm ci`, `node scripts/fetch-python.mjs`, tauri-action with `releaseDraft: true`, `tagName` = the tag, or `dry-run-${{ github.run_id }}` on a dry run, `releaseBody` from `node scripts/release-notes.mjs <version>` (RN1), env `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` from secrets (UP6 makes them necessary); then `node scripts/check-bundle.mjs <target bundle dir> --expect nsis` (BS3). `permissions: contents: write` on the build jobs only. TDD 7 is amended for the runner labels and the Linux container (technical choices: `windows-2025`, `macos-15`, `macos-15-intel`, `ubuntu:22.04` container, because the 22.04 runner retires in April 2027).
- **Acceptance test:** GitHub Actions push of the lane branch to `release-dry-run/step67-lane22`: `version` skipped, the Windows leg green, check-bundle prints `ok` for the NSIS `.exe`, and the dry-run draft lists it (`gh release view dry-run-<id>`); the orchestrator deletes that draft (RL7 automates it). Before: no workflow, no run.
- **Area:** release.
- **Files:** `.github/workflows/release.yml` (new), `docs/TDD.md` 7.
- **Depends on:** RS1, BS1, BS2, BS3, RN1 (UP6 only adds the .sig files: without it the legs build unsigned installers).

#### RL6: release.yml builds both Mac DMGs on their own architectures
- **Source:** TDD 7 (DMG for Intel and Apple Silicon); PRD N8.
- **Current state:** RL1 builds Windows only.
- **What to do:** legs `macos-15` (`--target aarch64-apple-darwin`) and `macos-15-intel` (x86_64, built and started on Intel rather than cross-built), same steps as RL1 into the same draft; `check-bundle.mjs <target bundle dir> --expect dmg`; the log prints `LSMinimumSystemVersion` from the app's `Info.plist` and `codesign -dv` (evidence for RC3, RC4).
- **Acceptance test:** GitHub Actions dry run: both macOS legs green, the draft lists two `.dmg` files and the logs show the two printed values. Before: no macOS leg.
- **Area:** release.
- **Files:** `.github/workflows/release.yml`.
- **Depends on:** RL1.

#### RL2: The Linux installers are built in an Ubuntu 22.04 container and pass the glibc check
- **Source:** integration#0 (critical, blocks the release): build on the oldest supported baseline, loader check; PRD criterion 9.
- **Current state:** no Linux release leg; the supplied AppImage needs GLIBC_2.44 (plan Step 7).
- **What to do:** leg `linux` with `container: ubuntu:22.04` on an ubuntu-24.04 host (the 22.04 runner retires in April 2027): install the Tauri packages, Node 22 and Rust inside; `APPIMAGE_EXTRACT_AND_RUN=1` for the AppImage tools; build appimage, deb, rpm with tauri-action into the same draft as RL1 (so `latest.json` gets the `linux-x86_64` entries); `node scripts/check-bundle.mjs <bundle dir> --expect appimage,deb,rpm --glibc-max 2.35` (BS5).
- **Acceptance test:** GitHub Actions dry run: the `linux` leg green, its log shows the glibc line with a version <= 2.35 for the AppImage tree, the draft lists the AppImage, deb and rpm. Before: no leg.
- **Area:** release.
- **Files:** `.github/workflows/release.yml`.
- **Depends on:** RL1, BS5.

#### RL7: The draft's latest.json has every platform with a signed URL
- **Source:** PRD criterion 10; TDD 7 (`latest.json`); the updater reads `<os>-<arch>` keys.
- **Current state:** nothing checks `latest.json`; a wrong or missing entry would show only at A6 or A8.
- **What to do:** `scripts/check-latest-json.mjs <file>` (new): requires `version` and the keys `windows-x86_64`, `darwin-aarch64`, `darwin-x86_64`, `linux-x86_64`, each with an `https` URL and a non-empty `signature`. A final job (needs every build leg) runs `gh release download <tag> -p latest.json` and the script; on a dry run it then deletes the draft (`gh release delete --yes --cleanup-tag`).
- **Acceptance test:** local: `scripts/check-latest-json.test.ts` (new): a complete fixture passes; one without `linux-x86_64` or with an empty signature fails naming it. Fails now (no script). GitHub Actions dry run: the job is green and the dry-run draft is gone afterwards.
- **Area:** release.
- **Files:** `.github/workflows/release.yml`, `scripts/check-latest-json.mjs` (new), `scripts/check-latest-json.test.ts` (new).
- **Depends on:** RL6, RL2, UP6.

#### RL4: Each installer starts on a stock runner and prepares its environment
- **Source:** integration#0 ("gate the release on a loader and installed-app smoke test on stock Ubuntu 24.04"); plan Step 7 (each installer started on its own platform); PRD criterion 9; TDD 5.2 (ready marker).
- **Current state:** none. A failed environment preparation only logs (`src-tauri/src/lib.rs:260-264`) and the window stays up, so "alive after 20 s" alone would pass a broken bundled Python.
- **What to do:** smoke jobs after the build legs, each passing when the app is alive and `<app data>/env/.stepscope-ready` (`src-tauri/src/pyenv.rs:80`; app data folder of `io.github.gabrielinthebackrow.stepscope`) appears within 180 s, and failing on `GLIBC_` or `error while loading shared libraries` in stderr: `smoke-linux` (ubuntu-24.04: `sudo apt-get install -y ./<deb>`, `xvfb-run -a stepscope`; then the AppImage with `--appimage-extract-and-run` after removing the env folder), `smoke-windows` (windows-2025: `setup.exe /S`, start, then uninstall with `/S`), `smoke-macos` (both Mac runners: the `.app` copied from the DMG to a temporary folder). The runners have a system Python, so "without Python" stays with the testers.
- **Acceptance test:** GitHub Actions dry run: the four smoke legs green, each log showing the marker path. Before: no jobs.
- **Area:** release.
- **Files:** `.github/workflows/release.yml`.
- **Depends on:** RL2, RL6.

---

**Lane 23: release configuration and restart** (stage 2, G_RUST_PY; owns `tauri.conf.json`, the new `tauri.{windows,linux,macos}.conf.json`, `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `lib.rs`, `update.rs`, `tests/updater.rs` in stage 2)

Common to the lane: the local tests are in `scripts/config.test.ts` (created by UP6 in stage 1). The GitHub evidence for RC2-RC4 is read in the post-merge release dry run (Execution plan).

#### RC1: The app version is 1.0.0 everywhere
- **Source:** TDD 10 (one release, 1.0.0); TDD 7 (`v*` tags).
- **Current state:** 0.1.0 in `package.json:4`, `package-lock.json:3,9`, `src-tauri/Cargo.toml:3`, `src-tauri/Cargo.lock` (the `stepscope` entry), `src-tauri/tauri.conf.json:4`.
- **What to do:** set 1.0.0 in the three manifests; regenerate the two locks with npm and cargo (no hand edit).
- **Acceptance test:** `scripts/config.test.ts`: `node scripts/check-version.mjs v1.0.0 .` exits 0 on the repository. Fails now (0.1.0).
- **Area:** release.
- **Files:** `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `scripts/config.test.ts`.
- **Depends on:** RS1.

#### RC2: Each OS builds only its installers
- **Source:** PRD 9 (NSIS, DMG, AppImage, deb, rpm); TDD 7; `docs/known-issues.md:80` (`targets: all` also builds an MSI).
- **Current state:** `src-tauri/tauri.conf.json:28` `"targets": "all"`.
- **What to do:** remove `targets` from the shared file; platform files that Tauri merges: `tauri.windows.conf.json` `["nsis"]`, `tauri.linux.conf.json` `["appimage","deb","rpm"]`, `tauri.macos.conf.json` `["app","dmg"]`. Remove the known-issues line.
- **Acceptance test:** `scripts/config.test.ts`: the shared file has no `bundle.targets` and each platform file has exactly its list. Fails now. GitHub evidence: the post-merge release dry run (no `msi` on Windows).
- **Area:** release.
- **Files:** `src-tauri/tauri.conf.json`, `src-tauri/tauri.windows.conf.json` (new), `src-tauri/tauri.linux.conf.json` (new), `src-tauri/tauri.macos.conf.json` (new), `scripts/config.test.ts`, `docs/known-issues.md`.
- **Depends on:** RC1.

#### RC3: The Mac app requires macOS 12 or later
- **Source:** PRD N8 (macOS 12+).
- **Current state:** no `bundle.macOS`; Tauri's default `minimumSystemVersion` is 10.13.
- **What to do:** `bundle.macOS.minimumSystemVersion: "12.0"` in `tauri.macos.conf.json`.
- **Acceptance test:** `scripts/config.test.ts` reads `12.0`. Fails now. GitHub evidence: the post-merge release dry run prints `12.0` from `Info.plist` (RL6 log line).
- **Area:** release.
- **Files:** `src-tauri/tauri.macos.conf.json`, `scripts/config.test.ts`.
- **Depends on:** RC2.

#### RC4: The Mac app is signed ad hoc
- **Source:** TDD 7 (`signingIdentity: "-"`); Tauri GitHub pipeline guide (otherwise Apple Silicon reports a downloaded app as damaged).
- **Current state:** no `signingIdentity`.
- **What to do:** `bundle.macOS.signingIdentity: "-"` in `tauri.macos.conf.json`.
- **Acceptance test:** `scripts/config.test.ts` reads `"-"`. Fails now. GitHub evidence: the post-merge release dry run shows `Signature=adhoc` and `codesign --verify --deep --strict` exits 0 (RL6 log lines).
- **Area:** release.
- **Files:** `src-tauri/tauri.macos.conf.json`, `scripts/config.test.ts`.
- **Depends on:** RC2.

#### UP5: Installing an update ends the run, then restarts the app
- **Source:** PRD criterion 10 ("installato"); tauri `app.rs` (`restart()` on the main thread skips the exit events, `request_restart()` emits them); exit cleanup in `on_run_event` (`src-tauri/src/lib.rs:269-273`).
- **Current state:** `install_update` (UP4) installs and returns; nothing ends the run or restarts.
- **What to do:** `finish_install(runner, restart: impl FnOnce())` in `update.rs`: after a successful install, `Runner::shutdown()` then `restart()`; production passes `app.request_restart()`. On Windows, where the plugin exits the process after starting the installer, set the plugin's `on_before_exit` hook to run the shutdown and then `app_handle.cleanup_before_exit()`: a custom hook replaces the default one, which calls only the latter (`tauri-plugin-updater-2.14.1/src/lib.rs:121-123`).
- **Acceptance test:** `src-tauri/tests/updater.rs` `install_ends_the_run_before_restart`: a live run from the `Harness`, a successful install of the UP2 fixture, then `finish_install`: the tracer process is gone, its run folder removed, and the closure ran once, after both; the hook built by the new `before_exit_hook(runner, cleanup)` calls the shutdown and then `cleanup` once (closure counters). Fails now (no function). The Windows path is checked by the testers (Step 8).
- **Area:** rust-updater.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/updater.rs`.
- **Depends on:** UP2, UP4.

---

**Lane 24: native runners and process lifecycle** (stage 2, G_RUST_PY; + actionlint + a push run of `native.yml`; owns `.github/workflows/native.yml`, `tree.rs`, `atomic_write.rs`, `tests/atomic_write.rs` in stage 2)

#### CI5: native.yml runs cargo test and clippy on Windows and macOS
- **Source:** plan Step 7 (native runners: Job Object, SQLite file sharing, Quit routing); TDD 7.
- **Current state:** Windows tests exist (`src-tauri/tests/runner.rs:1522-1560`) and have never been compiled; `route_quit` mock-runtime tests run on every OS (`src-tauri/src/lib.rs:1058`, `:1096`).
- **What to do:** `.github/workflows/native.yml` (a separate file so lane 24 can run it without lane 21's `ci.yml`), same triggers as `ci.yml` (every branch push, pull requests, dispatch), `permissions: contents: read`. Job `native`: matrix `[windows-2025, macos-15]`, `fail-fast: false`, fetch and prepare, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `src-tauri`. A native failure that is a real product bug: CONFLICT with the test named.
- **Acceptance test:** GitHub Actions push run of the lane branch: the Windows leg green; the macOS leg green except clippy's `dead_code` on `Running` (the "before" of CG1, recorded). Before: no run appears for the push.
- **Area:** CI, rust tests.
- **Files:** `.github/workflows/native.yml` (new).
- **Depends on:** none.

#### CG1: The Linux-only `Running` test helper is compiled only on Linux
- **Source:** plan Phase D status (cfg-gated `Running` dead code); step 7 leftover.
- **Current state:** `src-tauri/tests/atomic_write.rs:230` (struct and `Drop`) is inside `#[cfg(unix)] mod unix_access` (`:153`) while its only user (`:241`) is `#[cfg(target_os = "linux")]`; on macOS `cargo clippy --all-targets -- -D warnings` should fail with dead code (read, not built; CI5's macOS leg shows it first).
- **What to do:** `#[cfg(target_os = "linux")]` on the struct and its `Drop`.
- **Acceptance test:** GitHub Actions, `native.yml` macOS leg: before the change (CI5's run) clippy fails with `dead_code` on `Running`; after it, clippy is green. Locally the lane gate shows no regression.
- **Area:** rust tests.
- **Files:** `src-tauri/tests/atomic_write.rs`.
- **Depends on:** CI5.

#### MC1: A test shows a detached child surviving Stop on macOS
- **Source:** plan Step 8 "Detached children on macOS" and Sol3 minor 10 (`src-tauri/src/tree.rs:49-56`); decision Q18.
- **Current state:** the macOS branch signals only the process group (`src-tauri/src/tree.rs:49-56`); the detached-child test is Linux-only (`src-tauri/tests/runner.rs:1243`).
- **What to do:** a `#[cfg(target_os = "macos")]` test: a program starts a child with `start_new_session=True` that writes a marker and sleeps; after Stop, and in a second test after Close, the child must be gone within 1 s (N6).
- **Acceptance test:** GitHub Actions `native.yml` push run of the lane branch: the `native` macOS leg fails on exactly these two tests (expected red; the point closes with that log). Locally the tests are compiled out and the Linux suite is unchanged.
- **Area:** rust tests.
- **Files:** `src-tauri/tests/runner.rs`.
- **Depends on:** CG1.

#### MC2: Stop and Close end detached children on macOS
- **Source:** same as MC1; decision Q18.
- **Current state:** MC1 fails.
- **What to do:** while the tracer is alive, collect its descendants by parent pid (`proc_listchildpids` through `libc`); before killing the group, recheck each pid with its start time and kill the verified ones outside the group. An orphan that existed before Stop stays a documented limit (known-issues updated). If no macOS run can be made, Q18's fallback: the known-issues entry only, and the point is reported.
- **Acceptance test:** the MC1 tests pass on the `native.yml` macOS leg; the Linux leg and the local gate are unchanged.
- **Area:** rust.
- **Files:** `src-tauri/src/tree.rs`, `docs/known-issues.md`.
- **Depends on:** MC1.

#### H6: Saving over another user's writable file in a sticky folder writes in place
- **Source:** Phase A/Step 4 fix lane candidate (EPERM at the rename); "Not in step 5" (step 8); decision Q21.
- **Current state:** reproduced at OS level: in a `1777` folder, a root-owned 0666 file can be opened for writing but `rename` over it fails with EPERM; `src-tauri/src/atomic_write.rs:55-85` returns that error (the in-place fallback runs only when the temp file cannot be created, `:60-70`).
- **What to do:** when the rename fails with `PermissionDenied` and the target existed and was writable, remove the temp file and write in place; other failures keep the error. known-issues entry updated.
- **Acceptance test:** `src-tauri/tests/atomic_write.rs`: an injected rename seam (like `write_atomic_with_create`) returning `PermissionDenied` for an existing writable file: the file has the new bytes and no `.stepscope-save.*.tmp` remains; a root-only test (skipped otherwise) drops to uid 65534 and saves over a root-owned 0666 file in a 1777 folder. Fails now.
- **Area:** rust.
- **Files:** `src-tauri/src/atomic_write.rs`, `src-tauri/tests/atomic_write.rs`, `docs/known-issues.md`.
- **Depends on:** none.

---

### Not in this run

**Step 8 (needs the finished product)**
- Criterion 9 on hardware: install and start on Windows 11, macOS Apple Silicon (and Intel) and Ubuntu 24.04 without Python, following the README (testers, A7; written list: DOC3).
- Criterion 10 end to end on the real GitHub endpoint: the throwaway test repository with two tags (Q16, A6, prepared by UT1), then publishing 1.0.0 (A8).
- Full E2E and all acceptance criteria on the three OSes; E2E on Windows by hand (Q17); Cmd+Q and the Dock Quit on a Mac by hand (TDD 8); the Windows path of UP5 (installer exits the app).
- N2 at 16 ms with `STEPSCOPE_N2_SCALE=1` on reference hardware (A3).
  Fix lane measurement (8/12, this shared server at load 6-39 on 16 threads): at scale 1 the four 50 x 20 arrays pass, but the two "a cached step that retargets an arrow" checks fail in most runs: 621 objects, median p95 8.5-21.8 ms; 30 x 40 grid (1133 cards), 14.5-37.0 ms. Run back to back, 5 runs each, old main 9d900eb and step67 3c9c3ad give the same numbers (grid median of the five medians 22.2 ms before, 21.2 ms after; 621 objects 11.0 and 9.9 ms): no regression from the steps 6-7 merges. These two checks need the reference PC check (A3).
- Native checks not reachable from CI: conda activation on Windows, `py -0p`, the WindowsApps alias, the macOS `/usr/bin/python3` installer prompt, the AppImage mounted twice, Gatekeeper on a quarantined download.
- torch and other library objects with real libraries.
- Layout memory (slot positions for the whole trace are a TDD 6.2 requirement; known-issues "Layout memory is not bounded").
- Edge cases that need unusual input (scout-candidates section 2D): the 3.11 `IndexError` at `tracer.py:432` (`gen.throw` into a `yield from`, 3.11 only); the Debian `dist-packages` leak (a project opened at `/`); nested `except*` groups; the late live `get_problems` reply after `done` (a wrong badge for under a second); save after the tab closed with a non-modal Save As dialog.
- From the step 5 lanes: S3 (`.pyc` in excluded folders); `get_calls` on a very wide parent beyond T17; route B for sections and a cell budget per snapshot (only if trace size needs them).
- Step 5 lane minors: in Packages, the pending state and the stale table after an install, the install log not following the output, the silent `pip_cancel` rejection (`Packages.tsx:88`, harmless), the missing client test of `pipInstall`; the fixed waits of the X1 and X2 specs; U3's `loaded` flag staying false; the caught tick spilling in `src/timeline/draw.ts`; the `(2,0,3)` control row of the section control; the S14 mock rule.

**Decided against (no work)**
- "Reset to defaults" (Q1), shortcut remapping (Q4), translated Monaco menus (Q6), a manual "Check for updates" and an off switch (Q11), a modal at start for updates (Q12), in-app install for deb and rpm (Q14), restoring unsaved text, traces, breakpoints or panel sizes (Q10), conda discovery outside PATH (Q23, known-issues "Conda environments are found only with conda on PATH"), bounding the layout memory (slot positions for the whole trace are a TDD 6.2 requirement, by design; known-issues "Layout memory is not bounded").

**Not in the PRD**
- Code signing with an Apple or Windows certificate, notarization, telemetry, a branch protection rule (optional user action).

### Source items (from the plan, merged into the list above)

- **coordinator W2 N2** (section 17 p95 16.8-17.8 ms at scale 1): W3.
- **Sol verification of step 5** (`sol5-summary.md`, 6 majors, 13 minors): T1-T19 (lanes 1, 3, 7, 9, 12, 14, 15, 16, 18, 19, 20).
- **integration#11** (Step 6, major): language selector and translated application errors: LG1, AP1, EC1-EC5, LG4, LG6.
- **integration#0** (Step 7, critical, blocks the release): AppImage needs GLIBC_2.44: BS4, BS5, RL2, RL4.
- **integration#12** (Step 7, major): no pipeline, updater, guide; checker paths and waits: CI1-CI5, RL1, RL2, RL4, RL6, RL7, RN1, RC1-RC4, BS1-BS3, BS6, RS1, RS2, UP1-UP8, UT1, DOC1-DOC3.
- **Windows and macOS not testable** (Step 7): CI5, CG1, RL4, RL6, MC1, MC2.
- **tracer#12** (Step 8): H4. **tracer#13**: H1. **tracer#14**: H2, H3. **frontend#17**: H8, H9 (the state cache; the slot memory of the layout stays, as TDD 6.2 requires: known-issues "Layout memory is not bounded").
- **Fit readability and arrows from variables** (Step 8): H16 (readable first view), H15 (stale allowance; arrows done by D8).
- **Detached children on macOS** (Step 8): MC1, MC2.
- **Step 4 and step 5 leftovers in "Not in step 5"**: step 6: ST3 (limit validation), LG2 (locale of counts), LG3 (plural badge), LG5 (E4 notice), ST8 (interpreter persistence), SR1-SR3 (session), CA1 (preparing environment), CA2 (clear entry), CA3 (sidebar after Save As), CA4a and CA4b (step 4 Q12); step 7: FM1 (rustfmt), CG1 (`Running`), RC2 (bundle targets), EH3 (e2e scratch on SIGINT); step 8: H7 and H17 (timing tests, weak assertions), H14 (`get_problems` paging), H5 (`Run::end` read guard), H10 (stale `pressed`), H11 (right or middle click), H12 (trace tab and file tab), H13 (file not yet in `run.files`), H6 (EPERM in sticky folders), H18 (doc pass).
- **Step 5 lane candidates**: CA5 (iteration end), CA6 (install after a run), CA7 (multi-line prompt), CA8 (half-copied runtime).

## Step 8 (one run before 1.0.0)

### Decisions (approved by the user on 8/12: Q24-Q33 as recommended; A9: the current icons stay)

N4 (decided by the user on 9/12, option A, after PF3): the PRD N4 figure of 250 MB idle RAM applies to Windows and macOS and is checked on the reference PC (A3). For Linux the PRD states that the system WebKitGTK engine brings idle memory to about 500 MB (measured PSS 493-513 MB, WebKitWebProcess about 376 MB). The CI budget stays 750 MB (`STEPSCOPE_N4_SCALE=3`). PRD section 7 and `docs/known-issues.md` say so; the TDD has no N4 text.

Numbers continue after Q23 of steps 6-7 (Q33 comes from the Sol 6-7 verification), so the plan has no two decisions with one number. The recommended option is first.

- Q24 App version (criterion 10): the Settings dialog ends with a line `Stepscope 1.0.0` (the update dialog already shows the new version). Alternatives: the version in the window title (changes every screenshot and the E2E title checks); a text in the top bar (no room at 1000 px).
- Q25 Third-party notices (PRD 9, SIL OFL 1.1 for Inter and JetBrains Mono): a `THIRD-PARTY-NOTICES.md` at the repository root, shipped inside every installer as a resource, linked from the README. It holds the OFL texts, the PSF licence of the bundled Python with a note on the libraries of python-build-standalone, and a generated table (name, version, licence) of the Rust and npm packages that ship in the app. You read it once before 1.0.0 (action A10). Alternatives: only fonts and Python by hand, no table; or the file in the repository and the release page only, not in the installers.
- Q26 N4 (idle RAM under 250 MB) and N3 (start under 2 s): PF3 measures both in the real window on Linux and prints the numbers. The CI assertion is loose (the PRD figures times the CI scale: 3 for N3, 2 for N4) and the PRD figures are checked on the reference PC (A3). If the Linux number is over 250 MB, the run reports it to you as a finding, and the PRD stays as it is until you decide. Alternatives: assert the PRD figures strictly in CI (WebKitGTK plus Monaco may fail it for reasons that are not ours); do not measure N4 and leave it to Task Manager.
- Q27 Class-based iterators in Problems: a `for` over a class whose `__next__` raises `StopIteration` shows two "caught" rows per loop (measured here on 3.11 and 3.13: a 3-item and a 2-item loop give 4 rows). Recommended: hide the `StopIteration` that ends a `for` loop of a class iterator, as the tracer already does for generators; a `StopIteration` that the student catches in their own `try` still shows. If the developer cannot do it soundly in 2 rounds, the point is parked and a known-issues entry is written instead (the alternative). Writing an iterator class is a common exercise, so a student can meet it.
- Q28 Third-party actions: pin by commit SHA (tag in a comment) the actions of `release.yml` only, because that file holds the signing key (`TAURI_SIGNING_PRIVATE_KEY`, set 6/12). Alternatives: all three workflows; no pinning. Every job of every workflow gets `timeout-minutes` in any case (RL9).
- Q29 Two one-line corrections of the TDD: TDD 4.2 (`docs/TDD.md:94`) names five default exclusions and the tracer has six (`dist-packages`, `tracer.py:91`); the same list is in `docs/ipc.md:58` and `src/trace/types.ts:523`. Recommended: add `dist-packages` to the TDD sentence (DC3). Alternative: leave the TDD and change nothing else (then PJ1 skips it in the file list only).
- Q30 Update notes in the dialog: shown as plain text with the Markdown marks removed (`###`, backticks; `- ` becomes a bullet). The release page on GitHub keeps the Markdown. Alternative: render Markdown in the dialog (a new dependency; not recommended).
- Q31 Error boundary: one boundary around the visualizer and one around each bottom panel (Console, Problems, Call tree, Packages). A render error replaces only that panel with a short translated message and a Retry button that resets on the next step; the editor, the timeline and the other panels stay. The error is logged to the console. Alternative: one boundary around the whole workspace (a student loses all panels for one bad card).
- Q32 Interpreter selector (IN1, only if browser-check reproduces it): "Custom path..." and "Refresh" leave the `<select>` and become two small buttons next to it, so ArrowDown on the list cannot trigger them. Alternative: act on them only when the select loses focus or on Enter. If browser-check cannot reproduce the problem in Chromium, IN1 is dropped and the claim goes to the manual list for WebView2.
- Q33 Other Stepscope windows during an update on Windows (SV1): Q13 covers unsaved tabs of the window that installs; the NSIS installer in passive mode force-closes every other process of the same executable, losing its unsaved text. Recommended: on Windows, Install refuses while another Stepscope window is open, with "Close the other Stepscope windows first" (the dialog stays usable; Linux and macOS are not affected, the other window keeps its old copy). Alternatives: run the installer in its interactive mode, so its own "close the app" prompt appears (an extra installer window, English only); or keep passive mode and wait for the other windows to exit for a bounded time, then abort.
- A product choice not covered here or by PRD/TDD: stop and ask (CONFLICT), proposing one option.

### Closed list

Each point has its acceptance test; it must fail before the change. The list comes from five scouts that checked every open item of the plan against main 17c2f2d (docs/plan-next-steps.md "Step 8", "Not in this run", the status sections of all lanes and side runs, the CI side run text, known-issues) and from a PRD/TDD gap scan. Where a scout only read the code, the developer first runs the test and shows it red; a point whose test cannot be made red is dropped (reported, not parked). The points cover PRD N1, N3, N4 (measured), criteria 1, 4, 6, 7, 9 and 10 (the evidence that can be automated, and the written procedures for the rest), release readiness (notices, version, README, workflows), and the minors that a student or the release can hit. There are 63 points in 12 lanes: 43 from the scouts and the 20 points of the Sol 6-7 verification (SV1-SV20), with five scout points merged into V points.

**Already done, so not points** (each re-checked on 17c2f2d by a scout, or by me where marked):
- H1 rows of at most 16,384 chars (`tracer/stepscope_tracer/store.py:26,91-96`); H2 and H3 tracebacks as segments (`src-tauri/src/trace.rs:633-637`); H4 a hidden object is freed when its container shrinks (`encoder.py:41,584-593`; except list and dict subclasses such as `OrderedDict`, SV17); H5 `Run::end` takes the read guard (`runner.rs:272-276`); H6 EPERM in a sticky folder (`src-tauri/src/atomic_write.rs:48-58`); H8 cache by bytes (`src/trace/states.ts:8-9`); H9 `scripts/heap-memory.test.ts`; H10 and H11 for the jump branch (`src/editor/Editor.tsx:316-352`, the glyph branch is ED3); H12 and H13 for edits and reload (`controller.ts:139,143,190,397`, Save As is TW1); H14 Problems refresh (`Problems.tsx:57-59`); H15 and H16 first view (`Viz.tsx:31,249`).
- MC2 macOS detached children (`src-tauri/src/tree.rs:159`); S3 stale `.pyc` (CI2 green on 18 legs); the Debian `dist-packages` leak (`tracer.py:91`); the double click on "Install and restart" (`UpdateDialog.tsx:15,52-54`); `get_timeline` with an older `n` (`trace.rs:368`); the BOM in the entry digest (`tracer/run.py:74-76`); the P1 cancel gap after the hash (`controller.ts:649-650`); the E2E driver port clash (`e2e/wdio.conf.mjs:12-15`).
- The `interpreter_timeout` code has a test (`src-tauri/tests/runner.rs:634`; one scout missed it) and the probe already runs with `-I` (`src-tauri/src/interpreters.rs:60-62`), so the "probe runs in the app folder" candidate is closed.
- Versions: `package.json`, `src-tauri/Cargo.toml`, `tauri.conf.json` and `Cargo.lock` say 1.0.0 (`node scripts/check-version.mjs v1.0.0` passes). The updater public key is set (`tauri.conf.json:29`, `createUpdaterArtifacts` on) and the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` exist (`gh secret list`, 6/12). So A1 and A2 are done.
- The N5 bench passes (11,112-28,061 steps/s on the loaded server; worst case `retained.py` 11.1k). Arrows from variables (D8): 0 crossings measured. matplotlib objects trace fine (10 steps in 2.9 s).
- Reproduced here (it is TR1): a generator program that does `gen.throw` into a `yield from` ends with status `error` on 3.11 only, `IndexError` at `tracer.py:532`; 3.9, 3.10, 3.12, 3.13 and 3.14 run it (`ok`).

**N2 note (A3): no code point.** At `STEPSCOPE_N2_SCALE=1` on the loaded server (load 9-33 on 16 threads), the 621-object retarget (`browser-check.mjs:288-340`) passes: p95 of five runs 9.7, 8.7, 11.1, 9.5, 8.6 ms. Only the 30 x 40 grid (1133 cards, section 1d, `:387-451`) fails, median p95 22.2 ms (20-30 in six profile runs). TDD 6.2 names 621 objects as the reference heap; the grid is a 2x stress case that D7 added. A CDP profile of the grid: about half of a step is browser style, layout and paint; skipping `measure()` takes the median p95 from 22.9 to 8.5-9.9 ms; of the 13 ms that `measure()` plus `setArrows` cost, the DOM scan is about 2 ms and the re-render and repaint of about 1,200 `<path>` elements is about 11 ms. An experiment with `stroke-opacity` instead of `.arrow {opacity: .75}` (`src/index.css:246-252`) was not conclusive under this noise and changes the arrowheads. So the checks stay a reference-PC measurement (A3). If the grid still fails there, the next try is the `stroke-opacity` change, as a point of a later release.

**Execution plan.** Two stages. Inside a lane the points go one after another, one commit per point; point-by-point review, split after 2 rounds, CONFLICT parking and the full gate after each merge, as in steps 5-7.
- Gates are as defined in the Step 5 execution plan: G_UI, G_UI_RUST, G_RUST_PY, G_PY, G_E2E. **FE only** = `npm run typecheck && npm run lint && npm test && npm run build`. **G_FE_RUST** = FE + RUST. **G_RUST_PY_FULL** = FE + RUST + PY_FULL. RUST includes `cargo fmt --all -- --check`. Every lane gate runs `uvx --no-config ruff@0.13.3 check --config ruff.toml` on the `.py` files it changed and `actionlint` on the workflow files it changed. Agent shells have `CARGO_BUILD_JOBS=4`. Lane gates run browser-check at the scale the coordinator sets for the load of the day, under `nice -n 10`. Full gate after every merge: FE + `npm run browser-check` + RUST + PY_FULL + full ruff (`tracer scripts e2e`) + `npm run e2e`. Merges stream as in stage 2 of steps 6-7: a lane is queued when it finishes, and the merger takes up to 3 waiting lanes per full gate (one fix round, then one lane per gate).
- GitHub Actions points (lane 8): `actionlint` locally, then a run by pushing a snapshot without committing in the working copy (`git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>`): `ci.yml` and `native.yml` run on every branch push (`gh-run/step8-lane8`), `release.yml` runs a dry run on a push to `release-dry-run/**` (`release-dry-run/step8-lane8`). The developer follows `gh run list --branch <run branch>`, `gh run watch <id> --exit-status` and quotes the job log lines; the reviewer reads the same run with `gh run view <id> --log`. The orchestrator deletes the run branches at the end of the lane. A point is done when its named job is green and its log shows the stated line. If a run cannot start, CONFLICT for that point only.
- Post-merge release dry run (orchestrator): push `step8` to `release-dry-run/step8` and check in the logs: the `command -v python3` assertion on the Linux smoke in a bare container and the Windows and macOS assertions (RL8), the notices file listed by `check-bundle` for every installer (NO1), the AppImage smoke starting from an empty `runtime` folder (RL8), no `taskkill` error line, and the cleanup job removing the dry-run draft (RL10). A missing item is a failed point of its lane. Then run PF1 once on the server and keep its numbers for the release notes of A8.
- Shared files: `src/i18n/en.json` and `it.json` are edited by lanes 2, 3, 4, 5, 6 and 12; add keys at the end of the right group and resolve a conflict by keeping both sides. `docs/manual-checks.md` and `scripts/manual-checks.test.ts` are edited by lane 9 (one section per new spec, which the test demands) in stage 1 and by lane 10 in stage 2. `src/controller.ts` is edited in parallel by lane 2 (Run target, tabs, notices: `:117-128`, `:324-`, `:544-640`, `:798`, `:912-923`) and lane 11 (restore and close: `:66-87`, `:420-428`, `:600-610`); `scripts/browser-check.mjs` by lanes 1 and 5 (new sections at the end of the file); `src/App.tsx` by lanes 4 and 11. The merge developer resolves these as in steps 6-7.
- Stage 1, ten lanes in parallel worktrees from main (52 points):
  - Lane 1 viz, export and top bar (G_UI): SV10, EX5, EX6, BC1, IN1, SV15.
  - Lane 2 controller: Run target and tabs (G_UI): NT1, TW1, SV3, LA1, ER1.
  - Lane 3 editor and panels (G_UI): ED1, ED2, ED3, PR1, PK1.
  - Lane 4 shell and update dialog (G_UI): UI1, NT3, UD1, UD2, SV14.
  - Lane 5 settings and i18n tests (G_UI_RUST, because SV2 may add a Rust command): VR1, SD1, SV16, SV13, SV2, TS2.
  - Lane 6 Rust env and run (G_UI_RUST, because of the i18n catalogs): EC6, PT1, PJ1, SV12, TS3, UX1.
  - Lane 7 tracer (G_RUST_PY_FULL: TR1 is a 3.11 point, SV9 a 3.14 point with a Rust test): TR1, SV9, SI1, SV17, TS1.
  - Lane 8 CI and release (G_FE_RUST, plus GitHub runs): NO1, RL8, RL9, RL10, RL11, SV18.
  - Lane 9 E2E and performance (G_E2E): PF1, PF2, PF3, E2E1, E2E2.
  - Lane 11 session restore (G_UI): SF1, SV4, SV8.
- Stage 2, from the merged stage 1, two lanes in parallel (11 points):
  - Lane 10 docs (FE only): SV19, SV20, MC3, RD1, DC3 (DC3 only if Q29 is approved). It must run after stage 1 because it names the commands, sections and texts that lanes 5, 8 and 9 create; the update lines of MC3 for SV1 and SV7 are known now and do not wait for lane 12.
  - Lane 12 updater flow (G_UI_RUST, plus `native.yml` on `gh-run/step8-lane12` for the Windows test of SV1): UG1, SV11, SV5, SV6, SV7, SV1. It must run after stage 1 because it edits `UpdateDialog.tsx` (lane 4), `lib.rs` (lanes 5 and 6) and `tests/updater.rs` (UX1).
- Merge order of stage 1: 8, 7, 6, 4, 5, 2, 11, 3, 1, 9 (workflow and tracer first, they touch nothing else; the lanes that share the catalogs and the shell next; lane 11 right after lane 2, which shares `controller.ts`; E2E last, it runs on the merged product). Stage 2: 12, then 10.
- Post-merge updater check (orchestrator, after lane 12): two locally built AppImages (1.0.0 and 1.0.1, signed with a throwaway key), a local HTTPS feed: the offer appears with the manifest held 8 s (SV6); a stalled download unlocks the dialog (SV5); with FUSE disabled (`unshare`) and the app started with `--appimage-extract-and-run`, 1.0.1 comes up after Install (SV7). This repeats Sol's packaged checks.
- Dependencies: SV10 first in lane 1; EX5 before EX6, EX5 before BC1 (same file, `browser-check.mjs` 19b); IN1 before SV15 (same component); NT1 before TW1 before SV3 (same functions of `controller.ts`); SF1 before SV4 before SV8; VR1 before SD1 before SV16 (same dialog); SV13 before SV2 (same file); UD1 before UD2 before SV14; NO1 before RL11 (both edit `check-bundle.mjs` and `tauri.conf.json`); RL8 before RL9 and RL10 (same file `release.yml`); PF3 before E2E1 (both record in `e2e/` helpers); PT1 before TS3; TS3 before UX1; TR1 before SV9 (same file); lane 9 before lane 10 for the manual-checks sections; PF1, PF3, VR1, NO1 and RL8 before MC3 and RD1; in lane 12, UG1, SV11, SV5, SV6, SV7, SV1 in that order (each builds on the previous change to `install_update`).

**Lane 1: viz, export and top bar** (SV10 and SV15 are in the Sol 6-7 section) (stage 1, G_UI)

#### EX5: The exported image clips text, and export errors reach the banner raw
- **Source:** lane 2 findings; scouts step8 EX5 and minorsA EX1 (merged).
- **Current state:** `src/viz/export.ts:60-67` `dataUrl` never checks `response.ok`, so a failed font fetch embeds the error body as a font (`grep "\.ok" export.ts` finds nothing); `export.ts:131-132` awaits `renderSvg` in `renderPng` outside the `try`, so its failure shows the raw text instead of `errors.exportFailed`; `FACE_URL` (`:49-50`) matches `.woff2` URLs only, so faces that Vite inlined as `data:font/woff2` are skipped (cyrillic-ext and vietnamese fall back to another font); the `sheet.cssRules` loop (`:87`) has no guard for a `SecurityError`. Lane 2 measured that in the SVG the monospace advance is 7.13-7.2 px against 7.0 live, so `"point"` appears as `"poin` and `moved(self, dx)` wraps out of its card.
- **What to do:** skip a font whose response is not ok; move `renderSvg` into the `try`; keep `data:` faces as they are; wrap the `cssRules` read in a `try`; fix the text width in the clone (for example `white-space: nowrap` and the same `font-kerning` and `letter-spacing` as the page; the exact property is found by the pixel check below).
- **Acceptance test:** `export.test.ts`: `fetch` stubbed to reject makes `renderPng` reject with `errors.exportFailed`; a 404 does not embed a font; a `data:font/woff2` face stays in the CSS. browser-check 19b: the clone of a card with `"point"` and `moved(self, dx)` has `scrollWidth <= clientWidth` and the PNG has dark text pixels on that card (also covers the 19b/19c blank-canvas weakness: add a check that pixels were drawn). All fail now.
- **Area:** frontend viz, export.
- **Files:** `src/viz/export.ts`, `src/viz/export.test.ts`, `scripts/browser-check.mjs`.
- **Depends on:** none.

#### EX6: The export file name uses the step at click time, and the capture can wait for ever
- **Source:** lane 2 minors; scout minorsA EX2.
- **Current state:** `src/viz/Viz.tsx:457-461` builds the name from `snap.meta.idx` at the click; the capture runs after the save dialog returns, so during Play the name can say step 3 and the image show step 40. `Viz.tsx:202` waits for two `requestAnimationFrame` with no time limit: a hidden window leaves `exporting` true for ever.
- **What to do:** stop playback when an export starts, and read the step at capture time. Give the frame wait a time limit (about 1 s) and restore the view after it.
- **Acceptance test:** `Viz.test.tsx`: with playback on, the name given to the save function equals the step that is rendered; with `requestAnimationFrame` stubbed to never call back, `exporting` returns to false within the limit. Both fail now.
- **Area:** frontend viz.
- **Files:** `src/viz/Viz.tsx`, `src/viz/Viz.test.tsx`.
- **Depends on:** EX5.

#### BC1: The browser-check zoom checks no longer test Fit, and the script prints no pass line
- **Source:** lane 17 (H16) and lane 21 minors; scout minorsB BC1.
- **Current state:** the small-variable zoom checks (`scripts/browser-check.mjs:909`, counts 5 to 60) and the tree and list checks from `:1056` call `openState` and read `o.zoom` without `fitToWindow` (the checks at `:203`, `:300`, `:1442` do call it). The first view is now `max(fit, 30%)`, so they test the 30% floor, not Fit (TDD 336 attributes it to Fit). The script prints only "N check(s) failed" (`:1618`).
- **What to do:** call `fitToWindow(page)` before those checks; print one summary line when all pass.
- **Acceptance test:** temporarily set `FIRST_VIEW_MIN_ZOOM` / Fit's minimum to 1.0 in a scratch copy: the zoom checks fail (they pass now). The summary line appears on a green run.
- **Area:** frontend scripts.
- **Files:** `scripts/browser-check.mjs`.
- **Depends on:** EX5.

#### IN1: ArrowDown on the interpreter selector may run its action options
- **Source:** step 5 lane 3 candidate (U2); scout older IN1. Not reproduced by the scout.
- **Current state:** `src/components/InterpreterSelect.tsx:36-40` is a native `<select>` whose last two options, "Custom path..." and "Refresh", are actions handled in `onChange`. Lane 3 reported that in Chromium ArrowDown on a closed select fires `change` for each option it passes, so arrowing down opens the path dialog.
- **What to do:** first a browser-check section (Chromium): focus the select, press ArrowDown 5 times. If it reproduces, apply Q32. If it does not, drop the point and add a line to `docs/manual-checks.md` for WebView2 (lane 10).
- **Acceptance test:** browser-check new section: after ArrowDown x5 the path dialog is not open and the interpreter did not change to an action value; `InterpreterSelect.test.tsx`: the two actions are buttons that call the same handlers. Fails now if reproduced.
- **Area:** frontend top bar.
- **Files:** `src/components/InterpreterSelect.tsx`, its test, `scripts/browser-check.mjs`, i18n if a label is needed.
- **Depends on:** BC1 (same script).

**Lane 2: controller: Run target and tabs** (SV3 is in the Sol 6-7 section) (stage 1, G_UI)

#### NT1: Notices after a closed tab and during a live run are false
- **Source:** lane 13 minor and candidate; scouts minorsA NB1/NB2, minorsB NT1, step8 NT1.
- **Current state:** `removeTab` (`src/controller.ts:117-128`) does not drop `breakpoints[id]`, and `jumpBreakpoint` (`:912`) reads `Object.values(get().breakpoints)`: after closing a.py (which had a breakpoint) F8 says "No later breakpoint hit" instead of "No breakpoints set". `jumpToLine` (`:920-923`) calls `findAndGo` without `ahead` (LG5 fixed F8 and step out, `:884`), so a click during a live run on a line that has no later traced run says "No later run of this line", which can be false.
- **What to do:** count only the breakpoints of tabs in `get().tabs`; pass `ahead = direction === "next"` in `jumpToLine`.
- **Acceptance test:** `controller.test.tsx`: (1) breakpoint in a.py, close a.py, run main.py, F8: notice `noBreakpoints`; (2) live run, line click with no later traced run: notice `notYet`. Both fail now.
- **Area:** frontend controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** none.

#### TW1: Save As does not close the trace twin
- **Source:** lane 3 candidate; scout minorsA TW1.
- **Current state:** `write()` (`src/controller.ts:324-`) never calls `closeTraceTwin`; only `editTab` (`:139`), `reloadTab` (`:397`) and `:190` do. Saving an untitled tab with the traced text as `/project/util.py` during or after a run leaves both tabs, and the breakpoints stay on the trace tab (Q20).
- **What to do:** call `closeTraceTwin(id)` after a successful save to a new path. Add the missing test for `reloadTab` + `closeTraceTwin` and for the `refreshMeta` guard (`:426`).
- **Acceptance test:** `controller.test.tsx`: save the untitled tab with the traced text as the traced path: the trace tab closes and its breakpoints move. A reload of a tab with the traced text does the same. The first fails now (the second is a new test and must pass; mutate `reloadTab` to prove it can fail).
- **Area:** frontend controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** NT1.

#### LA1: A trace tab keeps the language it was named in
- **Source:** lane 5 candidate (LG1); scout minorsA LG-A.
- **Current state:** `src/controller.ts:798` stores `i18n.t("top.traceTab", ...)` as the tab `name`. The Settings dialog switches the language live (`SettingsDialog.tsx:73`), so the label stays in the old language until the tab is recreated.
- **What to do:** store the file name and build the label when the tab is drawn.
- **Acceptance test:** `controller.test.tsx` or the tab bar test: with a trace tab open, switch to Italian: the label is Italian. Fails now.
- **Area:** frontend controller and tab bar.
- **Files:** `src/controller.ts`, the tab bar component, tests.
- **Depends on:** NT1.

#### SF1: The session is lost when the window closes within 300 ms of a change
- **Source:** lane 4 candidate (SR1); scout minorsA SR1; the code has a NOTE for it (`src/session.ts:72`).
- **Current state:** the write of the session is debounced by 300 ms and the close handler (`controller.ts:420-428`) does not flush it.
- **What to do:** flush the pending write on close request.
- **Acceptance test:** `session.test.ts` / `controller.test.tsx`: change the tabs, fire the close handler at once, the store holds the new set. Fails now.
- **Area:** frontend session.
- **Files:** `src/session.ts`, `src/controller.ts`, tests.
- **Depends on:** none. Lane 11 (first point), beside lane 2: it touches the close handler of `controller.ts`, not the functions of lane 2.

#### ER1: `translateError` can return a raw key or an object
- **Source:** lane 12 minor; scout minorsA ER1.
- **Current state:** `src/errors.ts:35-39`: a group key such as `codes.package_spec_invalid` with a missing or non-string `reason` passes `i18n.exists`, and `i18n.t` returns an object or the raw key.
- **What to do:** resolve the value and call `t` only when it is a string; otherwise use `message`.
- **Acceptance test:** `errors.test.ts`: `translateError('{"code":"package_spec_invalid","params":{},"message":"x"}')` returns `"x"`. Fails now.
- **Area:** frontend errors.
- **Files:** `src/errors.ts`, `src/errors.test.ts`.
- **Depends on:** none.

**Lane 3: editor and panels** (stage 1, G_UI)

#### ED1: An exception hover is rendered as Markdown
- **Source:** step 4 lane 4 minor (E2); scout older ED1.
- **Current state:** `src/editor/Editor.tsx:252` gives `hoverMessage: { value: hereText ?? t("editor.exception") }`. Monaco renders `value` as Markdown, so `Point.__init__()` shows as bold `init` and `*`, `_` and backticks in a message are lost.
- **What to do:** put the text in a fenced block that its own content cannot close (a fence longer than any run of backticks in the text), or escape it.
- **Acceptance test:** `Editor.monaco.test.tsx`: with `hereText = "TypeError: Point.__init__() takes 2 args *x* `y`"` the rendered Markdown of the hover (use `marked`-free check: the value is a fence whose body equals the text, and no run of backticks in the text is at least as long as the fence). Fails now.
- **Area:** frontend editor.
- **Files:** `src/editor/Editor.tsx`, its test.
- **Depends on:** none.

#### ED2: A Shift+drag that selects text still jumps, and a run with 0 steps leaves line-number selection off
- **Source:** step 4 lane 4 minors (E5); scout older ED2.
- **Current state:** `src/editor/Editor.tsx:356` skips the selection check whenever Shift is held, so a Shift+drag that selects code during a run ends in `jumpToLine(..., "prev")`; `:271` `selectOnLineNumbers: !run` stays false after a run with 0 steps (a syntax error) although the editor is editable again.
- **What to do:** record the selection at mouse-down and jump on a Shift press only if the selection did not change during the press; use `!locksEditor(run)` for `selectOnLineNumbers`.
- **Acceptance test:** `Editor.test.tsx` (fake editor): mouse-down, selection grows with Shift held, mouse-up: no `find_step`; Shift+click with the selection unchanged still goes "prev"; after a run with 0 steps `selectOnLineNumbers` is true. First and third fail now.
- **Area:** frontend editor.
- **Files:** `src/editor/Editor.tsx`, `src/editor/Editor.test.tsx`.
- **Depends on:** ED1.

#### ED3: A right or middle click on the glyph margin toggles a breakpoint
- **Source:** lane 17 candidate; scout minorsB NT2. H11 fixed only the jump branch.
- **Current state:** `Editor.tsx:323-324` `GUTTER_GLYPH_MARGIN` toggles with no button check; the jump branch checks `e.event.leftButton` (`:327`).
- **What to do:** require `e.event.leftButton` for the toggle.
- **Acceptance test:** `Editor.test.tsx`: a mouse-down with `leftButton` false on the glyph margin does not call `toggleBreakpoint`. Fails now.
- **Area:** frontend editor.
- **Files:** `src/editor/Editor.tsx`, its test.
- **Depends on:** ED2.

#### PR1: Problems: a partial traceback after the run, a stale error, and no clipboard
- **Source:** step 4 lanes 3 and 5 minors (N6); scout older PR1.
- **Current state (`src/panels/Problems.tsx`):** the traceback effect (`:80-89`) depends on `[runId, origin]` only and `get_traceback` returns the last readable row, so a row selected during a live run keeps its partial text after `done`; `:85` `.catch((e) => reportFor(runId, e))` ignores `stale`, so a late rejection for row A sets the global error after the user moved to row B; `:165` `navigator.clipboard.writeText(...)` throws synchronously when `navigator.clipboard` is undefined, before `.catch(report)` is attached.
- **What to do:** add the run status to the effect deps; ignore a stale rejection; call `report` when `navigator.clipboard?.writeText` is missing.
- **Acceptance test:** `Problems.test.tsx`, three tests: (1) select a row while `running`, switch to `done`: a second `get_traceback` call; (2) reject the request of row A after selecting B: `error` stays null; (3) `navigator.clipboard` undefined, click Copy: the error is reported, nothing uncaught. All fail now.
- **Area:** frontend panels.
- **Files:** `src/panels/Problems.tsx`, `src/panels/Problems.test.tsx`.
- **Depends on:** none.

#### PK1: Packages: no pending state, the log does not follow, a failed Cancel is silent
- **Source:** step 5 lane 8 minors (U4, U5), "Not in this run"; scout older PK1.
- **Current state (`src/panels/Packages.tsx`):** `:30-42` shows nothing while `pip_list` is in flight (on the first launch that waits for the environment; a Refresh click gives no sign; after a failed refresh the old table stays under the error); `:103` the log `<pre className="max-h-40 overflow-auto">` does not scroll to the bottom; `:89` Cancel drops a `pip_cancel` rejection with `.catch(() => undefined)`.
- **What to do:** a `loading` flag (Refresh disabled and `aria-busy`, a stale table dimmed or cleared on error); `scrollTop = scrollHeight` on a log change when the log was at the bottom, as `Console.tsx` does; a `pip_cancel` rejection goes to the error state.
- **Acceptance test:** `Packages.test.tsx`: with `pip_list` held pending Refresh is disabled or `aria-busy`; with 30 log lines `scrollTop` equals `scrollHeight - clientHeight` (stubbed); `pip_cancel` rejecting shows an alert. All fail now.
- **Area:** frontend panels.
- **Files:** `src/panels/Packages.tsx`, its test, i18n only if a string is needed.
- **Depends on:** none.

**Lane 4: shell and update dialog** (stage 1, G_UI; SV14 is in the Sol 6-7 section)

#### UI1: One render error blanks the whole window
- **Source:** lane 1 candidate (T1 symptom); scouts step8 UI1, minorsA VZ2.
- **Current state:** `grep -rn "ErrorBoundary\|componentDidCatch" src` finds nothing (checked 8/12). (The unchecked section cast in `ndarrayRows`, `src/viz/size.ts:167-170`, is fixed by SV10, which owns `size.ts`.) A render error in one card (a payload shape the tracer did not foresee) unmounts the editor and the timeline, as T1 did.
- **What to do:** Q31: a small `ErrorBoundary` component around `<Viz/>` and around each bottom panel, with a translated message and Retry (resets on the next step), logging the error.
- **Acceptance test:** `App.test.tsx` or `ErrorBoundary.test.tsx`: a child that throws, next to the real editor and timeline, leaves both mounted and shows the fallback with Retry. Fails now.
- **Area:** frontend shell.
- **Files:** new `src/components/ErrorBoundary.tsx`, `src/App.tsx`, tests, `src/i18n/*.json`.
- **Depends on:** none.

#### NT3: The error banner scrolls but cannot take keyboard focus
- **Source:** lane 16 candidate; scout minorsB NT3.
- **Current state:** `src/App.tsx:105` `<span className="max-h-20 min-w-0 flex-1 overflow-y-auto ...">{error}</span>` has no `tabIndex`.
- **What to do:** `tabIndex={0}`.
- **Acceptance test:** `App.test.tsx`: with an error, the banner text element has `tabindex="0"`; `e2e/banner.spec.mjs` checks it takes focus (not run in the lane gate; the G_E2E run of lane 9 covers it after the merge).
- **Area:** frontend shell.
- **Files:** `src/App.tsx`, `src/App.test.tsx`, `e2e/banner.spec.mjs`.
- **Depends on:** UI1 (same file).

#### UD1: The update dialog shows the raw Markdown of the changelog
- **Source:** lane 17 candidate (UP7); scout minorsB UD1; Q30. Every student who updates sees it.
- **Current state:** `src/components/UpdateDialog.tsx:42` renders `{info.notes}` in a `whitespace-pre-wrap` paragraph; `scripts/release-notes.mjs` passes the 1.0.0 section of `CHANGELOG.md` unchanged, which has `### Added` and backticks.
- **What to do:** for display only, remove heading marks and backticks and turn `- ` into a bullet; the Markdown body stays on GitHub.
- **Acceptance test:** `UpdateDialog.test.tsx`: notes `"### Added\n\n- Use `x`"` show no `###` and no backtick, and show a bullet. Fails now.
- **Area:** frontend update.
- **Files:** `src/components/UpdateDialog.tsx`, its test.
- **Depends on:** none.

#### UD2: The update dialog gives no focus while a tab is dirty, and the page behind it is not inert
- **Source:** fix lane B minors (UP7, UP8); scout minorsB UD2.
- **Current state:** `UpdateDialog.tsx:54` has an `autoFocus` button that is `disabled` while `unsaved`, so nothing gets focus; the dialog is TopBar state, so the `inert` of `App.tsx:63-64,100` does not include it, and `Modal.tsx:2` says the page is inert.
- **What to do:** autofocus "Later" while Install is disabled; include the update dialog's open state in the `dialog` condition of `App.tsx`.
- **Acceptance test:** `UpdateDialog.test.tsx` / `App.test.tsx`: with a dirty tab `document.activeElement` is inside the dialog on open (it is `body` now); with the dialog open the workspace container has `inert`.
- **Area:** frontend update, shell.
- **Files:** `src/components/UpdateDialog.tsx`, `src/App.tsx`, `src/components/Modal.tsx`, tests.
- **Depends on:** UD1, NT3.

**Lane 5: settings and i18n tests** (stage 1, G_UI_RUST; SV16, SV13 and SV2 are in the Sol 6-7 section)

#### VR1: The app never shows its own version
- **Source:** PRD criterion 10; scout gaps REL2; Q24.
- **Current state:** nothing reads the app version (`grep getVersion\|package_info` finds only the "Quit" label, `src-tauri/src/lib.rs:353`); the window title is a fixed "Stepscope"; `en.json:272` shows only the new version in the update dialog. `docs/manual-checks.md:98` ("the version is now `0.0.2`") and `:9` ("note the app version") have nothing in the app to read, on AppImage, deb and rpm too. `core:default` already allows `getVersion` (`src-tauri/capabilities/default.json`).
- **What to do:** `Stepscope <version>` at the bottom of the Settings dialog; key `app.version` in both catalogs. (Q24 also names the update dialog; that line is left out here because lane 4 owns `UpdateDialog.tsx`: if you want it, say so and it is added to UD1.)
- **Acceptance test:** `SettingsDialog.test.tsx` with `@tauri-apps/api/app` `getVersion` mocked to `"1.0.0"`: the dialog shows `1.0.0`. Fails now.
- **Area:** frontend settings.
- **Files:** `src/components/SettingsDialog.tsx`, `src/i18n/*.json`, tests.
- **Depends on:** none. Only the Settings dialog changes in this lane (lane 4 owns `UpdateDialog.tsx`); the Settings line is enough for criterion 10.

#### SD1: Settings dialog: double Save, Cancel during a save, no initial focus
- **Source:** lane 4 minors; scout minorsA ST-A and ST-B (merged).
- **Current state:** `src/components/SettingsDialog.tsx:161` disables Save only for invalid fields; `submit` (`:66-75`) awaits `saveSettings` and then calls `useApp.setState` even after Cancel or Esc; there is no `autoFocus`, `aria-invalid` or pending guard. `sanitize` (`src/settings/settings.ts:57-58`) accepts `""` for `interpreter` and `customInterpreter`, so a hand-edited file skips the fallback.
- **What to do:** a `pending` flag that disables Save and drops the result after close; focus on the first control; `aria-invalid` and `aria-describedby` on invalid inputs; treat `""` as null in `sanitize`; clear the plugin-store spies in `beforeEach` (`src/test-setup.ts`).
- **Acceptance test:** `SettingsDialog.test.tsx`: a double click on Save calls `saveSettings` once; Cancel during a pending save leaves `settingsOpen` false and does not apply the patch; `document.activeElement` is inside the dialog on open. `settings.test.ts`: `sanitize({interpreter: ""})` gives null. All fail now.
- **Area:** frontend settings.
- **Files:** `src/components/SettingsDialog.tsx`, `src/settings/settings.ts`, `src/test-setup.ts`, tests.
- **Depends on:** VR1.

#### TS2: i18n and contract tests that pass with a missing key
- **Source:** lane 19 minors (LG6, H18) and lane 5 minors; scouts minorsB LG1, minorsA test weaknesses.
- **Current state:** `src/panels/CallTree.tsx:311,331` choose a key by ternary (`callTree.collapse` or `expand`, `callTree.interrupted` or `running`); `src/i18n/i18n.test.ts` has no match for `callTree` and the literal scan skips ternaries, so deleting those keys from both catalogs passes every test; `i18n.test.ts:158` `looksLikeKey` needs a dot, so a top-level key (`appName`, `TopBar.tsx:67`) is not seen; plural keys with one form pass; `src/trace/tables.contract.test.ts:209` matches `` `name[`(] `` on any row, so a command mentioned in another row passes; `src/timeline/draw.test.ts` (S13) test 1 passes with a clamp-only `draw.ts`; the `formatCount` counter has no assertion in `Timeline.test.tsx`.
- **What to do:** a family test for the ternary keys (scan the literals inside `t(...)`, ternary branches included); match the first cell of the row; require both plural forms; assert `cursor[0] - red.x >= 2` in `draw.test.ts`; one assertion on the counter text.
- **Acceptance test (mutations, each green now and red after):** delete `callTree.expand` from both catalogs; delete the row of `get_exceptions_at` but keep its mention in another row; remove the `other` form of a plural; make `draw.ts` clamp only.
- **Area:** frontend tests.
- **Files:** `src/i18n/i18n.test.ts`, `src/trace/tables.contract.test.ts`, `src/timeline/draw.test.ts`, `src/timeline/Timeline.test.tsx`.
- **Depends on:** none.

**Lane 6: Rust env and run** (stage 1, G_UI_RUST; SV12 is in the Sol 6-7 section)

#### EC6: First-Run errors that are still plain English
- **Source:** lane 18 candidate; PRD criterion 8 lists "preparazione dell'ambiente alla prima esecuzione non riuscita"; scouts step8 EC6 and minorsB EN1.
- **Current state:** `src-tauri/src/pyenv.rs:244-254` calls the probe of the bundled Python with step `None`, so `run_checked` (`:136-147`) returns `cannot probe the bundled Python: ...` as plain text; `:256` `"the bundled Python printed no version"`; `:331` and `:372` `cannot create <data>`. `env_failed` (`:119-127`) exists only for `copy`, `venv`, `ensurepip` and `lock`. A student on a Mac before the Gatekeeper approval, or with a read-only data folder, gets raw English in an Italian UI.
- **What to do:** add the steps `probe` and `data` to `env_failed`, map the three sites, add the two step names to `en.json` and `it.json` (`codes.env_failed`, `en.json:222`).
- **Acceptance test:** `src-tauri/tests/pyenv.rs`: `ensure_until` with a non-existent bundled python and with a `data` path under a file give JSON with `code: env_failed` and `params.step` `probe` and `data`; `src/errors.test.ts` translates both. Fails now (plain strings).
- **Area:** Rust env, i18n.
- **Files:** `src-tauri/src/pyenv.rs`, `src-tauri/tests/pyenv.rs`, `src/i18n/en.json`, `it.json`.
- **Depends on:** none.

#### PT1: `pip-tmp/<pid>` is never swept at start, and `PIP_PYTHON` redirects an install
- **Source:** lane 7 minor (T18) and candidate; scouts step8 PT1, minorsA PIP1.
- **Current state:** `src-tauri/src/lib.rs:288` calls `runner::cleanup_stale(&runs_dir)` only; `pip_tmp_dir` is `runner.rs:872-875`, so a crash or a locked file on Windows leaves it for ever, and the "left for the next start" warning of `delete_with_retry` is false for it. `DESTINATION_VARS` (`src-tauri/src/packages.rs:191`) has four entries and lacks `PIP_PYTHON`: an inherited one sends an install to another interpreter while pip reports success (pip >= 22.3).
- **What to do:** also call `cleanup_stale(&data_dir.join("pip-tmp"))` at start; add `PIP_PYTHON` to `DESTINATION_VARS`; `pip_list` also drops `PIP_USER` and `PIP_PATH`.
- **Acceptance test:** `src-tauri/tests/runner.rs`: a dead-pid folder under `<data>/pip-tmp` is gone after setup; `src-tauri/tests/packages.rs`: an install with `PIP_PYTHON=/other/python` in the environment still lands in the app venv, and `pip_list` with `PIP_USER=1` still lists the packages. All fail now.
- **Area:** Rust pip.
- **Files:** `src-tauri/src/lib.rs`, `src-tauri/src/packages.rs`, `src-tauri/tests/runner.rs`, `src-tauri/tests/packages.rs`.
- **Depends on:** none.

#### PJ1: Opening a large folder walks every hidden tool folder, and `dist-packages` is listed
- **Source:** step 4 lane 1 (R6) and CI side run minor 4; scouts older PJ1, minorsB TR1; Q29 for the TDD sentence.
- **Current state:** `src-tauri/src/project.rs:13-21` `SKIPPED` has `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `.git`, `node_modules` only; `MAX_FILES = 5000` (`:10`) limits the returned `.py` files, not the walk. `.cache`, `.local`, `.tox`, `.mypy_cache` and `.idea` are walked in full, and a dot-folder sorts first, so the 5,000 files that survive the cap can all come from them and cut the student's own. The tracer excludes `dist-packages` (`tracer.py:91`) but the list does not.
- **What to do:** skip every folder whose name starts with `.` (this covers `.cache`, `.local`, `.tox`, `.mypy_cache`, `.idea`) and `dist-packages`; write the same list in `docs/ipc.md:58` and `src/trace/types.ts:523`.
- **Acceptance test:** `src-tauri/tests/project.rs`: a tree with `.cache/a.py`, `.tox/b.py`, `lib/dist-packages/d.py` and `src/c.py` lists only `src/c.py`; a tree with more hidden `.py` files than the cap keeps the visible ones. Fails now.
- **Area:** Rust project.
- **Files:** `src-tauri/src/project.rs`, `src-tauri/tests/project.rs`, `docs/ipc.md`, `src/trace/types.ts`.
- **Depends on:** none.

#### UX1: Updater tests that hang or pass when they should fail
- **Source:** fix lane B and updater side run minors; scout minorsB UT1 (Rust half). Renamed from UT1, which is a steps 6-7 id; it moved after TS3 so that lane 12 writes its updater tests with the time limits in place.
- **Current state:** `src-tauri/tests/updater.rs:62-75` `updater()` sets no timeout and `silent_server` (`:224`) accepts and never replies, so the two refusal tests hang instead of failing without the fix; `serve_package` (`:141`) calls `accept()` twice and can hang; `an_unreachable_server_is_an_error` binds port 0, drops the listener and expects a failure (another process can take the port); `the_before_exit_hook_...` (`:317-327`) asserts `run_ended` only after `hook()` returns, so a hook that cleans up first still passes; a doc line is misplaced above `enum Busy` (`runner.rs:535-536`).
- **What to do:** `.timeout(5 s)` on the `updater()` builder; assert `run_ended` inside the cleanup closure; a refused port that stays held for the test; fix the doc line.
- **Acceptance test (mutations):** remove the fix behind a refusal test: it fails within 5 s instead of hanging; swap the hook order (cleanup before `shutdown`): the hook test goes red (green now).
- **Area:** Rust tests.
- **Files:** `src-tauri/tests/updater.rs`, `src-tauri/src/runner.rs`.
- **Depends on:** TS3 (lane order).

#### TS3: Rust tests that pass without their fix or break each other
- **Source:** lane 7 minors (T8, T9) and lane 19 candidate; scouts minorsA, minorsB PK1.
- **Current state:** `repairing_an_environment_without_pip_ignores_the_launch_folder` (`src-tauri/tests/pyenv.rs`) builds the venv with the bundled Python, so `ensure` runs `-m venv --upgrade`, which installs pip itself; `ensurepip` is never reached and only the marker assertion fails on the old code. `LaunchFolder` (`tests/common/mod.rs`) changes the working directory and `an_install_cannot_be_redirected_outside_the_environment` (`tests/packages.rs`) sets `PIP_TARGET`, `PIP_PREFIX`, `PIP_ROOT`, `PIP_USER` and `PIP_CONFIG_FILE` for the whole process while other tests run in parallel (a false failure, never a false pass). Only `PIP_TARGET` and `PIP_CONFIG_FILE` were run against the old code. `tests/packages.rs:386-395` clears inherited `PIP_*` only in `hang_pip`, so three tests fail with `PIP_QUIET=1` or `PIP_FIND_LINKS` in the environment.
- **What to do:** rebuild the T8 setup: run `ensure` once, delete the `pip*` folders from purelib and `env/.stepscope-ready`, run `ensure` again inside `LaunchFolder`; a shared mutex (or a test binary of its own) for the tests that change the cwd or the process environment; clear inherited `PIP_*` in the shared setup (`tests/common`); run the five redirect cases against the old code once and say so.
- **Acceptance test:** the T8 test fails on the old `pyenv.rs` with `No module named pip`; `PIP_QUIET=1 PIP_FIND_LINKS=/nonexistent cargo test --test packages` passes (it fails now).
- **Area:** Rust tests.
- **Files:** `src-tauri/tests/pyenv.rs`, `src-tauri/tests/packages.rs`, `src-tauri/tests/common/mod.rs`.
- **Depends on:** PT1.

**Lane 7: tracer** (stage 1, G_RUST_PY with PY_FULL; SV9 and SV17 are in the Sol 6-7 section)

#### TR1: A valid generator program crashes the tracer on Python 3.11
- **Source:** Phase B / step 5 lane 6 candidate (edge cases); reproduced by the scout "older" and again by me on 8/12 (`~/.local/bin/python3.11`); the scout "step8" could not reproduce it (another patch version or program).
- **Current state:** this program ends with status `error` after 24 steps, `IndexError: list index out of range` at `tracer/stepscope_tracer/tracer.py:532` (`if self.stack[-1].frame is not frame:` in `local_trace`); 3.9, 3.10, 3.12, 3.13 and 3.14 run it (`ok`, 26-28 steps):
  ```python
  def inner():
      try:
          x = yield 1
          yield x
      except KeyError:
          return 9
  def outer():
      r = yield from inner()
      yield r
  g = outer(); next(g); g.send(4)
  print(g.throw(KeyError))
  ```
- **What to do:** in `local_trace`, an empty stack or a frame that is not the top means "not one of ours": return quietly, as the other frame-mismatch paths do.
- **Acceptance test:** `tracer/tests/test_exceptions.py`: the program above gives `done.status == "ok"` and `9` in the output. Red on 3.11 (CI2 runs it), green on the other versions. The developer runs it on 3.11 and quotes the red run.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_exceptions.py`.
- **Depends on:** none.

#### SI1: A `for` over a class iterator leaves caught `StopIteration` rows
- **Source:** lane 20 candidate; scout minorsB; measured again on 8/12; Q27.
- **Current state:** a class with `__iter__` returning `self` and a `__next__` that raises `StopIteration`, used in two `for` loops (3 and 2 items), gives four rows (`StopIteration`, caught) on 3.11 and 3.13. Generators and `ends_iteration` (`tracer.py:105`) are handled; this case is not, and `docs/known-issues.md` has no entry.
- **What to do:** Q27: do not record the `StopIteration` that a `for` loop (or `async for` with `StopAsyncIteration`) receives from a class iterator; one raised and caught by the student's own `try` stays. If it cannot be done soundly in two rounds: park the point and write the known-issues entry.
- **Acceptance test:** `tracer/tests/test_exceptions.py`: the program above has no exception rows; a program with `try: next(it) except StopIteration:` has one, caught. Fails now (4 rows). Run on 3.9, 3.11, 3.13 and 3.14.
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/tests/test_exceptions.py`, `docs/known-issues.md` (only if parked).
- **Depends on:** TR1.

#### TS1: Tracer tests that are too loose
- **Source:** lanes 2 and 6 minors; scout minorsA test weaknesses.
- **Current state:** (the loose H4 `freed_at` assertion moved to SV17) the H1 test (`tracer/tests/test_stdio.py`) compares the concatenation of rows, not each step's own text; `test_recursion.py:90` loops only `range(1, 30)`, so the branch `mark = limit - 50 if limit > 200` (`tracer.py:412`) has no test.
- **What to do:** compare each step's own text; add limits 250 and 1000.
- **Acceptance test (mutations):** move text between steps of one output: the H1 test goes red; set the mark to `limit - 40`: the recursion test goes red on a leg where the limit applies. All green now.
- **Area:** tracer tests.
- **Files:** `tracer/tests/test_stdio.py`, `tracer/tests/test_recursion.py`.
- **Depends on:** SV17 (lane order).

**Lane 8: CI and release** (stage 1; SV18 is in the Sol 6-7 section; FE + RUST + `actionlint` + GitHub runs)

#### NO1: No third-party notices ship with the app
- **Source:** PRD 9; scout gaps REL1; Q25.
- **Current state:** `LICENSE` is the project's MIT text only; no `THIRD-PARTY*`, `NOTICE*` or `licenses/` file is tracked (`ls` of the root, 8/12). `tauri.conf.json:25-29` bundles `resources/python` and `resources/tracer` only. `src/main.tsx:3-6` bundles Inter and JetBrains Mono from `@fontsource` (SIL OFL 1.1, which requires the licence text to travel with the fonts); `scripts/fetch-python.mjs:25` bundles python-build-standalone `install_only_stripped` (CPython under the PSF licence plus OpenSSL, SQLite, zlib and others).
- **What to do:** `THIRD-PARTY-NOTICES.md` as in Q25 (the table is generated by a script from `cargo metadata` and `package-lock.json`, runtime packages only); ship it through `bundle.resources` or `scripts/prepare-resources.mjs`; a README line; `scripts/check-bundle.mjs` fails an installer without it. The developer lists any package whose licence is not permissive (MPL, LGPL, GPL) and CONFLICTs on it.
- **Acceptance test:** `scripts/check-bundle.test.ts`: a fake installer without the notices file fails; `scripts/config.test.ts`: the file exists and names "OFL", "PSF", "Inter" and "JetBrains Mono". Both fail now. The dry run shows the line in each installer log.
- **Area:** release.
- **Files:** `THIRD-PARTY-NOTICES.md`, new `scripts/notices.mjs`, `src-tauri/tauri.conf.json`, `scripts/prepare-resources.mjs`, `scripts/check-bundle.mjs`, tests, `README.md` (one line).
- **Depends on:** none.

#### RL8: The release smoke does not prove "no Python installed", and it reuses the deb's Python copy
- **Source:** lane 22 minors; PRD criterion 9; scouts step8 RL8/RL9, minorsB RL1/RL2.
- **Current state:** `.github/workflows/release.yml:131-133` says "The runners have a system Python, so 'no Python installed' is a manual check". `smoke()` (`:146-152`) removes only `$data/env`, so `$data/runtime/<version>/python` from the deb run stays and `pyenv::copy_runtime` skips the copy for the AppImage run: a broken stdlib in the AppImage would still pass. `:208` `taskkill //F //IM stepscope.exe || true` logged `Invalid argument/option - '//F'` in the dry run, hidden by `|| true`.
- **What to do:** run the Linux smoke in a bare `ubuntu:24.04` container (no `python3`; install xvfb and the deb with apt) and add `command -v python3 && exit 1`; on Windows and macOS assert that `where python` / `command -v python3` fail, or start with a PATH without Python; `rm -rf "$data/env" "$data/runtime"` in `smoke()`; `taskkill /F /IM stepscope.exe` without `|| true`.
- **Acceptance test:** `scripts/config.test.ts`: the workflow contains the assertion, removes `runtime`, and has no `taskkill //`. Fails now. The dry run shows the assertion line in each log.
- **Area:** release workflow.
- **Files:** `.github/workflows/release.yml`, `scripts/config.test.ts`.
- **Depends on:** none.

#### RL9: Workflows have no timeouts, and the signing workflow pins actions by tag
- **Source:** lane 21 minors; scout minorsB RL3; Q28.
- **Current state:** `ci.yml` has no `timeout-minutes` at all (`grep` found none in the three workflows); `release.yml:83` (`dtolnay/rust-toolchain@stable`) and `:102` (`tauri-apps/tauri-action@action-v1.0.0`) are pinned by tag in the file that holds `TAURI_SIGNING_PRIVATE_KEY` (`:104-105`); `native.yml:31` too; the tauri-driver cache key of the `e2e` job is a fixed `-v1` (`ci.yml:117`).
- **What to do:** `timeout-minutes` on every job; Q28: SHA pins with the tag in a comment in `release.yml`; the version of `tauri-driver` in the cache key.
- **Acceptance test:** `scripts/config.test.ts`: every job of the three files has `timeout-minutes`; every `uses:` of `release.yml` ends in 40 hex characters. Fail now. `ci.yml` stays green on the run branch.
- **Area:** CI.
- **Files:** `.github/workflows/*.yml`, `scripts/config.test.ts`.
- **Depends on:** RL8.

#### RL10: A failed dry-run build leaves its draft release behind
- **Source:** fix lane B minor; scout minorsB RL4.
- **Current state:** the delete step (`release.yml:276-281`) sits behind `needs.build.result == 'success'`, so a failed leg skips it.
- **What to do:** a separate cleanup job with `if: always() && github.ref_type != 'tag'` that deletes the `dry-run-` draft.
- **Acceptance test:** `scripts/config.test.ts`: a job with `if: always()` deletes the draft and does not run for a tag. Fails now. The dry run shows the cleanup line.
- **Area:** release workflow.
- **Files:** `.github/workflows/release.yml`, `scripts/config.test.ts`.
- **Depends on:** RL9.

#### RL11: Release scripts accept bad arguments and then pass
- **Source:** lane 10 minors (BS3, BS4, BS5) and lane 21 minor; scouts minorsA RL1, minorsB RL5. Fails open, so a typo in the workflow turns a check off.
- **Current state:** `scripts/check-bundle.mjs:241` `expect = (take("--expect") ?? "").split(",").filter(Boolean)` turns a missing or empty `--expect` into `[]` and unknown flags are ignored; `:242` `--glibc-max` is passed unchecked and `checkGlibc` (`scripts/check-glibc.mjs:51-52`) does `max.split(".").map(Number)`, so `2,35` gives NaN and the check passes; `glibcVersions` (`:41`) runs `/GLIBC_(\d+)\.(\d+)/g` over the whole objdump output, including the header with the file path; `:159-164` a failed `hdiutil detach` is only logged and the `rmSync` of the still-mounted volume can throw and hide the verdict.
- **What to do:** reject an empty `--expect`, an unknown kind and any other `--` flag; assert `/^\d+\.\d+$/` in `checkGlibc`; match `\(GLIBC_(\d+)\.(\d+)`; wrap the `rmSync` in its own `try` with a warning and skip it when the detach failed.
- **Acceptance test:** `scripts/check-bundle.test.ts`, `check-glibc.test.ts`: `--expect` (empty) and `--glibc-max 2,35` exit 1; a binary under a folder named `GLIBC_9.99` is not reported as that version; a stub `hdiutil` whose detach fails keeps the real verdict. All fail now.
- **Area:** release scripts.
- **Files:** `scripts/check-bundle.mjs`, `scripts/check-glibc.mjs`, their tests.
- **Depends on:** NO1.

**Lane 9: E2E and performance** (stage 1, G_E2E; each new spec also gets its section in `docs/manual-checks.md` and its name in `scripts/manual-checks.test.ts`, which the test requires)

#### PF1: N1 and criterion 1 are not measured through the real commands
- **Source:** TDD 8 "Prestazioni"; PRD N1 and criterion 1; scouts step8 PF1, gaps PERF1; known-issues "No benchmark in the repo".
- **Current state:** `scripts/bench/run_bench.py` times only the tracer (N5). The largest Rust trace test is the 200,000-child one (`src-tauri/tests/trace.rs:871-891`, bound 2 s, `get_calls` only). The 3M-step timings in known-issues come from a test that was not kept. Nothing traces 500k or 1M steps and times `get_steps`, `find_step` and `get_timeline`.
- **What to do:** an `#[ignore]` Rust test (`src-tauri/tests/perf.rs`) that traces `scripts/bench/fib.py` (971,144 steps, about 50-60 s here) with the bundled tracer, then times `get_steps` at 200 random windows plus step 0 and the last step, `find_step` (breakpoint and step over) and the first `get_timeline`; each maximum under 100 ms times `STEPSCOPE_N2_SCALE`; it prints the numbers. Run with `cargo test --release --test perf -- --ignored --nocapture`. The orchestrator runs it once after the merge and A3 runs it on the reference PC.
- **Acceptance test:** the test; it must go red on a mutant that multiplies the keyframe interval by 100, or a `get_steps` that scans from step 0 (the developer runs both mutants and quotes the numbers).
- **Area:** Rust performance.
- **Files:** `src-tauri/tests/perf.rs`, `scripts/bench/` (a README line).
- **Depends on:** none.

#### PF2: N2 is measured in Chromium only
- **Source:** known-issues "N2 is measured in Chromium only"; scout step8 PF2.
- **Current state:** N2 is measured only by `scripts/browser-check.mjs` (headless Chromium); `tauri-driver` runs on Linux CI (`ci.yml:93-122`).
- **What to do:** `e2e/n2.spec.mjs`: a program that builds the 621-object heap of TDD 6.2 and retargets a variable in a loop; ArrowRight dispatched in the page as browser-check does; p95 over 100 cached steps; budget `16 * STEPSCOPE_N2_SCALE` (CI scale 3, `ci.yml:88-91`); the numbers are printed.
- **Update (visualizer decision Q8 = A, 12/12):** in GitHub CI the spec reports its p95 without failing: the e2e step of `ci.yml` sets `STEPSCOPE_N2_REPORT=1` and `n2Failure` of `e2e/n2.spec.mjs` then returns no failure for a p95 over the budget. That check failed on about 40% of GitHub e2e jobs since step 8 (median p95 32-114 ms against 48 ms on the same commit). Locally (`npm run e2e` on a developer machine) it fails as before; `browser-check` keeps its N2 checks; the budget is unchanged. Test: `scripts/viz-geometry.test.ts`.
- **Acceptance test:** the spec; a mutant that makes `measure(false)` always run (`Viz.tsx:404`) must push it over the budget. Fails before (no spec).
- **Area:** E2E.
- **Files:** `e2e/n2.spec.mjs`, `docs/manual-checks.md`, `scripts/manual-checks.test.ts`.
- **Depends on:** none.

#### PF3: N3 (start under 2 s) and N4 (idle RAM under 250 MB) are not measured anywhere
- **Source:** PRD N3, N4; scouts step8 PF3, gaps PERF2; Q26.
- **Current state:** no test or script (`grep` for rss, startup, idle in `scripts/` and `e2e/` finds nothing). First-run environment preparation (about 110 MB copy and the venv) is excluded from any timing.
- **What to do:** `e2e/startup.spec.mjs` (Linux): time from launching the binary to the first heading on a warm second start; once idle, the sum of PSS (or RSS) of the app process and its WebKit children from `/proc`; print both numbers; assert the loose budgets of Q26 with the CI scale. A number over the PRD figure is reported in the point's result, not hidden.
- **Acceptance test:** the spec; red when the budget is set to 0 (shown once); the printed numbers are quoted.
- **Area:** E2E.
- **Files:** `e2e/startup.spec.mjs`, `docs/manual-checks.md`, `scripts/manual-checks.test.ts`.
- **Depends on:** none.

#### E2E1: Criteria 6 and 7 in the real window, and a CSP violation listener
- **Source:** TDD 8; known-issues:28 ("the webview reports no CSP violation"); scout step8 E2E1.
- **Current state:** the specs are `main-flow, save-file, stop-loop, export, numpy-venv, topbar, banner, input, problems-layout, prompt-keyboard, packages, isolation-a, isolation-b`. None covers an uncaught `IndexError` marked on the timeline, underlined and shown with its traceback (criterion 6), or two variables on one list and `b = a.copy()` (criterion 7) in the window; no spec records `securitypolicyviolation` (CSP at `tauri.conf.json:23`).
- **What to do:** `e2e/criteria.spec.mjs`: criterion 7 (two arrows to one card, then two cards), criterion 6 (timeline marker, editor decoration, traceback in Problems); a listener installed at start that collects `securitypolicyviolation` events and the spec asserts none.
- **Acceptance test:** the spec; a mutant that removes the underline decoration, or one that breaks the CSP (for example `worker-src 'self'` without `blob:`), turns it red (both mutants run once and quoted).
- **Area:** E2E.
- **Files:** `e2e/criteria.spec.mjs`, `docs/manual-checks.md`, `scripts/manual-checks.test.ts`.
- **Depends on:** PF3.

#### E2E2: Criterion 4 (two modules that import each other) in the window
- **Source:** scout step8 E2E2; covered today by `src-tauri/tests/runner.rs:927-930` and `src/App.test.tsx:1289`, not through the window (a folder cannot be opened without a native dialog).
- **What to do:** `e2e/project.spec.mjs`: the spec writes a `session.json` (`{project:{root,entry},tabs:[]}`, `src/session.ts:8-41`) into the scratch config folder in `before`, calls `browser.reloadSession()`, runs, and checks frames in both files.
- **Acceptance test:** the spec; fails before (no spec); red when one of the two files does not import the other.
- **Area:** E2E.
- **Files:** `e2e/project.spec.mjs`, `docs/manual-checks.md`, `scripts/manual-checks.test.ts`.
- **Depends on:** E2E1.

**Lane 10: docs** (stage 2, FE only; SV19 and SV20 are in the Sol 6-7 section)

#### MC3: Written procedures for the acceptance criteria, performance and native checks
- **Source:** scouts step8 DOC5 (i, ii, v), gaps MAN1, PERF2, LIB1; TDD 8.
- **Current state:** `docs/manual-checks.md` has one section per spec, the macOS section and a 6-line update check (`:93-100`). It never mentions a machine without Python, Windows 11, Ubuntu 24.04 or "criterion 9"; there is no list for criteria 1, 4, 6, 7, 8 on a clean machine, none for N3, N4, N6; the native checks that CI cannot reach are missing (conda activation on Windows, `py -0p`, the WindowsApps alias, the macOS `/usr/bin/python3` installer prompt, the AppImage mounted twice, Gatekeeper on a quarantined download, Copy in Problems in each webview, ArrowDown on the interpreter select in WebView2 if IN1 was dropped); there is no manual check for a real library (torch or scikit-learn: a card with the type and expandable attributes; matplotlib already works).
- **What to do:** sections "Acceptance criteria" (per OS; criterion 9 with the uninstall check; SmartScreen and Open Anyway; the number of Stepscope shown in Settings, VR1), "Performance on the reference PC" (the A3 commands: `npm ci`, `STEPSCOPE_N2_SCALE=1 npm run browser-check`, `python scripts/bench/run_bench.py`, `cargo test --release --test perf -- --ignored --nocapture`, the PF3 numbers, Task Manager and Activity Monitor lines for N3 and N4), "Native checks", "Libraries", and a results table (OS, version, check, pass or fail). The update check section gains two lines: on Windows, Install with a second Stepscope window open is refused with "Close the other Stepscope windows first" and the second window keeps its text (SV1, Q33); on Linux without FUSE, an AppImage started with `--appimage-extract-and-run` comes back as the new version after Install (SV7).
- **Acceptance test:** `scripts/manual-checks.test.ts` requires those headings, "criterion 1" to "criterion 10" named, "Windows 11", "Ubuntu 24.04", "without Python", "startup" and "RAM". Fails now.
- **Area:** docs.
- **Files:** `docs/manual-checks.md`, `scripts/manual-checks.test.ts`.
- **Depends on:** SV20, lane 9, VR1, PF1, PF3.

#### RD1: `docs/release.md` for the updater test and the publication
- **Source:** scouts step8 DOC5 (iii, iv); A6, A8.
- **Current state:** only the header of `scripts/prepare-update-test.mjs:1-5` describes the updater test; nothing describes the steps of A8.
- **What to do:** `docs/release.md`: (A6) `tauri signer generate`, the throwaway public repository, its secrets, `node scripts/prepare-update-test.mjs <checkout> 0.0.1 <owner/repo> <pubkey>`, tags `v0.0.1` then `v0.0.2`, publishing the draft, the check lines of `manual-checks.md`; (A8) `node scripts/check-version.mjs v1.0.0`, tag `v1.0.0`, a green `release.yml`, publish the draft, check `latest.json` with `scripts/check-latest-json.mjs`, set the date in `CHANGELOG.md`, delete leftover dry-run drafts and `gh-run/` and `release-dry-run/` branches.
- **Acceptance test:** `scripts/docs.test.ts`: `docs/release.md` mentions `prepare-update-test.mjs`, `check-version.mjs`, `check-latest-json.mjs` and `latest.json`. Fails now.
- **Area:** docs.
- **Files:** `docs/release.md`, `scripts/docs.test.ts`.
- **Depends on:** MC3.

#### DC3: Two one-line corrections of the TDD (only if Q29 is approved)
- **Source:** Q29; scout minorsB TR1.
- **Current state:** `docs/TDD.md:94` names five default exclusions; the tracer has six.
- **What to do:** add `dist-packages` to that sentence. Nothing else in the TDD or PRD changes.
- **Acceptance test:** `scripts/docs.test.ts`: the TDD sentence contains `dist-packages`. Fails now.
- **Area:** docs.
- **Files:** `docs/TDD.md`, `scripts/docs.test.ts`.
- **Depends on:** SV20.

### Sol 6-7 verification points

The independent verification of steps 6-7 (run 12c9c699, gpt-6.2-sol, on 17c2f2d; summary `/root/stepscope-coord/sol67-summary.md`, evidence `/root/.cache/stepscope-work/sol67/sol67-reports.json`) found no critical, 10 majors (SV1-SV10, in the order of the summary) and 10 minors (SV11-SV20, its section 5; its only "new behavior without a decision", section 4, is SV11). Each was reproduced by Sol in the real app (WebKitGTK under Xvfb, a packaged AppImage, real CPython) or in Chromium unless "code review" is said. Where a scout point covered the same code, it was merged into the V point and removed from its lane: VZ1 into SV10, UT2 into SV6, the H4 part of TS1 into SV17, DC1 into SV19, DC2 into SV20. The V points sit in the lanes of their files (see the execution plan); the updater flow points (UG1, SV1, SV5, SV6, SV7, SV11) make lane 12 in stage 2, because they share `update.rs`, `lib.rs`, `update.ts` and `UpdateDialog.tsx` with lanes 4, 5 and 6. SV1 needs Q33.

#### SV1: An update started from one window force-closes another Stepscope window on Windows
- **Source:** Sol 6-7 major 1 (UP8/Q13), code review of the pinned Tauri NSIS template; Q33. Lane 12.
- **Current state:** Q13's guard (`src/components/UpdateDialog.tsx:16,54`) and the before-exit hook (`src-tauri/src/lib.rs:269-279`) cover only the window that starts the update. The updater runs the NSIS installer in passive mode (`/P /UPDATE`); its `CheckIfAppIsRunning` (`nsis/includes/process.nsh:48-55` in the pinned Tauri bundler) skips the prompt in passive mode and calls `RmShutdown(RmForceShutdown)` on every process that uses the installed `stepscope.exe`. A second window with unsaved text is killed. The Windows dry run never has a second instance.
- **What to do:** Q33: on Windows, before the download, `install_update` lists the other processes whose executable is the running one (excluding its own pid); if there is one, it refuses with a coded error (`update_other_instances`, translated: "Close the other Stepscope windows first"). The dialog shows it like `update_failed` and Later and Install stay usable. Linux and macOS are unchanged (the other process keeps its old copy).
- **Acceptance test:** `src-tauri/tests/updater.rs`: with an injected process list holding another pid with the same executable, `install_update` returns `update_other_instances` and never downloads (the test server records no request); with only its own pid it proceeds. On `windows-2025` through `native.yml` (`gh-run/step8-lane12`): a test that copies a helper executable, starts it twice and sees the detection report the other pid. `src/errors.test.ts` translates the code. All fail now. A6 on Windows repeats it by hand with two windows (`docs/manual-checks.md`, MC3).
- **Area:** Rust updater, i18n.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/updater.rs`, `src/i18n/en.json`, `it.json`, `src/errors.test.ts`.
- **Depends on:** SV7 (same command).

#### SV2: A second window undoes the settings saved by the first
- **Source:** Sol 6-7 major 2 (ST1), two real Linux instances. Lane 5.
- **Current state:** `storage()` (`src/settings/settings.ts:98-107`) keeps one plugin-store handle per process for the life of the app; `saveSettings` (`:138-141`) writes its whole cached copy. Two windows share `settings.json`: B changing only its interpreter rewrote A's saved theme and arguments, and B quitting with no change did the same, because plugin-store 2.5.1 saves every loaded store on `RunEvent::Exit` (registered at `src-tauri/src/lib.rs:251`) even with `autoSave: false`.
- **What to do:** a save is a read-merge-write against the file on disk that writes only the fields of the patch, under a cross-process lock (a small Rust command with a lock file in the app data folder is the simplest sound way; the developer may keep the plugin if it offers the same). No loaded store stays open after a load or a save, so the exit save cannot write a stale copy. The session file keeps one writer per close (the last window closed wins), as today.
- **Acceptance test:** a Rust or `settings.test.ts` test with two independent handles on one file: A saves theme and arguments, B saves only the interpreter, a fresh load has all three; B loaded before A's save and then "exits" (the plugin's exit save, or its equivalent) leaves A's values. Fails now. The developer also runs the two-window case once in the real app under Xvfb and quotes it.
- **Area:** frontend settings, Rust.
- **Files:** `src/settings/settings.ts`, `src-tauri/src/lib.rs` (and a new small module if a command is added), tests.
- **Depends on:** SV13 (same file).

#### SV3: The second Run recreates and runs a pinned file that was renamed outside the app
- **Source:** Sol 6-7 major 3 (T3), real Linux app. Lane 2.
- **Current state:** T3 unpins a missing pinned file on the first Run (`src/controller.ts:544-557`), but when that file is still the active tab, the next Run takes the active tab as the target, saves its buffer to the old path (`:629-640`) and runs it: the console printed "executed old module". The tests start with another tab active (`controller.test.tsx:2673`).
- **What to do:** mark a buffer whose file vanished when Run unpinned it; while its path is missing, Run neither writes nor runs it and shows a notice asking to pick another tab or to save the buffer with Save or Save As (an explicit save clears the mark).
- **Acceptance test:** `controller.test.tsx`, clean and dirty buffer: pin `module.py` with it active, make it missing, Run twice: no `write_file` and no `start_run` for the old path; selecting `main.py` and Run runs it without recreating `module.py`; Save on the marked buffer writes it and clears the mark. Fails now.
- **Area:** frontend controller.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`, `src/i18n/*.json` (the notice).
- **Depends on:** TW1 (same functions).

#### SV4: Run during session restore runs the wrong file in single-file mode
- **Source:** Sol 6-7 major 4 (SR3), Playwright with the project listing held. Lane 11.
- **Current state:** restore (`src/controller.ts:66-87`) publishes the tabs before the project listing returns; Run (`:581-599`) is live meanwhile, so it sent `start_run` for the visible `exercise.py` with `single_file: true` instead of the pinned `main.py`. `src/App.tsx:75-82` starts the restore without a gate.
- **What to do:** publish tabs, active tab, project and pin in one state update at the end of the restore, and refuse Run in the controller (button and Ctrl/Cmd+Enter) until restore has finished or failed.
- **Acceptance test:** `controller.test.tsx` / `App.test.tsx`: with `list_project_files` held, neither the button nor Ctrl+Enter sends `start_run`; after release, Run starts `main.py` in project mode. Fails now.
- **Area:** frontend session.
- **Files:** `src/controller.ts`, `src/App.tsx`, tests.
- **Depends on:** SF1.

#### SV5: A stalled update download locks the window behind the dialog
- **Source:** Sol 6-7 major 5 (UP7), a real AppImage against a server that stops after one byte. Lane 12.
- **Current state:** `update::install_update` (`src-tauri/src/update.rs:93-119`) and the updater client set no connect or read deadline (the pinned reqwest 0.13.5 has none by default); while the promise is pending the dialog disables Later and ignores Esc (`src/components/UpdateDialog.tsx:39-54`). After 12 s the dialog still said "Installing", with no way out but quitting.
- **What to do:** a connect deadline (15 s) and a download idle deadline (no byte for 30 s; no short total limit, a slow healthy download must finish), and a separate bound for the manifest request; a timeout maps to the translated `update_failed`, which re-enables Later and Install.
- **Acceptance test:** `src-tauri/tests/updater.rs` with the deadlines injected short (a seam): a server that sends the headers and one byte and holds makes `install_update` fail with `update_failed` within the deadline and leaves the old executable unchanged; `UpdateDialog.test.tsx`: after that rejection Later and Install are enabled. Fails now (hangs; UX1 gives the test its own time limit).
- **Area:** Rust updater, frontend update.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/tests/updater.rs`, `src/components/UpdateDialog.tsx`, its test.
- **Depends on:** SV11.

#### SV6: An update found after the first render is never offered (PRD criterion 10)
- **Source:** Sol 6-7 major 6 (UP3/UP7), confirmed by three areas; a real AppImage with the manifest held 8 s. Merges UT2 (the once-only check is untested). Lane 12.
- **Current state:** `loadUpdateStatus` (`src/update.ts:15-20`) asks once (the `asked` guard) and takes `null` as final, but `get_update_status` (`src-tauri/src/lib.rs:249-252`) returns the cache, which is `null` until `check_at_start` (`:301-306`, `update.rs:23-51`) finishes. The window asked at once, got `null`, the cache then held 1.0.1, and the badge never appeared. `UpdateDialog.test.tsx:33-39` uses `rerender`, which never re-runs a `[]` effect, so deleting the `asked` guard leaves every test green; `:128` `vi.unstubAllGlobals()` is the last line of a test body.
- **What to do:** `update::Status` has Checking and Done states; `get_update_status` awaits the check of this launch when it is still running (it is bounded by SV5's manifest deadline) and returns its result (null for no update, failure or timeout; null at once in debug builds, where no check runs). One network check per launch stays. In the frontend test, call `loadUpdateStatus()` twice and assert one `check`; move the unstub to `afterEach`.
- **Acceptance test:** `src-tauri/tests/updater.rs`: with the manifest held, `get_update_status` called before the release returns 1.0.1 after it, and the server saw one manifest request; a held failure returns null. `UpdateDialog.test.tsx`: a held status resolves to an update and the badge appears without a reload; mutation: delete the `asked` guard, the test goes red. All fail now (or are green on the mutant now).
- **Area:** Rust updater, frontend update.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/lib.rs`, `src/update.ts`, `src-tauri/tests/updater.rs`, `src/components/UpdateDialog.test.tsx`.
- **Depends on:** SV5 (the manifest deadline bounds the wait).

#### SV7: An AppImage started with `--appimage-extract-and-run` installs the update but does not restart
- **Source:** Sol 6-7 major 7 (UP5), a signed 1.0.0 to 1.0.1 update with FUSE disabled. Lane 12.
- **Current state:** the README offers the flag for machines without FUSE (`README.md:49`). The AppImage runtime strips it before starting Stepscope, and the restart (`src-tauri/src/lib.rs:280`, `request_restart`) launches the outer AppImage with the arguments Stepscope got, so the new copy tries to mount, logs `fuse: mount failed: Invalid argument`, and nothing starts. The new file is installed.
- **What to do:** when the app runs extracted (detect it reliably, for example from `APPDIR` and `APPIMAGE` and the runtime's extraction folder; the developer checks the type-2 runtime source), relaunch the outer AppImage in extraction mode (the runtime also reads `APPIMAGE_EXTRACT_AND_RUN=1`; verify), still after the runner shutdown of the before-exit hook.
- **Acceptance test:** a Rust unit test of the relaunch command: in extraction mode it carries the extraction switch, otherwise not; it is built only after the hook ran. Fails now. The orchestrator repeats Sol's packaged check once after the merge (two locally built AppImages 1.0.0 and 1.0.1, a local HTTPS feed, FUSE disabled with `unshare`; 1.0.1 comes up), and A6 includes the no-FUSE line.
- **Area:** Rust updater.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/lib.rs`, tests.
- **Depends on:** SV6.

#### SV8: An unreadable pinned file is restored as the pin, so Run fails
- **Source:** Sol 6-7 major 8 (SR3), real Linux app after a restart. Lane 11.
- **Current state:** restore skips a tab outside `$HOME` (approved limit), but restores its pin because the Rust listing (`list_project_files`) found it (`src/controller.ts:72-83`); Run (`:600-610`) then fails on the fs scope error for the pin instead of running the readable active file.
- **What to do:** restore the pin only after a read allowed in this launch succeeded (reuse the tab read; for a pin with no tab, check it without opening a tab); count an unreadable pin once in the existing skip notice.
- **Acceptance test:** `controller.test.tsx`: a session whose pin is outside the scope plus a readable active file: one skip in the notice, no pin, Run starts the active file. Fails now.
- **Area:** frontend session.
- **Files:** `src/controller.ts`, `src/controller.test.tsx`.
- **Depends on:** SV4.

#### SV9: On Python 3.14 an `atexit` callback adds steps after the uncaught exception
- **Source:** Sol 6-7 major 9 (regression of CIb2), real uv CPython 3.14 and the real Rust backend. Lane 7.
- **Current state:** after an uncaught exception from a deep recursion, the `sys.monitoring` callback that CIb2 re-arms (`tracer/stepscope_tracer/tracer.py:579-601`) is still registered when `tracer/run.py:103-114` runs the traceback and interpreter cleanup, so an `atexit` callback adds steps after the final uncaught step (769 steps, the uncaught event at 765). The Rust backend then reports no uncaught timeline bucket and `Problems.uncaught = null`. Before CIb2 (`3b1b100`) the trace ended at 765.
- **What to do:** one teardown path for normal return, `SystemExit` and an exception that disables and unregisters the monitoring callback (and `settrace`) as soon as `exec` returns, before the traceback and the cleanup; `atexit` output stays captured.
- **Acceptance test:** `tracer/tests/test_exceptions.py` (3.14 only): a depth-150 recursion raising `ValueError` with an `atexit` print: the last event is the uncaught exception (`4`) and the print is in the output; a Rust test (`src-tauri/tests/trace.rs`) on that trace has an uncaught timeline bucket and a non-null final Problems group. The CIb2 small-stack recovery test stays green. Fails now on 3.14.
- **Area:** tracer, Rust trace tests.
- **Files:** `tracer/stepscope_tracer/tracer.py`, `tracer/run.py`, `tracer/tests/test_exceptions.py`, `src-tauri/tests/trace.rs`.
- **Depends on:** TR1 (same file).

#### SV10: Text ndarray cells break the one-line rows and overlap the next card
- **Source:** Sol 6-7 major 10 (W3), Chromium at 1000 x 640. Merges VZ1 (lane 1 minor: cells that arrive as strings align left). Lane 1.
- **Current state:** W3 renders an ndarray row as one text node (`src/viz/objects.tsx:111-137`) and the layout reserves one line per row and counts a tab as one character, but newlines, carriage returns and tabs inside a string cell are rendered as such: a 2 x 2 Unicode array spanned y 205-371 and covered the next card (y 291-340). Also `:116` uses `padStart` only when `typeof c === "number"`; `nan`, `inf` and integers over 2^53 arrive as strings, so they pad at the end and break the column.
- **What to do:** one cell formatter used by both the measure and the render that shows `\n`, `\r` and `\t` as those escapes; right-align from `obj.dtype` (int, uint, float, complex) as well as from the cell type; an `Array.isArray` guard in `ndarrayRows` (`src/viz/size.ts:167-170` casts a section with no check; from UI1).
- **Acceptance test:** browser-check (new check in the ndarray section): a text array with a newline and a tab next to another card: each data row is one visual line, the columns line up, the cards do not overlap. `Viz.test.tsx`: `"a\nb"` renders as `a\nb` text; an `int64` array with `"9007199254740993"` and a `float64` with `"nan"` end in the same column as their number neighbours; `size.test.ts`: `ndarrayRows([2,2], [1,2])` does not throw. The W3 timing and geometry checks stay green. All fail now.
- **Area:** frontend viz.
- **Files:** `src/viz/objects.tsx`, `src/viz/size.ts`, `src/viz/Viz.test.tsx`, `src/viz/size.test.ts`, `scripts/browser-check.mjs`.
- **Depends on:** none (first in lane 1).

#### SV11: Install downloads a newer version than the one the student confirmed
- **Source:** Sol 6-7 minor 1 and section 4 (Q12), installed WebView with a feed changed between opening and confirming. Lane 12.
- **Current state:** the dialog shows the version of the check at start, but `install_update` (`src-tauri/src/update.rs:111-117`) checks the manifest again and installs what it finds now: the dialog said 1.0.1 and the app downloaded `/1.0.2.AppImage` (only a deliberately wrong signature stopped it).
- **What to do:** keep the candidate of the check at start and install that one; if a new manifest read is needed and its version differs, do not download: return the new offer so the dialog shows it for a new confirmation.
- **Acceptance test:** `src-tauri/tests/updater.rs`: the feed moves from 1.0.1 to 1.0.2 after the check: the 1.0.2 package is never requested on the old confirmation and the result names 1.0.2; `UpdateDialog.test.tsx`: the dialog then shows 1.0.2 and its notes. Fails now.
- **Area:** Rust updater, frontend update.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/tests/updater.rs`, `src/components/UpdateDialog.tsx`, its test.
- **Depends on:** UG1.

#### SV12: Running the app venv through `env/bin/python3` skips the venv lock
- **Source:** Sol 6-7 minor 2 (T2), two real Runners sharing the data folder. Lane 6.
- **Current state:** the shared lock is chosen by executable path (`src-tauri/src/runner.rs:914-919,942-946`). Discovery (`src-tauri/src/interpreters.rs:278-289`) can list the app venv a second time as `env/bin/python3` when its `bin` is on PATH; a run with that entry does not take the lock, so pip in a second window installed a wheel while the program ran in the same venv.
- **What to do:** for a non-default interpreter, compare its probed `sys.prefix` with the app venv and take the same lock when they match (the default keeps its fast path); drop the app venv from discovery by prefix, without rewriting any path.
- **Acceptance test:** `src-tauri/tests/runner.rs` / `packages.rs`: with `env/bin/python3` running, `pip_install` refuses, and in the other order the run waits or refuses as for `env/bin/python`; a separate user venv still runs during pip; discovery with the venv `bin` on PATH lists it once. Fails now.
- **Area:** Rust runner, interpreters.
- **Files:** `src-tauri/src/runner.rs`, `src-tauri/src/interpreters.rs`, tests.
- **Depends on:** PJ1 (lane order only).

#### SV13: One bad argument line in the settings file blocks Run and Save
- **Source:** Sol 6-7 minor 3 (ST1), real `settings.json`. Lane 5.
- **Current state:** `sanitize` (`src/settings/settings.ts:49-62`) keeps any string in `args`; a line with an unclosed quote makes Run show the raw "unclosed double quote" (`src/controller.ts:665-672`) and the dialog opens with Save disabled.
- **What to do:** in `sanitize`, drop each `args` entry that `splitArgs` rejects, keeping the others and the other settings.
- **Acceptance test:** `settings.test.ts` / `controller.test.tsx`: a store with one unclosed-quote line and one valid quoted line: the first file runs with `args: []`, the second with its words; Save is enabled. Fails now.
- **Area:** frontend settings.
- **Files:** `src/settings/settings.ts`, tests.
- **Depends on:** SV16.

#### SV14: The release notes cannot be scrolled with the keyboard
- **Source:** Sol 6-7 minor 4 (UP7, N9), real WebKit. Lane 4.
- **Current state:** the notes (`src/components/UpdateDialog.tsx:42`) are a scroll area without `tabIndex`, and the focus trap of `src/components/Modal.tsx:34-42` cycles buttons and inputs only: Tab, Page Down and ArrowDown left notes 1,296 px high in a 192 px box at the top.
- **What to do:** a named, focusable notes region (`tabIndex={0}`, `aria-label`) that the trap includes.
- **Acceptance test:** `UpdateDialog.test.tsx` / `Modal.test.tsx`: Tab from the dialog start reaches the notes region, then Later and Install, and wraps inside the dialog. Fails now. The developer checks Page Down once in WebKit (the E2E harness) and quotes it.
- **Area:** frontend update.
- **Files:** `src/components/UpdateDialog.tsx`, `src/components/Modal.tsx`, tests.
- **Depends on:** UD2.

#### SV15: At 1000 x 640 the editor tab strip can shrink to 0 px
- **Source:** Sol 6-7 minor 5 (regression), Chromium. Lane 1.
- **Current state:** with the Italian pause status, a long custom interpreter path and the update badge, `src/components/TopBar.tsx:91-97,154-178` and `src/components/InterpreterSelect.tsx:29-35` take the whole width and the tab strip measured 0 px: no file tab can be seen or clicked.
- **What to do:** a minimum width for the scrollable tab strip; the interpreter control truncates its label (full path in the title and accessible name) and the status compacts at narrow widths.
- **Acceptance test:** browser-check (new section) at 1000 x 640, Italian, paused, a long custom path, the badge seeded, two files: the tab strip is at least 120 px wide, a click switches tabs, Save, Recent and Settings are visible. Fails now.
- **Area:** frontend top bar.
- **Files:** `src/components/TopBar.tsx`, `src/components/InterpreterSelect.tsx`, `scripts/browser-check.mjs`.
- **Depends on:** IN1 (same component and script).

#### SV16: A long file name pushes the arguments field out of the Settings dialog
- **Source:** Sol 6-7 minor 6 (ST4), Playwright at 1000 x 640. Lane 5.
- **Current state:** `src/components/SettingsDialog.tsx:94-98` puts the label beside the input and does not let it wrap: a 70-character name gave a 518 px label and an 18 px input outside the dialog.
- **What to do:** the label above the input, the file name wrapping (`break-all`).
- **Acceptance test:** `SettingsDialog.test.tsx`: the label and the input are in a column layout and the name has the wrap class; browser-check (settings section) at 1000 x 640 with that name: the input is at least 200 px wide and inside the dialog. Fails now.
- **Area:** frontend settings.
- **Files:** `src/components/SettingsDialog.tsx`, its test, `scripts/browser-check.mjs`.
- **Depends on:** SD1.

#### SV17: After `clear()` on an `OrderedDict`, an object past the preview stays alive
- **Source:** Sol 6-7 minor 7 (H4), real CPython 3.13. Merges the H4 part of TS1 (the `freed_at` assertion is too loose). Lane 7.
- **Current state:** shrink detection (`tracer/stepscope_tracer/encoder.py:263-286,298-318`) depends on the fingerprint, which is not collected for list and dict subclasses: a `TemporaryDirectory` after the first 150 entries of an `OrderedDict` still existed after `clear()` under the tracer (plain dict, list and deque are freed). The H4 test (`tracer/tests/test_encoder.py`) only checks the free happens before the run ends.
- **What to do:** keep the previous shown length of supported mutable containers apart from the fingerprint cache, read with the built-in length (`dict.__len__`, `list.__len__`), not a subclass hook; budget and cooldown unchanged.
- **Acceptance test:** `test_encoder.py`: with an `OrderedDict` and a `list` subclass, the object is freed at the first observation after `clear()` (`freed_at <= clear_step + 2`). Fails now (the `OrderedDict` case; tighten the assertion first and show the plain dict case still green).
- **Area:** tracer.
- **Files:** `tracer/stepscope_tracer/encoder.py`, `tracer/tests/test_encoder.py`.
- **Depends on:** SV9 (lane order).

#### SV18: The updater test tags cannot pass the release notes step
- **Source:** Sol 6-7 minor 8 (UT1 of steps 6-7). Lane 8. Needed before A6.
- **Current state:** `scripts/prepare-update-test.mjs:26-44` sets the version, endpoint and key, but `CHANGELOG.md` keeps only `## 1.0.0`, so the tag workflow's notes step (`.github/workflows/release.yml:86-95`, `release-notes.mjs`) exits 1 for `v0.0.1` and `v0.0.2`; the dry run skips that step.
- **What to do:** the script adds a short non-empty `## <version>` section for the scratch version, leaving `## 1.0.0` as it is.
- **Acceptance test:** `scripts/prepare-update-test.test.ts`: after preparing a scratch copy for 0.0.1 and then 0.0.2, both `check-version.mjs v<version>` and `release-notes.mjs v<version>` exit 0, and the 1.0.0 section is unchanged. Fails now.
- **Area:** release scripts.
- **Files:** `scripts/prepare-update-test.mjs`, its test.
- **Depends on:** RL11 (lane order).

#### SV19: README for a 1.0.0 page, with the glibc minimum
- **Source:** Sol 6-7 minor 9 (DOC1). Merges DC1 (scouts gaps REL3, step8 DOC4, minorsB DOC1). Lane 10.
- **Current state:** `README.md:16-18` offers the AppImage for "any distribution" while the release workflow bounds it at glibc 2.35 (dry run 47981846517; TDD 7); the FUSE fallback does not change that. Also `README.md:5` "Status: in development."; the `.rpm` row names Fedora and openSUSE (`:18`) but the install line gives only `dnf` (`:53`); "the Releases page of this repository" has no link; `CHANGELOG.md:5` `## 1.0.0` has no date and `scripts/readme.test.ts:25` requires the exact line `## 1.0.0` while `scripts/release-notes.mjs:20` accepts a dated heading.
- **What to do:** "glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36 and later)" beside the Linux downloads, apart from the FUSE note; a status line for a release; a link to `https://github.com/gabrielinthebackrow/stepscope/releases/latest`; `zypper install ./Stepscope*.rpm` (or drop openSUSE); a README line for the notices (if NO1 did not add it); the test accepts `## 1.0.0 - <date>`. The date is set at publication (A8).
- **Acceptance test:** `scripts/readme.test.ts`: the README names the same glibc minimum as `--glibc-max` in `release.yml`; no `/in development/i`; a `releases/latest` link; every distro in the rpm row has an install line; a fixture heading `## 1.0.0 - 2026-12-01` passes. Fails now.
- **Area:** docs.
- **Files:** `README.md`, `scripts/readme.test.ts`.
- **Depends on:** NO1.

#### SV20: Stale texts in docs, comments and the IPC contract
- **Source:** Sol 6-7 minor 10 (H18). Merges DC2 (lanes 17, 19, 20, 24 and fix lane A, CI side run; scouts step8 DOC4, gaps DOC1 and MAN2, minorsB DOC2 and TR2). Lane 10.
- **Current state:** `src/trace/types.ts:529` says `install_update` does not restart the app, the opposite of Rust (`src-tauri/src/lib.rs:279-281`) and `docs/ipc.md:64`. `docs/known-issues.md:28` "No end-to-end check of the window... Planned" (the suite and the job exist, `ci.yml:93`); `:49` and `:53` "belongs to the E2E suite (TDD 10 step 8)"; `:58` and `:144` say the bundle checks have no time limit and Linux builds a pacman package (the checks are bounded; the targets are AppImage, deb, rpm); `:73` "not part of CI (there is none yet)" and `:97` "No CI job is defined yet"; "No benchmark in the repo" (see PF1); `:88` blames the shared `sys.stdin` buffer for what FL1 fixed (keep only the deferred `Stdin._buf` sharing); `:129` "sleep 300 children" (the test uses Python loops); `:152` "no backup can be kept beside the file because the folder is read-only" (true only for the read-only case); `docs/ipc.md:145,153` list `get_files` and `get_problems` as "added" though TDD 5.1 has them (`TDD.md:250,255`); `docs/manual-checks.md:51,159` use `ps aux | grep` (lists the grep itself), the `numpy-venv` step 3 lacks the Windows path `<venv>\Scripts\python.exe`, `:150-156` the Dock Quit step calls an immediate quit a failure while TDD 5.3 and known-issues:48 make it the expected result, `:11` says `isolation-a` and `isolation-b` in one sentence, not sections; `src-tauri/src/tree.rs:26` `Tree::kill` still says it kills orphans of an exited process (false on macOS; `known-issues.md:41` is right); `src-tauri/tests/atomic_write.rs:313` SAFETY comment; the lane 21 status section says Q17 is "not applied". Missing entries: on 3.12.0-3.12.9 the loop variable of a module-level or class-level comprehension never shows in the frame (`LOCALS_WRITE_BACK_BUG`, `tracer.py:81,306-309`); a 3.14 program that calls `sys.monitoring.use_tool_id(4, ...)` collides with `WATCH_TOOL = 4` (`tracer.py:88,585-587`).
- **What to do:** fix those lines, keeping the real coverage gaps; add the two entries, and the class-iterator entry if SI1 was parked.
- **Acceptance test:** `scripts/docs.test.ts`: the phrases "there is none yet", "No CI job is defined", "Planned with WebdriverIO", "sleep 300", "pacman" and `| grep ` are absent from `docs/`; `manual-checks.md` contains `Scripts\python.exe`; known-issues mentions `LOCALS_WRITE_BACK_BUG`; `src/trace/types.ts` describes `install_update` as restarting. Fails now.
- **Area:** docs, contract comments.
- **Files:** `docs/known-issues.md`, `docs/ipc.md`, `docs/manual-checks.md`, `src/trace/types.ts` (comment), `src-tauri/src/tree.rs` (comment), `src-tauri/tests/atomic_write.rs` (comment), `scripts/docs.test.ts`.
- **Depends on:** SV19.

#### UG1: `install_update` accepts deb and rpm installs and two calls at once
- **Source:** updater side run candidates; scouts step8 UP9, minorsB RS1 (renamed from RS1, which is a steps 6-7 id). Lane 12.
- **Current state:** `update::install_update` (`src-tauri/src/update.rs:93-125`) and the command (`lib.rs:269-282`) never call `installable()` (`update.rs:54-58`); only the dialog (`UpdateDialog.tsx:53-54`) keeps deb and rpm away from the plugin's pkexec installer. There is no in-flight flag, and `busy()` does not report an update (the `//NOTE:` at `update.rs:89-90`).
- **What to do:** reject with a coded error when `!installable()` (a seam for the bundle type so the branch is testable); an `AtomicBool` guard that returns `install_running`; `busy()` reports an update in progress so `pip_install` and `start_run` refuse.
- **Acceptance test:** `src-tauri/tests/updater.rs`: `install_update` on a Deb bundle type is refused; two concurrent calls: the second is rejected; with an update running `pip_install` and `start_run` refuse. All fail now.
- **Area:** Rust updater.
- **Files:** `src-tauri/src/update.rs`, `src-tauri/src/runner.rs`, `src-tauri/src/lib.rs`, `src-tauri/tests/updater.rs`, i18n for the new code.
- **Depends on:** stage 1 merged (UX1 gives `tests/updater.rs` its time limits).

### Not in this run

**Decided against or accepted (no work):**
- "Reset to defaults", shortcut remapping, translated Monaco menus, a manual update check, in-app install for deb and rpm, restoring unsaved text, conda outside PATH, bounding the layout memory, code signing and notarization, telemetry (all in the Decisions of steps 6-7 or the PRD non-goals).
- The graph layout limits "open on purpose" (tree arrows crossing cards, chain wrap, item arrows, grown cards) are in known-issues (F34).
- Windows E2E automation (Q17: by hand; the written list is MC3). Packages `Refresh` stays (Q22).

**Not reproduced, so no test can fail before:**
- The 3.11 `IndexError` was not reproduced by one scout but I reproduced it (TR1).
- Nested `except*` groups (S18 remainder); the late `get_problems` reply after `done` (a wrong badge for under a second); an `input()` 100 or more frames deep on 3.14 (CI side run minor 15, needs a reproducer first).

**Rare, documented, or fail closed:**
- Save As on an untitled tab (now TW1); `jumpBreakpoint` counting a closed tab (now NT1); a change in the last 300 ms before close (now SF1).
- `viewers.py:153` `issubclass(t, numbers.Integral)` (needs a hostile ABC metaclass); `ends_iteration` with EXTENDED_ARG on 3.14 (needs 255+ constants before an `async for`); `remove_dead_copies` blocking a tokio worker for up to about 110 MB (once, first run); `get_calls` on a parent with 200,000 children (27 ms measured; the older lane reviews measured 28-75 ms with real `ret` values; documented in known-issues:43); `prepare-update-test.mjs` edge cases (a scratch script); `check-version` CRLF; the interpreter probe `TIMED_OUT` sentinel string (the code has a test, `runner.rs:634`).
- Test hygiene that costs CI time only: the Stop test leaking Python loops on failure (`src-tauri/tests/runner.rs:1771`); `e2e/run.mjs` exit code on Ctrl+C; the fixed waits of the X1 and X2 specs; `PK2` (no test of the real `pipInstall` arguments; the `packages` E2E spec runs the real command).
- Windows watch items, not reproducible here: the `before_exit_hook` blocking a tokio worker (wrap in `tokio::task::block_in_place` if the Windows update test stalls, A6); the WAL "disk I/O error" on a trace read right after Stop (`trace.rs:33,49`, `busy_timeout(5s)` does not cover `SQLITE_IOERR`); whether `time.sleep` fails during finalization on plain CPython or only under the tracer.
- Pure style: focus rings and `aria` polish beyond SD1 and NT3, `None` losing its italic in ndarray cells, the `(2,0,3)` control row, "Discard trace and edit" label, trace tabs named by base name, the `Notice` union versus the JSON keys, shadowed names.

**After 1.0.0:**
- The `stroke-opacity` change for the grid retarget (see the N2 note), N2 in WebView2 and WKWebView by a spec, code signing, class-iterator and similar tracer refinements that need a design, `cargo about` output in CI.

### Source items

- **plan "Step 8" and "Not in this run" ("Step 8 (needs the finished product)"):** PF1, PF2, PF3, E2E1, E2E2, NO1, RL8, SV19 (was DC1), SV20 (was DC2), MC3, RD1.
- **Step 5 and older status sections (scout "older"):** TR1, ED1, ED2, PR1, PJ1, PK1, IN1 (and SI1 from lane 20).
- **Lanes 1-12 status sections (scout "minorsA"):** SV10 (VZ1 merged), UI1, EX5, EX6, NT1, TW1, LA1, SF1, SD1, ER1, TS1, TS2, PT1, TS3.
- **Lanes 13-24, side runs, fix lanes, the CI side run (scout "minorsB"):** NT1, ED3, NT3, UD1, UD2, UX1 (was UT1), SV6 (UT2 merged), UG1 (was RS1), EC6, SI1, RL8-RL11, BC1, SV20 (DC2 merged), DC3.
- **Requirement gap scan (scout "gaps"):** VR1, NO1, MC3, PF1, PF3, SV19, SV20; the icons became action A9.
- **Sol 6-7 verification (run 12c9c699, `sol67-summary.md`):** SV1-SV10 (its majors, in its order), SV11-SV20 (its section 5 minors; SV11 also covers its section 4), Q33.
- **Coordinator's A3 note and the profile of the grid check:** the N2 note above.

### What only the user can do (before 1.0.0)

Done already: A1 (updater public key, `tauri.conf.json:29`) and A2 (secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `gh secret list` 6/12).

- [x] **Answer the decisions Q24-Q33.** Done 8/12: all as recommended.
- [x] **A9 Icons (decision and action).** Answered 8/12: the current icons stay for now; if you send artwork before the release build, it is one command (`npm run tauri icon <file>`), not a point. The icons are a flat single-colour square: every PNG size, `icon.ico` (256 px) and `icon.png` (512 x 512) hold one colour, `rgb(37, 99, 235)`, checked with Pillow on 8/12; only the scaffold commit `62edcbd` touched them. Either send the final artwork (a 1024 x 1024 PNG, square, with transparent corners if you want rounded ones) and the developer runs `npm run tauri icon <file>`, or write "the blue square is final" and nothing changes.
- [ ] **A10 Read `THIRD-PARTY-NOTICES.md` once** after lane 8 merges (about 10 minutes): the fonts and Python texts, and the table of licences; say if any package is not acceptable (MPL, LGPL and GPL are listed first).
- [ ] **A3 Reference PC: performance** (the PC you call the reference; Windows or Mac; after the run merges). Commands, from a clone of `main` after the run: `npm ci`; `STEPSCOPE_N2_SCALE=1 npm run browser-check`; `python scripts/bench/run_bench.py`; `cargo test --manifest-path src-tauri/Cargo.toml --release --test perf -- --ignored --nocapture` (PF1); then N3 (time from the click to the first window, a warm second start) and N4 (idle RAM in Task Manager or Activity Monitor) with the lines of `docs/manual-checks.md` "Performance on the reference PC". Write the numbers in the results table. The N2 note: at scale 1 on the loaded server the 621-object retarget passes (median p95 9.5 ms) and the 30 x 40 grid (1133 cards) fails (median p95 22.2 ms; 21.2 after, 22.2 before the steps 6-7 merges, so no regression); in the steps 6-7 fix lane the two retarget checks failed in most runs (621 objects 8.5-21.8 ms, grid 14.5-37.0 ms) under load 6-39. On the reference PC both must be under 16 ms. If only the grid fails, send the numbers: the next try is the `stroke-opacity` change, after 1.0.0.
- [ ] **A6 Updater test repository** (before A8; about 1 hour). Follow `docs/release.md` (RD1): `tauri signer generate`, a throwaway public repository with its own key and secrets, `prepare-update-test.mjs` (UT1 of steps 6-7 prepares the 0.0.1 and 0.0.2 versions of a clone; SV18 makes their tags pass the release notes step), tags `v0.0.1` then `v0.0.2`, publish both drafts, install 0.0.1 on one machine and check that it offers and installs 0.0.2 (the version is now shown in Settings, VR1). Do it on Linux (AppImage) and on Windows; on Windows also confirm that the installer closes the running app (if it stalls, report it: see "Windows watch items") and that Install with a second Stepscope window open is refused (SV1). On Linux also once without FUSE: start 0.0.1 with `--appimage-extract-and-run` and check that 0.0.2 comes up after Install (SV7).
- [ ] **A7 Testers, one per machine**: Windows 11, macOS Apple Silicon, macOS Intel, Ubuntu 24.04, each with no Python installed. Give them the installer from the dry run of the merged `step8` branch and `docs/manual-checks.md`: "Acceptance criteria" (criterion 9: install following the README, first run, a run; uninstall), "Native checks" and "Libraries". They fill the results table. Criteria 1, 4, 6, 7, 8 and 10 are in the same list.
- [ ] **Windows E2E by hand (Q17)**: one person on Windows 11 runs the sections of `docs/manual-checks.md` that correspond to the specs (Stop with a detached child, `py -0p` discovery, NSIS install and uninstall).
- [ ] **Cmd+Q and Dock Quit on a Mac**: the macOS section of `docs/manual-checks.md` (with an unsaved tab, a detached child, Stop). An immediate quit with an unsaved tab is the expected result (TDD 5.3), not a failure (SV20 corrects the text).
- [ ] **Gatekeeper on a quarantined download** (a Mac, `Native checks`): download the dmg from the dry-run draft with a browser, open it, check the "Open Anyway" steps of the README.
- [ ] **A8 Publish 1.0.0**: `docs/release.md`: `check-version`, tag `v1.0.0`, green `release.yml`, publish the draft after A3, A6, A7 are green, check `latest.json`, set the date in `CHANGELOG.md` and the README status, delete leftover dry-run drafts (`gh release list` showed none on 8/12) and the stale branches (`gh api repos/gabrielinthebackrow/stepscope/branches --paginate` lists 78, of which 5 are `gh-run/` or `release-dry-run/`).
- [x] **If PF3 reports N4 over 250 MB in WebKitGTK:** decide: keep the PRD figure for Windows and macOS only, raise it, or investigate (Q26). Answered 9/12 (option A): the PRD 250 MB applies to Windows and macOS (reference PC, A3); for Linux the PRD states about 500 MB (WebKitGTK); the CI budget stays 750 MB.

## Graph layout: status and open items

Current state after D1 to D8 (the "Sol2 graph" phase, run 19ad5902, and the fixes that followed). The gate passes: typecheck, lint, vitest, build and `npm run browser-check`. What the layout does is in TDD 6.2 and `docs/known-issues.md`; this section lists what each point closed and what stays open on purpose.

Closed (each point has a test that fails without its fix, unless it says that the point was already fixed):
- **D1, trees: stability first.** Back to the original PRD/TDD (F34, TDD 6.2 as in 6d566a8). A child goes in the first free rows of the column right of its parent; no corridor is searched or reserved, and the arrows are computed after the layout, so tree arrows may cross cards, as in Python Tutor. `layout.test.ts` "D1: a child is in the first free rows of the column right of its parent". The rule that chains and trees of instances cross no card was removed.
- **D2, round-6 blocking fixes re-verified after D1.** `corridorOf` with the method cards of a class (`Viz.test.tsx` "arrows of a linked list class with method cards, stepped from step 0"), the object that stayed on screen keeps its place and the one that comes back finds a new one (visualizer decision Q3, P4; `layout.test.ts` "an object that is back keeps nothing over one that took its place while it was dead and stayed: the returning one finds a new place"), `firstFree` linear for the items of one sequence (`layout.test.ts` "a list of 3000 dict items"), and the caches of `Viz.tsx` (keyed by object identity; a new run gets a new layout memory). One stale-cache bug was found and fixed there: a jump between two steps that differ only in the width of a value before a reference left the arrow where it was (`Viz.test.tsx` "a jump between two steps where nothing changes still moves the arrow").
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
- The layout memory is not bounded: positions for the whole trace are a TDD 6.2 requirement, by design (known-issues "Layout memory is not bounded"). The cache of states is bounded by an estimate of its bytes (H8, frontend#17).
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

## Step 4 lane 1 Rust and tracer: status and candidates

Closed: P2 (atomic save in a read-only folder, plus P2.1), R1 (`uncaught` timeline flag), R2 (`get_problems`), R3 (`get_traceback`), R4 (`locate_call`), R6 (`list_project_files`), R5 (`get_calls` on a wide parent: measured 27 ms at 200k, no fix), T1 (echo of the typed reply), T2 (`Stdin.closed`). All points closed.

Minor findings:

- Atomic save tests (`src-tauri/tests/atomic_write.rs`, `src-tauri/src/lib.rs`): the open-for-write probe that replaced the mode-bit check has no permission-independent test beyond the ETXTBSY one. A file with a write bit that another owner or an ACL makes unwritable (the case the point describes) is untested, and test (c) (mode 0444) already passed on the old code and skips as root. Add an injected access-check seam like `write_atomic_with_create`. The lib.rs command test for the read-only folder also passes vacuously as root (no injection point in the command).
- `atomic_write.rs`: `struct Running` and its `Drop` (about lines 229-237) are used only by a `#[cfg(target_os = "linux")]` test, so they are dead code on other unix targets and clippy `-D warnings` fails there. Gate them with the same cfg.
- Atomic save, behaviour and docs: root now saves a 0444 file by rename and keeps mode 0444 (before, it was refused); this matches ipc.md ("tested by opening it for writing") but is a deliberate choice to keep. `docs/known-issues.md` ("A read-only folder is saved in place") still says the tests skip as root; only the real-permission tests and the lib.rs command test do.
- Timeline `uncaught` tests: no test reuses one `TimelineCache` across a live refresh and the final one (`uncaught` going from `None` to `Some`) apart from the row-insert test; `timeline_is_not_uncaught_before_the_last_step_is_readable` uses a fresh cache. The doc-key check in `src/trace/tables.contract.test.ts:53-58` only looks for "`uncaught`" anywhere in `docs/ipc.md` (already present in the `get_exceptions` paragraph); check it inside the `get_timeline` paragraph.
- `problems_are_grouped_by_origin_and_paged_without_tracebacks` (`src-tauri/tests/trace.rs`): nothing asserts that the tracer interleaves the cleanup `ValueError` row between the `IndexError` rows. Add the `windows(3)` check used by the neighbouring test.
- `docs/TDD.md` 5.1 command table (about line 236) lists `get_exceptions` and `get_exceptions_at` but not `get_problems`, `get_traceback`, `locate_call` or `list_project_files`. `docs/ipc.md:136` ("Command rules to test in the Rust phase") does not list `get_traceback` among the commands that return empty or `null` at `N = 0`.
- `get_traceback` (`src-tauri/src/trace.rs:737-751`): no test checks the "last readable row" rule; deleting `AND e.step < ?1` in the subquery keeps `the_traceback_of_a_group_is_the_one_of_its_last_row` green. Assert a case with `N` between the group's origin and its last row. `src/trace/tables.contract.test.ts:170` asserts the mock gives `null` for origin -1, which the Rust command rejects at deserialization (`origin: u64`); use a non-negative missing origin.
- `list_project_files` (`src-tauri/src/project.rs:31-66`): the walk visits every folder and entry (each folder listing is held in memory) and only the returned `.py` files are capped. A home folder with a huge tree of other files is walked in full. Consider a cap on entries visited, with `truncated` set when it is hit.
- `get_calls` wide parent (R5): the known-issues entry gives 27 ms from rows with NULL `ret`; with 100-character `ret` values on every row the page at offset 150k takes 45-46 ms (51 ms on the last page), right at the 50 ms limit. Say that the figure depends on return-value size. The 2 s bound in `get_calls_on_a_parent_with_200000_children_stays_fast` (`src-tauri/tests/trace.rs`) cannot catch a slower page: it only catches the loss of the `calls_parent` index, mainly in debug builds. Fix the comment, or tighten the bound for release.
- `tracer/tests/test_recursion.py:29-37` (`traced_output`): it drops the echo only when a chunk equals exactly `reply + "\n"`, but `store.add_output` merges same-step writes, so `print(input("x? "))` gives a merged chunk `Ada\nAda\n` and the echo stays. No current test hits it; a future `same_as_native` case with `print(input())` would fail wrongly. Remove the echo from the joined text by offset instead.
- `tracer/stepscope_tracer/ipc.py:143`: `Stdin._check` still tests `self.closed or self.buffer.closed`; `self.closed` now is `self.buffer.closed`, so one test is enough. No behaviour change.

Candidates (outside the list):

- Hidden tool folders other than `.venv` and `.git` (`.cache`, `.local`, `.tox`, `.mypy_cache`) are walked by `list_project_files`, and they come first in the name order ('.' sorts before letters). On a large folder such as `$HOME`, the 5000 files the cap keeps can all come from them and cut the user's own files. Decide before M2 (sidebar), where `truncated` shows a notice.

## Step 4 lane 2 console and input: status and candidates

Closed: P1 (cancellation gap after the hash), C1 (input queue and `submitInput`/`sendEof`), C3 (`resumeRun`), C5 (step limit from state, default 10,000). Stopped at C2 on a requirement conflict:

CONFLICT: The point text says the field's prompt is only its accessible name because "the prompt is already printed in the output". That isn't true while a request is pending. The tracer stores the prompt at the step of the `input()` call, which is the last committed step (`tracer.py:756`, `output` at `max(n-1,0)`; `test_protocol.py:94` asserts `output == [(progress-1, 1, "go")]`). While the run is live, the Console shows output only up to `cur-1` (`Console.tsx:18-19` visibleUpto), and no later step exists until the reply. So while the field is shown, "Name? " appears nowhere on screen: the user sees an empty textbox with no visible question. PRD, TDD and Q1-Q18 don't decide how the prompt is shown. Proposed option: show the pending prompt as a visible label in front of the field (`InputField.tsx`), keeping it as the accessible name. The other option is to make visibleUpto include the last step while `run.inputs.length > 0`. The field as built so far (`src/panels/InputField.tsx`) follows the point text, with the prompt only as `aria-label`; the decision above is open.

Minor findings:
- **Retry after a failed write (C1).** `Runner::send_input` (`src-tauri/src/runner.rs:305-318`) pops the request before it writes to stdin. If the write fails, `runIo.ts` keeps the prompt as the spec asks, but a retry is rejected with "the run is not waiting for input". A write only fails when the process has died, and the `done` that follows clears the queue, so ordinary use cannot hit it. Note it for C2/X4 if a retry-after-failure flow is tested end to end.
- **Pause and input together (C3).** `src/runIo.ts:49`: after `continue_run` resolves the status is always set to "running", even when `run.inputs` is not empty. `ipc.md:56` and `:149` allow a pause and input requests pending together. Elsewhere `inputs.length > 0` means "input" (`controller.ts:362`). Result: input_request, limit_reached, `resumeRun("double")` gives "running" with 1 input pending, so the TopBar badge reads Running instead of Waiting for input until the next `progress`. Fix: `status: s.run.inputs.length > 0 ? "input" : "running"`.
- **Test gaps (C1).** No test for "close clears the queue" (the code is correct: close drops the run object).
- **Test gaps (C3).** The last test of the C3 describe in `src/controller.test.tsx` is named "a reply that arrives after the next event or for an old run does not overwrite the status" but only covers `done` during the call. Rename it, or add the replaced-run case and a new `limit_reached` mid-flight (the `steps === steps` guard).
- **Limit not validated (C5).** "Integer >= 0" is only a comment at `src/store.ts:77`; nothing checks it before `startRun` (`controller.ts:459`). A negative, fractional or NaN value would only show up as a rejected `start_run` (u64 in `src-tauri/src/lib.rs:93`). Nothing writes the value in step 4: the F42 settings writer (step 6) should validate it, or `controller.ts` should assert `Number.isInteger(limit) && limit >= 0`.

Candidates:
(none)

## Step 4 recovery lane 2 console and input: status and candidates

Closed: C2 (visible prompt label in front of the input field), C3.1 (status `input` after `resumeRun` with requests pending), C4 (pause banner with Double, No limit and Stop), C6 (stderr neutral until `get_exceptions_at` answers, cheaper `errKey`). All points closed.

Minor findings:
- **Long and multi-line prompts (C2).** The label in `src/panels/InputField.tsx:45` uses `truncate` and `max-w-[40%]`: a prompt like `input("Menu:\n1) add\n2) quit\nChoice: ")` is squashed onto one line and a long one is cut with an ellipsis. There is no `title`, and the prompt is not in the Console while the request is pending (output stops at `cur-1`). The accessible name stays complete. The spec does not decide this. Possible fix: `whitespace-pre-wrap` or `break-words` instead of `truncate`, or at least `title={prompt}`. jsdom cannot see it, so no test covers it.
- **Locale of counts (C4).** `src/components/LimitBanner.tsx:12` uses `steps.toLocaleString()` (system locale); the timeline uses `n.toLocaleString(i18n.language)` (`src/timeline/Timeline.tsx:78`). With the UI in Italian on an en-US system the banner reads "1,000" and the timeline "1.000". `GoToDialog.tsx:29` has the same mismatch.
- **Test gaps (C6).** The test "a window with no stderr never asks get_exceptions_at" (`src/panels/Console.test.tsx:135-142`) also passes on the old code (it returned early when `errKey === ""`): it is a guard, and the `errKey` cost change has no test that fails before it. `errKey` still scans every span of the window on each `lines` change (now one loop, no allocation per span). No test covers the reject path (`Console.tsx:175-179`): a failed lookup reports the error and turns the stderr to muted italic, never red and not neutral forever.

Candidates:
- With `STEPSCOPE_N2_SCALE=3` the whole gate passes. Without it, `browser-check` fails three N2 "< 16 ms" checks (3,000-object list, 621-object retargeted arrow, 30 x 40 grid) on the VPS, also with the change stashed; the 16 ms check on reference hardware is already tracked in Step 8. One run also hit a 30 s timeout in `openState` (`scripts/browser-check.mjs:85`, wait for `[data-oid]`) and did not repeat in four later runs: a possible load flake, not seen again.

## Step 4 lane 3 panels: status and candidates

Closed: none. Stopped at N0 (bottom tab strip), not closed.

Open:

1. The gate fails at `npm test`: 1 failed, 683 passed (31 files, 30 passed). The failing test is `src/controller.test.tsx` "a launch cancelled while its source is being hashed > a newer Run during the hash wins: the old launch clears, closes and starts nothing" (line 1316): `TestTimeoutError: Test timed out in 30000ms`. typecheck and lint pass before it.

Minor findings:

- **Problems placeholder is false after a failure.** `src/i18n/en.json` and `it.json`, `problems.placeholder` ("No problems." / "Nessun problema."). It also shows after a run that raised an uncaught exception (seen in Chromium with the exception fixture: the badge reads "Raised an exception" and the panel reads "No problems."). Q7 sends students to the Problems tab after a failure. Use a neutral text like the Call tree one ("Problems appear here.") until N5/N6 land. Resolved in the merge with step4: the Problems tab now mounts the Problems panel and `problems.placeholder` is gone.
- **Scroll test cannot fail.** The N0 test "Call tree shows its panel and hides the console..." (`src/App.test.tsx`): the `scrollTop` assertion passes in jsdom whether the node is hidden, unmounted or kept. The `toBe(consoleNode)` identity check is what catches an unmount, so the test stays valid. The scroll claim is covered in a real browser only for the follow case (`browser-check` item 13), not for keeping the position.

Candidates (outside the list):

- (none)

## Step 4 lane 4 editor and navigation: status and candidates

Closed: E3, E2, E5, E4, M1, M4, M5, M3. All points closed.

Minor findings:

- E3: `App.test.tsx:171-174` checks the breakpoints with `expect.arrayContaining`; `breakpoints: [{file_id:0,line:3},{file_id:0,line:4}]` would pin the list exactly (lines stay sorted). `known-issues.md:47` still lists "F8/Shift+F8 exact targets" under "Test gaps": drop it in the doc pass.
- E2: the exception text goes into a Monaco `hoverMessage` (`Editor.tsx:219`), which renders markdown: `Point.__init__()` shows as `Point.<strong>init</strong>()`. Escape it or use a code span.
- E2: while `get_exceptions_at` is pending, every event-3 step uses the dashed caught style (`Editor.tsx:173-179`), so an uncaught step flickers dashed then solid for one round trip (the Phase C "Marker and colour flicker" case, smaller). If the lookup fails on the uncaught origin, the dashed decoration stays over the origin's solid marker; skip it when the line already has the origin marker.
- E2: test (c) puts the interleaved caught row at step 17, not 16 (step 16 is a return event, never underlined); the scenario is still covered.
- E5: Shift skips the selection check (`Editor.tsx:304`), so a Shift+drag that selects text still jumps (Q17). Compare with the selection recorded at mouse-down. Double-click jumps once (first click is a plain click): record it in the NOTE or a test.
- E5: no test pins the Shift+click exemption (the old shift test has an empty selection, so removing the exemption fails nothing). The tests use only the fake editor; nothing checks real Monaco's `getSelection()` after a click or drag. A browser-check case would cover both.
- E5: `selectOnLineNumbers: !run` (`Editor.tsx:240`) stays off after a run with 0 steps (syntax error), when the editor is editable again. `!locksEditor(run)` keeps the editing behaviour.
- E4: F8 with no breakpoints, and a line click on a tab that is not a trace file, return before `find_step` and show no notice (`controller.ts:651-661`); Q16 reads as wanting one ("No breakpoints set"). Untested.
- E4: `notice` and `empty` are plain `string` built from template literals (`store.ts:75`, `controller.ts:630`); a union type would catch a key typo at compile time.
- E4: the `role="status"` notice is mounted already holding its text (`Timeline.tsx:135-142`), so some screen readers will not announce it; keep an empty status container mounted.
- M1/Q12: two parts of Q12 are built by no point: opening a folder keeps dirty tabs and closes the clean untitled sample (`openFolder`, `controller.ts:140-149`, only sets `project`), and the Run tooltip names the file. Assign them to M2.
- M1: a project opened at a filesystem root (`/`, `E:\`) gives an empty trace: `isInside` accepts every path, but the tracer tests `path.startswith(root + os.sep)` (`tracer.py:366`), which is `"//"`. Verified: `--root /` gives 0 steps. Strip the trailing separator in `Tracer.__init__`.
- M1: a pinned entry with no open tab quietly runs the active tab (`controller.ts:429`). Unreachable until M2 adds "Set as entry"; M2 must open or read the pinned file, or report it.
- M4: the read-only banner and the `editWarning` text on a trace tab say "Discard trace and edit" (`Editor.tsx:28-51`), but discarding removes the tab, so it can never be edited. Reword or hide the offer on trace tabs.
- M4: Run on a trace tab runs the entry tab of the trace; this is a new product choice written into TDD 6.1, not decided by Q12/Q13. Confirm with the user.
- M4: trace tabs are named only by base name (`controller.ts:611`), so `pkg/a/util.py` and `pkg/b/util.py` are two identical "util.py (trace)" tabs; add the relative path or a `title`.
- M4: `Editor.test.tsx` `expect(fake.options.readOnly).toBe(true)` also passes without the `|| tab?.trace` clause (`Editor.tsx:85`), because the run already locks the editor: the clause is untested.
- M5: the breakpoints of a closed trace tab stay stored but are inactive until a step reopens the file (`breakpointLines()` walks open tabs); confirm that this is what "kept for the run" means. The `"trace-"` id prefix is a literal in two places (`controller.ts:103`, `:614`); a shared `traceTabId` / `isTraceTabId` helper would tie them. The get_timeline acceptance test is in `Timeline.test.tsx:91`, not `controller.test.tsx`.
- M3: `prepareProject` branches without a test: a clean project tab whose file is gone is quietly recreated (via `prepareEntry`), and the `if (!tab) continue` path. Pin the missing-file choice with a test. The `!t.trace` filter (`controller.ts:445`) is redundant (trace tabs have `path: null`).

Candidates (outside the list):

- `Editor.tsx:176`: `hereUncaught` treats any finished run as final, including `stopped`, `limit`, `error` and `crashed`, where a cut-off propagation keeps `caught=0`; such a step gets the solid error marker with no origin marked (`finalStep` needs status `exception`). Require `run.done?.status === "exception"` for the solid style.
- In project mode the program's working directory is the project root (`runner.rs:773`), not the entry's folder, so `open("data.txt")` next to `week3/ex1.py` fails after the folder is opened as a project. Possibly intended (VS Code does the same); record it as a decision or a known issue.
- Gate: `npm run browser-check` fails only the N2 "cached step under 16 ms" budgets on the loaded VPS (the same ones on the baseline, 2 to 4 of them per run) and passes with `STEPSCOPE_N2_SCALE=3`; no point of this lane touches rendering.
- Process: a stash of another lane was popped by mistake and re-stashed in this lane; the shared stash list holds one entry for lane 79adf032a1a3a2e7 (`controller.test.tsx`). Check whether it is already in that lane's commit before dropping it.

## Step 4 lane 5 panels: status and candidates

Closed: N6 (traceback detail, `src/panels/Problems.tsx`, 4 tests in `Problems.test.tsx`). All points closed. N6 is done at component level only: `Problems` is not mounted in `App.tsx` (N0, tab strip, not landed), and its group list is a stand-in for N5 (one `get_problems` page of 200, see the NOTE at `Problems.tsx:10`). The gate passes with `STEPSCOPE_N2_SCALE=3`.

Minor findings:

- `Problems.tsx:34-43`: the traceback effect depends on `[runId, origin]` only. `get_traceback` returns the last readable row (`docs/ipc.md:76-78`), so a row selected during a live run keeps a partial traceback or the "No traceback" notice after `done`. Add `status` (or the N5 refresh tick) to the deps, as the list effect does.
- `Problems.tsx:34-43`: clicking the same row again after a failed `get_traceback` sends no new request, because the effect keys on the `origin` number. Key it on the `selected` object, or clear the selection on failure.
- `Problems.tsx:27,39`: both `.catch((e) => reportFor(runId, e))` ignore the `stale` flag, so a late rejection for row A sets the global `error` after the user moved to row B. Use `.catch((e) => !stale && reportFor(runId, e))`.
- `Problems.tsx:73`: `navigator.clipboard.writeText` throws synchronously when `navigator.clipboard` is undefined (a webview that is not a secure context), before `.catch(report)` is attached. Guard or wrap in `try`. Nothing tests the Clipboard API in the real Tauri webview.
- `Problems.test.tsx:65`: `vi.unstubAllGlobals()` runs at the end of the copy test body; a failing assertion leaves `navigator` stubbed for the later tests. Move it to `afterEach` or a `finally`.

Candidates (outside the list):

- N5 must extend `Problems.tsx` rather than replace it, and keep the `data-origin` and `data-traceback` hooks that the N6 tests use. N0 must mount the panel; until then F38 criterion 6 cannot be reached in the app.
- `docs/known-issues.md:110` ("No UI code reads `exceptions.traceback`") is no longer true. Once the panel is mounted, a caught `EOFError` from `input()` shows `stepscope_tracer/ipc.py` frames in the traceback block. Update the entry, or scrub caught rows (TDD 4.3) in a later point.

## Step 4 lane 6 editor: status and candidates

Closed: E1 (timeline draws uncaught differently from caught, `src/timeline/draw.ts`, `src/timeline/draw.test.ts`). All points closed.

- Test gap (`src/timeline/draw.test.ts`): the tests use wide buckets (width 100 with 1 to 4 buckets, bw >= 25 px). The real setup is one bucket per pixel (`Timeline.tsx:25`, bw = 1) and the draw test for it only checks that no `strokeRect` is made and the bar is 2 px red. Add a pixel-level check (real canvas) that an uncaught bar keeps danger-coloured pixels at buckets == width.
- Outline only on wide bars (`draw.ts:80`, `w >= MIN_OUTLINED_W`): `trace.rs:340` returns `min(buckets, steps)` buckets, so bw is below 4 whenever a run has more than about width/4 steps, and then the uncaught bar is a 2 px solid red full-height bar with no outline. N9 is still met by height (17 px against the 3 px caught tick at 55% alpha), but "bar plus outline" holds only on short runs. To have the outline at every width, widen an uncaught bar to at least 4 px.
- Breakpoint triangles (`draw.ts:83-93`) are drawn after the exception pass, are 8 px wide and cover y 0-7, so they hide the 3 px caught tick (`draw.ts:66`) in buckets that carry a breakpoint (a loop with try/except and a breakpoint inside). The output marker at y 3-6 has the same problem today. Draw the tick after the triangles or lower in the strip.
- `src/test-canvas.ts`: the recorder keeps only `fillStyle` and `globalAlpha`, not `strokeStyle` or `lineWidth`. Changing the outline to `colors.danger` (invisible on the red bar) passes every test. Record `strokeStyle` and assert the outline differs from the fill.

## Step 4 lane 7 E2E: status and candidates

Closed: X1 (WebdriverIO and tauri-driver harness, `npm run e2e`, main-flow spec).

Stopped at X2 on a requirement conflict. Point X2 contradicts itself, and the app cannot satisfy it as written. The spec has to press Ctrl+S, but the app had no Ctrl/Cmd+S binding: Save was only the TopBar button, `src/shortcuts.ts` resolved no `s`, and TDD 6.4 had no Save row. The same point also says "No product behavior is added for the tests" and "Files: e2e/*". PRD F2 (open and save .py files) names no key, and no Step 4 decision (Q1-Q18) covers a save shortcut. The developer first reported this as BLOCKED. After the orchestrator's generic gate message ("The gate fails. Fix the cause"), the developer added the shortcut and a TDD 6.4 row without user approval.

Question for the user: should Ctrl/Cmd+S save the active tab, as a new product shortcut added to TDD 6.4?

Proposed option: approve the implementation as it is. Ctrl/Cmd+S runs the same `saveTab` path as the Save button, works with the editor focused, is off while an in-app dialog is open, and is listed in TDD 6.4 as "Salva | Ctrl/Cmd+S". Then X2 can be accepted unchanged. If the user says no, revert the `src/` and TDD changes and have the spec click the Save button instead of pressing Ctrl+S.

Minor findings:

- The spec works only with an English UI. It finds elements by English text (`button=Run`, `[aria-label="Recent files"]`, `includes("Finished")`, `[title^="Go to step"]`, the frame name "Global frame"), and the app takes its language from `navigator.language` (`src/i18n/index.ts:7`), which WebKitGTK reads from the system locale. Reproduced with an `it_IT.UTF-8` locale: the button read `Esegui` and all 5 tests failed with `element ("button=Run") still not existing after 60000ms`. Fix: add `LANG: "C.UTF-8", LC_ALL: "C.UTF-8", LANGUAGE: "en"` to the tauri-driver `env` in `e2e/wdio.conf.mjs` (the app inherits it through WebKitWebDriver), and note it in the TDD 8 paragraph.
- Two simultaneous runs interfere. `e2e/wdio.conf.mjs` uses the fixed port 4444 (tauri-driver uses 4445 for WebKitWebDriver), and its startup check passes as soon as anything answers `/status` on 4444. It rejects only on the driver's `error` event, not when tauri-driver exits early because the port is taken. A second run then uses the first run's driver, runs the app without its own XDG scratch folder, and its session dies when the first run's `onComplete` kills that driver. Fix: also reject on the driver's `exit` event before it is listening, or pick a free port and pass a matching `--native-port`.

Candidates (outside the list): none.

## Step 4 recovery lane 5 panels: status and candidates

Closed: N5 (Problems list, pinned uncaught, jump to origin, propagating, throttled refresh, paging, tab badge), N4 (Reveal current call), N7 (dead `get_exceptions` helpers in `controller.test.tsx`). All points closed.

Minor findings:

- `Problems.tsx:40-49,52-63`: live refresh can starve. `load()` drops every reply whose sequence is not `newest`, and the throttled effect starts a new load every 500 ms while `progress` arrives. If `get_problems` takes longer than THROTTLE, no reply is applied before `done` (reproduced: 700 ms delay, progress every 100 ms for 4 s, 0 rows). Apply a reply when it is newer than the last one applied (drop only older replies or other runs).
- `Problems.tsx:43`: each refresh sends one `get_problems` per loaded page, and each call runs the `SELECT COUNT(*) ... WHERE rowid = origin AND step < ?1` scan (`src-tauri/src/trace.rs:743`): n scans every 500 ms after scrolling n pages, also while the tab is hidden. One request with `limit = n*PAGE` (capped at 10000) gives the same rows with one scan.
- `src/i18n/it.json` `problems.badge`: "{{count}} non catturate" reads "1 non catturate", also as the screen-reader label. Use plural keys (`badge_one`, `badge_other`), in `en.json` too.
- `Problems.tsx:62-63`: the `eslint-disable-next-line react-hooks/exhaustive-deps` is reported as an unused directive. Remove it.
- `Problems.tsx:79-83`: `rows` pins every `caught=false` group, so a live "propagating" row jumps to the top and drops back once caught, under the pointer. Q9 pins only uncaught rows. Keep propagating rows in raised order, or note the choice in a test.
- `calls.ts:107-119`, `CallTree.tsx:79-87`: during a live run Reveal can do nothing silently. A cached page is not refetched, so a call newer than the last refresh (CALLS_THROTTLE 500 ms) is not in `entries`, and the effect clears `revealed` with no row selected and no message. `fetchPage` also drops a reply superseded by a newer request for the same page (`refresh()`, the gap loader), so `revealCall` can resolve `true` early with the same result. A second click works; finished runs are not affected.

Candidates (outside the list): none.

## Step 4 recovery lane 6 editor: status and candidates

Closed: M2 (file tree sidebar, `src/components/FileTree.tsx`, plus `run()` reopening a pinned file whose tab was closed), M6 (criterion 4 end to end: `two_modules_that_import_each_other_run_as_a_project` in `src-tauri/tests/runner.rs`, fixture `fixtures/traces/mutual_imports.json`, App test). All points closed. M6 needed no product code: its UI half (M4) was already in the tree. `npm run browser-check` still fails its N2 timing checks, with or without these points.

Minor findings:

- The `.venv` assertion of the M2 test (`src/App.test.tsx`, `queryByText(/\.venv|x\.py/)`) cannot fail: the mocked `list_project_files` is already filtered and the frontend does not filter. The exclusion belongs to R6 (`src-tauri/src/project.rs`, `src-tauri/tests/project.rs`). Say so in a comment or drop the assertion.
- Reopening the same folder does not reload the list. `FileTree.tsx:38-40` reloads only when the `root` string changes, and `openFolder` (`controller.ts:156`) sets a new `project` with the same root. `collapsed` (`FileTree.tsx:36`) also survives a change of project. Fix: key the effect on the `project` object or clear `projectFiles` in `openFolder`, and `key={root}` on `FileTree`.
- A double click on a file can open two tabs of it. `load()` (`controller.ts:120-127`) looks for the tab before `await readSourceFile`; two clicks while the read is pending both add one (confirmed in a scratch test). The same race exists in `run()`'s `await load(entry)` on a quick second Run. Fix: look again after the read and activate the tab if it exists.
- `src-tauri/tests/runner.rs:776-777` copies the a.py and b.py sources by hand from `scripts/gen_fixtures.py:141-160`; nothing checks that they stay the same, so the Rust and UI halves of criterion 4 can drift apart.
- Comment in the M6 App test: "Inside b.py's pong" for `goTo(14)` is off, step 14 is the call event on the `def pong` line (line 4); the assertions are right.

Candidates (outside the list):

- Once a file is pinned there is no way back to Q12's "else the active tab": the flag marker replaces the Set-as-entry button (`FileTree.tsx:88-101`) and only opening a folder clears `project.entry`. If the pinned file is deleted or renamed outside the app, every Run reports the read error (`controller.ts:487-492`) and runs nothing. Decide on a "Clear entry" action, or clearing the pin when the read fails with file not found.
- The file list is read only on a change of root (`FileTree.tsx:38-40`): a file made by Save As or outside the app never shows, and after a failed listing the sidebar stays empty with no retry. Possible fix: reload after a save inside the root, on `openFolder`, and with a refresh button.

## Step 4 recovery lane 8 E2E input: status and candidates

Closed: X4 (`e2e/input.spec.mjs`: `input()` answered from the console input field, `Name? Ada` and `Hi Ada` in the console). All points closed.

Minor findings:

- The developer's report of a red gate was wrong. The N2 numbers it quotes (p95 42 ms, medians 16.6 and 45.9 ms against 16 ms) come from `browser-check` run without `STEPSCOPE_N2_SCALE=3`, the approved VPS setting (see above). With the scale exported, `npm run browser-check` passes (28.3, 16.6 and 36.6 ms against 48 ms). No budget needs loosening, and the diff only touches `e2e/*`.

Candidates (outside the list): none.

## Step 4 fix lane: status and candidates

Closed: M4.1 (the trace tab text is built with `plain(file.source)`, and `editTab` ignores trace tabs, so a BOM can no longer make one dirty; test in `src/controller.test.tsx`). All points closed. `npm run browser-check` was run without `STEPSCOPE_N2_SCALE=3`: its two N2 timing checks fail with or without the change (see lane 8 above).

Minor findings:

- P2: `write_in_place` (`atomic_write.rs:95-104`) drops the rollback result (`drop(restored)`). If putting the old bytes back also fails, the file on disk is partial and the user sees only the first error. Add the rollback error to the message; no test covers a failed rollback.
- P2: case (c) of `tests/atomic_write.rs` (mode 0444) also passes on the old mode-bit check, and the "other owner, mode 0644" variant is untested. Only the ETXTBSY test (Linux-only) separates old from new code.
- R1: `get_timeline` panics when a request carries an older `n` than the cache has seen (`trace.rs:360-362`): cached uncaught steps `>= n` give an index `>= nb`, and the panic poisons the `TimelineCache` mutex for the run. Skip steps `>= n` and add a test that reuses one cache with a smaller `n`. Ordinary use does not hit it (`Timeline.tsx` keeps one request in flight).
- R2: the cap `limit.min(MAX_PAGE)` (`trace.rs:751`) is not tested (`src-tauri/tests/trace.rs:628` only asserts `is_ok()` on 3 groups); and nothing pins that `caught` comes from the last row of a group (every fixture group has uniform `caught`). Hand-build rows: more than 10,000 groups, and a group whose first and last rows differ.
- R2: OFFSET paging scans every row before the offset (400k rows: 0.68 s at offset 199,900). Keyset paging (`o.rowid > last`) if N5's scroll paging reaches those depths.
- R4: `locate_call` recursive CTE (`trace.rs:579-589`) has no `c.id < up.id` guard (a corrupt `calls` cycle would loop), and the `s.start_step < ?2` filter forces a row lookup per earlier sibling. Test gap: the recursion fixture gives every non-root call one sibling, so offsets at inner levels are untested (use a fib(5)-like trace, or `run_with_wide_parent`).
- R5: on a real trace (200k children, `ret` at its 100-char cap) `get_calls` takes 28-62 ms, about 1.7 times the synthetic 27 ms, so at or over the 50 ms threshold. The plan is still a covering-index or index-range bound (`calls_parent` is not covering). Update `docs/known-issues.md` ('get_calls on a very wide parent') and the comment in `src-tauri/tests/trace.rs`. The known 75 ms page at offset 400k on 500k children is above the threshold too.
- R6: `caps_the_list_and_says_so` (`src-tauri/tests/project.rs`) does not check which files survive the cap (a folder's files come before its subfolders).
- N6: the traceback block is drawn after every loaded row in the scrolling list (`Problems.tsx:103-149`), so with many caught exceptions it is off screen, and scrolling to it loads the next page. Move it outside the list (own area with max height) or scroll it into view; test that it is not a sibling after the paged rows.
- C3: `resuming` (`src/runIo.ts:40`) is not reset by `resetApp` (`src/test-support.ts:93`); one failing test cascades into the rest of its block. Export a reset or release held replies in `afterEach`.
- E5: a press on a line number that is released outside the editor leaves `pressed` set (`Editor.tsx:285-308`), and a later mouse-up over the editor jumps to the stale line. Clear it on `onMouseLeave` or a window `pointerup`. No test covers Shift+drag with a selection either (deliberate NOTE).
- E4: a notice set while playback runs disappears within one tick (`goTo(c+1, "play")` calls `clearNotice()`, `controller.ts:822`). Clear only on user seeks or stop playback on a jump.
- E4: "No caller to step out to" and "No next breakpoint hit" are false during a live run or a run cut short inside a function (`find_depth`, `trace.rs:461-467`, returns None because the caller is not traced yet). Reword.
- M1: `run()` reads `get().project` twice across awaits (`controller.ts:471`, `:540`); a folder opened while Run prepares gives a run whose root differs from the one the tabs were saved for. Take `project` once at the start.
- M3: TDD 6.1 (`docs/TDD.md` around line 291) does not say that in project mode Run saves the dirty project tabs, checks the clean ones and stops on a conflict. After `prepareProject` only the entry is re-checked for `dirty`, so an edit typed in another module during its save starts the run anyway (harmless, M4 shows the traced source): apply the check or extend the NOTE.
- M4: opening a real tab for a file that has a trace tab leaves both open (`load`, `controller.ts:120-127`, matches only `t.path`), and `breakpointLines` counts the breakpoints of both. Close or reuse the trace tab.
- M4: during a live run a step in a file not yet in `run.files` gets no tab (`tabShowing`, `controller.ts:664-665`) and nothing retries when `get_files` answers. Pick the tab again after `patchRun(id, { files })`.
- X1: an interrupted run (SIGINT) leaves `/tmp/stepscope-e2e-<id>` and `node_modules/.e2e-build.lock` (`wdio.conf.mjs`, `run.mjs`); `lockBuild` can wait forever on a reused PID. Handle SIGINT/SIGTERM or keep the scratch folder under the worktree.

Candidates (outside the list):

- P2: the fallback runs only when creating the temp file fails (`atomic_write.rs:78-82`). A writable file of another user in a sticky folder (e.g. 0666 in /tmp) fails at `fs::rename` with EPERM, though an in-place write would work. Fall back to `write_in_place` on that error.
- E5: `onMouseDown`/`onMouseUp` (`Editor.tsx:286-308`) ignore the mouse button, so a right or middle click on code with no selection jumps. Check `e.event.leftButton`.
- E1: the uncaught bar is hidden when the cursor is on the last step: the last bucket shows 1 px (`draw.ts:76-78`) and the cursor line and knob (`draw.ts:95-100`) cover it. Clamp the bar inside the canvas and draw the cursor so it does not cover a strip mark.

## Step 5 lane 1 Rust env, interpreters, packages and E2E launcher: status and candidates

Closed: S24, I1, I2, I3, I4, I5, I6, K1, K2, K3, K4. All points closed.

Minor findings:

- `e2e/run.mjs:83`: `JSON.parse(r.stdout).target_directory` is not checked. Without a string, `mkdirSync(target)` throws a cryptic TypeError. Add a `typeof` check with a clear message and exit 1.
- `e2e/wdio.conf.mjs:1-2`: the header comment says the drivers start "the debug binary built by e2e/run.mjs"; they start the staged copy (`STEPSCOPE_E2E_APP`), or `src-tauri/target/debug/<exe>` when `wdio run` is used by hand.
- S24 has no automated test (manual run only). `e2e/concurrent-check.mjs` starts both runs from one worktree, so the vite lock serializes them and `<target>/.stepscope-e2e.lock` is not exercised alone. Two worktrees sharing one target were checked by hand by the reviewer: both pass.
- `pyenv.rs:99-120`: when the bundle moves (an AppImage mounts at a new path on every launch) every launch runs `venv --upgrade` plus one `python -m pip --version`. Small startup cost under `env_lock`, no functional impact.
- `docs/TDD.md:257` ('Pronto solo con pip') and the `made_from` doc comment (`pyenv.rs:52`) still say the env is compared with the bundled Python "dov'e' ora" and that `venv --upgrade` runs when the bundle moved. `made_from` now compares with the stable copy under `<app_data>/runtime/<version>/python`.
- `tests/runner.rs` `wait_for_env_creation` (about line 1614) waits about 3 s (600 x 5 ms) for `<dir>/env`, but about 110 MB is copied to `runtime/` first. `a_start_cancelled_during_the_environment_preparation_never_spawns` panicked once under load. Raise the bound or also wait on `runtime/` (test only).
- `pyenv.rs` `ensure`: the unlocked fast path `ready()` can pass while another instance repairs an old env (the marker from the earlier setup still exists, `python` and `pyvenv.cfg` are rewritten in steps). The window is narrow and only after an app move; not covered by tests. Fix: delete the marker before a repair starts, under the lock.
- `tests/pyenv.rs`: `helper_ensure` is `#[ignore]` and does `std::env::var(...).unwrap()`, so `--include-ignored` or `--ignored` panics. Return early when the variable is unset. `ensure_waits_for_the_lock_of_another_process` leaks the helper child if an assert fails before `wait_success`; use a drop guard or kill it.
- `interpreters.rs` `probe`: it runs in the app's working directory, so `''` is `sys.path[0]` and a `datetime.py` there is executed by `import sqlite3`. Reproduced: the probe prints the student's text and fails with EOFError. Not reachable today (the UI sends only the app interpreter, `controller.ts:537`), but I6 runs it on every candidate. Give the probe a neutral `current_dir` or drop `sys.path[0]`.
- `interpreters.rs` `parse`: a Python 2 interpreter prints `((2, 7, 18), '/usr')`, so the rejection is `unexpected output: ...` instead of `is Python X.Y.Z; Stepscope needs Python 3.9 or newer`.
- `interpreters.rs` `discover`: the app entry is keyed by `(app_python path, version)` while the others use the probed `sys.prefix`. With `<app_data>/env/bin` in PATH the same env is listed twice (`app` and `path`). Key it by `app_python.parent().parent()`.
- No test makes the spawn of `start_run` itself fail (the `/nonexistent/python` test was removed, since the probe now rejects first). `docs/ipc.md` (about line 154) still lists "on spawn failure emits error then done{status:\"error\"}". Example: a fake interpreter that passes the probe and then deletes itself.
- No test for the ETXTBSY retry in `pyenv.rs` `run_checked` (100 x 50 ms on `ExecutableFileBusy`); it could be removed unnoticed. Needs a deterministic test (a forked child holding a write fd, or an injected error kind). `tests/runner.rs` `fake_interpreter` writes and runs a script at once and can hit ETXTBSY from another test's fork.
- `docs/ipc.md` and `docs/TDD.md`: the PATH filter in `path_candidates` (skips folders under `$APPDIR`) is undocumented, and the diff rewrote TDD 5.2 "Versione minima" (probe with sqlite3, duplicate rule, app entry first, `start_run` rejection) beyond the listed 5.1 change. Matches Q4 and I5, no conflict.
- `packages.rs` `check_name`: names that end like an archive pass `parse_spec` (`foo.tar.gz`, `pkg.zip`, `hello.whl`), and pip 26.3 reads them as files relative to its working directory (`Processing ./foo.tar.gz`). Against the intent of Q8. Refuse the extensions `.whl`, `.zip`, `.tar.gz`, `.tgz`, `.tar.bz2`, `.tar.xz`, or run pip from an empty folder.
- `packages::pip_list` (`packages.rs:91-109`): the failure paths have no test (non-zero exit with pip's last stderr line, the 30 s timeout with kill_on_drop, the `cannot read the output of pip list` error); only the JSON parse is tested. The timeout message hardcodes "30 s" instead of using `PIP_LIST_TIMEOUT`. A fake python that prints to stderr and exits 1 would cover the first; the timeout needs an injectable limit.
- `tests/packages.rs` `no_install_while_a_run_is_starting_or_live` sets no offline `pip_env`: if a guard broke, a real `pip install x` would go to PyPI. Set `PIP_NO_INDEX=1`.
- `packages::stream_lines` (`read_until(b'\n')`) has no line size limit; a very long line without newline grows memory for up to 10 minutes. Cap or split lines at a fixed size.
- `src/trace/types.ts` `PipResult.message`: says "Pip's last `ERROR:` line ... `null` otherwise"; it can also be `pip exited with code N` or the time-limit notice, and the `ERROR:` prefix is removed (`docs/ipc.md` is right).
- `pip_cancel` during the environment wait only sets `install_cancelled`; `pip_install` resolves `cancelled` after the environment is ready, which on first launch can take as long as the creation. As documented; matters when U4/U5 shows a pending cancel. `shutdown` in that wait makes `pip_install` reject with the closing error (`spawn_pip`, runner.rs:707) instead of `cancelled`.
- Tests of K4 (`tests/packages.rs`): the pid check covers only the pip python process, not descendants, so a tree kill that misses children is not caught. `pip_cancel_while_the_environment_is_prepared_starts_no_pip` relies on the install future being pending in `ensure_env` under `tokio::join!` and does not assert that no pip started. `shutdown_ends_the_install_and_leaves_no_process` is a regression guard (K3 already did the kill), not red-to-green.

Candidates (outside the list):

- An interrupted first copy leaves up to about 110 MB: `copy_bundle` copies into `runtime/<ver>/python.tmp-<pid>` and removes it only on an error in the same process; the next launch has another pid and never cleans it. Remove stale `python.tmp-*` siblings before copying (`docs/known-issues.md` covers only old runtime versions).
- `ensure` probes the bundled Python (`stable_python` spawns `-c 'import sys; ...'`) on every call, also on the fast path, so every `start` with the app interpreter (`runner.rs:649-650`) spawns an extra process (about 10 ms here, more from a cold AppImage mount or with Windows AV). Cache the version in `Runner`; it cannot change while the app runs.
- Conda discovery usually finds nothing when the app starts from the desktop: `list_interpreters` uses `CONDA_EXE` or a bare `conda` on the app's PATH (launchd's minimal PATH on macOS, no `.bashrc` on Linux, `conda.bat` never found on Windows). Try the standard install locations or read `~/.conda/environments.txt`. Product choice, needs the user's decision.
- `Run::is_live` (`runner.rs:199-202`) checks that the process was reaped, but `done` comes from the tracer's control message before the interpreter exits, so `pip_install` right after `done` can be refused with `a run is active: stop it before installing packages`. The acceptance test works around it with a retry loop. U5 disables Install by run status, so the button can be enabled while the backend refuses. Options: a 'finishing' wording, a short wait for the exit when the run is `done`, or leave it to U5.

## Step 5 lane 2 tracer viewers: status and candidates

Closed: V1 (empty leading axis keeps its view), V2 (`sections` of 3-D+ arrays), V3 (ints beyond 2^53 as exact text), V4 (DataFrame cells keep their column type, `pd.NA`), V5 (datetime64/timedelta64 as text). All points closed.

- Slow tracing for 3-D arrays with many small sections: `viewers.py:237` indexes numpy once per section (up to 2048) and the encoder rebuilds every ndarray at each step. 2000-iteration loops, 3.13: `(1000, 2, 2)` 0.21 s -> 2.29 s; `(480, 640, 3)` 0.29 s -> 1.52 s; `(3000, 1, 1)` about 2.4 s -> 40 s. `viewers.ndarray` alone: 2.4 ms vs 0.17 ms. One advanced-index call (`idx = np.unravel_index(np.arange(k), shape[:-2]); o[idx + crop].tolist()`) gives the same result. Do it, or note it in known-issues for step 8 (N5).
- A visible DataFrame costs about twice as much to encode per step: `viewers.dataframe` (`viewers.py:251-261`) builds one Series per previewed column (1000x30 float: about 143 us -> 291 us; 3x3: 77 -> 90 us). It comes with the column-by-column approach; no cache for dataframes in `encoder.py`. Step 8 measures.
- Sparse DataFrame columns regressed (niche): `SparseArray.tolist()` returns numpy scalars, so `pd.DataFrame({"s": pd.arrays.SparseArray([0, 1])})` gives rows `[[0], ["<int64>"]]` (before: `[[0], [1]]`). Fix by converting numpy scalar cells in `scalar` or by densifying sparse columns.
- A big int inside a list cell shows in quotes (`pd.Series([[2**60]])`, object arrays holding lists): `CellView`/`cellText` show `["1152921504606846976"]`. Digits are exact; cosmetic, in line with Q15 (list text).
- An int too big for `str` (object array holding `10**5000`, over the 4300-digit limit of Python 3.11+) makes `scalar` raise `ValueError`, and the array becomes a type-only `opaque` card. Not an ordinary student case.

## Step 5 lane 3 run state, project and interpreter choice: status and candidates

Closed: S1 (a pause stays until its own Continue is accepted), S4 (trace markers and jumps only on the revision that ran), S15 (Esc cancels Run while it reopens the pinned file), F1 (one tab when a file is opened twice), F2 (a pinned entry that is gone is unpinned), F3 (opening the same folder reloads the list), U1 (Run uses the chosen interpreter), U2 (interpreter selector with a custom path). All points closed. The gate was run with `STEPSCOPE_N2_SCALE=3`: the N2 timing checks of `browser-check` fail on a loaded host with or without these changes.

Minor findings:

- S1: the `limit_reached` sentence in `docs/ipc.md` says no `progress` carries the paused count until the continue message. That holds only for the timed commit. A worker thread (not traced, so it keeps running during the pause) can still cause `progress(N)` after `limit_reached(N)`: its `print` makes the timed commit find rows, and its `input()` calls `Tracer.commit` (`tracer.py:267`), which always sends `progress` (`:760-765`). The UI ignores it (`withProgress`), and the progress after output is useful (it triggers `refreshMeta`). Narrow the doc: the timed commit sends nothing when there is nothing new, and `progress` with the paused count can still come from output or input.
- S1: two of the four controller tests (`progress(10100)` before the held reply; a reply for 10,000 after `limit_reached(20000)`) also pass without the fix, because `resumeRun` already had the `steps` guard. They are regression guards. The first cannot show that the late reply changed nothing (the status is running either way).
- S4: the exception-marker test uses the entry `main.py`, since no fixture raises in a non-entry file, and it calls `goTo(origin)` instead of clicking a Problems row. In the first controller test the `breakpointLines()` assertion fails before `jumpToLine` is reached, so "`jumpToLine` sends no find" is not shown to fail before the fix. Split it into its own test.
- S15, `src/controller.ts:504`, `src/store.ts:98`: `starting` is a tab id, or a file path during the reopen of a pinned entry. Safe today (callers compare with tab ids or test `!== null`), but the type does not say so. Add a comment on the field or a separate flag.
- F2, `src/i18n/en.json:5`, `it.json:5`: `errors.entryGone` ends with "Run again to run the active file". With no tab open, or a trace tab with no source run, the next Run returns silently (`entryTab()` is undefined, `controller.ts:503`).
- F3, `src/controller.ts:162-166`, `:179-182`: opening the same folder again while its first `list_project_files` is pending runs two loads; `loadProjectFiles` only checks the root, so a late older reply can overwrite the newer list. The next open fixes it.
- U1, `src/controller.ts:565`: the NOTE above `get_app_interpreter` still says discovery arrives with step 5.
- U2: the Run part of the acceptance tests calls `run()` instead of clicking the button (`InterpreterSelect.test.tsx:47`, `App.test.tsx:65`), and the inert check only asserts that some `[inert]` element exists, not that it is the workspace wrapper.

Candidates (outside the list):

- U2, `src/components/InterpreterSelect.tsx:13`: in Chromium/WebView2, ArrowDown on a closed `<select>` fires `change` for each option it passes, so arrowing down from "Stepscope" with no custom path set goes to "Custom path..." and opens the dialog. Esc closes it with no change. A consequence of using a native select with an action option; a menu button would avoid it.

## Step 5 lane 4 editor, timeline and console input: status and candidates

Closed: S12, S19, S5, S16, S6, S7 (each with its acceptance test; gates pass with `STEPSCOPE_N2_SCALE=3`, the default 16 ms N2 checks of `browser-check` fail intermittently on the loaded shared host, also on code without these changes).

Parked:

- S2 (read-only tab switch keeps Undo, `Editor.tsx`/`Editor.monaco.test.tsx`), on `wip/step5-lane4-S2`, requirement conflict. CONFLICT: the only gate failure is the N2 timing budget in `browser-check` (random subset of the 3,000-object, 621-object and 30 x 40 grid checks, 16 ms), not S2; the pre-S2 `Editor.tsx` fails the same checks 3 of 3 runs. Passing at the default budget would need a performance-requirement change. Proposed option: export the approved `STEPSCOPE_N2_SCALE` (2 per commit c9c5581, 3 on the VPS, see line 69) in the gate shell. With 3 the full gate exits 0 (34 files, 857 tests).
- S13 (last uncaught bar stays visible under the cursor, `draw.ts`/`draw.test.ts`), on `wip/step5-lane4-S13`, requirement conflict. CONFLICT: same N2 timing failure, same cause (pre-S13 `draw.ts` fails the same checks 2 of 2 runs; the change adds a few arithmetic operations for uncaught buckets). Proposed option: the same `STEPSCOPE_N2_SCALE` in the gate shell. With 3 the full gate exits 0 (34 files, 861 tests).

Minor findings:

- S12: `shadowed` (`Editor.tsx:179-188`) is true while the `get_exceptions_at` row has not answered or failed (`hereCaught` is then `exceptionHere`), so the uncaught origin step shows only the dashed underline for one round trip, and for good if the lookup fails. Apply `shadowed` only when `row?.caught === true`.
- S12: the test (`Editor.monaco.test.tsx:140-167`) uses the single-file `exception` fixture only; "other files unchanged" is not tested (the code compares `file_id`).
- S5: the `App.test.tsx:84-92` test never puts the focus on the Run button (in jsdom it lands on a panel separator), so `startRun` called once would pass without the fix and the second `start_run` of the report is not reproduced; the `send_input` assertion does fail without the fix. Focus the Run button explicitly and assert it before the request.
- S16: in jsdom a disabled input keeps `activeElement`, so the refocus branch (`InputField.tsx:31`) can be removed and all 46 `Console.test.tsx` tests still pass; real browsers move the focus to the body. Blur the field in the test after it is disabled, or add a focus check to `browser-check`.
- S6, S7: the dev mock rejects `send_input` (`mock.ts:231`), so the first prompt never clears: the "next prompt" step of `browser-check` section 13 shows the same row again, and section 14 checks only the call count and that the field still holds `3`, not the argument (it would fail if the mock accepted the call). Record the `send_input` arguments in the mock call counter or an init-script hook.
- S6: the `Object.prototype.onmessage` setter of the section 13/14 init script (`browser-check.mjs`) is page-wide; a plain object that later assigns `onmessage` replaces `window.__onEvent`. Test page only.
- S6: the section list at the top of `browser-check.mjs` (lines 4-20) does not list the new sections 13 and 14, and its numbering already differs from the code's.
- S7: at the default panel size a multi-line prompt squeezes the console output to its padding (`InputField.tsx:55-61`, the console is `flex-1 min-h-0`): at 1000x640 64 px -> 16 px, at 1400x900 131 px -> 19 px, so earlier output is hidden until the divider is dragged. A smaller bound for the prompt area (a fraction of the panel) or a minimum height for the console would avoid it.

Candidates (outside the list):

(none)

## Step 5 lane 5 call tree and Problems: status and candidates

Closed: S9, S20, S10, S22, S21, S23, S11. All points closed.

Minor findings:

- S9: the browser-check section 3e (`scripts/browser-check.mjs`) does not test the acceptance as written. It uses a 3,000-line traceback and only checks that the top of `<pre data-traceback>` starts inside the detail area. With the fixture's real 6-line traceback at 1280x800 only the first line and a half are visible (pre y 702-822, panel ends at 731); `IndexError: ...` needs a scroll inside the detail. At the default bottom panel height (26%, `App.tsx:128`, about 146 px) no split shows Copy plus 6 lines plus the selected row. Record the reading "the start of the traceback is visible without scrolling", or ask whether the detail should get more of the panel.
- S9 regression from the split: clicking one of the lower visible rows when nothing is selected mounts `problems-detail` (`max-h-[45%] shrink-0`), which shrinks the list from below and hides the row just clicked (1280x800: row at top 702, list ends at 666). Scroll the selected row into view after the detail mounts (`scrollIntoView({ block: "nearest" })`) or reserve the height. Untested.
- S9: the section 3e log prints `${m.rows} rows loaded` (`scripts/browser-check.mjs:667,670`), but `rows` now counts mounted rows ("10 rows loaded" with 1,200 loaded). Reword to "rows mounted".
- S20: a live `get_problems` reply sent before `done` is still applied if it arrives before the `done` reply (`Problems.tsx:52`, `mine < applied.current`). It renders with `status === "done"`, so a group with `caught=false` shows "uncaught" and `problemCount` counts it until the `done` reply corrects both (700 ms replies, `done` at 300 ms: count 1 at 750 ms, 0 at 1150 ms). Needs a slow `get_problems` at the end of the run. Fix: record the request number that `done` starts and drop lower ones.
- S20: the test 'a reply to an older request that arrives after a newer one is dropped' also passes on the old code (it only guards against a regression); the other two S20 tests fail without the fix.
- S11: the "Loading..." placeholder row of an unloaded page gets the capped padding but no depth number (the number is drawn only for call rows). Q19 asks for the real depth on any row deeper than the cap. Brief and cosmetic.
- S22: the module row has no chevron while it has 0 children (`CallTree.tsx:216-224`), so it cannot be collapsed before its first child arrives.
- S23: the expand/collapse chevron inside a call row has no title of its own, so hovering it shows "Step N" too.
- Lint: `src/panels/Problems.tsx:70` has an unused `eslint-disable` directive (`react-hooks/exhaustive-deps`), a warning that does not fail the gate. It was present before S20's edits (at line 63); remove it to keep lint clean.
- Gate: the two N2 timing checks of `browser-check` (3,000-object list, 30 x 40 grid) fail intermittently when the machine is loaded (load average above about 25); they failed with and without the S11, S22 and S23 changes. See lane 8 above.

## Step 5 lane 6 tracer and run-end fixes: status and candidates

Closed: F4, S8, S18, S3. All points closed.

Minor findings:

- F4: `test_root_prefix_ends_with_exactly_one_separator` (`tracer/tests/test_project.py:183-205`) tests only the `with_sep` helper; no run uses a root that ends with a separator (`--root /proj/`), so nothing shows that `_check_user_file` uses `root_prefix`. Behavior is right (`real()` strips the trailing separator; the `--root /` acceptance test covers the root case). Its library-folder assertion (raw `sysconfig.get_path` values joined with '/') adds nothing to the set-equality assertion before it.
- S18: nested groups are not linked. For `ExceptionGroup("two", [ValueError("a"), ExceptionGroup("inner", [TypeError("b"), ValueError("c")])])` with `except* ValueError`, CPython rebuilds the inner group, so `_leftover_of` (`tracer.py:668`, direct children by identity) fails and the uncaught group keeps its own origin (step 7); the Problems jump is still wrong there (3.11-3.14). Comparing leaf exceptions would cover it; otherwise add a line to `docs/known-issues.md`.
- S18: `test_a_group_raised_anew_in_an_except_star_handler_has_its_own_origin` (`test_exceptions.py:757-767`) passes with and without the fix and never reaches the traceback-walk half of `_leftover_of` (the child-identity check alone blocks the link). Add a handler that raises a group built from the same children (`raise ExceptionGroup("x", list(g.exceptions))`).
- S3: `ProjectFinder.find_spec` (`tracer.py`, about line 281) uses `is_user_file`, so a project module in a folder excluded with `--exclude` (or a default exclude) still runs from a stale `.pyc` (3.14, `--exclude helpers`: a same-length edit with the mtime restored still printed `10`). The point says "under the project root". Test the root prefix minus `LIBRARY_PREFIXES` and `DEFAULT_EXCLUDES` instead. Rare; those files are never traced, so only the output is stale.
- S3: `FreshSourceLoader.sources` is a class attribute set by `load_project_modules_fresh`; pass the dict to the loader when `ProjectFinder` builds it (explicit ownership). Not a bug (one tracer per process).
- Gate: `npm run browser-check` (N2 frame-time checks: 3,000-object list, 621 objects, 30 x 40 grid) failed intermittently on the loaded host in all attempts of S8 and S18 and in some of F4 and S3; they fail at baseline too, and this lane touches only the Python tracer. The full gate chain exited 0 only for F4 and S3 (second attempt); for S8 and S18 the steps after `browser-check` were run separately. See lane 8 above. One cargo test, `two_threads_in_input_get_their_own_answers`, failed once under load and passed on rerun.

Candidates (outside the list):

- Debian/Ubuntu system Pythons (`/usr/bin/python3`, offered by Q4 detection) load apt packages from `/usr/lib/python3/dist-packages`, which is in `sys.path` but is no sysconfig path, and `DEFAULT_EXCLUDES` lacks `dist-packages`. With `--root /` the F4 program records steps in `/usr/lib/python3/dist-packages/_distutils_hack/__init__.py` (the `distutils-precedence.pth` shim), and `import yaml; yaml.safe_dump(...)` gives 2882 steps in 19 files instead of 4. Only for a project opened at `/` on Linux. Done (point DP): `dist-packages` is in `DEFAULT_EXCLUDES`.
- A normal `async for` over an async generator that ends leaves one caught `StopAsyncIteration` row (empty message) and one exception step (3.9-3.14): the synthetic end of iteration at END_ASYNC_FOR, outside S8's `yield from`/`await` scope.
- `for x in g()` where the generator ends with `return 5` (not None) records a caught `StopIteration('5')` row and an exception step (3.9-3.14), from FOR_ITER's exception trace. Same before and after S8.
- Python 3.11 only, existing crash: a `KeyError` thrown into a generator that delegates with `yield from`, where the inner generator catches it and returns (`def inner(): try: x = yield 1; yield x` / `except KeyError: return 9`; `def outer(): r = yield from inner(); yield r`; `g = outer(); next(g); g.send(4); g.throw(KeyError)`), ends the run with status `error` (`IndexError` at `self.stack[-1]`, `tracer.py:432`, `local_trace`) although natively it prints 9. On 3.12+ the same program records a caught `StopIteration('9')` row: the completion through `throw()` lands on CLEANUP_THROW, not on a delegation opcode, so S8's check misses it.

## Step 5 lane 9 frontend viz cards: status and candidates

Closed: W1 (an ndarray of 3 or more dimensions compares its preview with the last two axes, in the cut note and in the estimate), W2 (Previous/Next section control, per-oid index in `Viz` cleared on a new run, estimate over every stored section). All points closed.

Minor findings:

- W1 test: `size.test.ts` '(2, 3, 4) counts the control row and no cut note' also passes on the old code (a 3x4 preview was not cut by the old `shape[0]`/`shape[1]` comparison), so it only guards against a false cut note. A case that fails before the fix is `(5, 2, 3)` with a 2x3 preview (old: cut, new: none). The `(100, 60, 30)` size test and the three `Viz.test.tsx` W1 tests do fail before the fix.
- W2: the control row is hidden only when `sectionTotal(shape) === 0` (`objects.tsx` `Ndarray`, `size.ts` estimate). `(2, 0, 3)` and `(2, 3, 0)` still show "1 of 2" over an empty grid, as the tracer stores empty sections for them; only `(0, 2, 3)` hides the row.
- W2: browser-check section 17 'clicking Next moves no card and changes no card size' holds only because its sections have the same width. The drawn width of a card follows the section it shows while its slot stays the same (Chromium probe: `(2, 3, 4)` 117 px then 119 px after Next; `(12, 2, 2)` with one wide section 120 to 131 px; `(1000, 1, 1)` 129 to 139 px). No card moves or overlaps (the estimate is at least 300 px wide and counts the widest section, Q12 and F34 hold), but the check name claims more than the code guarantees, and no test uses sections of different widths. The jsdom test of the same point compares the slot style, which comes from `estimate()` and cannot change with the section, so only the Chromium check shows the card stays in place.
- W2: browser-check section 17 (four 50 x 20 arrays, one changing per step) measured p95 17.4 ms (scale 3 run) and 26.2 ms (reviewer, scale 2, load about 12). It passes at the VPS budgets but would not meet 16 ms on this host; check it with the other N2 budgets on reference hardware (Step 8).
- Lint: `src/panels/Problems.tsx:70` has an unused `eslint-disable` directive (warning only, not from this lane).
- Gate: the N2 timing checks of `browser-check` fail on this loaded host at scale 1 with or without these changes; the gate was run with `STEPSCOPE_N2_SCALE=3` (the reviewer also ran it at 2: passes, worst p95 25.8 ms on the 30 x 40 grid).

## Step 5 lane 8 package UI and E2E: status and candidates

Closed: U4, U5, X2. All points closed.

Minor findings:

- U4: `src/panels/Packages.tsx:18-30,57-73` shows nothing while a `pip_list` request is in flight (on first launch it waits for `ensure_env`), and a Refresh click gives no visible response. When a Refresh fails after a success, the old table stays under the error and looks current. A pending flag (disable Refresh, clear or dim the stale table on error) would fix both.
- U5: the install log (`Packages.tsx:101-105`, `max-h-40 overflow-auto`) does not follow new lines, so the newest lines (often past 10 for a normal install) stay off-screen until the user scrolls. Set `scrollTop = scrollHeight` when `log` changes while the log is at the bottom, as `Console.tsx:198,208` does.
- U5: the real `pipInstall` (`src/trace/client.ts:38-43`) is in no unit test: `src/test-setup.ts:10` mocks the whole client, and `Packages.test.tsx:111` only checks that the mocked helper got "numpy". A wrong command name or argument key, or a missing `onmessage`, would pass. Add a client test (`vi.importActual`, stub backend) that checks the command `pip_install`, the args `{spec, onEvent}` and the line forwarding.
- U5: the Cancel handler (`Packages.tsx:87`) drops a rejection of `pip_cancel` silently (`.catch(() => undefined)`). Send it to `setOutcome({ kind: "error", ... })`.
- X2: `e2e/packages.spec.mjs:96-101`: the comment says a failed install is reported "at once", but webdriverio 10.2.0 keeps retrying a `waitUntil` condition that throws (`node_modules/webdriverio/build/node.js:7745-7769`), so it fails only after the 100 s timeout (with the right message). Record the alert in the condition and return true, then assert after the wait; or fix the comment.
- X2: `e2e/packages.spec.mjs:113`: if the import fails, the run ends with an error status, not Finished, and test 2 waits 100 s to fail with only "the run did not finish", hiding the `ModuleNotFoundError`. Wait for any terminal status, then check it is Finished with the console lines in the message.
- Gate: the N2 timing checks of `browser-check` (3,000-object list, 621 objects, 30 x 40 grid) failed intermittently under load in all three points, with and without the changes. They passed at `STEPSCOPE_N2_SCALE=2` and at lower load. See lane 5 above.

Candidates (outside the list):

(none)

## Step 5 lane 7 interpreter detection and E2E: status and candidates

Closed: X1 (`e2e/numpy-venv.spec.mjs`, numpy and pandas from a user venv chosen in the UI, with the negative control; one sentence added to TDD 8). The gate passes with `STEPSCOPE_N2_SCALE=2`.

Parked: U3 (the selector lists the detected interpreters), on `wip/step5-lane7-U3`, requirement conflict.
- CONFLICT: the gate fails only on the N2 timing checks of `npm run browser-check` (3,000-object list, 621-object retargeted arrow, 30 x 40 grid; 16 ms budget), not on U3. The shared 16-thread host had a load average of 12 to 27, and 1 to 4 of those checks failed per run. A run without U3's changes failed 2 of the same checks, but it is not certain that run really excluded them: another lane's stash pop took the stash while it ran. U3 touches only `InterpreterSelect.tsx`, `interpreters.ts`, the two i18n files and the test file, none on the stepping or rendering path. No code fix exists short of loosening the PRD N2 budget. Proposed option: keep `STEPSCOPE_N2_SCALE=2` in the gate shell (approved for step 5 at line 658 and in `docs/workflows/step5.js` line 16). With it the full gate passes (35 files, 907 tests, e2e 4 of 4). The default 16 ms check still needs one run at scale 1 on an idle server at the end of step 5.

Minor findings:
- X1: `e2e/numpy-venv.spec.mjs:97` picks the Stepscope entry by its visible text `selectByVisibleText("Stepscope (Python 3.13)")`. U3 makes that label take its version from `list_interpreters`, so the spec would break when U3 lands. Select by the empty value (`selectByAttribute("value", "")`) instead; line 98 already asserts it.
- X1: `sh()` (`e2e/numpy-venv.spec.mjs:37-41`) gives each `uv` command its own 240 s timeout. `spawnSync` blocks the event loop, so mocha's 300 s budget for `before` cannot fire, and the two commands together can take up to 480 s. A command killed by a signal is reported as `status null`. The TDD sentence does not say that `uv pip install numpy pandas` needs network access or a warm uv cache. This matters only on a slow or offline machine.

Candidates:
- None.

## Step 5 N2 fix lane: status and candidates

These points were parked in the step 5 run only on the N2 timing checks of `browser-check` and were re-gated here with `STEPSCOPE_N2_SCALE=3`.

Closed: S2, S13, U3, S14. All points closed.

Minor findings:
- S2: the Undo acceptance test (`src/editor/Editor.monaco.test.tsx`, first new test) makes the tab read-only by putting a `RunInfo` into the store, not by calling `run()`, so it skips the save-then-launch path (the CRLF test does call `run()`). A local `const run` there also shadows the imported `run`.
- S2: the effect at `Editor.tsx:136-148` depends on `tabText`, so every keystroke does `model.getValue()` and a full-text regex replace (`tabText.replace(/\r\n|\r|\n/g, model.getEOL())`). A cheap early check (compare lengths first, or skip when the text equals the last value `onChange` emitted) would avoid two file-sized allocations per edit on very large files. Stepping is not affected.
- S13: `src/timeline/draw.test.ts` test 1 passes with a clamp-only `draw.ts` (no widening): the clamped bar leaves a 0.5 px sliver outside the cursor rectangle that counts as visible. Assert that the visible part left of the cursor is at least 2 px wide (`cursor[0] - red.x >= 2`; `CURSOR_CLEAR` is 4).
- U3: `src/interpreters.ts:49-51`: after a failed call `loaded` stays false, so every later focus calls `list_interpreters` again and puts the error back in the banner. The point asks for a call only on the first focus and on Refresh. Harmless today: the command rejects only a relative root, which the frontend never sends.
- U3: the e2e change in `e2e/numpy-venv.spec.mjs:97` (`selectByAttribute("value", "")`, the X1 note) was not run with `npm run e2e`.
- S14: the mock and the real backend disagree on `uncaught`. `FixtureTrace.getTimeline` (`src/trace/mock.ts:64-71`) still reports uncaught buckets as soon as the last readable step is event 4, and `src/trace/tables.contract.test.ts:138-148` asserts that rule for the mock, while `docs/ipc.md` now says only after `done(exception)`. The new Timeline test relies on the mock behavior to exercise the frontend flag. Users see no difference (the frontend gates on `run.done?.status`).
- Gate: one `browser-check` run at scale 3 ended with "4 check(s) failed" (the checks were not captured, the N2 line was "ok"); three reruns passed. Probably load noise, not proven.

Candidates (outside the list):
- `draw.ts` (first bucket loop, `ctx.fillRect(x, 0, Math.max(2, w), 3)`): the caught tick of the last bucket still spills past the canvas when `bw < 2` (x 99 to 101 on 100 px) and the cursor covers it on the last step. The canvas clips it. Same pattern S13 fixed for the uncaught bar.
- `src/interpreters.ts:36-37` and `InterpreterSelect.tsx`: while detection runs (up to 5 s per probe, plus conda) the selector shows nothing, and a Refresh picked during a call in flight is dropped without a sign. Q3 does not decide a pending state.

## Steps 6-7 lane 1 viz cards and small UI fixes: status and candidates

Closed: W3, T1, LG3, H17, RN1. All points closed.

Minor findings:
- W3: acceptance test 2 (section 17 p95 under 16 ms at `STEPSCOPE_N2_SCALE=1`, idle server, 5 runs) was not run in the lane; at scale 6 on the loaded host the lane measured p50 9.0 ms and p95 14.2 ms with W3 against p50 14.5 ms and p95 23.8 ms on the baseline. Section 17 "Next moves no card and changes no card size" is ok.
- W3: `rowText` (`src/viz/objects.tsx`) uses `padEnd` for every cell that is not a `number`, so `nan`, `inf` and integers beyond 2^53 (they arrive as strings) stick to the left in a numeric column, where they used to be right-aligned. Choose `padStart` from the dtype (int, uint, float, complex) as well as from `typeof c === "number"`.
- W3: `None` in an ndarray cell lost its muted italic style (`viz-none`), because a row is one text node. A small look change the point does not cover; accept it or decide.
- W3: the size test "one more character in each of 4 columns adds 4 monospace characters" (`src/viz/size.test.ts`) also passes on the old formula, so it is only a regression guard. A test of the width of a 20-column row would pin the recalibration. The two `Viz.test.tsx` W3 tests do fail before the fix.
- T1: the text of a list cell is `JSON.stringify` (`[10,20]`, no space), as `cellText` already did for 2-d object cells; the point text writes `[10, 20]`. A Python-style text is a one-line change in `cellText` (`src/viz/size.ts`) and in the two T1 expectations.
- T1: `ndarrayRows` (`src/viz/size.ts`) casts without checking the value. The tracer always sends nested lists for ndim >= 2 (checked with numpy for shapes [2] object, [3] structured, [0,3,4], [2,0], [2,2] object), but a malformed preview would throw in `table.map` or `rowText` and blank the UI again. An `Array.isArray` guard would close it.
- T1: the "siblings stay mounted" check renders plain divs next to `<Viz/>`, not a real error boundary. It still fails without the fix, because the error escapes the render.
- LG3: the `base()` normalisation in `src/i18n/i18n.test.ts` accepts a plural key that has only one form (`badge_other` without `badge_one`), and the placeholder test looks up each English key under the same name in Italian, which holds only while both languages use the same plural suffixes.
- H17: the point asked for `added > 0`; that still passes the mutant, because `visited`, `roots` and `new Set([0, ...])` keep the `Set.add` count above 0. The tests assert `added >= cellsOf(...)` instead (`src/viz/layout.test.ts`). Mutant for the commit message: `const used: number[] = []` in `layout()` (`src/viz/layout.ts:115-124`) with `includes`, `push` and `indexOf`+`splice`; both D3.2 tests go red (`expected 6 to be greater than or equal to 204`, `expected 124 to be greater than or equal to 1230`), unmutated 52/52 pass.
- H17: `cellsOf` takes `slots[0]` as the area of a card, correct only while each object keeps one slot, as in both tests.

Candidates (outside the list):
- Wide characters break column alignment in a `<U` array: padding counts UTF-16 code units, but CJK takes about 2 monospace cells and an emoji counts as 2 units. Rare in student code; the size estimate already counted `length`.
- There is no React error boundary in `src/`: one render error in a visualizer card unmounted the editor and the timeline (the T1 symptom). A boundary around the visualizer panel would keep them alive for any future render bug.
- DOC2 asks for a changelog "in Keep a Changelog style", whose usual heading is `## [1.0.0] - YYYY-MM-DD`. `scripts/release-notes.mjs` matches only when the first word of the heading equals the version, so a bracketed heading would make RL1 exit 1 (loudly). Write the heading without brackets, or let the script also accept `[x.y.z]`.

## Steps 6-7 lane 2 export and view checks: status and candidates

Closed points: EX1, EX2, EX3, EX4, H15. All points closed.

Minor findings:
- `src/viz/export.ts` (`renderSvg`, html-to-image): the exported image does not match the page for text that is slightly wider in the SVG renderer. On the live page JetBrains Mono advances 7.0 px per character at 12 px and 11.9 px; inside the SVG it advances 7.13 to 7.2 px. html-to-image fixes every element's width and height to the live values, so `kind "point"` shows as `"poin` and `moved(self, dx)` wraps out of its 28 px `function` card. Not a missing property (restoring `font-size` to 12px does not help). Look at the exported image, not only at counts, in a later point.
- `src/viz/export.ts:63` (`dataUrl`): it never checks `response.ok`, so a failed font fetch embeds the error body as `font/woff2` and the text silently falls back to another font. It should reject or skip that font. The local `const dataUrl` in `renderSvg` (line 108) shadows the helper.
- `src/viz/export.ts` (`usedFontCss`): `sheet.cssRules` is read without a guard; a cross-origin stylesheet would throw `SecurityError` and reject the whole export. None exists today (hardening).
- `src/viz/export.ts:50` (`FACE_URL`): it matches only a `url(...)` ending in `.woff2`. Vite inlines font files under 4 KB as `data:font/woff2;base64,...`; the JetBrains Mono 400 cyrillic-ext and vietnamese faces are such, so they are skipped and those characters use a fallback font in the export. Accept a `data:font/woff2` source (no fetch needed).
- `src/viz/export.ts` (`renderPng`): `await renderSvg(world)` runs before the `try`, so a failure of the SVG step (font fetch, html-to-image) rejects with the raw error, not `errors.exportFailed` (checked with `window.fetch` stubbed to reject: "net down"). EX4 sends failures to the banner, so an untranslated message can reach it. Move the call inside the `try`; browser-check only covers the null-blob case.
- `scripts/browser-check.mjs` 19b/19c: they check only MIME type, size and proportions, so a blank canvas of the right size would pass. Checked by hand with a real deviceScaleFactor of 2: 1728 x 1472, 1834 distinct colors, 25.6% of pixels differ from the background. Add a check that pixels were drawn.
- `scripts/browser-check.mjs` 19d: the export runs at 92% zoom (accepts 90% or more), not the 100% of the point; wheel steps from the 8% fit cannot land on 100%. Culling is still active (14 of 621 cards in the DOM), so the check is valid.
- `src/viz/export.ts`: `registerWorldExport`/`exportWorld` (one global `mounted` slot) and the dev-only `window.__exportWorld` bridge (`import.meta.env.DEV`, absent from a release build) stay: `save.ts` uses the registry and browser-check 19d the bridge. Not in the point's file list.
- `src/viz/Viz.tsx` (`saveAs`): the default file name takes the step at click time, but the capture runs after the save dialog returns; during Play the file can be named `prog.py-step-3.png` and show step 40. Stop playback when an export starts, or take the step when the capture runs.
- `e2e/export.spec.mjs`: it wraps `window.fetch`, not `__TAURI_INTERNALS__.invoke` (both are non-writable), and answers with a path in the scratch `XDG_DATA_HOME`, not `$HOME`: a faked dialog never adds the path to the fs scope, so the point as written would need a `$HOME` write scope. "The picked path is in the fs scope" is verified in the plugin source (tauri-plugin-dialog 2.9.0 `commands.rs`), not at runtime. Read the plan text of EX4 with this when the full gate runs it. `e2e/run.mjs` now forwards `--spec`; `src/viz/save.ts` is a new file (browser-check bundles `export.ts` alone).
- `docs/TDD.md:332` (H15): the edit goes beyond numbers: it drops "tranne la variabile `cur` dentro la catena" and adds the 30% and 55% minimums (they describe what browser-check checks, not a requirement). The commit message should say so. The depth-4 minimum reads better in the "alberi di profondita' da 2 a 4" clause than in the linked-list one.

Candidates (outside the list):
- `src/viz/Viz.tsx` (`exportWorld`): the two `requestAnimationFrame` waits have no time limit. If the webview stops delivering frames (window minimized or hidden during an export), the promise never settles, `exporting` stays true, and the view stays at scale 1 with every card mounted and the buttons busy. Unlikely (the export starts from a visible window). A timeout, or restoring the view when the page becomes visible, would remove it.

## Steps 6-7 lane 3 run and tabs in the controller: status and candidates

Closed: H13 (tab of a file listed after its step), H12 (real file closes its trace tab), CA2 (Clear entry), CA4b (folder closes the untouched sample). All points closed.

Minor findings:
- H13 test setup: the test cuts `run.files` to file 0 with `useApp.setState` (`src/controller.test.tsx:1421`) instead of making the mock answer `get_files` with file 0 first. Same end state, and it fails without the fix.
- H13 guard has no test: `refreshMeta` (`src/controller.ts:426`) activates the tab only when the shown step's file was missing from `run.files` before the patch, so a refresh never pulls the user back from a tab they chose. With the guard removed all 176 controller tests still pass. A test is missing: at a step in a listed file, pick another tab, a progress refresh keeps it.
- H12 `reloadTab` has no test: `closeTraceTwin` runs after a reload from disk, but the tests cover only `load` (`openPath`) and `editTab`. A test is missing: a tab of util.py with another text gets the traced text from disk, the trace tab closes, its breakpoints move.

Candidates (outside the list):
- Save As does not trigger the twin check: `saveTab` (`src/controller.ts`, about line 310, `{ ...t, path, name: baseName(path), ... }`) never calls `closeTraceTwin`. An untitled tab with the traced text of util.py saved as `/project/util.py` during the trace keeps its trace tab, and `breakpointLines()` counts the breakpoints of that file for both. Rare; H12 names only "opened or its text changes".

## Steps 6-7 lane 4 settings core: status and candidates

Closed points: ST1 (settings module), ST2 (settings dialog), ST3 (limit, items, simple values, imports), ST4 (arguments per file), SR1 (session record). All points closed.

Minor findings:
- `src/settings/settings.ts` `loadSettings`: reads the 10 keys one after another (10 IPC round trips before the first render); one `entries()` call or a `Promise.all` would cut it (`allow-entries` is in `store:default`).
- `sanitize`: `interpreter` and `customInterpreter` accept `""`; a hand-edited file would skip the `get_app_interpreter` fallback in `controller.ts`. Treat `""` as null (Q2 does not bound it).
- `src/test-setup.ts`: the plugin-store spies are never cleared between tests; `expect(store.save).toHaveBeenCalledTimes(1)` passes only because no earlier test saves. Clear them in `beforeEach`.
- `saveSettings` on a failed `save()`: `set` has already changed the plugin's in-memory store (and localStorage writes at once), so the next successful save writes the values the dialog reported as failed. The failed-write test checks only `useApp`.
- `SettingsDialog.tsx` submit: no guard while the save is in flight. Esc or Cancel after Save still lets `useApp.setState({...patch})` apply; a double click starts two saves. Keep Save disabled while pending.
- `SettingsDialog.tsx`: no element has initial focus (the other modals use `autoFocus`); focus falls to the body, Enter and Space do nothing until Tab. Add `autoFocus` (Cancel, or the first control).
- `SettingsDialog.tsx`: the inline error messages are `role=alert`, but the inputs have no `aria-invalid` or `aria-describedby`. The dialog validates with `isInt` and the shared bounds, not by calling `sanitize` (same behavior).
- `SettingsDialog.tsx` `entryPath()` duplicates the `entryTab()` closure in `run()` (`src/controller.ts`); they can drift once ST6 reads `args[entry]`. Use one shared helper. The trace-tab branch of `entryPath` has no test.
- `SettingsDialog.test.tsx`: "No limit saves 0, and unticking it brings the number back" never unticks it, so the second half is untested.
- `src/session.test.ts`: "open two saved files, pin one" is faked with `useApp.setState`; no test drives the real open, pin and Save As actions. The "(next test)" isolation case depends on file order.
- `src/test-support.ts` is unchanged although the point lists it (`resetApp` clears the record): the global `beforeEach(() => stored.clear())` in `src/test-setup.ts` gives the isolation. Not a defect. `Storage.remove` (`settings.ts`) and the `delete` mock (`test-setup.ts`) are outside the point's file list but needed to remove the record.

Candidates (outside the list):
- `startSession` (`src/session.ts`, timer in the subscribe callback) loses a change made in the last 300 ms before the window closes (the code has a NOTE). Opening a file and quitting at once reopens the old set of tabs. A flush on close-request could come with SR2 or the close handler.

## Steps 6-7 lane 5 theme, language and editor font: status and candidates

Closed: TH2, TH3, LG1, LG2. All points closed.

Minor findings:
- TH2: `src/timeline/Timeline.test.tsx`, test "applyTheme triggers one redraw" (around line 392): the cleanup of `data-theme` and `color-scheme` runs at the end of the test body. If an assertion fails first, the dark theme stays on `document.documentElement` for the later tests of the file and one failure looks like several. Move it to `afterEach`, as `src/editor/theme.test.ts` does.
- TH3: `src/editor/Editor.tsx:93-96`: `@monaco-editor/react` already calls `editor.updateOptions(options)` when the `options` prop object changes, so in real Monaco a size change is applied twice (library and effect), and once more at mount. Harmless; the point asks for `updateOptions`, and the fake editor in the test does not copy the library behavior.
- TH3: `setEditorFontSize(n)` (`src/editor/font.ts`) accepts 0, negative, NaN and fractions, and passes them to Monaco and to `--editor-line-height`. Nothing calls it yet (AP2 adds the control). A finite positive integer check would stop a bad value from a settings file; the PRD/TDD set no bounds.
- TH3: in `Editor.test.tsx` the last assertion (`fake.options` has `fontSize: 18`) passes through the React options re-render, not through `updateOptions`; the `fake.updates.at(-1)` assertion before it is the one that covers the spec.
- LG1: `src/i18n/index.ts` `resolve()`: only the type guards the value. A corrupted or old stored value (for example "fr") reaches `setLanguage`: i18next falls back to English but `<html lang>` becomes "fr". Turn unknown values into "system" in `resolve` or in the settings loader (lane 14).
- LG1: the test is `src/i18n/language.test.tsx`, not `.ts` as the point names, because it renders `TopBar`. Accepted. Checked in jsdom only; nothing in the app calls `setLanguage` yet.
- LG2: the Timeline counter (`src/timeline/Timeline.tsx`, current step and `reserved` width) now shows "1.000" in Italian (before "1000") through `formatCount`, but only `LimitBanner` and the GoTo label have a test. An assertion on the counter in `Timeline.test.tsx` would cover the third place. `useGrouping: "always"` is needed (Node ICU leaves Italian 1000 bare); an engine that coerces the string to `true` would show "1000" in Italian, without a crash. WebKitGTK 2.52.6 handles it.

Candidates (outside the list):
- TH3: the glyph rendering in real Monaco at a size other than 13 was not checked (jsdom and `browser-check` do not show it). Check the arrow and breakpoint glyphs at a larger size when AP2 lands. The breakpoint dot ring (`box-shadow: 0 0 0 2px`) stays at a fixed 2 px; cosmetic.
- LG1: strings translated once and stored keep the old language after a run-time switch, for example `src/controller.ts:698` (`i18n.t("top.traceTab", ...)` when the trace tab is created). Q6 says the language "applies at once", so this may matter when the selector arrives (lane 14); compute such labels at render time.

## Steps 6-7 lane 6 tracer storage: status and candidates

Closed: H1, H2, H3, H4, LT1. All points closed.

Minor findings:
- H1: `test_a_long_write_is_split_into_rows_of_at_most_row_chars` (`tracer/tests/test_stdio.py`, end of file) compares the concatenation of all rows with the whole output, not the text of each step alone: the two prints are in different steps, so a row stored under the wrong step would pass. It also copies `ROW_CHARS = 16384` instead of importing it from `stepscope_tracer.store`.
- H2: `get_exceptions` (`src-tauri/src/trace.rs`) is quadratic in the depth of a group stored as segments: each segment row rebuilds the refs of all earlier segments and calls `join_segments`. Measured on a hand-built 10,000-deep group (debug build): `get_traceback` 4 ms, `get_exceptions` 4.5 s. Not user-visible (the frontend calls only `get_traceback` and `get_exceptions_at`; at the default recursion limit it is tens of ms). One running frame vector per group would make it linear.
- H2: TDD 4.7 does not say what is read when the first row of a group is a segment (the code returns frames with no header and no exception line). The tracer never writes that. One sentence would close it: the first row of a group is always stored whole.
- H2/H3: in `src-tauri/tests/trace.rs` the golden test `golden_tracebacks_of_the_tracer_are_read_unchanged` now reads segments that the tracer wrote itself, and in `golden_tracebacks_stored_as_segments_read_back_the_same` `rewrite_as_segments` changes no row. No real-trace test is left with a multi-row group stored entirely whole (old traces); only the hand-built `segment_db` tests cover whole rows. The first test's name and doc comment ("read unchanged", "made by the tracer before segments existed") no longer describe it. Keep one golden run with whole rows (turn segments back into whole text) or rename.
- H3: `test_a_deep_unwind_stores_each_traceback_segment_once` (`tracer/tests/test_exceptions.py`, end of file) builds the expected full text by hand, not from the old tracer. It was checked to match the old tracer's text, but a change of the text format needs a hand edit of the expected string.
- H4: `test_an_object_hidden_past_the_preview_dies_with_the_clear_of_its_list` (`tracer/tests/test_encoder.py`) asserts `Gone.freed_at <= after + 1`, where `after` is the last step, so it only proves "freed before the end". Record the step of `big.clear()` and assert `freed_at <= clear_step + 2`. `test_growing_a_long_container_never_looks_at_the_retained_entries` passes with and without the fix (regression guard only).
- H4: `_free_after_shrink` (`tracer/stepscope_tracer/encoder.py`) resets `self.shrunk` even while `shrink_wait > 0`, so a shrink inside the wait is dropped, not delayed (two `big.pop()` in a row with a hidden `TemporaryDirectory` at each end: native `False | False`, traced `False | True`; a pop loop over 5 hidden items prints `4 4 2 2 0` against native `4 3 2 1 0`). Keeping `self.shrunk` set until the wait ends costs the same per step. Documented in known-issues and TDD 4.5.
- H4: with more than 5,000 retained entries the check never reaches the newest ones: `islice(self.retained.values(), SHRINK_ENTRIES)` takes the oldest, and the entry just hidden is among the newest (6,000 lists shown once, then the evidence program: native `exists: False`, traced `True`). `islice(reversed(self.retained.values()), SHRINK_ENTRIES)` (Python 3.8 and later) covers the usual case at the same bound. Documented.
- H4: `docs/known-issues.md:7`: the new sentences sit between the sweep-delay sentence and "During that window `weakref.ref(obj)()` still returns the object", so "that window" no longer clearly means the sweep delay. Move the new text after the window sentence. It also says "a displayed list or dict", but sets and deques are covered too.

Candidates:
- None.

## Steps 6-7 lane 7 Rust pip and run end: status and candidates

Closed: T8 (pip, venv and ensurepip run isolated in the app data folder), T9 (pip cannot be redirected outside the venv), T18 (per-install temp folder, removed after Cancel and on close), H5 (`Run::end` takes the read guard). All points closed.

Minor findings:
- T8: `repairing_an_environment_without_pip_ignores_the_launch_folder` (`src-tauri/tests/pyenv.rs`) builds the venv with the bundled Python, not the stable copy, so `ensure` runs `-m venv --upgrade`, which installs pip by itself; the `ensurepip` path is never reached and the `-m pip --version` assertion passes without the fix (only the marker assertion at `:180` fails on the old code). Use this setup instead: run `ensure` once, delete the `pip*` folders from purelib and `env/.stepscope-ready`, then run `ensure` again inside `LaunchFolder` (on the old code it fails with `No module named pip`).
- T8, T9: tests change process-global state while the other tests of the same binary run in parallel. `LaunchFolder` (`tests/common/mod.rs`) changes the working directory (its TempDir is deleted on drop, so concurrent children can keep a deleted cwd, and a concurrent pip call can write the marker). `an_install_cannot_be_redirected_outside_the_environment` (`tests/packages.rs`, `EnvVar` and `cases`) sets PIP_TARGET, PIP_PREFIX, PIP_ROOT, PIP_USER and PIP_CONFIG_FILE for the whole process; `pip_list` and the test's own `pip uninstall` inherit them (`PIP_USER=1` makes `pip list` print `[]`). A concurrent test can fail by mistake, never pass by mistake. Stable in repeated runs. Fix: a shared mutex, `--test-threads=1`, a test binary of its own, or set the variables only on a child process.
- T9: `PIP_CONFIG_FILE` is the null device (`/dev/null`, `nul`), not "an empty file of the app" as the point says. It is stricter: with an empty real file pip still reads the global and site config (checked with `XDG_CONFIG_DIRS`). The variable is set before `extra_env`, so an `extra_env` entry could override it; no caller passes one.
- T9: `docs/ipc.md:59` shows the exact `pip install` command line; it lacks `--no-user` and does not say that destination variables and `pip.conf` are ignored.
- T9: of the five cases of the redirect test, only `PIP_TARGET` and `PIP_CONFIG_FILE` were run against the old code; `PIP_PREFIX`, `PIP_ROOT` and `PIP_USER` were not.
- T18: `<data>/pip-tmp/<pid>` is never swept at startup (`cleanup_stale`, `lib.rs:251`, scans only `runs_dir`). A folder that `shutdown` cannot delete within `CLEANUP_WAIT` (Windows, files locked) or that a crash leaves stays forever, and the "left for the next start" warning of `delete_with_retry` is wrong for it. Calling `cleanup_stale(&data_dir.join("pip-tmp"))` at startup would fix both.

Candidates (outside the list):
- `interpreters::probe` and `command_output` (`src-tauri/src/interpreters.rs`) still run user interpreters in the app's working directory and without `-I`: a `sqlite3.py` in the launch folder shadows the stdlib module during detection, so a valid interpreter can be rejected or misreported. Use a neutral cwd, or `-I` where the probe allows it.
- An inherited `PIP_PYTHON` (pip >= 22.3, `--python`) still sends an install to another interpreter while pip reports success (checked with pip 26.3). Add it to `DESTINATION_VARS` in `packages.rs`. Related: `pip_list` still inherits `PIP_USER`, `PIP_PATH` and `pip.conf`, so the list can be empty or wrong.
- `Runner::shutdown` deletes `pip-tmp` right after `install.kill()` without waiting for the tree to exit. On Linux and macOS SIGKILL makes that safe; on Windows `TerminateJobObject` is asynchronous and the deletion relies on `delete_with_retry` (5 s). Not run on Windows.

## Steps 6-7 lane 9 frontend memory and panels: status and candidates

Closed: H9, T13, T17, H14. All points closed.

Minor findings:
- H9: `scripts/heap-memory.test.ts` passes with a thin margin: 11,635,648 bytes kept against the 12,582,912 limit. About 10.3 MB of it is the input batch built inside the measured window; the snapshots add about 1.3 MB. A Node/V8 or jsdom change could push it over 12 MB. Building the batch before the first `collect()` would measure only what `reconstruct` keeps, but it changes how the point measures.
- T13: the reset is in `Field.send` (`InputField.tsx:41-45`), after a reply Rust accepted, not on a change of request identity as the point words it. Today every other change of the queue unmounts `Field`, so the two are the same. If the queue can move without `Field.send`, the reset will not follow.
- T13: the test runs in jsdom with a simulated `scrollTop`; the bug was seen in Chromium and WebKit and the fix was not checked in either, and `browser-check` has no case for a queued menu.
- T17: nothing tests that a row key (parent, position) stays the same when its page loads; the test only checks `aria-activedescendant` after End.
- T17: `flatten` is exported from `CallTree.tsx` only for the test (eslint-disable and a NOTE), so the test reaches into internals.
- T17: `@tanstack/virtual` still builds one measurement object per row whenever `count` changes (a parent opens, closes or changes its total). A page load does not change `count`.
- H14: above 10,000 loaded rows a refresh sends `ceil(wanted / MAX_LIMIT)` requests (`Problems.tsx:51-54`), not one `{offset: 0, limit: min(pages * PAGE, 10000)}` as the point words it; with a hard `min` the list could never pass 10,000 problems (the `onScroll` guard `loaded < pages.current.n * PAGE` would always return). Up to 10,000 rows it is exactly one request. `total` and `uncaught` still come only from the first reply (`r[0]`), as before.
- H14: in the S20 test "5,001 groups: the last one is reached…" the per-scroll wait went from `setTimeout(r, 0)` to `setTimeout(r, 20)`. It is not needed (the test passes with 0 on the fixed code) and the report did not mention it; revert it or leave it.

Candidates (outside the list):
- H8 weight in `states.ts` `store` (`snap.heapSize * HEAP_KEY_BYTES + brought`): it still charges each snapshot for a full heap index. After H9 a delta snapshot holds only its patch plus a shared keyframe index, so the 64 MB estimate counts far more than the cache holds and steps outside the `PREFETCH` window are evicted earlier than memory requires. Not a regression (the same eviction as before H9; steps near the cursor are protected by `keep`). A follow-up could charge the heap-index bytes only at keyframe nodes and the patch size per delta.

## Steps 6-7 lane 10 bundle checks: status and candidates

Closed: BS3 (`--expect` kinds in `check-bundle`), BS4 (`scripts/check-glibc.mjs`), BS5 (AppImage glibc check, `--glibc-max`). All points closed.

Minor findings:
- BS3: the `--expect` parsing at the bottom of `scripts/check-bundle.mjs` ignores bad input. `--expect` without a value and `--expect=rpm` both run with `expect = []` and no error, so a typo in the release.yml call (RL1-RL3) turns the check off. Reject a missing or empty value and any `--` argument other than `--expect` and `--glibc-max`.
- BS5: `--glibc-max` in `scripts/check-bundle.mjs` is not validated, and `checkGlibc` (`scripts/check-glibc.mjs`) does not validate `max` (only its CLI does). A malformed limit such as `2,35`, `2.x` or `3` makes `compare` return NaN or a wrong order and the check passes (checked on a copy of `/bin/sh`, which needs GLIBC_2.38). Assert `/^\d+\.\d+$/` inside `checkGlibc` and throw, so RL2's call fails closed.
- BS3: a kind counts as present from the folder name only (`basename(dirname(f))` in `main`). A `deb/` folder holding a `.tar.gz` or `.rpm` satisfies `--expect deb`, and an installer nested deeper (`<kind>/sub/file`) does not count. Enough for Tauri's flat `bundle/<kind>/` layout; match the extension to the kind (deb, rpm, AppImage, exe, dmg) if the layout changes.
- BS4: `glibcVersions` (`scripts/check-glibc.mjs`) runs its regex over the whole objdump output, including the header line with the file path. A path containing `GLIBC_x.y` gives a false version (`/bin/true` copied into a folder `GLIBC_9.99` reported `GLIBC_9.99`). Unlikely in a real bundle; match only the version column, e.g. `/\(GLIBC_(\d+)\.(\d+)[.\d]*\)/`.
- BS4: in `scripts/check-glibc.test.ts` the `shNeeds` doc comment mentions `sort -V`, which the code does not use, and `minor - 1` gives `x.-1` if a host's highest version ends in `.0`.
- BS5: the test "passes the glibc check when glibcMax is its need" only asserts that no glibc FAIL line appears, because the fake mount times out and `main` still fails. It also passes before the fix. The failing-case test is what discriminates (its glibc-line assertion; `main` returns true before the fix too).

Candidates:
- None.

## Steps 6-7 lane 11 E2E harness and release scripts: status and candidates

Closed: EH1 (E2E reset of app data per spec), EH2 (English locale for tauri-driver), EH3 (SIGINT/SIGTERM cleanup of `e2e/run.mjs`), RS1 (`scripts/check-version.mjs`), RS2 (pinned `PBS_RELEASE`). All points closed.

Minor findings and candidates:
- `e2e/isolation-b.spec.mjs` needs `isolation-a` first (it checks the `env/probe-kept` marker that a writes), so it fails if run alone. `npm run e2e` always runs a before b (sorted glob, `maxInstances: 1`). A one-line comment in b would help.
- `e2e/run.mjs` (`run()`): Ctrl+C during a `spawnSync` step (build or wdio) exits with 1, not 130, because the child dies from the signal and `r.status` is null. Cleanup runs either way. A signal sent to the node pid alone (not the group) is handled only after the child ends.
- `scripts/e2e-run.test.ts` signals the process group, as a terminal does; the point's wording said the node process.
- `scripts/*.test.ts` and `scripts/*.mjs` are outside the tsconfig `include` and eslint, so `typecheck` and `lint` do not check them (as for the existing script tests).
- `scripts/check-version.mjs` (`cargoLockVersion`): the regex matches LF only; a CRLF `Cargo.lock` (Windows checkout with `core.autocrlf=true`) gives "version not found". Use `\r?\n` if the check ever runs on Windows.
- `scripts/check-version.test.ts`: the "tag without v" test also passes without the script (node exits 1 on a missing module); it could check the output ("does not start with"). The "file at 0.1.0" tests do not check that the other four files are not named.
- `scripts/fetch-python.test.ts`: the "never contains latest-release" test reads the source text, not behavior; `main()` is not exercised (it needs the network).
- `docs/known-issues.md` (`fetch-python.mjs` list, about lines 78-79): the new `PBS_RELEASE` item follows the item that ends the list and starts with "bundles" instead of "its ...". Cosmetic.
- Not wired: `check-version.mjs` is not called from `release.yml` or `package.json` yet (the RL point).

## Steps 6-7 lane 12 error codes and discovery: status and candidates

Closed: EC1 (coded interpreter errors), T16 (relative PATH entries), EC3 (`save_failed`, `project_unreadable`), T5 (probes from the project root with `-I`), EC5 (`src/errors.ts`, `codes.*`). All points closed.

Minor findings:
- `src-tauri/src/interpreters.rs` `require`: a timeout is told from other probe failures by comparing the error string with `TIMED_OUT`. A broken interpreter whose last stderr line is exactly `timed out` is coded `interpreter_timeout` instead of `interpreter_unusable`. Very unlikely, and the `message` is the same. A typed probe error (enum or flag) would remove the sentinel.
- `docs/ipc.md` (`start_run`, `write_text_file_atomic`, `list_project_files`) says "the UI translates by `code` and `params`", but until LG4 wires `translateError` the student sees the raw JSON text.
- Timeout coverage: `interpreter_timeout` is asserted only in the 5 s hang test of `src-tauri/tests/runner.rs` (substring of the JSON text); `src-tauri/tests/interpreters.rs` has no timeout test.
- T16: an empty `PATH` entry (leading or trailing `:`) now also searches the launch folder (POSIX meaning, not asked by the point). A `python3` in that folder can be listed; it is probed and deduplicated like any other.
- EC3: the acceptance test `a_failed_save_is_coded_with_the_path_and_the_os_reason` (`src-tauri/tests/atomic_write.rs`) builds the error itself with `save_failed`: it tests the formatter, not the command. Only the lib test `write_text_file_atomic_replaces_the_file_and_reports_a_failure_as_a_string` (`src-tauri/src/lib.rs`) would catch a revert of the one-line `map_err`. A relative `root` of `list_project_files` still rejects with the plain `the path is not absolute` string (a malformed call, not a student case).
- EC3 and T5 touch files outside the point's list for a reason: `src-tauri/src/lib.rs` (one line, may conflict with the lane that owns it) and `docs/ipc.md`.
- T5 test `probes_run_from_the_project_root_without_importing_its_modules`: the `sitecustomize.py` trap and its marker assertion can never fire (`site` imports sitecustomize before the working directory enters `sys.path`, with or without `-I`); only the `sqlite3.py` trap and the shim's dependence on the working directory prove the fix. The dead trap could be dropped or commented.
- T5 test uses the bundled Python behind the shim (3.13 here), not a 3.12 as the point says. It proves the shim is probed from the root, but it cannot catch a probe that reaches some other default Python and reports a wrong version.
- `docs/TDD.md:258` still quotes the probe as `-c "import sys, sqlite3; ..."` without `-I` and without the working directory (an implementation detail the TDD may change; `docs/ipc.md` is already updated).
- EC5 `src/errors.ts` `translateError`: a coded error whose key is a group (`codes.package_spec_invalid`) with a missing or non-string `reason` returns the raw key `codes.package_spec_invalid`, not the `message`, because `i18n.exists` is true for an object. Reproduced; EC2 is planned to always send `reason`. Resolving the value and calling `t` only when it is a string would fall back to `message`.
- EC5: a code with a string `reason` param is looked up only as `codes.<code>.<reason>`, never as `codes.<code>`; a future flat code with a `reason` param falls back to the English message. The one-element `keys` array with `.find` could be a single `key`.

Candidates (outside the list):
- Windows: a drive-relative `PATH` entry such as `C:foo` counts as relative and `launch.join("C:foo")` replaces the launch folder, so the result is not the absolute path the point guarantees. Very rare; the T16 test is in a `#![cfg(unix)]` file, so Windows is not tested.
- `-I` exists from Python 3.4: a 3.0-3.3 interpreter now exits with `Unknown option: -I` and is reported as `interpreter_unusable` with the usage text instead of `interpreter_too_old`. Practically extinct.

## Steps 6-7 lane 13 session restore, run options and notices: status and candidates

Closed: LG5 (timeline notices: `noBreakpoints`, `notYet`, typed `Notice`, status node always mounted). All points closed.

Minor findings:
- `src/controller.ts:912` (`jumpBreakpoint`): "is any breakpoint set" is read from `Object.values(get().breakpoints)`, which still holds the lines of a closed regular tab, because `removeTab` (`controller.ts:117-128`) does not drop its breakpoints. Set one in a.py, close a.py, run main.py: F8 shows "No later breakpoint hit" instead of "No breakpoints set", and in a live run "Not traced yet", although that breakpoint can never be hit. Counting only the tabs in `get().tabs` would fix it.
- `src/store.ts:44` (`Notice`): nothing ties the union to the `timeline.notice.*` keys of `en.json` and `it.json`. A key added to the union without a JSON entry passes `tsc` and shows the raw key. The point's rule (a mistyped key fails `tsc`) is met.

Candidates (outside the list):
- `src/controller.ts:920-923` (`jumpToLine`, `timeline.notice.nextLine`): an editor line click during a live run still shows "No later run of this line", which is false for the same reason as the two texts LG5 fixed (the next run may only be not traced yet). Fix: pass `ahead = direction === "next"` to `findAndGo`.

## Steps 6-7 lane 15 top bar and update dialog: status and candidates

Closed: none. All points closed.

Minor findings:
- None.

Candidates:
- None.

## Steps 6-7 lane 16 console, Problems, sidebar and banner layout: status and candidates

Closed points: T11 (the banner wraps a long path and scrolls past a few lines; `e2e/banner.spec.mjs` fails before, passes after). All points closed.

Minor findings:
- `docs/manual-checks.md` is not in the T11 diff: DOC3 (lane 20) creates it. When lane 16 merges after lane 20, a section for `e2e/banner.spec.mjs` must be added, or `scripts/manual-checks.test.ts` fails the full gate.
- `e2e/banner.spec.mjs` does not exercise the vertical scroll past a few lines (`max-h-20`, `overflow-y-auto` in `src/App.tsx`): a 200-character path wraps to 2-4 lines at 948 px, under the cap. Coverage gap, not a failure.

Candidates (outside the list):
- Accessibility: once a long error reaches the `max-h-20` cap, the banner text span in `src/App.tsx` is a scroll area without keyboard focus (no `tabIndex`; WebKitGTK does not focus scroll areas). Keyboard-only users cannot scroll it. `tabIndex={0}` on the span would fix it.
- One of three e2e runs of `banner.spec.mjs` exited 1 while its summary said 1 spec file passed (2 passing); the rerun exited 0. Cause unknown (the log was deleted); it looks like a flaky e2e teardown unrelated to T11.

## Steps 6-7 lane 17 editor clicks, first view, README and changelog: status and candidates

Closed: H10 (a press released outside the editor is cleared), H11 (right and middle clicks do not jump), H16 (first view at `max(fit, 30%)`), DOC1 (README install guide), DOC2 (`CHANGELOG.md` 1.0.0). All points closed.

Minor findings:
- H10: the order that the delayed `pointerup` clear relies on (pointerup, then mouseup, then the timeout) was checked only in Chromium; the fake-editor test only simulates it, and no e2e or browser-check covers a real line click that jumps. The Pointer Events spec requires the order, so the risk is low (a WebKitGTK difference would go unnoticed).
- H11 / H10 (`src/editor/Editor.tsx` `onMouseDown`): `pressed = null` runs before the button check, so pressing a right or middle button while the left is held cancels the left press, while releasing another button does not. Harmless chord edge case, not specified.
- H16 (`scripts/browser-check.mjs`, section 6 near line 908 and section 7 near line 998): the zoom checks of the 15-node list (30%), 30 and 60 small variables (20%, 10%) run right after `openState` without Fit. The first view is now never below 30%, so they no longer test the Fit zoom (TDD 336 describes the 30% check as Fit's). Same results as before today. Fix: call `fitToWindow(page)` before them, as 1b, 1c and 17 do.
- DOC1 (`README.md`, Download table and Linux section): the `.rpm` row names openSUSE, which has no `dnf`. Drop openSUSE or add `sudo zypper install ./Stepscope*.rpm`.
- DOC2 (`scripts/readme.test.ts:25`): the test accepts only the exact line `## 1.0.0`, while `scripts/release-notes.mjs` also accepts a dated heading (`## 1.0.0 - 2026-12-01`). Match it the same way (first word after `## ` equals the version) so adding a date does not fail the test.

Candidates (outside the list):
- A right or middle click on the glyph margin still toggles a breakpoint (`onMouseDown`, `GUTTER_GLYPH_MARGIN` branch has no button check). H11 covers jumping only. Consider a follow-up point.
- The 1.0.0 section is Markdown (`### Added`, inline code). `release-notes.mjs` passes it through unchanged, so the GitHub release body and the update dialog (UP7, lane 15) get raw Markdown; if UP7 shows it as plain text, students see `### Added` and backticks. For UP7 to handle.

## Steps 6-7 lane 18 Rust env, pip gating and env errors: status and candidates

Closed: CA8 (dead `python.tmp-<pid>` folders removed under `env.lock`), EC4 (`env_failed {step, detail}` for the venv, ensurepip, copy and lock failures). All points closed. The lane's end-of-lane gate failed after its points were merged into `step67` with the full gate, so the lane was parked as `wip/step67-lane18-end`; the run log (run 9c288295) does not record the failure's cause, and it was not investigated.

Minor findings:
- `src-tauri/src/pyenv.rs` `remove_dead_copies` (called at the top of `copy_runtime`) runs `read_dir` and `remove_dir_all` on the tokio worker thread; a leftover can be about 110 MB. It happens once after a crash, under `env.lock`. Moving it into a `spawn_blocking` closure would follow the pattern of `copy_bundle`.
- `remove_dead_copies`: pids above `i32::MAX` parse as negative pids and a reused pid makes a dead folder look live; both keep the folder, which is the safe side.
- The EC4 test covers only the `venv` step; the `copy`, `lock` and `ensurepip` mappings have no test (short `map_err` calls).

Candidates (outside the list):
- Two first-Run failures in `src-tauri/src/pyenv.rs` still reach `start_run` as plain English: the probe of the bundled Python in `runtime_dir` (`run_checked` with step `None`, and "the bundled Python printed no version"), and the `create_dir_all(data)` and marker-write errors in `ensure_until`. A later point could map the data-folder errors to `lock` or add a step for the probe.

## Steps 6-7 lane 19 Rust tests, package codes, strings and doc pass: status and candidates

Closed: H7 (Rust timing tests wait for the condition), EC2 (`package_spec_invalid` with reasons), T19 (`hang_pip` clears inherited `PIP_*`), LG6 (dynamic i18n keys and the rendered App), H18 (doc entries and command tables). All points closed.

Minor findings:
- H7, non-Linux coverage: `assert_nothing_spawned` (`src-tauri/tests/runner.rs`, near the top) does nothing off Linux, so `a_start_cancelled_during_the_environment_preparation_never_spawns` and `a_cancel_that_comes_right_before_the_spawn_still_refuses_the_start` no longer check that the program did not run on macOS and Windows (the old marker file did). On Windows `process_alive` is false as soon as the process exits, before tokio reaped it, so `wait_reaped` may let the `close_waits_*` tests miss m1-m3 there. `a_suspended_process_is_contained_and_resumed` was not compiled or run (no Windows host).
- H7, leak on failure: in `stop_spares_a_process_whose_environment_only_contains_the_marker` the siblings are Python loops that append every 10 ms and are killed only on the success path. After a failed assertion they run until the tempdir is removed, and a sibling can recreate its file during `remove_dir_all`, which leaves the loop running. A drop guard would fix it. `docs/known-issues.md:130` still describes `sleep 300` children that leak for 5 minutes.
- LG6: keys chosen by a ternary are in no test: `CallTree.tsx:311` (`callTree.collapse`/`expand`) and `:331` (`callTree.interrupted`/`running`). The literal scan (`\bt\(\s*"`) skips them and the App render shows them only briefly, so deleting them from both catalogs passes all tests. List them in a family test, or scan the literals inside `t(...)`.
- LG6: `looksLikeKey` in `src/i18n/i18n.test.ts` needs a dot, so a missing top-level key (`appName`, `TopBar.tsx:67`) is not caught by the App render (the parity and literal tests catch it). The notice test compares the catalog with a hard-coded list, not with `controller.ts`: a new `timeline.notice.*` string passed to `findAndGo` without a catalog entry passes it.
- H18, strictness: the TDD 5.1 check in `src/trace/tables.contract.test.ts` (regex `` `name[`(] `` on any table row) passes when a command is only mentioned in another row (`get_exceptions` in the `get_exceptions_at` row, `start_run` in the `cancel_start` row). Matching the first cell (`/^\| `name[`(]/`) would make it strict. The ipc.md Commands-table check passes without the fix (that table already had every command); the real gap there was the N = 0 sentence, which no table test sees.
- H18, stale docs: `docs/ipc.md` "Differences from the TDD" (lines 138 and 146) still says `get_files`, `get_problems`, `get_traceback` and `locate_call` are added, but TDD 5.1 now lists them. The "Command rules" N = 0 bullet there lacks `locate_call` and `get_traceback`, unlike the corrected convention sentence at line 15. `docs/plan-next-steps.md:2966` (Step 4 lane 5 section) still lists "No UI code reads `exceptions.traceback`" as open.
- H18: the TDD 5.1 table has rows for `get_update_status` and `install_update`, which are not in this branch's `invoke_handler` (UP3/UP4 elsewhere), so the test cannot check them yet.

Candidates (outside the list):
- With more inherited pip variables (for example `PIP_QUIET`, `PIP_FIND_LINKS`) three `tests/packages.rs` tests fail: `pip_list_names_pip_in_the_app_environment`, `pip_never_imports_modules_from_the_launch_folder`, `installs_a_package_and_a_run_imports_it_and_a_missing_one_fails`. They call `pip_list` or `pip_install` directly, not `hang_pip`. With only `PIP_NO_INDEX=1` (T19's case) all pass.

## Steps 6-7 lane 20 tracer viewers, iteration end, manual checks, update test: status and candidates

Closed: T15 (NumPy integers in object cells), CA5 (the end of a `for` or `async for` is not a problem), DOC3 (`docs/manual-checks.md` and its test), UT1 (`scripts/prepare-update-test.mjs`). All points closed.

Minor findings:
- `tracer/stepscope_tracer/viewers.py:153` (`scalar`): `issubclass(t, numbers.Integral)` goes through `ABCMeta.__subclasscheck__`, which walks `Integral.__subclasses__()` and can run a program's `__subclasscheck__` (an ABC subclass with a custom metaclass) for np.float64, np.str_, np.datetime64 or np.bool_ cells; if it raises, the whole ndarray becomes an opaque. Reproduced; a student program will not hit it. Fix: look for numpy's `integer` in `MRO_OF` (`viewers.py:31`) with no ABC dispatch.
- T15 test `test_numpy_ints_inside_object_cells_keep_all_their_digits`: at baseline it stops at the first assert, so the DataFrame, Series and index asserts were not seen failing on their own (same `scalar()` path).
- `tracer/stepscope_tracer/tracer.py` `ends_iteration`: the `async for` check assumes GET_ANEXT is exactly 4 bytes before the SEND. On 3.14 an EXTENDED_ARG goes between them in an async function with more than 255 constants before the first `None` (300 constant assignments, then `async for`): the fake StopAsyncIteration row comes back. Skip EXTENDED_ARG when walking back. The point names END_ASYNC_FOR; the event fires at the SEND, so the code keys on GET_ANEXT.
- `docs/manual-checks.md` wording: the update step (about line 82) quotes "Install and restart" and "Save your files first", but `update.saveFirst` is a lane 15 key (UP8) and is not in `src/i18n/en.json`: say "a hint to save first" or let lane 15 align it. The process checks (about lines 51 and 122) use `ps aux | grep ...`, which lists the grep itself: use `pgrep -fl` or say to ignore it. The Dock Quit step (about lines 115-116) asks to record an immediate quit as a failure, but TDD 5.3 and `docs/known-issues.md:48` make that the expected result today: say so. The numpy-venv step 3 does not say that on Windows the python is `<venv>\Scripts\python.exe`. `isolation-a/b` are one intro sentence, not sections ("nothing to do by hand").
- A6 and A7 are not done: no tester has followed `docs/manual-checks.md` on Windows or macOS yet.
- `scripts/prepare-update-test.mjs` (`prepare`): the Cargo.toml pattern `(^\[package\][^[]*?^version...)` stops at the first `[` in the table, so an `authors = [..]` line before `version` makes the replace do nothing. `checkVersion` then exits 1, but `package.json` and `tauri.conf.json` are already rewritten; a failed `npm install --package-lock-only` or `cargo update --offline` leaves the same partial state. Not the case with today's Cargo.toml (version on line 3), and the script runs on a scratch clone only. `cargoTomlVersion` of `check-version.mjs` matches the table more robustly.
- The script's `JSON.stringify(json, null, 2)` expands the one-line `resources` and `icon` arrays of `tauri.conf.json` (about 15 lines of noise in the throwaway commit). Cosmetic.

Candidates (outside the list):
- Class-based iterators still leave the end of a loop in Problems: a `for` over a class whose `__next__` does `raise StopIteration`, and an `async for` over a class whose `async def __anext__` does `raise StopAsyncIteration`, each leave two caught rows (the raise site plus the caller) on 3.9 to 3.14. They come from an explicit raise in program code, which the S8 rule keeps, so this is not a CA5 defect; writing an iterator class is a common exercise. Whether to hide them is a product decision for the user.

## Steps 6-7 lane 21 CI workflow: status and candidates

Closed: CI1, CI3, CI4, BS6.

Parked: CI2 on `wip/step67-lane21-CI2`, on a requirement conflict.
- CONFLICT: the `python` matrix (3 OSes x Python 3.9-3.14, `fail-fast: false`) and `python-libs` are in `ci.yml`, but 9 of the 18 legs are red (run 47641175558) on tracer and test failures that CI2 may not fix. Question: how are the red legs handled? Proposed: fix them in a new follow-up point and leave the legs red until then, with no `continue-on-error`.
- windows-2025, 3.9-3.14 (6 legs): `tracer/tests/harness.py:65` passes `preexec_fn`, which Windows rejects (1539 failures, 30 passed per leg). A test-harness portability problem; the fix is to port `harness.py` and skip the POSIX-only tests.
- ubuntu-24.04, 3.12 (system CPython, local managed 3.12.16 passes): five `test_state.py` tests fail because the program output contains "RuntimeWarning: assigning None to unbound local 'i'" for `[Rec() for i in range(300)]` (`test_objects_nothing_references_any_more_are_released_at_the_next_step`, `test_objects_held_by_a_hidden_holder_are_released_by_the_periodic_check`, `test_a_holder_that_dies_soon_after_retention_frees_its_objects_at_once`, `test_a_holder_that_dies_after_the_young_window_is_found_by_the_periodic_sweep_later`, `test_objects_are_released_within_the_documented_delay_among_other_retained_data`); likely a real tracer bug in the inlined-comprehension locals handling. The sixth, `test_project.py::test_project_at_the_filesystem_root_traces_the_project_and_not_the_libraries`, traces Debian's `/usr/lib/python3/dist-packages/_distutils_hack/__init__.py`.
- ubuntu-24.04, 3.11: `test_stdio.py::test_many_small_writes_of_one_step_still_coalesce` (`assert 4 == -(-38890 // 16384)`), possibly timing-dependent; not re-run.
- macos-15, 3.9: `test_project.py::test_a_module_runs_from_its_current_source_not_from_a_stale_pyc` (FileNotFoundError on `proj/__pycache__`) and `test_recursion.py::test_lowering_the_limit_below_the_current_depth_is_refused_as_natively` (got `'6 14 24\nrefused\n5\n'`, expected `'8 20 None\nrefused\n5\n'`).

Minor findings:
- `check-bundle.mjs` `checkContent`, `finally`: a failed or timed-out `hdiutil detach -force` is only logged, then `rmSync(dir, {recursive: true})` runs on the still-mounted read-only volume and can throw EROFS/EBUSY, replacing the real verdict. The same happens when the `attach` is killed by the 30 s timeout after the image was mounted (`attached` stays false, no detach). Fix: wrap the `rmSync` in its own try with a warning, or skip it when the detach failed. Rare on CI runners.
- BS6 tests do not prove the tracer runs for the dmg: a version-only implementation would still pass the 3.13 test.
- `rust` job (`ci.yml`) has no `npm ci` ("same setup" as `frontend`). Fine today (the two scripts import only `node:` built-ins); it fails if either script later imports an npm package.
- Third-party actions (`dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`, `astral-sh/setup-uv@v7`) are pinned by tag, not by SHA. Low risk now (`contents: read`, no secrets); pin by SHA in the release and native workflows that hold secrets.
- `browser-check` prints no pass summary: the script prints "N check(s) failed" only on failure, so a green log ends with the last `ok` line (134 `ok`, no `FAIL`). Adding a pass line to `scripts/browser-check.mjs` was out of the CI3 files.
- `e2e` job: the tauri-driver cache key `tauri-driver-${{ runner.os }}-v1` is fixed (stays on 2.2.0 until `v1` is bumped by hand, no arch part), and the cache-hit path was never run (rust-cache also caches `~/.cargo/bin`, so the binary is cached twice, harmless). The job has no `timeout-minutes` (a normal run takes about 8 minutes; the other jobs have none either).
- Not verified: the real `hdiutil` on macOS, and the release dry run's macOS legs showing the `bundled Python (3, 13), tracer ok` line from BS6. No workflow calls `check-bundle` yet (lane 22).
- TDD text for Q17 (applied by QAP; Q17 is approved): TDD 7 line 370 "e2e su Linux e Windows" becomes "e2e su Linux in CI (job `e2e` di `ci.yml`); su Windows a mano prima del rilascio, dalla lista scritta (DOC3)"; TDD 8 table E2E row (line 389) becomes "WebdriverIO + tauri-driver (Linux in CI; Windows a mano prima del rilascio)".

Candidates (outside the list):
- BS6: `find()` walks the whole mounted DMG with `readdirSync`; an unreadable folder (for example a root-owned `.Trashes`) would throw EACCES before `Stepscope.app` is reached. To confirm in the macOS legs of the post-merge dry run; if it happens, start the search at `<mount>/Stepscope.app`.

## Steps 6-7 lane 22 release workflow: status and candidates

Closed: RL4 (smoke-linux, smoke-windows and smoke-macos in `release.yml`; dry run 47660407380 green on all four legs, each log shows the marker path). All points closed.

Minor findings:
- `.github/workflows/release.yml` `smoke-windows`: `taskkill //F //IM stepscope.exe || true` does nothing. `MSYS_NO_PATHCONV: 1` makes Git Bash pass the double slashes through, and run 47660407380 logs `ERROR: Invalid argument/option - '//F'.`, hidden by `|| true`. The app is still running when `uninstall.exe /S` starts; the `stepscope.exe` check passes because the NSIS uninstaller closes the app itself in silent mode. Use `taskkill /F /IM stepscope.exe` (single slashes).
- `.github/workflows/release.yml` `smoke-linux`: only `$data/env` is removed before the AppImage run, as the point asks. The deb run leaves `$data/runtime/<version>/python`, and `pyenv::ensure` (`copy_runtime`) skips the copy when it exists. So `venv` and `ensurepip` run from the deb's copy, and a broken stdlib in the AppImage (a missing venv or ensurepip) would still pass; only the version probe in `runtime_dir` uses the AppImage's Python. Removing `$data/runtime` (or the whole data folder) before the AppImage run makes the legs independent.

Candidates (outside the list):
- The draft `dry-run-47640828734` (run 47640828734, "RL1 run 3" on `release-dry-run/step67-lane22`) is still listed by `gh release list`. Delete it with `gh release delete dry-run-47640828734 --yes --cleanup-tag`; RL7 will automate this.

## Steps 6-7 lane 23 release configuration and restart: status and candidates

Closed points: none. All points closed.

Minor findings: none.

Candidates (outside the list): none.

## Steps 6-7 lane 24 native runners and process lifecycle: status and candidates

Closed: MC2 (Stop and Close end detached children on macOS), H6 (a save over another user's writable file in a sticky folder writes in place). All points closed.

Minor findings:
- `src-tauri/src/tree.rs` `Tree::kill` doc comment (about line 26): still says "Kills every process of the tree, including orphans of a process that already exited". On macOS the walk starts from the live tracer pid, so an orphan whose parent already exited is not reached. The struct doc and `docs/known-issues.md` state the limit correctly; only this comment is out of date.
- `docs/known-issues.md`, the widened in-place save entry: it still says "no backup can be kept beside the file because the folder is read-only". That holds for the read-only folder only; in the sticky folder case the folder is writable and the rename over the file is what is denied. Reword it to cover both.
- `src-tauri/tests/atomic_write.rs`, `another_users_writable_file_in_a_sticky_folder_is_saved_in_place` (uid 65534 branch): the SAFETY comment says the process "has not started any thread of its own", but libtest runs the test on a spawned thread. It works because glibc's `setuid`, `setgid` and `setgroups` apply to every thread, and `dropped` is asserted; the comment should say that.
- Not done in H6 (outside its files): `two_threads_in_input_get_their_own_answers` (`src-tauri/tests/runner.rs`, `THREADS_PROGRAM`) fails now and then under load (4 in 25 runs of the full binary on the loaded host, none alone). The program's `print('got', prompt, input(prompt))` writes its pieces separately from two threads and the lines interleave (`"gotgot b  2\na 1\n"`). One `sys.stdout.write` per line gave 0 failures in 40 runs. `docs/known-issues.md` (line 91) attributes the rare failure to the shared stdin buffer instead; it needs its own point and an updated entry.

## Steps 6-7 updater side run: status and candidates

Closed: UP1, UP2, UP3, UP4.

Parked: UP6 on `wip/step67u-UP6` on a requirement conflict: `CONFLICT: A1 (updater public key) not available`. UP6 needs the real public key in `plugins.updater.pubkey` (`src-tauri/tauri.conf.json:29` still has the UP1 placeholder `""`), and its acceptance test checks that value. The only key pair in the repo is the test-only one (`src-tauri/tests/fixtures/updater/`), which the test must reject; a made-up key would make every real update fail its signature check. Proposed option: the user sends the content of the minisign public key file (the base64 text `tauri signer generate` prints); UP6 is then rerun with `bundle.createUpdaterArtifacts: true`, that pubkey, `scripts/config.test.ts`, the corrected TDD 7 sentence on deb and rpm (Q14, proposed, not yet approved) and the bundling note in `docs/handoff-regia.md`.

Minor findings:
- UP1 `src-tauri/tests/updater.rs`: `an_unreachable_server_is_an_error` binds port 0, drops the listener and expects the connection to fail; another process could take the port in between (small window).
- UP1 `src-tauri/src/update.rs` `installable()`: the Deb/Rpm branch has no test (under `tauri::test` `bundle_type()` is `None`, so `installable` is always true). UP8 (the deb/rpm notice) is the natural place.
- UP1 `pub mod update;` and the plugin registration in `lib.rs` are not gated with `cfg(desktop)` while the dependency is desktop-only; a mobile build would fail. Desktop only, so harmless.
- UP2 `src-tauri/tests/updater.rs` `serve_package`: it calls `accept()` twice and the test then `join()`s; if the updater stops after the manifest request, the thread blocks and the test hangs instead of failing. A timeout, or joining only on success, would avoid it.
- UP2 fixture `src-tauri/tests/fixtures/updater/Stepscope-test.AppImage` is cut at 64 bytes and ends in "padded to 6" (cosmetic; 64 bytes are needed for the ELF header check).
- UP3 `src-tauri/src/lib.rs` (`get_update_status_is_null_until_a_check_finds_an_update`, ~864) is a lib unit test, not in `tests/updater.rs` as the point says: `call`, `build_app` and `invoke_handler` are private to `lib.rs`. The contract test has no red run of its own (TS and docs were changed with it); the Rust count test covers the gap.
- UP3 `update::check_at_start` has no test of the release path (a found update fills `Status`; a failed check, including `app.updater()` erroring, leaves it null and only logs). Not asked by the point.
- UP4 `src-tauri/tests/updater.rs`: without the fix the two refusal tests hang rather than fail: `silent_server()` accepts into the backlog and never replies, and `updater()` sets no timeout, so `updater.check()` waits forever. Add `.timeout(Duration::from_secs(5))` to the builder in `updater()` or wrap the call in `tokio::time::timeout`.
- UP4 `src-tauri/src/runner.rs` (~515): `pub enum Busy` sits between the doc comment of `struct Lifecycle` ("The shutdown flag and the current run change together, under one lock.") and the struct, so `Busy` carries both doc lines and `Lifecycle` has none. Move the enum next to `Runner::busy`.
- UP4 `Runner::busy()` repeats the run-active condition of `pip_install` (`life.starting > 0 || life.current ... is_live()`, `runner.rs` ~684 and ~831); a small private helper on `Lifecycle` would keep one copy (optional).

Candidates (outside the list):
- `install_update` (`src-tauri/src/update.rs`) does not check `installable()`: on a deb or rpm install the plugin would run its deb/rpm installer (pkexec dpkg/rpm), while Q14 says those installs only show the release page. No UI caller exists yet; the guard (reject when `!installable()`) should go into UP7/UP8 or UP5.
- Nothing stops two `install_update` calls at once (a double-click on Install in the later dialog would start two downloads writing over the AppImage), and `busy()` does not report an update in progress, so `pip_install` and `start_run` can start while it downloads (the `//NOTE:` in `update.rs` acknowledges the second gap). Handle it in UP5 or the dialog point with an in-flight flag or a disabled button.

## Steps 6-7 UP6 side run: status and candidates

Closed: UP6.

All points closed.

Minor findings:
- UP6 bundling claim confirmed by the review in a throwaway worktree (`tauri build --bundles appimage`): without the signing env the AppImage is built, then the command exits 1 ("A public key has been found, but no private key"); with the key and password env it exits 0 and writes `Stepscope_0.1.0_amd64.AppImage.sig` (key id matches `plugins.updater.pubkey`, Ed25519 check passes); without the key and with `--config '{"bundle":{"createUpdaterArtifacts":false}}'` it exits 0 with no `.sig`. The handoff note in `docs/handoff-regia.md` is correct. The developer's report did not include this evidence.
- `scripts/config.test.ts` compares the pubkey to the UP2 test-only key by raw string only; enough here (the config key matches `/root/.tauri/stepscope.key.pub` and differs from `test-only.key.pub`).

Out-of-list candidates: none.

## Fix lane C: release step and docs: status and candidates

Closed: RC4V (the Mac release step runs `codesign --verify --deep --strict "$app"`), CA7X (CA7 decided: no layout change, known issue recorded), QAP (Q1-Q23 approved, PRD criterion 8 and TDD 7 and 8 text for Q8 and Q17), L18S (lane 18 status section), WFS (the steps 6-7 workflow scripts in `docs/workflows/`). All points closed.

Minor findings:
- `.github/workflows/release.yml`, step "Minimum macOS version and signature (RC3, RC4)": the job's bash runs with `-e`, so a failed `codesign --verify` ends the step before `echo "codesign verify exit $?"`. The line can only print `codesign verify exit 0`; a failure shows as the failed step and GitHub's "Process completed with exit code N". The RC4 evidence in the dry run log is `codesign verify exit 0`. The release dry run of this lane has not run yet.
- The RC4V acceptance check (an awk and grep of the step text) is not kept in the repo; actionlint and the dry run cover the step.
- This file, section "Steps 6-7 lane 21 CI workflow: status and candidates": the item "TDD text for Q17 (not applied, Q17 not approved)" is stale; QAP applied the text and Q17 is approved.

## Fix lane A: runner test: status and candidates

- Closed: FL1 (`two_threads_in_input_get_their_own_answers` is deterministic; the test program prints under a lock, and `Stdin.prompt` in `tracer/stepscope_tracer/ipc.py` is thread-local, a real bug the test exposed, with its own barrier test in `tracer/tests/test_stdio.py`).
- All points closed.

Minor findings and candidates:

- `tracer/tests/test_stdio.py` `test_each_overlapping_input_request_carries_the_prompt_of_its_own_thread` takes about 10 s per Python version: at exit MainThread also reads `sys.stdin.buffer.closed` and waits in the 2-party barrier until `timeout=10`. Fix: wait only while fewer than two threads have arrived (`if len(seen) < 2:`) or skip `threading.main_thread()`.
- `docs/known-issues.md` line 88 ("Threads share one `sys.stdin` buffer") is partly stale: `stdin.prompt` is now thread-local, and the rare test failure it blames on the shared buffer was the interleaved print plus the shared prompt. Keep only the deferred `Stdin._buf` sharing (the H6 note above asked for this update).
- Evidence gap on FL1: the old code did not fail in 30 or 300 single-test runs under load, nor in 30 full-binary runs, nor with `sys.setswitchinterval(1e-6)`. The race showed once in 400 loaded runs; the barrier test (fails 3 of 3 before the fix) and the broken-routing check (fails 10 of 10) are the deterministic evidence.

## Fix lane B: updater: status and candidates

Closed: UP5, UP7, UP8, RL7.

All points closed.

Minor findings:
- UP5 `src-tauri/tests/updater.rs` `the_before_exit_hook_ends_the_run_then_cleans_up_once`: it checks `run_ended` only after `hook()` returns, so a hook that calls `cleanup` before the shutdown still passes (confirmed by swapping the order). Assert `run_ended(&h, pid)` inside the cleanup closure, as `install_ends_the_run_before_restart` does for the restart closure.
- UP7 `src/components/UpdateDialog.test.tsx` "a known update shows the badge, and the status is asked once": it does not test the once-only guard (`rerender` never re-runs the `[]` effect; deleting `if (useUpdate.getState().asked) return;` keeps all tests green). Call `loadUpdateStatus()` twice, or render `TopBar` in `<StrictMode>` (dev does, `src/main.tsx:26`), and expect one `get_update_status` call.
- UP7 the page behind the update dialog is not inert: `App.tsx:64,100` computes `inert` from the store flags of the dialogs it knows, and this dialog is TopBar state (the point forbids touching `App.tsx`). The overlay blocks clicks, Tab is trapped and `aria-modal` turns the shortcuts off, but a screen reader can still reach the workspace. Note the exception in the comment of `src/components/Modal.tsx:2`, or add the open state to the `dialog` condition when `App.tsx` is free.
- UP8 `src/components/UpdateDialog.test.tsx` (deb/rpm test): `vi.unstubAllGlobals()` is the last line of the test body, so a failed assertion leaves the stubbed `navigator` for later tests. Move it to an `afterEach` or a `try/finally`.
- UP8 `src/components/UpdateDialog.tsx`: while a tab is dirty the `autoFocus` Install button is disabled, so nothing in the dialog has focus on open (Escape and Tab to Later still work). Small a11y gap.
- RL7 `.github/workflows/release.yml` deletes the draft with `gh release delete --yes`, not `--cleanup-tag` as the point says: a draft has no git tag, so `--cleanup-tag` failed with HTTP 422 after the delete (run 47948734355). The step checks that the draft and the tag are gone, so the point's intent holds.
- RL7 / UP5 on a dry run where a build leg fails, `latest-json` is skipped (`needs.build.result == 'success'`), so its delete step is skipped and the dry-run draft stays until deleted by hand. A separate cleanup job with `if: always() && github.ref_type != 'tag'` would close it if wanted.

Out-of-list candidates:
- Windows only, unverified: `before_exit_hook` (`src-tauri/src/update.rs`) blocks the tokio worker that runs the install task while a scoped thread runs `tauri::async_runtime::block_on(runner.shutdown())`. If `shutdown` or `retire` awaits a task parked in that worker's LIFO slot (other workers cannot steal it), the shutdown could stall before the installer starts. Wrapping the scope in `tokio::task::block_in_place` would free that worker's queue. Watch for it in the Step 8 Windows test; not reproduced here.

## Fix lane D: CI matrix: status and candidates

Closed: CI2 (run 47969274824 green on all 18 `python` legs and `python-libs`; `ci.yml` needed no change).

All points closed.

Minor findings: none.

Candidates (outside the list): none.

## Steps 6-7 native fix side run: status and candidates

Closed: NW1 (the test assumed `time.sleep` works during interpreter finalization, which fails on Windows with "The handle is invalid"; the runner already waited; native run 47984795423 green on windows-2025 and macos-15).

All points closed.

Minor findings:

- `src-tauri/tests/packages.rs`, `an_install_right_after_done_waits_for_the_process_to_exit`: on Windows the margin between the failing pip install (about 0.49 s measured with the venv interpreter) and the 1 s spin in `__del__` is narrow. A pip slower than 1 s on a loaded runner would show the marker even without the wait. The margin comes from the CA6 test design and is acceptable; lengthening the spin (for example 3 s) would widen it if Windows turns out flaky.

Candidates (outside the list):

- It is not settled whether `time.sleep` fails during finalization on Windows in plain CPython or only under the tracer (for example through its signal or handle handling). If the tracer causes it, a student program that sleeps in a finalizer would behave differently in Stepscope on Windows. Rare edge case, outside NW1.

## Step 8 lane 1 viz, export and top bar: status and candidates

Closed: SV10 (one cell formatter, `cellText`, for the size estimate and the render of ndarray, dataframe and series cells; text and numeric columns line up), EX5 (export: a failed font fetch, a 404, a `data:` face and an unreadable style sheet no longer stop the export; one-line text is pinned so it is not cut in Firefox and WebKit), EX6 (the export file name and the frame come from the step read after Play is stopped), BC1 (`fitToWindow` before the zoom blocks of browser-check, and an `insideViewport` check), IN1 (ArrowDown on the interpreter select reproduced in Chromium; "Custom path..." and "Refresh" are now two buttons beside the select, Q32), SV15 (the tab strip keeps at least 120 px at 1000x640 with a long path and the update badge).

All points closed.

Minor findings:
- `src/viz/values.tsx` is outside SV10's file list: `CellView` now calls `cellText`, which the point needs. Visible side effect: a newline in a dataframe, series or 0-d string cell shows as `\n` in the estimate, while `CellView` still draws the raw text (the newline collapses to a space), so the estimate can only be wider. A 0-d text ndarray (`np.array("a\nb")`, `objects.tsx:166`) is not escaped and its estimate has a fixed `[8]` width and 0 rows.
- `isNumericDtype` (`src/viz/size.ts:165`) has only indirect tests (int64, float64, one `<U3` negative case): nothing covers `uint*` or `complex*`. Non-native byte order dtypes (`>i8`, `>f8`) stay left-aligned, as `startsWith("float")` already did. `ndarrayRows` drops a non-array row silently (`[[1,2],3]` gives one row), so row numbers could shift against the shape.
- Check 17b of `scripts/browser-check.mjs`: the columns-line-up assertion covers only the float and int arrays, not the `<U13` text array (only one visual line per row and equal row heights); the overlap assertion also passes on the old code. The header comment (items 5-7) does not list the new "Fit puts every card in the window" checks, and item 20 (IN1) is listed before item 19 (export).
- BC1: `insideViewport` (`browser-check.mjs:88-92`) counts only the cards in the DOM, so a culled card is never counted (60 small variables at Fit forced to 100% reported "12 of 33 cards"). A `fitted.cards === count` check would close the gap (optional).
- IN1: the check `r.shown?.startsWith("Stepscope")` (section 20) cannot fail, because the controlled `<select>` goes back to `value=""`; only the dialog count catches the bug. The accessible name of the select is still the label ("Python interpreter"), not the full path (the `title` and the selected option have it): the point's literal wording about the name was not followed.
- SV15: in section 21 the check "Save, Recent and Settings are in view" passes without the fix; only the strip width and the click check discriminate.
- EX5, `src/viz/export.test.tsx`: `vi.restoreAllMocks()` is at the end of the test body "a style sheet that cannot be read does not stop the export" (a failed assertion leaks the `document.styleSheets` spy; move it to `afterEach`), and `beforeAll` replaces `HTMLImageElement.prototype.decode` and `HTMLCanvasElement.prototype.toBlob` and never restores them. The test "a font that answers 200 is embedded as a data URL" and the PNG dark-pixel checks (19b, 19b2) pass on the old code (they only guard against a blank canvas).
- EX5, `pinSingleLines` (`src/viz/export.ts:60-70`) interleaves style writes and layout reads, so every pinned element forces a layout pass: 893 ms in the 621-object export (19d), against 30 ms with a measure pass and then a write pass; the whole export went from about 1.2 s to 2.1-2.9 s. (fix8: EX8)
- EX5, `export.ts:50`: the JSDoc of `FACE_URL` ("The woff2 file of a face...") sits above `pinSingleLines`'s own JSDoc and must move to `FACE_URL` (`:78`); the `usedFontCss` doc comment became one very long line. (fix8: EX8)
- EX5, `export.ts:61`: the comment "the children of an `<svg>` have no style" is wrong (an SVGElement has `style`), and so is the `querySelectorAll<HTMLElement>("*")` cast. No harm, but the guard misleads. (fix8: EX8)
- EX6: the tests are in `src/viz/export.test.tsx`, not `Viz.test.tsx` as the point lists (the mocks live there). The playback test sets `playing: true` and clicks in one synchronous run, so `stopPlay()` alone makes it pass; it does not show that the step is read again from the store.

Candidates (outside the list):

- (fix8: EX7) In Playwright WebKit (pixel ratio 2) `renderPng` draws artifacts: a white rectangle behind and around the global frame down to y about 415, and grey strips along the right and bottom edges of each card. Chromium's PNG is clean, and the code before and after EX5 gives the same output. WebKitGTK and WKWebView are the engines of the packaged app on Linux and macOS, so a real PNG may show it; look at the box-shadow margin or the card shadows in the clone.
- (fix8: EX8) Text that wraps onto several lines is still cut in the exported SVG. `pinSingleLines` pins only text that is one line live; a 2-4 line value in the `line-clamp-4` span keeps the fixed height and `overflow: hidden`, and in Firefox and WebKit (fractional advances, 7.14 px against 7.0 px) a value whose last live line is nearly full gets one more line that is cut off (139-142 characters in a 499 px box: 3 lines, `scrollHeight` 54 > `clientHeight` 36; the closing quote and the ellipsis are lost). Frame values use the same `ValueView`. Possible fix: `overflow: visible` or no fixed height on clamped multi-line values in the clone, and a `scrollHeight` check in 19b2 (which compares only `overflowX`, `scrollWidth` and right edges).
- The file name of an export is fixed when the dialog opens (`saveAs` reads the step right after `stopPlay()`; only the PNG and SVG buttons are disabled while it is open). If a save dialog is not modal (a portal-based dialog on Linux), Play or the keyboard can move the step before the capture, and the image shows a later step than the name.

## Step 8 lane 2 controller: Run target and tabs: status and candidates

Closed: NT1 (breakpoints counted only for open tabs; `jumpToLine` passes `ahead`), TW1 (`write()` closes the trace twin; new tests for `reloadTab` and the `refreshMeta` guard), SV3 (`Tab.vanished` mark; Run neither writes nor runs a marked buffer while its path is missing; `errors.entryMissing`), LA1 (trace tab stores the file name, the label is built in `TopBar`), ER1 (`translateError` uses a translation only when it is a string).

All points closed.

Minor findings:

- `src/controller.ts` `run()` (about lines 635-643): the notice key depends on `tab.id === get().activeId`. If a trace tab is active and Run resolves to the marked buffer (pinned, or through `run.entryTab`), the user gets `errors.entryRenamed` ("Run again to run the active file"), which is false: Run again targets the same buffer. Nothing is written or run, so the guard holds. Possible fix: use `entryMissing` unless the buffer is still pinned and the active tab is a different real file tab.
- `src/controller.test.tsx`, "a refresh of the files does not pull the user back...": it waits for the held `get_files` reply with a fixed `setTimeout(20)`. On a very loaded host it could check before the reply is applied and pass with the guard broken (the mutation run did fail as expected). A `vi.waitFor` on something observable would be sturdier.
- `src/controller.test.tsx`, SV3 test: on the old code it fails only at the Run 1 message check, so the Run 2 checks (no write, no `start_run`, mark) are never reached without the fix. Moving the message check after those checks, or making Run 2 its own assertion, would make the test fail more completely.
- TW1: `closeTraceTwin(id)` in `write()` (`src/controller.ts` about line 359) runs after every successful save, not only to a new path as the point words it. No behavior change: a save to the tab's own path has no twin left (`editTab` and `reloadTab` close it), and Save As of the entry tab discards the trace first.
- LA1: `src/viz/Viz.tsx:144,461` builds the default export file name from the active tab name, so for a trace tab it is now `util.py-step-N.svg` instead of `util.py (trace)-step-N.svg`. Language-independent and consistent with ordinary tabs; no test covers it.
- SV3 added `vanished?: boolean` to `Tab` in `src/store.ts`, a file the point did not list; the mark needs it.

Candidates (outside the list): none.

## Step 8 lane 3 editor and panels: status and candidates

Closed: ED1 (exception hover as a fenced block), ED2 (Shift+drag selection no longer jumps; 0-step run keeps line-number selection), ED3 (right or middle click on the glyph margin does not toggle), PR1 (traceback re-read at done, stale rejection ignored, missing clipboard reported), PK1 (Refresh pending state, log follows its end, failed Cancel reported).

All points closed.

Minor findings:

- `src/editor/Editor.tsx:32` (`fenced`): `Math.max(0, ...runs)` passes every backtick run as an argument; a message with about 100k separate runs throws `RangeError: Maximum call stack size exceeded` inside the decoration effect (the tracer does not limit a plain str message). Rare; a `reduce` over the matches removes the limit.
- `src/editor/Editor.tsx` comments out of date after ED2: near line 277 ("with a run, a line-number click is a jump ... Monaco must not select the line": the option is now `!locksEditor(run)`), near line 322 ("only if it left no selection": with Shift it is "only if the selection did not change"), near line 362 ("selectOnLineNumbers is off": not so for a 0-step run). No behavior impact: with 0 steps `cur` is null and no `find_step` is sent.
- ED2 was checked on the fake editor only, not on real Monaco or e2e (no e2e spec covers Shift+click). Reading `mouseHandler.js` confirms Monaco applies a Shift+click selection before `emitMouseDown`, so a Shift+click without a drag still jumps "prev".
- `src/panels/Packages.tsx:74-78`: the log follow does not handle a hidden tab as `Console.tsx:88-90,198` does (`followLater`). BottomTabs keeps panels mounted but hidden, so `scrollHeight` is 0 and lines that arrive while another tab is shown do not scroll. Back on the tab the log stays where it was until another line arrives. Cosmetic; adding `shown` to the effect deps would fix it. Not reproduced: the mock `pip_install` emits all lines at once.
- `src/panels/Packages.tsx:106`: a `pip_cancel` rejection sets the error outcome, but the still-pending `pip_install` then overwrites it in `.then`/`.catch` (lines 63-70), so the error can vanish. The point only asks for the error state. Rust `pip_cancel` (`lib.rs:61`) always returns Ok, so only an IPC failure reaches this path.

Candidates (outside the list):

- The ED1 fence has no language tag, so Monaco colors the message as Python (`editorMarkdownCodeBlockRenderer.js:44-52`): one apostrophe in a message colors the rest as a string. An opening fence of ```text would show it uncolored; the ED1 acceptance check (`/^`{3,}$/` on the opening line) would need to change with it. Cosmetic.

## Step 8 lane 4 shell and update dialog: status and candidates

Closed: UI1 (error boundary around the visualizer and each bottom panel), NT3 (banner text `tabIndex={0}`), UD1 (plain-text release notes), UD2 (focus on Later while Install is disabled, `updateOpen` in the store, dialog portaled outside the inert workspace), SV14 (focusable "Release notes" region in the Tab trap). All points closed.

Minor findings:

- `src/App.tsx:63` and `src/components/BottomTabs.tsx:18` subscribe to `cur` only to feed `ErrorBoundary.resetKey`, so App and BottomTabs (and everything under them that is not memoized) re-render on every step. Not measured; browser-check passed. A thinner option: let `ErrorBoundary` or a tiny wrapper read `cur` itself.
- `src/App.boundary.test.tsx`: the bottom-panel test only checks that Retry is present; Retry and the reset on the next step are not tested for a bottom panel (the shared code is tested through `<Viz/>`).
- `e2e/banner.spec.mjs`: the new `it` focuses the banner text with a click, not with Tab, so it does not prove keyboard reachability. A Tab-based variant is optional.
- `src/App.test.tsx` (update dialog inert test): `useUpdate.setState(useUpdate.getInitialState(), true)` is the last line, so a failing assertion leaks the update badge into later tests (`resetApp()` does not reset `useUpdate`). An `afterEach` or try/finally would fix it.
- `src/components/Modal.tsx:36`: the Tab trap now includes every `[tabindex="0"]` element, without a disabled or hidden check. No other modal has one today (checked every `tabIndex` in `src`); a future one could get a dead stop.
- SV14 tests: the Tab test starts with focus on Install (UD2 autofocus), not at the dialog start, and there is no `Modal.test.tsx` case for the generic `[tabindex="0"]` selector.
- SV14 WebKit check: Page Down was checked on an injected copy of the dialog (same classes, 80 lines of notes), not on the real `UpdateDialog`, because the harness cannot make the core report an update. Without `tabindex` Page Down left `scrollTop=0`; with `tabindex="0"` it gave 154. The real component was not opened in WebKit.
- N2-NOISE: `src/viz/export.test.tsx` (30 s timeout) and the N2 layout check in `src/viz/layout.test.ts` (260 ms vs 250 ms) failed under host load (load average 75 to 90) and pass alone; neither uses files of this lane.

Candidates (outside the list):

- Seen only in jsdom, not checked in a real browser: after a dialog closes (Escape or Later), focus lands on a resizable-panel Separator instead of the button that opened it, although `Modal.tsx` restores focus to it. The Settings dialog does the same on the base code, so it predates UD2 and is probably a jsdom or react-resizable-panels artifact. Worth a WebKit check if focus return matters.

## Step 8 lane 5 settings and i18n tests: status and candidates

Closed: VR1 (app version line in the Settings dialog), SD1 (double Save, Cancel during a save, initial focus), SV16 (long file name no longer pushes the arguments field out), SV13 (a bad stored argument line is dropped by `sanitize`), SV2 (settings and session go through `kv_read`/`kv_update`, plugin-store removed), TS2 (mutation-proof i18n, contract, draw and counter tests).

All points closed.

Minor findings:

- `src/components/SettingsDialog.tsx:89-93`: Save then Cancel/Esc while the save runs still writes the patch to `settings.json` but does not update the app state, so file and session differ until restart. The header comment "Cancel and Esc change nothing" is no longer fully true; note it in `docs/known-issues.md` or fix later.
- `src/components/SettingsDialog.tsx:49`: no test for `getVersion` rejecting (browser, no Tauri); the line must stay hidden. One test with the mock rejecting would cover it.
- `src/components/SettingsDialog.tsx:72`: the double-submit guard reads `pending` from React state; a `useRef` flag would not depend on re-render timing (optional).
- `src/components/SettingsDialog.tsx` (SV16): `break-all` is on the whole arguments label, not on a span around the file name, so "Arguments for" could also break mid-word at narrow widths (does not happen at `w-[32rem]`).
- SV13 widened scope: `SettingsDialog.tsx` now imports the `closed` helper exported from `settings.ts` instead of a private copy (same body).
- `src-tauri/tests/kv.rs`: `a_window_that_loaded_and_then_exits_writes_nothing` only drops an in-memory map, and `no_store_plugin_is_part_of_the_app` greps for the plugin name; neither runs a stale exit writer. Another exit-time whole-copy writer would be caught only by the mocked App close tests. The real two-window and exit cases were verified by hand under Xvfb, not by a test.
- `src/settings/settings.test.ts` "a save sends only its own fields": runs against the in-memory `src/test-kv.ts`, so it checks the call shape only; the cross-process merge is covered by the Rust test `a_save_of_one_field_keeps_what_another_window_saved_since_the_load`.
- `src/i18n/i18n.test.ts` `literalKeys`: every top-level `?` empties the collected literals, so a chained ternary `t(a ? "x.y" : b ? "x.z" : "x.w")` would drop "x.y" silently. No such call exists today; document the limit or reset only when no `:` precedes the `?`.

Candidates (outside the list):

- The Settings dialog Save (`SettingsDialog.tsx` `submit`, about lines 65-77) still sends every field (limit, preview, primitives, showStdlib, language, theme, editorFontSize) and the whole `args` map built from the window's `start`. A second window that loaded earlier and changes one field reverts what the first saved (reproduced under Xvfb: font size change in B reset A's theme dark to system, and dropped A's args for other files). Fix: send only the fields changed from `start`, and for `args` only that file's entry, with a per-path merge of the map. Needs its own point.
- `src-tauri/tests/packages.rs:439` `pip_cancel_ends_the_install_and_leaves_no_process` failed once with `install_running` under host load average 19-24 and passed on rerun. Looks like a load-dependent flake; not reproduced, not in `docs/known-issues.md`.

## Step 8 lane 6 Rust env and run: status and candidates

Closed: EC6 (coded env errors with translated step names), PT1 (`pip-tmp/<pid>` swept at start, `PIP_PYTHON` cannot redirect an install), PJ1, SV12 (an alias of the app venv takes the venv lock), TS3 (env-sensitive tests moved to `tests/pip_environment.rs`), UX1 (5 s limits, hook order asserted).

All points closed.

Minor findings:

- `src/errors.contract.test.ts`: nothing checks that the step names Rust sends (`env_failed("<step>", ..)` in `src-tauri/src/pyenv.rs`) exist in `codes.env_steps`. A new step without a key would show the raw `codes.env_steps.<step>`. A regex over the sources in the contract test would close it.
- `src-tauri/src/pyenv.rs:252-257`: no test covers the `env_failed("probe")` branch "printed no version".
- `docs/ipc.md`, `pip_install` paragraph: the last sentence ("`start_run` with the app interpreter rejects with `install_running` ... other interpreters are not affected") should also name `env/bin/python3` and other paths of the app venv.
- `src-tauri/src/interpreters.rs`, `discover`, `app` future: the comment "The venv is its own prefix, which no other candidate can share" is misleading. The dedupe key is the python path; aliases are now removed by the `is_app_env` filter.
- `src-tauri/tests/packages.rs`: no test runs an alias of the app venv and `pip_install` in the same Runner (only through `second_instance`). The alias path takes its lock after the probe (up to 5 s), so it is refused later than `env/bin/python`, with the same `install_running`.
- `src-tauri/tests/pyenv.rs`: the TS3 test (`LaunchFolder::new()`) changes the process cwd while the other pyenv tests run in parallel, against the rule in `tests/common/mod.rs:40-44`. Harmless today; a future pyenv test running `-m pip` without `current_dir` could make it fail falsely.
- `src-tauri/tests/pip_environment.rs:122-125`, `an_install_cannot_be_redirected_outside_the_environment`: the `target` folder is not emptied between cases, so after one leak every later case is also reported. Diagnostics only; each case is still caught by its own import check.

Candidates (outside the list):

- An inherited `PIP_PYTHON` still reaches other pip calls: `ensure_env` (`src-tauri/src/pyenv.rs` ~431-440, `python -I -m pip --version` through `python_command`/`clean_python_env`) and `pip_list`. `PIP_PYTHON=/other/python python -I -m pip --version` exits 1, so first start with that variable set probably cannot create the environment (`ensure_env` not run with it). Fix: drop it in `clean_python_env` and in `pip_list`.
- `packages::pip_list` (`src-tauri/src/packages.rs:135-160`): with `PIP_QUIET=1` in the user's environment pip prints nothing, the JSON parse fails and the Packages panel shows an error. Fix: `env_remove("PIP_QUIET")` or pass `-v`. Not in known-issues.md.

## Step 8 lane 7 tracer: status and candidates

Closed: TR1 (`local_trace` returns quietly for an empty stack or a frame that is not the top), SI1 (a `for` or `async for` over a class iterator records no loop-ending StopIteration or StopAsyncIteration row, decided at the raise offset).

Parked: SV9 on `wip/step8-lane7-SV9`, not closed.

Open:

1. Gate fails on the SV9 branch: `src/viz/export.test.tsx` "every card is mounted at scale 1 while the world is rendered, and the view comes back after" times out (30000 ms; the file took 51926 ms) on the loaded host. No frontend file was changed.
   - Skipped SV17 (needs SV9).
   - Skipped TS1 (needs SV17).

Minor findings:

- `tracer.py` `local_trace`: the comment on the empty-stack guard names 3.11 and the throw into a delegating generator; the second guard (return when the frame is still not the top after `_sync`) has no comment. Both come from the same cause (a resumed frame that got no call event), and the second also drops events that used to be recorded under the top entry on every version. The comment should cover both.
- `tracer.py` `ends_loop` and `ends_iteration` hide more than Q27 names. `ends_loop` does not check that the frame is a `__next__` or `__anext__`; the widened `ends_iteration` swallows every StopIteration with a traceback that reaches FOR_ITER. Example: `def f(x): if x == 2: raise StopIteration` with `for y in map(f, [1, 2, 3])` stops silently after 1 and shows no row (2 caught rows before); same for `map(lambda x: (x, next(it)), xs)`. Fix: require `frame.f_code.co_name in ("__next__", "__anext__")` in `ends_loop`, and consume a StopIteration with a traceback at FOR_ITER only when the frame that raised it was one of those.
- A `__next__` that raises through a helper (`self._stop()` raising StopIteration) still leaves rows: the raise in the helper and its arrival in `__next__` (2 rows for a two-item loop, 3 before); only the row at the `for` is hidden. `ends_loop` requires `tb.tb_next is None`. Not in `docs/known-issues.md`.
- On 3.9 and 3.10, `has_handler` scans the whole function for `try` or `with` (no block table), so a `__next__` with any `try` keeps the loop-ending rows; 3.11 and later decide at the raise offset. Conservative (the row stays); not in `docs/known-issues.md`.
- No test covers `Entry.ends_loop` in `_on_return` (no return value for the skipped frame): reverting the line keeps the tracer suite green. Add `[c["ret"] for c in t.calls() if c["func"] == "__next__"][-1] is None` to `test_a_for_over_a_class_iterator_leaves_no_exception_rows`.
- `test_a_stop_iteration_caught_by_the_students_own_try_is_still_recorded` asserts `outcomes() == {"StopIteration": [1, 1, 1]}`: the rows are caught (the value is the `caught` flag), but the point says "one, caught"; a class iterator gives 2 rows (the raise in `__next__` and its arrival in the module), the empty list iterator 1. Wording gap only.
- The 3.10 flake (one failure in the first tests of a run, not reproduced in 4 reruns) looks like load noise. Other load-noise failures seen in this lane's gates: `test_encoder.py::test_snapshot_cost_stays_bounded_with_many_retained_objects` (slowest snapshot under 20 ms), `test_protocol.py::test_missing_entry_is_an_error_with_a_real_stderr_diagnostic` (the harness reads stderr in a separate thread, so `r.stderr` can be read before the line arrives), and the vitest timing tests `layout.test.ts` (N2, 250 ms) and `export.test.tsx`.

Candidates (outside the list):

- On 3.11 the trace leaves out the rest of `outer` after the TR1 throw: CPython 3.11 resumes `outer` without a `call` event, so its `line` and `return` events now reach `local_trace` for a frame that is not on the stack and are ignored (23 steps; 3.10 has 26, 3.12 has 28). Status and output are right. Follow-up: push an entry for such a frame, as `global_trace` does for a call; otherwise list it in `docs/known-issues.md`.
- C consumers of a class iterator (`list(C(2))`, `sum(C(3))`, `a, b = C(2)`) still leave a caught StopIteration row, as the caller is at a CALL, not FOR_ITER. Q27 covers `for` only; hiding them is a product decision.

## Step 8 lane 8 CI and release: status and candidates

Closed: RL8 (smoke without Python, runtime copy removed per run; dry run 48062501037 green with the "no Python" line in every smoke log), RL9 (`timeout-minutes` on every job, SHA pins in `release.yml`, tauri-driver version in the cache key; `ci.yml` run 48071113135 green), RL10 (`cleanup` job; dry run 48108980221 showed `cleanup: deleted the draft`).

Parked: NO1 on `wip/step8-lane8-NO1` on a requirement conflict. CONFLICT: five Rust crates that ship in the app are licensed MPL-2.0 (not permissive): `option-ext` (via `dirs-sys`, `dirs`, `tauri-plugin-updater`) and `cssparser`, `cssparser-macros`, `dtoa-short`, `selectors` (via `dom_query`, `tauri-utils`, `tauri`). All are unmodified transitive dependencies of Tauri and cannot be dropped. No GPL or LGPL package is linked without a permissive alternative (dual-licensed crates such as `r-efi`, MIT OR Apache-2.0 OR LGPL-2.1-or-later, can be used under MIT); the npm side only has `(MPL-2.0 OR Apache-2.0)` among non-dev packages. Proposed option: accept MPL-2.0 for these crates (file-level copyleft, compatible with an MIT app that uses them unmodified); `THIRD-PARTY-NOTICES.md` already names the five and links the licence text. The alternative is dropping the Tauri and updater features that pull them in. NO1 is otherwise implemented and its gate passed: new `THIRD-PARTY-NOTICES.md`, `scripts/notices.mjs`, `scripts/notices.test.ts`; changed `src-tauri/tauri.conf.json`, `scripts/prepare-resources.mjs`, `scripts/check-bundle.mjs` (fails an installer without the file and logs `THIRD-PARTY-NOTICES.md present`), `scripts/check-bundle.test.ts`, `scripts/config.test.ts`, `README.md`, `.gitignore`, `src-tauri/src/lib.rs` (resources test). The three acceptance tests failed before and pass after. No release dry run was made for it and no real installer was built, so the per-installer log line is not yet confirmed.

Skipped: RL11 (needs NO1); SV18 (needs RL11).

Minor findings:

- `scripts/config.test.ts` `jobsOf` (describe "the workflows (RL9, RL10)") finds jobs with `^  [a-z][a-z0-9-]*:$`: a later job named with an underscore or a capital would be skipped silently and the timeout check would still pass. Compare the count with the job headers, or widen the regex.
- `.github/workflows/release.yml`, `cleanup`: the "no draft" branch greps the English text `release not found` of the gh CLI. A different wording in a later gh version fails the job (safe, but red). That branch has not run yet: the failed-leg run had a draft to delete, and no run showed the cleanup line after a fully green build.
- `.github/workflows/release.yml`, `smoke-linux`: the container is installed with `--no-install-recommends`, so it has no `ca-certificates` and the log shows `update check failed: builder error`, which a normal desktop would not show. A comment or `ca-certificates` on the apt line (it does not bring `python3` back) would avoid the confusion.
- `.github/workflows/ci.yml`, `e2e`: the versioned `actions/cache` for tauri-driver is redundant, because `Swatinem/rust-cache` already restores `~/.cargo/bin` (job log: `Cache not found` then `Ignored package tauri-driver v2.2.0 is already installed`), so `cargo install` has not been tried on a cold runner. The pin is still correct; the duplicate caching existed before.
- The RL8 and RL10 tests only check the workflow text; only dry runs prove behavior. `smoke-macos` starts the app with a PATH without `/usr/bin` (the Command Line Tools `python3` shim lives there), which no real Mac has; run 48062501037 passed on both macOS legs and no bare-name command was found in `src-tauri/src`, so it is only a risk of a false failure.

Candidates (outside the list):

- None. (The Linux smoke container has no `/dev/fuse`, `libfuse2` or D-Bus session; the AppImage run passed with `--appimage-extract-and-run`.)

## Step 8 lane 9 E2E and performance: status and candidates

Closed: PF1 (`src-tauri/tests/perf.rs`, release build, 971,144 steps), PF2 (`e2e/n2.spec.mjs`, N2 in the real app; `ci.yml` e2e step gets `STEPSCOPE_N2_SCALE: "3"`).

Parked: PF3 on `wip/step8-lane9-PF3`, on a requirement conflict.
- CONFLICT: the loose N4 budget of Q26 (the PRD 250 MB times 2, so 500 MB) is not a usable assertion on the real app. Idle memory in WebKitGTK measures about 500 MB (PSS 493-513 MB over several runs, RSS about 700 MB; web process 376 MB, app 116 MB, network process 20 MB), and the result flips between runs. N3 measured 0.85-0.96 s (under the PRD 2 s).
- Proposed option: keep the PRD figure of 250 MB and the open finding, but set the CI default for N4 to 3x (750 MB): the only change is the default of `STEPSCOPE_N4_SCALE` in `e2e/startup.spec.mjs`, from 2 to 3. Or move the question to the A-list entry on N4.
- The branch holds the spec, a `docs/manual-checks.md` section, a `docs/known-issues.md` entry, and `DBUS_SESSION_BUS_ADDRESS: "disabled:"` in `e2e/wdio.conf.mjs` (on this host the session bus stalls the start by about 30 s; not in the point's file list). Red at budget 0 was shown; green at N4 scale 3. The rest of the gate was not run.

Skipped: E2E1 (needs PF3), E2E2 (needs E2E1).

Minor findings:
- The run command `cargo test --test perf -- --ignored --nocapture` (point PF1, user action A3, MC3's manual-checks text) is a debug build, which `perf.rs` refuses on purpose (the first `get_timeline` takes about 2.5 s in debug). The A3 and MC3 commands need `--release`; the header comment of `src-tauri/tests/perf.rs:3` should say so too (the README and the panic message already do).
- `perf.rs` calls `trace::get_steps`, `find_step` and `get_timeline` directly (`:79`, `:147`, `:155`), not the `Run::query` and `Run::timeline` wrappers the commands use (`src-tauri/src/runner.rs:175`, `:209`), and passes `exception_done = true` (`:158`) although `fib.py` ends normally. The timing effect is negligible.
- The keyframe-interval mutant (x100) is red through the structural keyframe-distance and batch-length asserts; by timing alone it is red only at scale 1 (worst window 456 ms against 600 ms at scale 6). The `get_steps`-from-step-0 mutant is red by timing and by the structural check.
- PF2 `e2e/n2.spec.mjs`:
  - It steps back with ArrowLeft from End, the point says ArrowRight (equivalent for cached steps).
  - Its heap is heavier than the TDD 6.2 reference heap (instances also hold `next`, `prev`, `row`: about 2,400 arrows against about 620) so the mutant stands out; a failure at scale 1 on the reference PC (A3) does not prove the reference heap fails, and the header comment "the reference heap of TDD 6.2" is not accurate.
  - The arrow retargets every second step (150 of 300), and the check `changed >= (STEPS * RUNS) / 3` is looser than the exact 150.
  - The script timeout (100 s, `:74`) and mocha's 120 s limit (`wdio.conf.mjs:54`) are shorter than its comment ("minutes") says: on a slow engine (about 250 ms or more per step) the test times out before it prints the p95 numbers.
  - The mutant `measure(reuse && false)` (`Viz.tsx:404`) is red only at scale 3 or lower (93 ms against 48 ms at scale 3; 76-89 ms against 96 ms at scale 6). The point names scale 3.

Candidates (outside the list):
- `n2.spec.mjs` fails on a very busy host (load about 66-85, scale 3: median p95 303 ms; load about 74: 157 ms, which also fails at scale 6). The N2-NOISE rule names only the browser-check lines: a line `N2 in the app: ... p95 ... is not under ...` from `n2.spec.mjs` should be treated the same way. Do not change the budget.

## Step 8 lane 10 docs: status and candidates

Closed: SV20 (stale texts in docs, comments and the IPC contract; `scripts/docs.test.ts`), RD1 (`docs/release.md` for the A6 updater test and the A8 publication), DC3 (`dist-packages` in TDD 4.2, Q29).

## Step 8 lane 11 session restore: status and candidates

Closed: SF1 (the session is written before the window closes: `flushSession`, awaited by `requestQuit` and `quit`), SV4 (Run is refused while the tabs and the project are being restored; `restoreTabs` publishes tabs, active tab and project in one update and releases Run when it fails), SV8.

All points closed.

Minor findings:
- SF1: the close waits for the session write with no time limit (`src/controller.ts` `requestQuit`/`quit`, `src/session.ts` `flushSession`). Errors are caught, but if the plugin-store `set`/`save` call never settles, the window cannot be closed. A `Promise.race` with a timeout of about 1 s would keep the close guaranteed.
- SF1, `src/session.ts` `write()`: when `flush()` runs while an earlier write is in flight, a second `saveSession()` starts at once and only the newest `writing` is awaited, so nothing orders the two IPC sequences (the debounce could overlap the same way). `writing = writing.then(saveSession)` would order them.
- SF1: no test covers the async `onCloseRequested` handler in `src/App.tsx:69-70` (`await requestQuit()`, then `preventDefault`); the controller tests call `requestQuit()` and `quit()` directly, and the Tauri e2e and browser-check were not run for it.
- (fix8: SF2) SV4, `restoreTabs` in `src/controller.ts` now publishes with `set({ tabs, ... })`, which replaces the list that the old code appended to: a tab that the user creates or opens (Ctrl+N, Open, a recent file, a drop) while the restore still runs is dropped with the text typed in it. A probe holding `list_project_files` ended with `[["/p/main.py","x = 1"]]` where the old code kept `[null,"typed"]`. The window is short (the sequential file reads and the folder listing at start). Suggested fix: publish with a functional update that keeps the tabs that already exist, still in one update.

Candidates (outside the list):

- While the restore runs, the Run button and Ctrl/Cmd+Enter do nothing and show nothing: the button stays enabled, there is no message, and `TopBar`'s `runTitle` still names the visible tab. This follows the point ("refuse Run"); disabling the button while `starting` is pending would be the visible form.

## Step 8 SV9 side run: status and candidates

Closed: SV9 (`stop_tracing()` ends the monitoring callback and `settrace` as soon as `exec` returns, so an `atexit` callback adds no step after the uncaught one on 3.14), SV17 (a separate `lengths` dict detects the shrink of `OrderedDict` and of list and dict subclasses), TS1 (the H1 test compares each step's own text; a test of the limits 250 and 1000).

## Step 8 PF3 side run: status and candidates

Closed: PF3 (`e2e/startup.spec.mjs`, N3 and N4 on Linux; the `DBUS_SESSION_BUS_ADDRESS: "disabled:"` line in `e2e/wdio.conf.mjs` is harness-only and was approved by the coordinator, so the commit names it), E2E1 (`e2e/criteria.spec.mjs`, criteria 6 and 7 and the CSP listener), E2E2 (`e2e/project.spec.mjs`, criterion 4).

All points closed.

Minor findings:
- `docs/known-issues.md`, the entry "A 3.14 program that uses `sys.monitoring` tool id 4 collides with the tracer", is worded wrongly. `Tracer._watch` (`tracer.py:618-629`) takes the id only while the stack is 100 or more frames deep (`REARM_DEPTH`, `tracer.py:672-673`), and `_restart` frees it at the next function start below that depth (`tracer.py:635-639`). Measured on 3.14.10 with the test harness: `use_tool_id(4, ...)` at module level works, and the same call 150 calls deep raises `ValueError tool 4 is already in use`. The entry also omits the reverse case: a program that already holds id 4 makes `_watch` return on `ValueError`, so the C stack overflow guard is off for that run. Fix the wording only; no code change.
- `docs/release.md` A6 step 4 does not list what `scripts/prepare-update-test.mjs` needs: Node and npm, Rust, and a cached cargo registry (`npm install --package-lock-only` and `cargo update -p stepscope --offline`, `prepare-update-test.mjs:40-41`). With an empty `CARGO_HOME` it fails with `no matching package named flate2 found ... offline mode`. Add a prerequisites line (Node 22, Rust stable, `cargo fetch` in `src-tauri/` or `npm ci` first).
- `docs/release.md` A6 step 4 says the tag fails at the notes step without a `## 0.0.1` section in `CHANGELOG.md`, but not what to do when it is missing, and step 6 says only "as above". SV18 was not done in lane 8 (needs RL11), so the section is always missing. Tell the tester to add a short non-empty `## <version>` section before each commit (`release-notes.mjs` exits 1 on an empty one), until SV18 lands.

Candidates (outside the list): none.

## Step 8 lane 12 updater flow: status and candidates

Closed: UG1 (deb and rpm refused with `update_not_installable`, one update at a time, `busy()` reports an update), SV11 (the confirmed version is the one installed; a moved feed returns the new offer), SV5 (connect, idle and manifest deadlines), SV6 (`get_update_status` waits for the check of this launch), SV7 (an extracted AppImage is relaunched extracted), SV1 (`update_other_instances` on Windows; native run 48302269362 green on windows-2025 and macos-15).

All points closed.

Minor findings:
- `update::install_update` drops its `Updating` guard on return, before `finish_install` (`lib.rs`, command `install_update`) runs `runner.shutdown()`. In that gap `busy()` is `None`, so a `pip_install` or `start_run` can start and then be killed. Return the guard and keep it until `finish_install` has run.
- `update_running` is missing from the `pip_install` paragraph of `docs/ipc.md` (line 70), from the `pip_install` comment in `src/trace/types.ts:519` and from the `start_run` error list at `docs/ipc.md:176`. The text of `codes.install_running` (`en.json`, `it.json`) says "A package installation is running", which is wrong when the other job is an update.
- `src-tauri/tests/updater.rs`, `serve_stalled_package`: the comment says the server's last read ends when the client gives up; in fact `server.join()` blocks the runtime, so the read waits out its 5 s `LIMIT` and the test adds about 5 s to every run. The test asserts "within `LIMIT`", not "within the 300 ms idle deadline". Join after dropping the updater or through `spawn_blocking`, and assert the elapsed time against the deadline.
- A stalled download shows "The update failed: error decoding response body" (the plugin's `to_string()` drops the timeout cause). The `UpdateDialog.test.tsx` stall test uses the detail "operation timed out", which the backend never sends. The 15 s connect deadline and a slow healthy download that finishes have no test (checked against reqwest 0.13.5: `read_timeout` resets on each body frame, and `configure_client` applies to both `check()` and `download()`).
- `the_status_asked_while_the_check_runs_is_null_when_the_manifest_deadline_passes` does not test the bound in `update::check`: its updater uses `SLOW` (idle 5 s = `LIMIT`), so the idle timeout ends the check first, and replacing the `tokio::time::timeout` with a plain await keeps all four `the_status*` tests green. Give that updater idle and connect deadlines longer than `LIMIT`. The doc comment of `Deadlines::manifest` (`update.rs`) does not say the check at start uses it too.
- Unbounded waits: the `lib.rs` test `get_update_status_asked_while_setup_check_runs_returns_what_it_finds` has no limit on the server's `accept` and on `call`, so a regression hangs it. In production `Status::wait` stays pending for the launch if the spawned `check_at_start` task panics; a drop guard calling `finish(None)` would close it (the user only loses the badge).
- SV7: no test drives `finish_install` with a closure that builds `extracted_relaunch` and checks the run has ended, so reverting `restart_app` to `app.request_restart()` keeps every test green. The spawn-and-exit path of `restart_app` has no test. It starts the new process before `app.exit(0)`, where Tauri's restart starts it after the event loop ended; no state that breaks was found (two instances on one data folder are supported).
- SV1: `other_instances_now()` and its call in `install_update` (`lib.rs`) have no test on any OS; the Windows CI test covers `windows::processes()` plus `other_instances`. The `UpdateDialog.test.tsx` tests for a stalled download and for `update_other_instances` pass without the fix (the dialog already re-enables Later and Install after any rejection); they only pin that behavior.

Candidates (outside the list):

- `UpdateDialog.tsx`, `install()`: when a new offer comes back only the title and notes change; the focused Install button was disabled meanwhile, so focus is probably lost and nothing announces the new version. A later UX pass could return focus to Install and announce it (Q12 specifies no message).
- Decide whether to remove `x86_64-pc-windows-gnu`, which the SV1 run added to the shared Rust toolchain with `rustup target add` without asking (`rustup target remove x86_64-pc-windows-gnu`).
- A6 on Windows with two real windows, and the packaged no-FUSE 1.0.0 to 1.0.1 check (SV7), are still to be done after the run.

## Step 8 NO1 side run: status and candidates

Closed: SV19 (README for 1.0.0 with the glibc minimum), ET1 (`src/viz/export.test.tsx`: 40 lists of 20 items instead of 400 of 60; 2.75 s idle and 4.55 s with 16 burners, from 14.1 s and 23.7 s). All points closed.

Minor findings:
- SV19, `scripts/readme.test.ts`: the dated-heading tests ("a heading with the publication date is the 1.0.0 section too (A8)" and the malformed-date case) only exercise `section100`, a helper defined in the test file. They are fixtures, not before/after tests, and they do not run `scripts/release-notes.mjs` (which already accepts dated headings). The real CHANGELOG test goes through the same helper, so it does accept `## 1.0.0 - <date>`.
- SV19, `README.md:5`: "Status: version 1.0.0, the first release." goes stale at 1.0.1 and no test catches it (the test only rejects `/in development/`). A version-free line (for example "Status: released; see the latest release") would not. Cosmetic.
- ET1: under a harsher load (vitest at nice 10 against 16 burners at nice 0) the new file takes 13.1 s (16.2 s wall), above the 10 s target but far under the 30 s timeout; before the fix both export-mode tests timed out at 87 s in that setup. That setup is not the one the point names.

Candidates (outside the list):

- `src-tauri/tests/trace.rs`, `an_atexit_callback_after_an_uncaught_deep_recursion_leaves_the_uncaught_step_last` (helper `python_3_14()`): it returns as passed when `uv python find 3.14` finds nothing. The `rust` job of `.github/workflows/ci.yml` and the cargo test of `native.yml` install neither uv nor CPython 3.14, so in CI it only prints `skipped:`. The 3.14 pytest test covers the tracer fix in CI.
- `tracer/tests/test_encoder.py`, `test_an_object_hidden_past_the_preview_dies_with_the_clear_of_its_container`: the bound `freed_at <= after + 1` is as loose as before (`Gone.step` stays at the last step after the loop, so it only checks the free happens before `hidden_item_program` returns). Fix: record `clear_step` inside `hidden_item_program` and assert `freed_at <= clear_step + 1` (with the fix `freed_at` is 152 for every container). The temporary-directory test is a real tightening.
- `tracer/tests/test_recursion.py`, `test_the_depth_that_refuses_a_new_limit_of_250_and_1000_is_the_native_one`: the `limit - 50 if limit > 200` branch (`tracer.py:446`) only runs on CPython 3.9.0 to 3.9.9. The CI leg and the gate use 3.9.25, so there the test only checks the `mark = limit` path; the `limit - 40` mutation is red only on 3.9.0 to 3.9.9 (checked on 3.9.0 and 3.9.7). A comment in the test or an optional 3.9.0 leg would keep the branch from going untested in CI.

Candidates (outside the list):
- None.

- N4 measures about 500 MB PSS (about 700 MB RSS) in WebKitGTK against the PRD 250 MB (release build: 501 MB; N3 about 0.85-0.9 s). The CI budgets are the PRD figures times 3 (6000 ms, 750 MB); the known-issues entry stays and the Q26 decision on the PRD figure is still the user's (open item of the checklist).
- `e2e/startup.spec.mjs`: `memory()` skips a process whose `/proc` files it cannot read, so an unreadable WebKit child would make the PSS total too low (not the case as root or as the CI user; the per-process line in the log shows what was counted). `processStart()` assumes 100 clock ticks per second. The header comment and `docs/manual-checks.md` say "a debug build", but `STEPSCOPE_E2E_APP` can point to a release binary.
- `e2e/criteria.spec.mjs:72-85`: the CSP listener exists only after the page has loaded, so a break of `script-src`, `style-src`, `font-src` or `connect-src` at load time stays green. Only `worker-src` is covered, through the spec's own blob and same-origin worker probes. The app's Monaco worker is a same-origin file (`src/monaco.ts:7-11`), so the "without `blob:`" mutant is red because of the probe, not because the app needs `blob:`. WebKitGTK WebDriver has no preload hook.
- `docs/manual-checks.md`, section `project.spec.mjs`, step 4: the frames are listed as `a`, `ping`, `b`, `pong`; the real nesting starts with `b`: `b`, `pong`, `a`, `ping`, ... (the deepest step shows `["b","pong","a","ping","pong","ping"]`). The wording should be corrected.

Candidates (outside the list):
- `docs/known-issues.md:28` ("No end-to-end check of the window") is out of date after the WebdriverIO specs and E2E1, apart from the load-time CSP gap above. The docs lane (MC3/RD1) should update it; it is not in the file list of E2E1.

## Fix 8 lane A: Rust tests, updater and packaging: status and candidates

Closed: ETX1 (one shared `write_executable` that a child `sh` runs, so the test process never holds the write descriptor; stress test `tests/exec_busy.rs` failed 20/20 before and 0/20 after), CA1 (`ca-certificates` in the deb and rpm `depends` and in the `smoke-linux` apt line), UG2 (`install_update` keeps the `Updating` guard until `finish_install` and `restart` have run), UG3 (a timeout in the plugin error chain is `update_failed` with `reason: "timeout"`, translated in en and it).

All points closed.

Minor findings:
- CA1, left to the release dry run (nothing local covers them): `dpkg-deb -I` must show `ca-certificates` in Depends (no deb was built), and the `smoke-linux` log must no longer show `update check failed: builder error`. The `smoke()` function in `release.yml` only greps stderr for `GLIBC_` and `error while loading shared libraries`, so the run passes either way and someone has to read the log. The smoke apt test in `scripts/config.test.ts` is a source-text regex.
- UG2: `update::install_update` (`src-tauri/src/update.rs`, the `begin_update().map_err`) still maps `Busy::Install | Busy::Update` to `install_running`, so a second `install_update` during an update shows "A package installation is running". Not reachable in the UI (the dialog disables Install while installing). Map `Busy::Update` to `update_running` and update the `install_update` text in `docs/ipc.md` and `src/trace/types.ts`.
- UG2: no test checks that `install_update` itself ends the run before `restart`; every `install_update` test passes `|| {}`, and replacing `finish_install(runner, restart).await` with a plain `restart()` keeps all 27 updater tests green. Check a side effect of the shutdown inside the closure of `nothing_starts_between_the_end_of_the_install_and_the_restart` (the run is gone, or a later `start` gets "the app is closing" once the guard is dropped).
- UG2: `docs/ipc.md`, `pip_install` paragraph: the new sentence "While an update is installed it rejects with ... `update_running`" follows the sentence about `start_run`, so "it" reads as `start_run`, and the paragraph's own list of `pip_install` rejections does not name `update_running`. Suggested wording: "`pip_install` and `start_run` (any interpreter) reject with `update_running` while an update is installed."
- UG2: the frontend test for `update_running` in `src/errors.test.ts` passes without the fix (the en and it texts already existed); it only pins them. `nothing_starts_between_the_end_of_the_install_and_the_restart` is `#[cfg(target_os = "linux")]`; Windows and macOS builds were not run for this point.
- UG3: the doc comment of `translateError` in `src/errors.ts` is now one very long line. The fallback order is now `codes.<code>.<reason>`, `codes.<code>_<reason>`, `codes.<code>`, so a future code that sends a `reason` without a key shows its generic sentence, not its `message` (`package_spec_invalid` still ends at `message`). `plugin_failed` also covers the manifest check, so a manifest timeout of the plugin shows "the connection timed out" too.

Candidates (outside the list): none.

## Fix 8 lane B: tracer: status and candidates

Closed: EN1 (the snapshot cost test times each snapshot with `time.thread_time()`, same 20 ms bound; mutation `SWEEP_CHUNK = 10**9` still fails it), SI2 (`ends_loop` requires a `__next__` or `__anext__` frame; a StopIteration at FOR_ITER is consumed only when it has no traceback or the frame that raised it is `__next__`).

All points closed.

Minor findings:
- `tracer.py` `ends_iteration` (FOR_ITER branch, ~108): the `co_name == "__next__"` test no longer recognises an iterator whose `__next__` is an alias of a method with another name. `multiprocessing.dummy.Pool(2).imap(abs, [-1, -2])` (stdlib `IMapIterator.next`, `__next__ = next`) and a Python-2 style student class (`def next(self)`, `__next__ = next`) now leave 1 and 2 caught StopIteration rows (0 before SI2). The point prescribes this check. A sturdier test is whether the raising code object is the iterator type's `__next__.__code__`; needs the user's decision.
- A `__next__` that raises through a helper (`self._stop()`) now leaves 3 caught rows for a 2-item loop (2 before SI2): the helper's frame is not `__next__`. The minor finding of "Step 8 lane 7 tracer" that says "only the row at the `for` is hidden" is out of date.
- `tracer/tests/test_encoder.py` `test_snapshot_cost_stays_bounded_with_many_retained_objects`: on Windows (`ci.yml:141`, windows-2025) `time.thread_time()` has a granularity of one clock tick (about 15.6 ms), so each reading is 0 or about 15.6 ms and the 20 ms bound is coarse there. It still catches the 60-150 ms mutant and a 2-5 ms snapshot cannot read above one tick, so it should not turn flaky. The comment in the test does not say so. No GitHub run was made to check it.

Candidates (outside the list):

- Other timing tests that still use wall time and may hit the same load flakiness (none failed in the lane's runs): `tracer/tests/test_encoder.py:101-107` (`test_one_snapshot_does_a_bounded_amount_of_sweep_work`), `tracer/tests/test_encoder.py:135-139`, `tracer/tests/test_state.py:1095-1097`. They could take the same `thread_time` switch if they fail in a gate.
- `map(lambda x: (x, next(it)), xs)` with `it` a class iterator: the row at the `for` is still hidden (the traceback's last frame is the class's `__next__`, called by `next()` inside the lambda); the result is `{'StopIteration': [1, 1]}` and the loop stops with no row at the `for`. Checking the first frame of the traceback (the frame FOR_ITER called directly) would cover this case and the `self._stop()` helper case.

## Fix 8 lane C: controller and settings: status and candidates

Closed: SF2 (a tab created, opened or typed into while the session restore runs is kept: `restoreTabs` publishes with one functional `set`), SD3 (Save sends only the fields changed from `start` and one args entry; `kv_update` takes an optional `merge` applied per key by `kv::update_merging`; a save that ends after Cancel/Esc is still applied to the store), RN1 (a vanished run target gives `errors.entryMissing` unless it was pinned and the active tab is another real file tab).

All points closed.

Minor findings:

- `src/components/SettingsDialog.tsx` `submit`, final `useApp.setState`: a save that resolves late always sets `settingsOpen: false`. If the user cancels during the save and reopens Settings before it ends, the reopened dialog is closed under them, and it showed the old values (`start` was read before the patch reached the store). The window is one `settings.json` write. Possible fix: a mounted flag, so `settingsOpen: false` is set only while this dialog is open, and the patch is applied in every case.
- `src-tauri/tests/kv.rs` (SD3): the new Rust tests fail without the fix only because `update_merging` does not exist (no compile). The end-to-end revert is shown by the dialog test "a window that loaded earlier does not revert what another window saved (SD3)" against the in-memory kv mock. The two-window case was not rerun under Xvfb.
- `src/controller.test.tsx` (RN1): only the pinned route is covered. A marked buffer that is not pinned and is reached through `run.entryTab` while a trace tab is active goes through the same condition (`pinned !== path`, so `entryMissing`) but has no test.

Candidates (outside the list):

- `src/controller.ts` `restoreTabs` (`...(project && { project })`) and `openFolder` (about line 249): if the user picks a folder with Open Folder while the restore runs, the restore publishes the saved project over it. Possible fix: keep `s.project` when it changed during the restore. Same narrow startup window as SF2.

## Fix 8 lane D: editor, panels and export: status and candidates

Closed: ED4 (exception hover fence opened with `text`; longest backtick run with `reduce`), PK2 (the Packages log follows its end when its tab is shown again), EX7 (a blurred `box-shadow` is dropped from the exported SVG, so WebKit draws no white rectangle or grey strips; browser-check section 22, WebKit only), EX8 (clamped multi-line values get `overflow: visible` in the export clone; `pinSingleLines` measures first and writes after; sub-point EX8.1: a value with more lines live than its clamp stays hidden). EX8 found that `pinSingleLines` and the rest of EX5 were not on main (step 8 lane 1, see "Step 8 lane 1 merge" below) and recovered the EX5 part of `src/viz/export.ts`, its unit tests and the 19b/19b2 checks from commit 9072a5b.

All points closed. (The lane's own status commit was empty; this section is written from the orchestrator's findings list.)

Minor findings:

- `src/viz/export.ts` `renderSvg` (about line 177): the `box-shadow:` rewrite runs over the whole serialized SVG, student text included. A value containing `box-shadow: 0px 1px 2px red` loses its text and the SVG no longer parses (the PNG fails to load). Only a program holding CSS-like strings hits it. Fix: rewrite only inside `style="..."` attributes, with a unit test.
- EX7: dropping every blurred shadow also drops the amber changed-value flash (F31) of a card exported within 600 ms of a step, and the 6% card shadow in Chromium exports. Multi-layer shadows are judged by the first layer's blur. No app shadow is multi-layer today.
- EX7: CI never runs browser-check section 22 (`ci.yml` installs only Chromium), so the guard runs only where Playwright's WebKit is installed.
- EX8: the clone keeps the fixed box height (html-to-image copies the computed height), so an extra line that appears in Firefox or WebKit is now drawn over the next row or past the card's bottom border instead of being clipped. A value of exactly the clamp's line count live gets `overflow: visible` too and can paint one line below its box when viewed in another engine. The acceptance value is 127 characters (only 126-128 reproduce at the 456 px card width), so the check can go stale after a width or font change; the 19b2 guard reads `overflow-y`, not the drawn position.
- EX8.1 depends on `range.getClientRects()` reporting the lines hidden by `line-clamp`; checked live in Chromium, Firefox and WebKit, but only Chromium runs it in browser-check.
- ED4: `src/editor/Editor.test.tsx` changed two exact-string assertions for the new fence. One unexplained `npm test` failure in one run passed on the next.

Candidates (outside the list):

- EX6, BC1, IN1 and SV15 of step 8 lane 1 are not on fix8 (only the EX5 part of `export.ts` was recovered here). See "Step 8 lane 1 merge" below.

## Fix 8 lane E: docs and scripts: status and candidates

Closed: MC3 (`docs/manual-checks.md`: acceptance criteria, performance on the reference PC, native checks, libraries, results table, the SV1 and SV7 update lines), PF4 (`--release` on every `--test perf` command, with a `scripts/docs.test.ts` check), RD2 (prerequisites of the A6 updater test in `docs/release.md`, the tool id 4 entry of `docs/known-issues.md`), TMP1 (README "Development" note on temp space and `TMPDIR`), ST8 (the status sections of step 8 lanes 1 and 11).

All points closed.

Minor findings:
- `docs/manual-checks.md`, "Performance on the reference PC" step 3: `STEPSCOPE_N2_SCALE=1 npm run browser-check` fails on the fresh checkout the section asks for, because `npm ci` installs only playwright-core and `scripts/browser-check.mjs` needs a Chromium headless shell (`chromePath()`, `:54-60`). CI installs it with `npx playwright-core install --with-deps --only-shell chromium` (`.github/workflows/ci.yml:91`); add that command after `npm ci`.
- `docs/manual-checks.md`, performance step 4: "with the bundled Python 3.13" is not what `scripts/bench/run_bench.py` does (`:21-30`): it times the system `python3` and the Python that `uv python find 3.13` returns, and applies the 10,000 steps/s bound only to the "uv 3.13" rows (`:17`, `:74`). Tell the tester to read those rows or the exit code.
- `docs/manual-checks.md`, "Native checks" item 8 (ArrowDown on the interpreter select in WebView2) is still conditional on IN1 having been dropped. IN1 was not dropped (Q32 was applied: the two buttons), so the select no longer holds "Custom path..." and "Refresh" as options (the review on fix8-e read `InterpreterSelect.tsx:48-49` and found them; check which tree is meant) and the condition cannot be settled by a tester. State whether the check applies and drop the condition.
- `docs/manual-checks.md`, "Results": no Ubuntu 24.04 row for the ordinary update (criterion 10, AppImage with FUSE), only "Update without FUSE"; A6 asks for Linux (AppImage) and Windows. Add the row.
- `docs/manual-checks.md`, "Acceptance criteria" intro: `env PATH=/nonexistent stepscope` cannot find the binary (the lookup uses the replaced PATH). Give the full path (`/usr/bin/stepscope` or `./Stepscope*.AppImage`).
- `scripts/docs.test.ts` (PF4 check): a line passes if `--release` is anywhere on it, so a prose line that quotes the old command and says `--release` elsewhere (`docs/plan-next-steps.md`, the FL-PF1 note) hides a stale command. A tighter pattern matches the command itself, for example `/cargo test(?![^`'\n]*--release)[^`'\n]*--test perf/`.
- `docs/known-issues.md`, the `sys.monitoring` tool id 4 entry: "the C stack overflow guard is off for that run" says more than the code does. `Tracer._on_call` (`tracer.py:681`) calls `_watch()` again on every call at depth >= `REARM_DEPTH` while `watching` is False, so the guard is off only while the program holds id 4. The text copies `docs/plan-next-steps.md` ("Step 8 PF3 side run").
- `README.md:67`: `TMPDIR=/var/tmp/stepscope cargo test` names a folder that may not exist, and `tempfile::tempdir()` returns NotFound then. Add `mkdir -p /var/tmp/stepscope &&` before it (a plain `mkdir` as root gives 0755, which the uid-65534 sticky-folder test can traverse).
- `docs/plan-next-steps.md`, the first bullet of "Step 8 lane 1 ... status and candidates" (ST8): it says `CellView` now calls `cellText` in `src/viz/values.tsx` and then that it still draws the raw text. The `values.tsx` change was in a review snapshot and is not in the merged code (`CellView`, `values.tsx:45-51`). Suggested wording: the dataframe and series estimate counts `\n`, `\r` and `\t` as 2 characters (`cellText`) while `CellView` draws the raw text, so the estimate can only be wider; a 0-d text ndarray is not escaped and its estimate has a fixed `[8]` width and 0 rows.

Candidates (outside the list):
- `scripts/docs.test.ts` reads every path of `git ls-files` with `readFileSync`: in a working copy with a tracked file deleted and not committed, the PF4 test fails with ENOENT instead of a clear message. All 324 tracked files exist now and CI checkouts are not affected.

## Fix 8 final checks

On the fix8 head cb9687b (all five lanes merged, each after a green full gate):

- Release dry run 48380280405: green (4 builds, the four smoke legs, latest-json, cleanup `deleted the draft dry-run-48380280405`). CA1: the deb's `Depends` is `ca-certificates, libwebkit2gtk-4.1-0, libgtk-3-0`, and smoke-linux now logs `update check failed: Could not fetch a valid release JSON from the remote` (no published release) instead of `builder error`. The first dry run, 48367402435, had `build (macos-15)` cancelled by GitHub before any step.
- native 48367359757: green (macos-15, windows-2025).
- CI 48367359783: every job green except `python (macos-15, 3.10)`, `(macos-15, 3.12)` and `(macos-15, 3.13)`, cancelled by GitHub in attempt 1 and again in attempt 2 (no runner assigned, no step run, no test failure). Under the user's decision of 9/12 (~19:00: the Mac checks are done by hand later), those three legs were not run on the fix8 head; the last green evidence for them is CI 48324747841, native 48324747401 and release 48324928058 on 0bdeabf. main was fast-forwarded to fix8.

## Step 8 lane 1 merge (found 9/12, fixed by the re-land)

The merge `ad8444d` ("Merge step8-lane1 into step8: SV10, EX5, EX6, BC1, IN1, SV15") took `step8-lane1` at 3de02dc, which holds only SV10. The lane's later point commits never moved the branch ref, so the lane-end commit a176a52 squashed EX5, EX6, BC1, IN1 and SV15 (11 files, +489 -82: `src/viz/export.ts`, `src/viz/Viz.tsx`, `src/components/InterpreterSelect.tsx`, `src/components/TopBar.tsx`, `scripts/browser-check.mjs`, their tests, two e2e specs, `docs/manual-checks.md`) and is on no merged branch. Those five points are not on main although step 8 reported them closed. Fix 8 lane D (EX8) recovered only the EX5 part of `export.ts` from 9072a5b. Every other point of step 8 and fix 8 has its commit on main (checked by subject). To do: re-land a176a52 onto main (resolving the overlap with EX7 and EX8 in `export.ts`, `export.test.tsx` and `browser-check.mjs`), full gate, CI.

## Step 8 lane 1 re-land: status and candidates

EX5, EX6, BC1, IN1 and SV15 are re-landed from a176a52 onto main: `export.ts` is main's own (EX5 already there, with EX7, EX8 and EX8.1), the EX6 tests were added to `export.test.tsx`, and browser-check keeps main's sections 19b2, 20 and 22 with SV15 as 21 and IN1 as 23. Gate green (browser-check: all 175 checks passed).

Minor findings:
- SV15/IN1, `InterpreterSelect.tsx` (the two `btn-icon` buttons) and `TopBar.tsx:181` (Settings): no `shrink-0`, so at 1000 x 640 in Italian, paused, with the long path and the badge the flex row squeezes them to 16 px (Settings 18 px, 25 px on main) instead of the 28 px of `size-7`. Icons show and the section 21 checks pass; cosmetic. Fix: `shrink-0` on the three buttons, so the select (`min-w-16 shrink`) and the status pill shrink instead.
- IN1/SV15: the two buttons cost the tab strip 60 px (243 px on main, 183 px now at 1000 px in English). It follows from Q32 and the 120 px minimum, so nothing to fix; in the worst case (long path and badge) the strip sits exactly at its 120 px floor (76 px on main) and the check has no margin.
- IN1: browser-check section 23 runs with a single option in the select, so ArrowDown x5 has nothing to move through and "the interpreter did not change" is a weak half. It still fails on main (3 options, the dialog opens). The unit tests cover the two actions as buttons that call the same handlers.
- SV15: the select keeps the accessible name "Python interpreter" and only its `title` carries the full path; the point asks for both, and browser-check asserts the title only.
- BC1: the literal mutation of the point (`FIRST_VIEW_MIN_ZOOM = 1.0`) does not turn the zoom checks red. Breaking Fit's default minimum does: the new inside-viewport checks fail where the old script shows no failure in sections 5 to 7.
- EX6: its tests are in `export.test.tsx`, not in `Viz.test.tsx` as the point names; they assert the specified behavior and fail on main.
- EX5: `export.ts` and its tests are identical to main, so there is no red-on-main run for it; EX7, EX8 and EX8.1 are unchanged.

Candidates: none.

## Fix 8b lane A: release: status and candidates

Closed: S8-1 (update URLs rewritten to github.com/releases/download in the latest-json job, rejected by check-latest-json when they use api.github.com), S8-5 (notices name the CPython licence path of Linux, macOS and Windows). All points closed. The rewrite on a real draft is left to the fix8b release dry run.

Minor findings:
- S8-1, `scripts/latest-json-urls.test.ts` (`NAMES`, lines 13-20): the two macOS names are invented (`Stepscope_aarch64.app.tar.gz`, `Stepscope_x64.app.tar.gz`); the dry run 48380280405 log (line 1222) shows `Stepscope_1.0.0_x64.app.tar.gz`. The script reads names from gh, so its behavior is right; only the test's claim of using the real id-to-name map is off.
- S8-1, `scripts/check-latest-json.mjs:28`: matches the prefix `https://api.github.com/`, not the host, so `https://api.github.com:443/...` or another letter case would pass. tauri-action never writes those; `new URL(entry.url).hostname === "api.github.com"` would match the point's wording.
- S8-1, `scripts/latest-json-urls.mjs:19`: an api.github.com URL not ending exactly in `/releases/assets/<id>` (for example with a query) is treated as already direct and left unchanged. The next step, check-latest-json, still rejects it, so nothing bad is published; only the error comes from the second script. Skipping only non-api.github.com URLs would report it in the rewrite.
- S8-5, `scripts/notices.test.ts:81`: asserts one exact sentence fragment, so any harmless rewording breaks it. Optional: assert the two path tokens separately.

Candidates: none.

## Fix 8b lane B: editor messages and session: status and candidates

Closed: S8-2 (hover bundled, SyntaxError line in the Console and the pill title, F8 keys unbound), S8-3 (no session write during the restore), S8-4 (test-setup stops a leaked session record). All points closed.

Minor findings:
- S8-2, bundle size (the point asks for it; `npm run build` with and without the hover import): index JS 695.24 kB to 1,013.09 kB (gzip 211.23 to 290.91 kB), index CSS 57.26 to 98.60 kB, `editor.api` 2,792.33 to 2,800.96 kB, new `codicon-*.ttf` 154.52 kB, whole `dist` 4,753,541 B to 5,275,885 B (about +522 kB, +11%, about +83 kB gzip of JS). The hover pulls in gotoError, codeAction and the markdown renderer, and the index chunk imports `editor.api` statically, so all of it loads at startup. The first report quoted only `editor.api` (+8.6 kB), which was wrong. The known-issues line "dist went from about 15 MB to about 4 MB" is now about 5.3 MB.
- S8-2, `src/monaco.ts`: `void loader.init().then(... editor.addKeybindingRules(...))` has no `.catch`. If the rules ever throw (a Monaco upgrade renames a command), the result is an unhandled rejection with no log, and F8 / Shift+F8 in the focused editor would open Monaco's English-only problem peek again. Only browser-check section 24 would notice. A `.catch` that logs, or a comment naming section 24 as the guard, would make it visible.
- S8-2, browser-check section 24 and the e2e spec: the e2e marker check passes even without the hover import (the squiggle was already drawn); the hover message is checked by section 24 only.
- S8-4: while a reviewer ran the scratch delay copy, the 400 ms line was briefly visible in the shared `SettingsDialog.test.tsx`; the final working copy has no leftover edit.
- Not this lane: the only e2e failure seen by the tests expert was `n2.spec.mjs` "a cached step that retargets an arrow updates in under 96 ms (p95) with 621 objects in view" (N2 timing, PF2's).

Candidates: none.

## Fix 8b lane C: tracer: status and candidates

Closed: S8-6. All points closed.

- S8-6 regression in a rare case (`tracer/stepscope_tracer/tracer.py`, `only_reraises` and `has_handler`): on 3.11+ the exception table is flat, so the cleanup block that `only_reraises` ignores is itself covered by the entry of any enclosing try or with. When the converting `try ... except IndexError: raise StopIteration` sits inside an outer handler that swallows StopIteration (`except StopIteration: item = None`, or `with contextlib.suppress(StopIteration)`), `has_handler` returns False, `ends_loop` marks the raise as the end of the loop, but `__next__` catches it and returns. The student's caught StopIteration row is lost and that `__next__` call has no return value (checked on 3.11, 3.12, 3.14). Fix: when an entry's target only re-raises, look up the entry that covers that target and repeat, so a real enclosing handler still counts; add a test with a nested try whose outer clause catches StopIteration (its rows stay, the call keeps its return value). An outer finally, or a with that does not suppress, is already correct. Minor: not ordinary student code.

Candidates: none.

## Cleanup L1: Rust backend: status and candidates

Closed: C1-1 (one `coded`, tauri-plugin-os removed, direct install result, one closing text), C1-2 (`tree::contained` and `CREATE_NO_WINDOW`, pip_install uses `busy_of`, shared `last_line`; native.yml run 48503419181 passed on Windows and macOS), C1-3 (shared read-only connection, test-only wrappers moved to the tests, shared test helpers). All points closed.

Minor findings:
- C1-1, tauri-plugin-os: the "manual launch of the app" check was not done (headless host). tauri-build validated the capability file without `os:default`, and nothing in src, scripts, e2e or src-tauri/src mentions the plugin, so behavior is unchanged. A real launch, or the e2e or native run, is the definitive check.
- C1-3, `src-tauri/src/kv.rs:41`: the merged doc comment of `update_merging` has one line of about 150 characters (others wrap at 100). Cosmetic; rustfmt passes.

Candidates: none.

## Cleanup L2: tracer: status and candidates

Closed: C2-1, C2-2, C2-3. All points closed.

- C2-2, P6 (`tracer/stepscope_tracer/store.py:120-124`): the full traceback text is now built inside `with self.lock` in `Store.add_exception`; before, it was built before the lock was taken. The background committer (`tracer.py:993-1007`) takes the same RLock, so it can wait while a traceback is built. This happens only for the first row of a group, it is pure string building with no program code, and the output is the same. Nothing needs to change.
- C2-2, P6: the plan's micro benchmark (`traceback_text` calls per unwind) was not measured. The new test `test_the_full_traceback_text_is_built_only_when_it_is_stored` checks the same property: the full text is built once per group.

Candidates: none.

## Cleanup L3: frontend app: status and candidates

Closed: C3-1, C3-2, C3-3, C3-4, C3-5, C3-6, C3-7. All points closed.

- C3-1 candidate, `src/interpreters.ts:19-25`: a private `dirName` repeats the root-aware logic of `src/lib/path.ts`. A later point could import it from `@/lib/path` so the two cannot drift apart (outside this lane's file list).
- C3-1, TopBar run target: an empty-string `project.entry` used to give no target (title "Run"); now it falls through to `runnableTab`. An empty pinned entry cannot occur in practice.
- C3-2, `Problems.tsx` copy handler: it now reports a missing clipboard one microtask later (`void copyText(text).catch(report)`). Same text and store field, not visible to a user.
- C3-2, test placement: the D3 `test.each` sits in `src/controller.test.tsx` inside "a folder opened as a project (F3)" (~line 1444), but it is about `readRecent`. Cosmetic.
- C3-3 candidate, `src/settings/defaults.ts`: `DEFAULTS` is mutable and the store's initial `args` is the same object. Nothing mutates it today; type it `Readonly<Settings>` or freeze it to guarantee that.
- C3-3, existing import cycles (not from this point): `trace/client.ts > trace/mock.ts` and `controller.ts > runIo.ts`.
- C3-4, `controller.ts` `restoreTabs` (~line 85): `texts[i] as string` is a cast. Building the tabs inside the parallel callbacks would break the id order; a typed alternative is `.then((text) => ({ path, text }), () => null)` plus a type-guard filter.
- C3-4, `discardTrace` (~line 796): `stopPlay()` now runs after the synchronous part of `cancelLaunch()` (the plan's order). The two do not touch each other's state; only the order of two intermediate store updates differs.
- C3-4, the claim that the S5 test fails with the guard disabled ("expected 2 to be 1") was not re-checked by the tests reviewer.
- C3-5, `src/trace/mock.ts`: `QUERIES` is the single table for the 11 query commands, but the hand-written `QueryCommand` union must stay in sync with it. `tsc` catches a mismatch.
- C3-6, `src/App.boundary.test.tsx:100`: the test name says "only the boundaries reset" but it only checks that the TopBar and Problems render counts stay equal. The Viz reset is covered by "the fallback resets on the next step"; no test covers a bottom-panel fallback resetting on the next step (a verification gap, the code is equivalent).
- C3-6 measured (280 cached steps, Chromium, recursion, Packages tab opened once): App, TopBar, InterpreterSelect, LimitBanner, GoToDialog, BottomTabs, Problems and Packages went from 280 renders to 0; CallTree from 280 to 104. Step p50 1.9-2.1 to 1.5-1.6 ms, p95 3.3-3.8 to 2.6-2.9 ms.
- C3-7 (U12), stacking: the update dialog now sits in App's dialog list before CloseDialog, ConflictDialog and QuitDialog. Every Modal is `fixed z-50`, so one of those opening while the update dialog is open now draws above it (before, it was hidden under the update backdrop while already holding the keyboard). It matches the other App dialogs and is the better order.

Candidates: only those marked "candidate" above.

## Cleanup L4: visualizer, timeline, browser-check: status and candidates

Closed: C4-1, C4-2, C4-3, C4-4, C4-5. All points closed.

- V17 EX6 (`src/viz/export.test.tsx:252`): `await vi.advanceTimersByTimeAsync(2500)` runs outside `act`, so the test prints "An update to Viz inside a test was not wrapped in act(...)" (it still passes). Fix: `await act(() => vi.advanceTimersByTimeAsync(2500))`.
- V17 EX6: the test takes about 300-700 ms, not under 100 ms (baseline 1318-1404 ms); the cost is rendering the 40 cards, not the wait. It advances 2500 ms, not 1000 ms (to fail fast, not hang), so a `FRAME_LIMIT_MS` between 1000 and 2500 still passes; 3000 fails as required.
- D7 (`src/docs.decisions.test.ts`, `sources` helper of the D9 block): the corpus now also reads `docs/known-issues.md`, because the quoted "Layout memory is not bounded" was matched only by the deleted D3.7 guard. The "names exist in the code" check is a little looser: a stale name that still appears in known-issues prose passes.
- `src/docs.decisions.test.ts:1`: the header comment still says the file covers the PRD and TDD texts of Q8 and Q17; it now also holds the D3.1 and D9 checks.
- `src/timeline/Timeline.test.tsx`: the describe "go to step" now holds one test (the step counter); not renamed.
- C4-5 (`src/timeline/Timeline.tsx`, `stop`): it leaves `busy = true` and the stale `timer` set, so a refresher used again after `stop` never asks again. Production is not affected (Timeline is mounted once, a remount makes a new refresher); in dev Fast Refresh may keep the instance. Possible fix: `timer = undefined; busy = false;` in `stop`, with a test that needs an export (lint `react-refresh/only-export-components` rejects it today). "A later start works" was therefore not tested.
- `vite.config.ts:17` still sets `testTimeout: 30_000`, raised for the big-heap tests (V2) that now take under 1 s each. Outside this lane.
- `docs/plan-next-steps.md` (around line 3997) still names the dev-only bridge `window.__exportWorld`; after V5 it is `window.__export` (`exportWorld`, `renderSvg`, `renderPng`). Historical note, update or leave.
- `src/panels/Problems.tsx:76`: unused eslint-disable warning, already there, outside this lane.
- `scripts/browser-check.mjs`: section 19d (about line 1585) has `const corner = ...` indented 8 spaces instead of 4 (cosmetic). The header numbering is still partly out of order (12, 3c to 3g, 13, 14, 17). `arrowStartIn` keeps the last arrow that starts inside the card, as section 11 did; the old section 1d copy kept the first (same result on today's fixture).

Candidates: none beyond the bullets above.

## Cleanup before 1.0.0: deferred to after 1.0

Items of the approved cleanup plan (review of main 14909ea, approved by the user on 10/12) that are not done before 1.0.0. File:line were read on 14909ea: find the code by name if it moved.

- D1 (R3): remove the `get_exceptions` command from the IPC contract (option A, after 1.0; rewrite the Rust tests that use it as an oracle). It is never called by the product. Command in `src-tauri/src/lib.rs:234-237`, registered at `:459`; `ExceptionRow` and `get_exceptions` in `src-tauri/src/trace.rs:614-623,681-725`; tests in `lib.rs:708,841,899` and `src-tauri/tests/trace.rs` (13 calls); frontend `src/trace/types.ts:505`, `mock.ts:239`, `test-support.ts:42`; docs `docs/ipc.md:37,97,100` and `docs/TDD.md:251`. The command count in `every_frontend_command_is_registered` goes from 28 to 27.
- D4 (P16): one short-repr truncation rule for `brief` and `arg_repr`: use `brief`'s rule (cut before repr, huge-int guard) and regenerate the fixtures (`tracer/stepscope_tracer/tracer.py:189-201`, `tracer/stepscope_tracer/viewers.py:166-170`). It changes stored text.
- D5 (P17): one definition of the library folders, built from one list of sysconfig names that includes `platstdlib`, tested on all three OSes of the CI matrix (`tracer/stepscope_tracer/tracer.py:173-174` `LIBRARY_PREFIXES`, `tracer/stepscope_tracer/viewers.py:38-39` `LIB_DIRS`).
- D8 (B3, option a): take the Rust compile out of the CI frontend job. The rust job writes the `dump_trace_for_frontend` output with `STEPSCOPE_E2E_OUT=... cargo test --lib dump_trace_for_frontend -- --ignored` and uploads it as an artifact; `e2e.test.ts` reads it when the variable is set (`.github/workflows/ci.yml:17-40` frontend job and `:41-70` rust job; `src/trace/e2e.test.ts:57-62`). Option (b), a shared rust-cache key, is dropped.
- R4: cache the bundled-Python version probe per Runner (`src-tauri/src/pyenv.rs:395` and `:241-259`, `src-tauri/src/runner.rs:689-698`, `src-tauri/src/interpreters.rs:291`). Touches environment setup.
- P5: cache unchanged frames in the snapshot (`tracer/stepscope_tracer/encoder.py:687-702`, `tracer/stepscope_tracer/tracer.py:946-960`). Risk is high because of the reference-count checks.
- S18: read each project file once per Run (`src/controller.ts:581-591,611-613,672`).
- S19: cheaper weight estimate for the state cache (`src/trace/states.ts:78-92`).
- S21: move navigation and playback out of `src/controller.ts` (1022 lines: navigation `:807-975`, playback `:977-1022`). Risk is high.
- V21: move the pure arrow-routing geometry into `src/viz/route.ts` (`src/viz/Viz.tsx:76-127,285-322`). Do V1 first.
- U13: one source for "a dialog is open", taken from Modal (`src/App.tsx:45,65-66`, `src/components/Modal.tsx:6,22-25`).
- U14: shared throttled refresh for `calls.ts` and `Problems.tsx` (`src/panels/calls.ts:11,34-35,66-80,132-141`, `src/panels/Problems.tsx:19,45,49,65-77`).
- U15: woff2-only fonts, -438.8 kB in dist (`src/main.tsx:3-6` `@fontsource` imports, `vite.config.ts:9`).
- B16: `e2e/helpers.mjs` (waitFor, openFromRecent, consoleLines, counter) for the 16 specs (`e2e/*.spec.mjs`, e.g. `banner.spec.mjs:16,35-39`, `export.spec.mjs:15,27-32`, `input.spec.mjs:14,16,34-38`).
- B17: shared smoke-wait script for the release workflow (`.github/workflows/release.yml:158-186` smoke-linux, `:210-226` smoke-windows, `:255-273` smoke-macos). Risk is high.
- B18: type-check and lint `scripts/*.test.ts` and fix 17 tsc and 6 eslint findings (`tsconfig.json:20` include, `eslint.config.js:8` ignores `scripts`).
- B19: shared `tracerFiles()` for prepare-resources and check-bundle (`scripts/prepare-resources.mjs:13-20,31`, `scripts/check-bundle.mjs:92-97,107-108`, comment at `scripts/check-bundle.test.ts:28`).

### wip branches kept for review

The 16 branches of report B21 that hold one commit of their own (not in main by ancestry or patch-id). None is deleted here: the orchestrator deletes the merged ones after the merge. Each one parks a point of an earlier step; its open items are in the section of this file named by the commit message. The three marked "local only" exist in the repository clone but not on origin.

- `wip/fix8-c-end`: docs only, the "Fix 8 lane C: controller and settings: status and candidates" section (16 lines): closed SF2, SD3, RN1, with minor findings and candidates for `SettingsDialog.tsx` and `restoreTabs`.
- `wip/step5-lane4-S13`: S13 "The final uncaught bar stays visible under the cursor": `src/timeline/draw.ts` and `draw.test.ts`. Parked on a conflict.
- `wip/step5-lane4-S2`: S2 "Read-only tab switches keep Undo and never mark an untouched file as edited": `src/editor/Editor.tsx` and `Editor.monaco.test.tsx`. Parked on a conflict.
- `wip/step5-lane7-U3`: U3 "The selector lists the detected interpreters": `InterpreterSelect.tsx` and its test, `src/interpreters.ts`, `en.json`, `it.json`. Parked on a conflict.
- `wip/step5-lane7-end`: docs only, the "Step 5 lane 7 interpreter detection and E2E: status and candidates" section (14 lines): X1 closed, U3 parked, minor findings on `e2e/numpy-venv.spec.mjs`.
- `wip/step5-lane8-end`: docs only, the "Step 5 lane 8 package UI and E2E: status and candidates" section (18 lines): U4, U5, X2 closed, minor findings on `Packages.tsx`, `client.ts` and `e2e/packages.spec.mjs`.
- `wip/step5-lane9-end`: docs only, the "Step 5 lane 9 frontend viz cards: status and candidates" section (13 lines): W1, W2 closed, minor findings on ndarray sections and the N2 timing.
- `wip/step67-lane11-EH1` (local only): EH1 "Each E2E spec starts with empty settings and session": `e2e/wdio.conf.mjs`, `e2e/isolation-a.spec.mjs`, `e2e/isolation-b.spec.mjs`, one line of `docs/TDD.md`. Parked on a conflict.
- `wip/step67-lane18-end`: docs only, the "Steps 6-7 lane 18 Rust env, pip gating and env errors: status and candidates" section (12 lines): CA8, EC4 closed, minor findings on `pyenv.rs` `remove_dead_copies`, and two first-Run failures that still reach `start_run` as plain English.
- `wip/step67-lane4-ST1` (local only): ST1 "Settings module: schema, validation and persistence": `src/settings/settings.ts` and test, `src/store.ts`, `src/main.tsx`, `src/test-setup.ts`. Parked on a conflict.
- `wip/step67-lane8-UP1`: UP1 "Rust finds a newer version in a manifest": `src-tauri/src/update.rs`, `Cargo.toml` and `Cargo.lock` (updater plugin), `tauri.conf.json`, `src-tauri/tests/updater.rs` and test-only signing fixtures. Parked on a conflict.
- `wip/step67-lane9-H8` (local only): H8 "The state cache is bounded by an estimate of its bytes": `src/trace/cache.ts`, `states.ts`, `states.test.ts`. Parked on a conflict.
- `wip/step8-lane12-UG1`: UG1 "`install_update` accepts deb and rpm installs and two calls at once": `src-tauri/src/update.rs`, `runner.rs`, `pyenv.rs`, `lib.rs`, `src-tauri/tests/updater.rs`, `docs/TDD.md`, `docs/ipc.md`, `types.ts`, `en.json`, `it.json`. The commit is a "pi-extensible-workflows runtime snapshot".
- `wip/step8-lane7-SV9`: SV9 "On Python 3.14 an `atexit` callback adds steps after the uncaught exception": `tracer/stepscope_tracer/tracer.py`, `tracer/run.py`, tracer tests and `src-tauri/tests/trace.rs`. Parked at the gate.
- `wip/step8-lane8-NO1`: NO1 "No third-party notices ship with the app": `scripts/notices.mjs` and test, `THIRD-PARTY-NOTICES.md`, `check-bundle`, `prepare-resources`, `README.md`, `.gitignore`, `src-tauri/src/lib.rs`. Parked on a conflict.
- `wip/step8-lane9-PF3`: PF3 "N3 (start under 2 s) and N4 (idle RAM under 250 MB) are not measured anywhere": `e2e/startup.spec.mjs`, `e2e/wdio.conf.mjs`, `docs/manual-checks.md`, `docs/known-issues.md`. Parked on a conflict.

## Cleanup L5: dependencies, build, CI, scripts: status and candidates

Closed: C5-1 (unused dependencies and scaffold leftovers, D10), C5-2 (script and test cleanups, untracked tsbuildinfo), C5-3 (heap-memory test moved, separate vitest projects, process-only doc tests out), C5-4 (native.yml aligned with ci.yml), C5-5 (deferred items and kept wip branches recorded above). All points closed.

Minor findings:

- C5-1: `THIRD-PARTY-NOTICES.md` still lists the removed packages until the orchestrator regenerates it; no test compares it with the lock file. e2e and a before/after browser-check were not run for R2+B1 (the frontend bundle is byte-identical, so the risk is nil); the gate covers browser-check.
- C5-2 B5: the file got about 0.45 s faster, not the 4.5 s of the plan.
- C5-2 B8: the negative case for a malformed date (`## 1.0.0 - soon`) is gone, as the plan accepts; `release-notes.test.ts` covers the dated and prefix cases.
- C5-2 B11: a real `npm ci` and the full `npm run e2e` were not run (only `npm ci --dry-run` and the n2 spec); the gate covers them.
- C5-4: no speed gain is measured yet (11m28s on windows-2025, 6m36s on macos-15, against 9-11 min and about 6.5 min before). The run was the first on its branch, so the rust cache was only saved. Compare again on a second push or a run on main.
- C5-5: the intro of "wip branches kept for review" says the open items are in the section named by the commit message, but no commit message names a section. Most of that work probably landed on main another way: `src/settings/settings.ts` (ST1), the H8 cache, `e2e/isolation-a.spec.mjs` (EH1), `e2e/startup.spec.mjs` (PF3) and `scripts/notices.mjs` (NO1) exist, and the five `-end` sections are already on main. The points are in this file at S2 `:1002`, S13 `:1029`, U3 `:1202`, ST1 `:1658`, UP1 `:1849`, H8 `:1901`, EH1 `:1999`. Check each branch against them before keeping it.
- C5-5: `wip/step67-lane11-EH1`, `wip/step67-lane4-ST1` and `wip/step67-lane9-H8` are not on origin (report B21 listed them as if they were). Do not run `git push origin --delete` on them.

Candidates (outside the list):

- PRD N7 (`docs/PRD.md:126`) still lists msi among the installers under the 40-60 MB budget, but `check-bundle.mjs` no longer accepts or budgets `.msi` and no build produces one (`tauri.windows.conf.json` targets nsis only). Dropping msi from the PRD wording needs the user's approval.

## Vizfix A: fixtures, geometry checks, CI: status and candidates

Closed: VA-1 (20 real-trace fixtures of the vizbugs programs, `fixtures/programs/*.py`, `scripts/gen_fixtures.py`), VA-2 (`scripts/viz-geometry.mjs` helpers and CLI, stubs `bc-layout.mjs`, `bc-routing.mjs`, `bc-pan.mjs` called from `browser-check.mjs`), VA-3 (Q8: the e2e n2 spec only reports its p95 in GitHub CI, `n2Failure` in `e2e/n2.spec.mjs`). All points closed.

Minor findings:

- `scripts/gen_fixtures.py:30` sets `os.environ["PYTHONHASHSEED"] = "0"` at import. `tracer/tests/test_fixtures.py` imports the module, so every tracer test child started by `harness.Run` (`harness.py:69` copies `os.environ`) runs with a fixed hash seed, unlike the app. Setting it only around `build()` keeps the fixtures deterministic without the leak.
- The 20 fixture names are listed twice, `VIZBUGS` in `scripts/gen_fixtures.py` and `VIZBUGS_FIXTURES` in `scripts/viz-geometry.test.ts`, and nothing checks that they match or that every `fixtures/programs/*.py` is listed. `VIZBUGS_FIXTURES` is also exported from a `*.test.ts` file, so a later import of it would run that file's tests.
- `scripts/viz-geometry.test.ts` checks the structure of the fixtures only, not byte-identical regeneration (checked by hand: two runs leave `git status` empty). A later non-deterministic fixture would not be caught there.
- `routeChanges` (`scripts/viz-geometry.mjs:210`) compares the path strings exactly. The `--pan 75` run on `lista_concatenata` reported 23 changed views, but the first change is float noise (`45.703125` against `45.7031223424387`, 3e-6 px); with Ctrl+G instead of ArrowRight the same sweep gives 0. The claim that the pan check found a real change is not shown, and a `bc-pan` section built on `panRoutes` would fail on this noise. Compare sampled points or numbers rounded to about 0.01 px, with a synthetic test where only float noise differs.
- The vitest case "browser-check lane modules" in `scripts/viz-geometry.test.ts` calls each stub with only `{ check }` and expects no check call: it fails as soon as a lane fills its `bc-*.mjs`. Keep the export-shape check and drop the call.
- The CLI counter `revisitDifferences` revisits with ArrowLeft, so it cannot see V12, which shows only after Go to step jumps (`jump` plus `revisitDiffs` with 40, 15, 30, 31, 30 on `ciclo_weakref_with` gives `[{step: 30, oid: "5", px: 280}]` on the current head). Add a jump-sequence option, or say in the header that the counter covers ArrowLeft revisits only.
- `jump(page, step, total)` waits for `^N/undefined` and times out after 30 s when `total` is missing, which is what `openTrace(..., { inject: false })` returns. Read the total from the counter, or throw at once.
- The port has no "every endpoint is on the right oid" probe (`badEnd` of `render.mjs`, needed by the P7 section) and no lane or column change probe (P1, "no card changes lane"). A quick check at `ciclo_weakref_with` step 30 found 0 wrong ends out of 10 arrows, so the world-coordinate alignment is right.
- The report-only branch of `e2e/n2.spec.mjs` (the "reported only" console line) is not covered by a test, and the real spec was not run under WebKitGTK or in a GitHub run with the switch.
- Two tests in `scripts/viz-geometry.test.ts` match source text by regex (the spec's use of `n2Failure`, the exact text and indentation of the e2e step in `ci.yml`): a harmless reformat breaks them.

Candidates (outside the list):

- `docs/known-issues.md:65` still says `e2e/n2.spec.mjs` runs in "CI at scale 3" and does not say that GitHub CI now only reports the p95 (Q8). Add "(report only in GitHub CI, Q8)".

## Vizfix P: pan and viewport: status and candidates

VP-1 (Q7: a drag pans from anywhere, Shift+drag selects, a pan leaves no selection; VP-1.1 touch capture), VP-2 (a pan ends on pointercancel and lostpointercapture) and VP-3 (the viewport never scrolls, Tab focus reveals by moving the camera, a mouse press does not) are closed. All points closed.

Minor findings:

- A plain press on a card or frame cancels `selectstart`, so a double or triple click there no longer selects a word. Q7 only asks for no selection on empty canvas and Shift+drag selecting. The TDD 6.2 sentence "Un doppio clic su una scheda non seleziona piu' una parola" and the `docs/known-issues.md` section "Visualizer pan and selection (Q7)" record it. Product call for the user: keep it, or in `onPointerDown` skip the cancel for `e.detail >= 2` on a card or frame.
- `src/viz/Viz.tsx` `onPointerDown` calls `removeAllRanges()` on every plain press in the viz, so a Shift+drag selection in a card is lost at the next plain click there. It follows "a pan leaves no selection".
- `src/viz/Viz.tsx` `pressed` is set on every pointerdown, right and middle buttons included, and cleared only by a window `pointerup` or `pointercancel`. A context menu or a press that ends outside the window (WebKitGTK, macOS) can swallow the `pointerup`: Tab then stops revealing controls until the next click (the scroll reset still works). Not reproduced (headless engines open no native menu). Fix: `pressed.current = e.button === 0` and clear it on window `blur`.
- `scripts/bc-pan.mjs` `checkStuck`: in WebKit the Shift+drag between two empty-canvas points selects nothing (13 of the 14 tries; Chromium selects 234 characters), and the check never asserts that a selection exists before the press, so the message "after 14 pans over a selection" is too strong. Assert `getSelection().toString() !== ''` after the Shift+drag and count only those tries.
- `scripts/bc-pan.mjs` `checkFocusReveal`: it does not assert that the zoom toolbar was found (`before.bar` null makes "toolbar moved === 0" pass), nor that a reveal happened (count the focuses where the translate changed, at least 1). The two `clip` cases inject `style.overflow = "clip"` themselves, so only the vitest test covers that the app sets it.
- `src/viz/pan.test.tsx`: the case named "a focused control at no edge (it is in view): the camera moves to bring it in" asserts that the camera stays. Rename it ("a focused control in view: the camera stays").
- `scripts/bc-pan.mjs` `checkTouch` runs in Chromium only (Playwright's WebKit has no CDP touch dispatch) and does not assert that the selection is empty after a touch pan; `docs/known-issues.md` says the pan checks run in Chromium and WebKit, which is not true of the touch part (WebView2, the touch platform, is Chromium).
- Not tested: the Windows WebView2 path of the stuck pan (OLE DoDragDrop through wry's IDropTarget, the plausible source of the reported glitch) and the black area of bug 2b, which was never reproduced. Native installers were not tried.

Candidates (outside the list):

- Merge: `scripts/viz-geometry.test.ts` (the `"bc-pan"` entry removed from the "checks nothing yet" module test) and `src/viz/Viz.test.tsx` (the box, variable and frame "does not pan" cases moved to `src/viz/pan.test.tsx`) were edited outside the lane's list, since the point needs both. The `bc-layout` and `bc-routing` lanes edit the same module list (trivial conflict), and lane R may edit `Viz.test.tsx`.
- In Playwright's WebKit (Linux, macOS) a Shift+drag that starts on empty canvas and crosses cards selects nothing, while Chromium selects their text; a Shift+drag that starts on text selects in both. Neither TDD 6.2 nor `docs/known-issues.md` says that a multi-card selection cannot start from the background there.

## Vizfix L: layout: status and candidates

Closed: VL-1 (P1, nearest relocation), VL-2 (P2, growth room for empty containers, none for tuples), VL-3 (P3, same step, same drawing), VL-4 (P4, continuity wins; decision Q3 = A).

Parked: VL-5 (P5, short containers lay out children in a column) on `wip/vizfix-l-VL-5`, on a requirement conflict:

> CONFLICT: with P5 as decided (Q5 = A), the existing browser-check section "P2 record_json: no card moves between consecutive steps" fails at app step 11. TDD 6.2.2 and known-issues are not updated. Which should give way: that P2 check, or the "dicts get no room to grow" rule? Proposed option: keep P5 as implemented and relax that one P2 check as described below.
>
> - Step 11 of record_json adds a second entry to dict oid 4 (`aggiungi_voto(studenti[1], "fis", 9)`). Dict 4 is a child of dict 3 and sits in the new column, at row 7, col 10, 3x3; its sibling list 5 is directly below at row 10. The dict grows from 3 to 4 rows, finds the cell taken, and moves under the P1 rule to row 10, col 7: 166.7 px, under MAX_MOVE (240). The failing line is `FAIL P2 record_json: ... (1 moves: 10:4:166.7)`; it is the only browser-check failure (the other 193 checks pass, routing and pan included). Replaying all 32 fixtures with and without the column rule, this is the only card whose corner differs.
> - A column packs siblings with no gap, so a dict that gains an entry is always blocked by the sibling under it; in the old row layout it was free. The move cannot be removed without adding product behavior: reserving a growth row for dicts contradicts the D3.5 rule and test "a dict gets no room to grow" (TDD 6.2.2) and changes the look of every dict; a gap between column children contradicts "rows 0, h, 2h"; changing the P2 check is forbidden by the point.
> - Proposed option: relax only the record_json P2 check: moves are allowed if they are at most MAX_MOVE and are a blocked card growing (P1). matrici keeps "0 moves", and the P2 vitest tests keep covering "the first item of an empty container moves nothing". Alternative, not recommended (it needs a user decision on the look and a TDD 6.2.2 change): reserve one extra row for dicts, like the room lists keep to the right.
> - On the branch: `COLUMN_MAX = 8` in `src/viz/layout.ts` (`walk`: a list, tuple, set or dict of at most 8 different children uses the column rule; more keep the row rule; nothing wraps), a `P5` describe block of 5 tests, the `:357` dict test and the `:565` chain test changed to more than 8 children (they pass on the base too), and the `P5` check in `scripts/bc-layout.mjs` (crossings of foreign cards at the V4 steps: matrici 4, hanoi 3, min_heap 6 on the base, 0 with the fix). Vitest 1739 pass; typecheck and lint green; the full gate was not run.

Minor findings:

- `src/viz/layout.ts`: the comment above the blocked-grower loop says "within NEAR_ROWS x NEAR_COLS"; the constants are NEAR_UP, NEAR_DOWN, NEAR_LEFT and NEAR_RIGHT.
- `src/viz/layout.ts` (blocked-grower loop): the right edge of the window is `Math.min(last.col + NEAR_RIGHT, Math.max(last.col, COLS - w))`, so a card never goes right past `COLS - w` and a card already beyond it (deep in a chain) cannot move right. TDD 6.2.3 and known-issues say "16 a destra" with no COLS limit: state the limit or follow the text.
- `docs/known-issues.md`: the timing of the 16 growing dicts changed from "12 ms per step (first step 0.5 ms)" to "3 ms (first step 1 ms)" in VL-1; confirm that the new numbers were measured.
- `scripts/bc-layout.mjs:68`: the P4 comment starts on the line of the closing brace of the P2 loop (`}  // P4: ...`). Cosmetic.
- `scripts/bc-layout.mjs`: the P1 "no card changes lane" check only counts moves into the column of a lane that a variable's card was first placed in. On the lane base it passes for descrittori_meta and banca (the card opens a new lane itself); only the 240 px check catches the V2 teleport there.
- `src/viz/layout.ts`: the unfit pass reserves every undersized home before growth in place (the point lists growth first). The reason (a grower must not take a younger grower's home) is in the code comment; the outcome the point asks for holds.
- `src/viz/layout.replay.test.ts`: the disjointness check `expect(cells.size === cells.add(...).size).toBe(false)` works because the left side is evaluated before `add`, and it calls `expect` once per cell. Count the duplicate cells and assert 0.
- `src/viz/layout.ts` `apart()` (VL-4) is quadratic when many chosen slots share a row band (it sorts by row only). A chain of instances laid out on one row, per step, base vs fix: 1000 nodes 3.1 to 6.0 ms, 3000 nodes 7.4 to 17.9 ms (over the 16 ms N2 budget), 10000 nodes 32 to 101 ms; the 621-object reference heap is not affected (1.29 to 1.10 ms). Fix: sort by (row, col) and sweep with a column check, or skip `apart()` when every chosen slot is the slot the oid held at the previous layout.

Candidates (outside the list):

- Lanes (VL-1): lanes come from each root's first remembered column, for the roots of the current step only, and a blocked grower that is a root becomes a lane for later new roots. In lru (steps 40 to 105) new nodes 11, 12 and 13 now open lanes on row 0 at (0,7), (0,11) and (0,15) instead of stacking at (6,6), (12,6) and (18,6); lista_doppia shows the same at col 4. TDD 6.2.2 says variables after the one that opened a lane "si impilano in quella corsia". Nothing overlaps; it matters only when lane 0 is full. Look at it when the lanes are touched again.
- `src/viz/layout.ts` (VL-4): the module-level `stamps` (a `WeakMap<Slot, number>`) and `clock` make the result of `layout(state, memory)` depend on hidden global state keyed by the identity of the Slot objects, while the file header says the layout is "Pure" and `Memory` is all the caller owns per run. A copy of the slots (structuredClone, JSON, a rebuilt `Memory`) drops every stamp to 0 and the contest falls back to the oid tie-break, which is the old "older wins" (V3 returns, with no error). Keep the stamp in `Memory` (a field of the remembered slot, or a map stored with it) and fix the "Pure" comment.

## Vizfix R: arrow routing: status and candidates

Closed: VR-1 (P6: `corridor` and `variableRoute` as pure functions in `src/viz/route.ts`), VR-4 (P9: corridor rules, never across the source's own text, V10).

Parked on a requirement conflict (the work is on the named branch, the open question goes to the user):

- VR-2 (P7, one track allocator), `wip/vizfix-r-VR-2`. CONFLICT: Q4 (6 px between tracks, finite tracks, "else a curve") makes the existing browser-check "no arrow of 60 small variables runs over a card that is not its own" unsatisfiable. About 24 routed arrows of 60 variables share the 96 px gap beside the heap, their runs overlap and go to different cards, and the gap fits 12 tracks at 6 px, so the rest are curves that cross cards. Proposed: keep Q4 and apply the two-line patch `/root/.cache/stepscope-work/vizfix/impl/vr2-browser-check-60.patch` to the shared check (it keeps the check for 30 variables and checks for 60 that every variable has an arrow). The shared `scripts/browser-check.mjs` is outside the lane, so it was left unedited; this check is the only red item of that gate. The point's "3 px from cards" and "3 tracks per gap, 6 px apart" cannot both hold in a 16 px gutter; the 2 px residual is a third track used only where an arrow has no other line. The one-line edit of `scripts/viz-geometry.test.ts` (the `bc-routing` entry of the "checks nothing yet" test) needs approval.
- VR-3 skipped (needs VR-2).
- VR-5 (P10, targets to the left), `wip/vizfix-r-VR-5`. CONFLICT (partly): the point wants no arrow over the `.viz-head` of a card that is not its target in aliasing. Arrows to a card on the left pass (58 of 58 fail on the base, 0 after), but 15 arrow-steps at 11 steps remain, all arrows going right from list and dict items through sibling cards on the row (aliasing 19: `listlen 2.item -> 6` over card 5). They belong to V4/P5. The check was scoped to targets on the left and prints the rest as not asserted. Decide: accept that scope until P5, or fail the check on all arrows (red until P5).
- VR-6 (P11, arrows leave cells downward), `wip/vizfix-r-VR-6`. CONFLICT: a Bezier with first control point `(x1, y1+30)` cannot meet the point's check. In hanoi from step 85 the targets sit just above the right end of a list of 7 cells (20 arrow-steps within 5 px of a neighbouring dot even with the orthogonal branch off), and record_json keeps 70 arrow-steps over dots of sibling dicts (P5). The developer added an undecided shape (an orthogonal route under the row and up the gutter for targets far above) and wrote it into TDD 6.2.4. Decide: (A, proposed) P11 as written, a Bezier for every cell arrow, check on own-card dots only, hanoi 85+ and record_json dots of other cards into known-issues until P5/P7; or (B) approve the orthogonal route with separate tracks per target (P7).

Minor findings:

- `scripts/bc-routing.mjs` (VR-4): the own-text check skips curves to a card wholly left of the dot (banca 78-90, 13 arrow-steps; descrittori 20-23, 4 steps, a dict entry `"saldo"`; 110, 4 and 37 arrows in all). The point has no such exclusion; the scoping is plausible (V6/P10) but must be confirmed, and P10 must remove the skip. It is also wider than P10: it hides any fallback curve whose target is only left of the dot. Better: skip only targets wholly left of the source card and sources that are not instances or classes.
- `scripts/bc-routing.mjs`: `if (!browser || !url) return;` exists only so `scripts/viz-geometry.test.ts:259` ("exports one async function that checks nothing yet") passes. The title is now false for bc-routing, and a call without `url` would pass every P9 check silently. Fix the guard and the test together (owner of `viz-geometry.test.ts`).
- VR-4, `Viz.tsx` `arrowPath`: the detour through the gap above or below the source (`route.around`) is covered only by `corridor()` return values. No jsdom test draws it; the 9 V10 programs never produce one. A random check (400 layouts, 16,770 detours) found 0 crossings. Add a `Viz.test.tsx` scene asserting the detour path never enters the source rect.
- VR-4: the empty-list acceptance ("line 4, entering the list's right edge") asserts only `corridorLine(...) === 4`; the entry side (`onRight` in `arrowPath`) has no test. The empty-list case gives 4 only with the heap argument (6 without), and the `as HeapObject` casts hide whether the stub matches the real type.
- VR-4, `docs/TDD.md` 6.2.4: the opening clause still says the route is orthogonal "se uno dei bordi delle due schede e' una linea verticale", while the code and the later sentence use the edges of the cards between the two rows. Reword the opening clause.
- VR-1: `docs/plan-next-steps.md:16` (decision D1) still says "`corridorOf` in `Viz.tsx`"; the function is now `corridor` in `route.ts`. A note is the orchestrator's call (historical text).
- VR-1: `Viz.tsx` `measure` calls `geometry.current.slots && variableRoute(geometry.current.slots, ...)` although `all` already holds the slots; using `all` in both places is cosmetic.

## Vizfix L2: layout, parked points: status and candidates

Closed: VL-5 (P5: a list, tuple, set or dict with at most 8 reference children lays them out in a column right of it; a list or set with references reserves `BOX_MAX_W` so its children do not block it, also past the 8th reference). All points closed.

Minor findings:

- `src/viz/layout.test.ts`, P5 test "a dict of 3 dicts, a tuple, a set: the same": `nested(3, asDict)` builds a dict of 3 lists (`pair()` returns lists), not the dict of 3 dicts the point names. The rule does not depend on the child's kind, and a scratch check with real dicts passes (col 3 = d.col + d.w, rows 0, 4, 8; fails on base), but dict children grow downward and block each other, which is what makes `record_json` move. Build the children as dicts or rename the test.
- `src/viz/layout.test.ts`, "8 children make a column, 9 keep the row rule": it asserts only that the first two of the 9 children share the parent's row and that one child is off the column, so a weaker row rule would pass. The browser-check P5 steps (matrici 5, 6, 17; hanoi 3, 40; min_heap 5-8) are the stronger check.
- `docs/known-issues.md`, entry "A grown card may jump": "A dict that sits in such a column" refers to a column that entry never introduces (it is in "Some arrows still cross cards"). Write "in the column of a container with at most 8 referenced objects (Q5)".
- `docs/TDD.md` 6.2.2 and the comment in `measure()` (`layout.ts`) overstate: "un `append` non la sposta piu' di 240 px" and "so no append moves it" are false once the list gets taller (more than 12 references) and its row-rule children, wrapped onto the rows below it, block it. `xs`/`ys` (two lists appending tuples in one loop): 252 and 308 px at n=16, step 51, 2 moves over 240 px (base 224 px, none); a list appending lists: 392 px at n=31 (base 308). Qualify the TDD sentence (up to 12 references, see known-issues) and the comment. Nit: `BOX_MAX_W` is 560 px; 576 px (12 columns) is the slot with the gap.

Candidates (outside the list):

- Children after the 8th of a column-laid list follow the row rule: they start from the 8th child's place and wrap back to column 0 onto the rows just below the parent (between `xs` and `ys`). They are what blocks a list that gets taller, the source of the remaining moves over 240 px (a list of 16 lists beside another variable: 252 px, 168 px on base). Starting the row rule below or right of the column would likely remove them; outside VL-5.1 because the decision keeps the row rule beyond 8.
- Visual cost of the reserve: every list or set with references reserves 576 px, so the children of a short list sit further right (matrici step 17: the column about 400 px right of a 2-item `m`; banca: second lane from x 480 to 768). Arrows are longer and pack closer: hanoi with 4 discs, `sharedSegments` 1417 to 1764, `arrowsThroughForeignCards` 1168 to 310. Q5 does not specify it; the user may want to see it before 1.0, and no test measures the width.
- Deep nesting of at most 8 children per level (cons lists `node = [val, node]`, `[[[...]]]`) grows one column per level and passes 32 columns, like a chain of instances. The old "never in one long row" wrapping test was rewritten to 9+ children per list, so the 1-child chain is covered only for 12 levels; a very deep case (200 levels) is unmeasured. Fit makes it small; known-issues does not mention it (one line there).

## Vizfix R2: routing, parked points: status and candidates

Closed: VR-5 (P10, targets to the left; VR-5.1 re-applied it on top of VR-2's code), VR-6 (P11, cell arrows leave downward, option A: a Bezier with first control point `(x1, y1+30)`, no orthogonal route for cells).

Parked on a requirement conflict:

- VR-2 (P7, one track allocator), `wip/vizfix-r-VR-2`. CONFLICT: P7's rules contradict each other in a 16 px gutter. The point says "tracks stay at least 3 px from cards". Decision Q4 allows up to 3 tracks per gap, 6 px apart, and the point's own vitest (`assignTracks` on line 3) requires 3 distinct x values on one gutter line. Three tracks 6 px apart in 16 px leave only 2 px to the cards. The developer did not stop with CONFLICT: a third track at 2 px, used only when an arrow has no other free line, is written into TDD 6.2.4 and known-issues. Side effect: at lista_doppia 54-66 that 2 px track at x=482 runs within about 3 px of the arrowheads entering node 8 from the right; the base had none there. Question: may the third track of a gutter sit 2 px from the cards, or should a gutter keep 2 tracks (3 px) and send the third arrow to the next free line, then a curve (which can cross the source's text, against VR-4)? Proposed: accept the 2 px third track as last resort, as implemented, and record the lista_doppia 54-66 arrowheads in known-issues.
- VR-3 skipped (needs VR-2).

Minor findings and candidates:

- `scripts/bc-routing.mjs`, lru dot check: asserts only arrows to a target more than 20 px left of the dot (base 73 arrow-steps, 0 after); the 18 arrow-steps to other targets (`Nodo.succ`, steps 73-90, V4/P5) are reported, not asserted. The coordinator's 12/12 ruling covers aliasing only, so the lru scoping needs confirming. VC-1 widens both checks; it should start from the higher `sharedSegments` counts below.
- P10 bullet 1 ("left edge more than 20 px left of the dot is entered from its right edge") still fails for 240 lru arrow-steps: class LRU to its method cards (P9 left-line routes to cards in the same column, `sb.col >= sa.col`, so `enters()` does not restrict them; same count on the base). TDD 6.2.4 limits the 20 px rule to curves and to targets that start left of the source; the user or orchestrator should confirm that reading.
- P10 named vitest (source `{0,6,3,5}`, target `{10,0,3,5}`, line 9, right edge): `route.test.ts` asserts only `corridorLines(...)[0] == {line: 9}`, which also holds without the fix (VR-2 alone gives `cardRoutes` no route there; the merged code gives `{x: 427, onRight: true}`). The tests that fail before the fix use other geometry (`Viz.test` "wholly on its left ... H131", `cardRoutes` "wholly on the left takes a route"). Add one test on the exact slots asserting `cardRoutes(...).get("1>2")` with `onRight: true`.
- Two new `bc-routing` checks pass on the lane base and on VR-2 alone (the 22-item list own-text check and the lru "enters its right edge" check, 0 of 524 on the left edge): they are regression guards for the merged behavior, not base-failing checks. The checks the point asks for (aliasing heads: 58 of 58 on the base; lru dot: 73 on the base) do fail there. Say so in their comments.
- `scripts/viz-geometry.test.ts` (from VR-2): a `filled` set and an early `return` plus a renamed test, not the approved one-line removal of the lane's module from the stub list. Same behavior; confirm the variant or do the one-line form.
- Self-referencing cell (`a = []; a.append(a)`): `arrowPath` takes the `if (own)` cycle curve `C x1+60,y1-50 ...` before the `down` branch, so its first control point is not `(x1, y1+30)`, against "every cell arrow" in P11 and the TDD sentence. It rises away from the neighbouring dots, so nothing looks wrong. Mention the exception in TDD 6.2.4 or apply P11 to it; no test covers it.
- Cell arrows run together and cross cards (V5/V4 follow-up, `Viz.tsx` `arrowPath`, `down` branches): for a target on the right level with the dot or above it every cell uses the same low second control point (`x2-20`, `y1+30`), so arrows from one row merge into one band (`sharedSegments`, base to now: aliasing 17 to 54, matrici 90 to 373, hanoi 160 to 529, union_find 270 to 810, min_heap 14 to 25, banca 13 to 21; matrici step 33 and union_find step 17). For a target below and to the left the curve goes straight down across the cards below (`arrowsThroughForeignCards` matrici 291 to 354, banca 112 to 130; matrici 33: item 1 clips the [1,4] card and the arrowhead of item 0; banca 52-60: `conti` item 1 crosses the `len 0` badge of Anna's `movimenti`). Spreading the low y per cell index would keep P11 and separate them. P7's shared-line check covers only its listed steps, so nothing catches this; VC-2 could. known-issues only says these curves can run over a dot of another card.
- P11 browser check, `FAR_ABOVE = 60` (`scripts/bc-routing.mjs`): it excludes 244 of 574 arrow-steps in hanoi and 243 of 403 in record_json, but with no exclusion only hanoi 85-94 fails (10 arrow-steps, target 139 px above the dot, list len 7). A threshold near 100 px, or no exclusion for matrici and record_json, keeps the check meaningful. The 60 px figure in known-issues is the exclusion, not where the curve climbs back.
- VR-2 track checks and the 60-variable patch (`scripts/browser-check.mjs`) are in the merged tree and pass (312 checks); they stay tied to VR-2's parked status above.

## Vizfix R3: routing, VR-2 and VR-3: status and candidates

Closed: VR-2 (P7, one track allocator; its code was already on vizfix-r through VR-5, this round added the lista_doppia arrowheads bullet to `docs/known-issues.md`), VR-3 (P8, lane-0 variable routes; VR-3.1 limited the curve bend to targets outside lane 0). All points closed.

Minor findings:

- Threshold of P8: the point says "more than 3 rows", `FAR_ROWS = 3` counts the rows of the grid between the row of the dot and the row of the target (`rowOf` in `variableRoute`, `src/viz/route.ts`), so some arrows spanning 84-112 px stay curves; a plain 84 px threshold broke an exact-position test and added a 12 px shared run at lista_concatenata 13. The user should confirm the row rule instead of accepting it silently.
- `docs/TDD.md`: the bent-curve rule and the ">3 rows" rule are only in the 6.2.2 bullet ("Area destra"); 6.2.4 ("Rendering", the Bezier and the "Tracce" paragraphs) is not touched, though the point asks to update both. The 6.2.2 sentence "quelle verso la prima corsia, corte, no" gives the wrong reason: first-lane curves farther than 3 rows with no free gap track are also unbent and are not short. Say that curves into the first lane are never bent because a wider curve would enter the gap tracks.
- `src/viz/Viz.tsx`, `measure`: the guard `all?.get(Number(oid))?.col !== 0` bends when the slot map or the slot is missing (`undefined !== 0`). Not reachable today; `col !== undefined && col !== 0` states the intent.
- `scripts/bc-routing.mjs`, `checkTracks`: the `shared` filter (`CROSSING_PX = 30`) drops curve/orthogonal runs of 12-29 px, so it would hide a future overlap. Raw `sharedRuns` is empty at all 9 asserted steps today; assert it unfiltered.
- `scripts/bc-routing.mjs`, `linkedListTrace()` is a hand copy of `listStates` in section 7b of `scripts/browser-check.mjs` (30 states, without 7b's final head-only state). Share the generator or point a comment at the source so they do not drift.
- Regression guards, not base-failing checks: the five fixture checks of `checkVariableRuns` (lista_concatenata 41/57/75, pila_coda 26, trie 25) and the P7/P8 checks pass on the lane base because VR-2 had already fixed them; only the 7b list (steps 24-29, fixed by the bend) and bst_passi 87 / bst_da_lista 110 (VR-3.1) fail before their fixes. The shared-line checks of VR-2 fail only on 9b8126f / 4586fa1 (before the allocator).
- The pan-stability check runs at two steps only (banca 53, descrittori_meta 31), the ones the point names.
- `scripts/viz-geometry.test.ts` (VR-2): a `filled` set and a renamed test, not the approved one-line removal of the lane's module from the stub list (already listed under R2; same behavior).

Candidates (outside the list):

- `cardRoutes` (`src/viz/route.ts`) keeps only the first attribute per target (`seen`) and allocates its run from that dot's row; `Viz.tsx` gives every dot of the same source and target that route key. A second attribute to the same card 3 or more rows lower (more than `RUN_PAD`, 56 px) runs on that track over a range never allocated and can share it with an arrow to another card. Rare. Fix: allocate the union of the y-ranges of all dots to the target.
- Arrowheads still within 5 px of an arrow to another card, not asserted and no worse than the base: lru 115 (`Nodo.prec` near `Nodo.succ` 0.1 px, `put.vecchio` 0.8 px), bst_da_lista 148 (`Nodo.dx` near `Nodo.sx` 0.5 px), descrittori_meta 22 (dict entries near `class.saldo` 0.3 px). They come from curves (chains, trees, dict entries), not tracks. lru 115 also has curve/orthogonal runs of 18 and 22 px.
- bst_da_lista steps 107-109 (on the base too): the curve of `__init__.sx` to a card in a further lane (`C390.5,376.7 390.5,660 543,660`) runs 17 px along the routed track of `dx` beside the heap, against Q4's 6 px between parallel arrows to different targets. Now in `docs/known-issues.md` (VC-1).
- Nothing checks that a bent curve (first control point 32 or 64 px farther) avoids other cards; sections 5-7 report 0 crossings, and trees may cross cards (TDD).

## Vizfix VC-1: aliasing heads check over all arrows

Closed: VC-1 (VR-5 follow-up, after P5). The aliasing check of `scripts/bc-routing.mjs` runs over every arrow at every step and is asserted: no arrow has more than 6 px of samples inside the `.viz-head` of a card other than its target. VR-5 had 15 arrow-steps at 11 of the 30 steps (arrows going right from list and dict items, before P5); now 0 of 282 arrow-steps at 30 steps. The check can fail: with the rectangle of the whole card instead of the head it reports 144. Nothing remains, so `docs/known-issues.md` lists no head crossing. The bst_da_lista steps 107-109 residual (17 px shared by `__init__.sx` and `__init__.dx`, re-measured with `node scripts/viz-geometry.mjs --dist <bench build> bst_da_lista --steps 105-110`) is now in the "Some arrows still cross cards" entry.

## Vizfix VC-2: literal cell-arrow dot check

Closed: VC-2 (VR-6 follow-up, after P5). `checkCells` in `scripts/bc-routing.mjs` also prints, not asserted, the literal P11 sentence over every arrow from a card (far-above targets included) against every other dot. matrici, hanoi and record_json: 0 arrow-steps each now; on 0643cdd (before the vizfix round) 294 (83 steps), 183 (65 steps) and 109 (39 steps). So no residual remains and the `known-issues.md` text about hanoi from step 85 and record_json is replaced by that result. Option B (an orthogonal route for cells to a target far above) has no case left in these programs: hanoi has no far-above target now, record_json has 108 arrow-steps and none near a dot. Screenshots before/after: `/root/.cache/stepscope-work/vizfix/shots/hanoi-step{85,90,94}-*.png` and `lista_doppia-step{54,60,66}-*.png`.

## Vizfix C: rechecks after P5: status and candidates

Closed: VC-1 (aliasing heads check over all arrows, asserted), VC-2 (literal cell-arrow dot check, reported). All points closed.

Minor findings:

- `docs/known-issues.md`, "Some arrows still cross cards": "before P5: 294, 183 and 109 arrow-steps" are the counts on 0643cdd (before the whole vizfix round, so also before P11). Before P5 (d144c80, VR-6 without P5) they are matrici 0, hanoi 10 (steps 85-94, `listlen 7.item -> 7`), record_json 70 (39 steps, `dictlen 3."tag" -> 7`). Relabel as "before the vizfix round (0643cdd)" or quote 0, 10 and 70. `docs/plan-next-steps.md` (VC-2) labels them correctly.
- `scripts/bc-routing.mjs`: the comments of `FAR_ABOVE` and the P11 paragraph still say the far-above exclusion is in known-issues; VC-2 removed that text, so the pointer leads nowhere. The P10 paragraph of the header has one over-long line.
- VC-1 has no red run against a lane base in the report (the new check passes on the current code); the pre-P5 red case is 7d6dfee (VR-5 without P5): 15 arrow-steps over a head at 11 steps, 0 now. The "144 with the whole card rectangle" figure in the VC-1 section is a mutation test.
- The VC-1 edit changed one candidate line in "Vizfix R3" ("Not in `docs/known-issues.md`" is now "Now in ... (VC-1)").
- hanoi pairs (steps 85, 90, 94 of 95), one line each: before (0643cdd, 75%) the 7 tuples sit in a row above and right of `mosse` and the item curves climb back across the dot row; after (96%) the tuples are in a column right of the list and every cell arrow drops below its dot and goes right without touching another dot; 90 and 94 differ from 85 only in the frames (a `Returns None` row, then the global frame alone).

Candidates: none.

## Vizfix VN-1: arrows to cards out of the DOM: status

Closed: VN-1 (P13). `measure` in `src/viz/Viz.tsx` keeps the size each card had when it was in the DOM (by oid for the run, kept while the object has the same content by `same`, so a new batch of steps that decodes the objects again keeps it, and a changed object or another run has no entry) and an arrow to a card out of the DOM ends at its slot with that size; `estimate` is used only for an object never drawn. Culling is unchanged. `routeChanges` and the pan checks compare paths number by number within 0.05 px (`samePath`), so the 0.013 px float noise of a translated camera is no change. New check in `scripts/bc-routing.mjs` (`checkRoutesOverSteps`): at every step of banca (93), bst_passi (253) and lru (127), at Fit and in five far-pan views (three at Fit zoom, two after three zoom-in clicks) every arrow in the DOM has its Fit path, and after Fit again every path is the Fit one. On the base (main dc5af00) it fails: banca 348 of 4,932 arrow-views and lru 679 of 8,514 differ, bst_passi 0; after the fix 0 in all three. A second check (`checkRoutesAcrossKeyframes`) steps lru from 15 to 66 while panned, with a keyframe every 20 steps holding fresh copies of the state; it fails (94 arrow-steps differ) with a cache keyed by object identity and passes with the structural one. The older pan checks (banca 53, descrittori_meta 31) stay, with the same comparison.

- A card that changes while out of the DOM keeps the estimate until it is drawn (`docs/known-issues.md`); not checked.

## Vizfix N: arrow ends to cards out of the DOM: status and candidates

Closed: VN-1 (an arrow to a card out of the DOM ends at its slot with the size the card last had in the DOM, kept by oid for the run and valid while the object has the same content). All points closed.

Minor findings:

- Nothing tests the `estimate()` fallback any more. The stub of the existing test "a visible dot whose target is not drawn still has its arrow..." (`src/viz/Viz.test.tsx`) now gives cards 100 x 40 px, because the first render has no viewport size and draws every card, so that test goes through the cached-size path (the stub change was needed: zero-height rects are cached now). No test covers a card never drawn, such as an object created at a later step while out of view, whose arrow should end at its slot with the estimate.
- `checkRoutesOverSteps` in `scripts/bc-routing.mjs` counts `unmatched` arrows (no Fit arrow with the same start key) but asserts no bound on it; it only appears in the text of the refit check. If the start keys stopped matching, the comparison would pass without comparing anything (it fails on the base today: banca 348 of 4,932 and lru 679 of 8,514 arrow-views differ). A guard: assert that compared arrow-views are greater than 0, or that `unmatched` is a small share of `arrows`.
- Differences from the approved fix text, both on purpose: the cache entry is dropped only when the object content changes (`same(entry.obj, obj)`), not on a slot move or resize, since a card is `viz-box w-max` and its size comes from its content (dropping it on a move would bring the 3-18 px estimate error back for a card that moved while out of the DOM); and `routesAfterPan` (banca 53, descrittori_meta 31, which stay) now compares the last segment too (`samePath`, 0.05 px), where `sameRoute` ignored it.
- Added browser-check time: `checkRoutesOverSteps` 223-236 s for the three fixtures in parallel pages (alone at load ~3: 223 s; with base and lane runs together: 235-236 s) plus 16 s for the keyframe check, about 4 min in total, at the limit of the point and not timed on an idle host. No N2 A/B was run; the N2 lines of the gate run are within budget (30 x 40 grid median p95 22.3 ms at scale 6).

Candidates: none.

## Corr O: permanent oracle test (C8a): status and candidates

Closed: C8a (`tracer/tests/test_oracle.py`, the settrace oracle and the 38-program corpus in `tracer/tests/oracle/`, 3.9 to 3.14). All points closed.

Minor findings:

- `tracer/tests/oracle/oracle.py` (generator state at a yield event, in `Walk.describe` and `Oracle.event`) copies Stepscope's own rule ("suspended" at the yield step) instead of listing the difference in `ALLOWED`. Without it the test still passes on 3.10 and 3.12 and fails on 3.14 (`15_generatori_espressione`: `<module>.gen` extra.state, oracle `running`, stepscope `suspended`), so it is a real gap on 3.14 that the oracle hides. The comment "Before 3.13 and on 3.14" is inaccurate. Clearer as an `ALLOWED` entry citing TDD 4.4 'generator' (states created, suspended, finished).
- The 38 corpus files are not byte-identical to the verify corpus (including Gabriele's program 01): each has a last line `# ruff: noqa` so the CI lint stays green. No step changes. The alternative is an exclude in `ruff.toml`.
- `PENDING` entries are broad (C1 and C2 accept any `absent` presence difference in the listed programs), so another missing variable or default there stays hidden until C8b empties `PENDING`. A `PENDING` entry that no longer matches anything is not reported.

Candidates:

- C8b hand-off: `normalize.ss_object` hard-codes `defaults: {}` and `cells: {}` for Stepscope functions. The oracle shows user exceptions as type `other` with their repr, keeps the implicit `__class__` cell (program 20) and drops dunders on both sides. The test can see the C2, C3, C5 and C7 fixes only after C8b updates the normalizer and the oracle.

## Corr T1: comprehension scope (C1): status and candidates

Closed: C1 (comprehension variables as `comp:<name>` keys in `vars` under a "comprehension" separator; globals, class namespace and heap kept during a comprehension on 3.12.10+, 3.13, 3.14). All points closed.

Minor findings:

- `tracer/stepscope_tracer/tracer.py` (`Entry.scopes()`, module/class branch, `active` is a set and `comp = {n: held[n] for n in active ...}`): the comprehension variables of a module or class frame come out in hash order, not definition order (corpus 10 `[(x, y) for x in ... for y in ...]` shows y before x; the app does not fix PYTHONHASHSEED, so the order can change between runs). Function frames follow `co_varnames` and are fine. Fix: iterate the span names in order (deduplicated) or `held`. Related: on 3.12, when the shadowed name is a cell variable of the function, its own row moves after the other rows while the comprehension runs (the `own.update(...)` at the end of the function branch appends cells).
- `Entry.outer` starts empty on a new Entry, so a coroutine resumed inside an inlined comprehension that awaits (`async def main(l): x = 100; r = [await f(x) for x in l]`) loses the function's own `x` until the comprehension ends (steps 8-12 in the repro, on 3.13). Not a regression (the base hid it too); rare in student code. Fix: keep the outer values per frame object on the Tracer.
- No vitest is left for the C1 UI logic (separator row, which rows are comprehension rows, the changed flag, the `it` label): `src/viz/Frames.test.tsx` was removed because it is outside the lane. `scripts/bc-frames.mjs` covers the separator and rows in Chromium (English only), the tracer tests cover the data.
- `scripts/bc-frames.mjs` reads `fixtures/traces/comprehension.json`, generated on 3.13, so the browser does not show the 3.12 and 3.14 behavior; the pytest matrix carries the versions.
- Corpus 12 differs from the oracle after the fix only because the oracle reads just `f_locals` of a class body (it misses `base` and `valori`); Stepscope is right.

Candidates:

- `src/viz/Viz.tsx` (selection, `vars[selected.name]`): clicking a comprehension row (`comp:x`) highlights its arrow and also its object card; needs a follow-up outside the C1 lane.
- `docs/ipc.md` does not describe the `comp:` keys of `vars` (outside the C1 lane).

## Corr T1b: comprehension variable order (C1b): status and candidates

Closed: C1, C1b (the `comp:` variables come out in the order of the code, outer loop variable first, on module, class and function frames, whatever `PYTHONHASHSEED`). All points closed. The C1 findings of the earlier run are already listed under "Corr T1" above (the hash-order one is fixed by C1b).

Minor findings:

- The oracle (`verify/ref/oracle.py`) can differ from the tracer in the order of the comprehension variables, and a later diff run must not flag it as a regression. The oracle reads the merged `f_locals`, which follow the slot order, and a frame's slots are shared by all its comprehensions and by its parameters. Corpus 13, line 4 `{i: [i * j for j in range(3)] for i in range(2)}` (3.13 and 3.14): oracle `j, i` (`j` got its slot from the earlier `trasposta` comprehension), tracer `i, j`. Same for `mix(y)` in `fixtures/programs/comprehension.py` (`y` is parameter slot 0). The point's rule (code order) decides for the tracer; the point's named cases (corpus 10 x,y; fixture `nested` i,j) match the oracle.
- No test compares the order with the oracle (it is not in the repo); `test_comprehension_variables_come_in_the_order_of_the_code_whatever_the_hash_seed` asserts the code order literally.

Candidates: none.

## Corr E: exception row and yield label (C4, C6): status and candidates

Closed: C4 (`Frame.exc`, the red exception row from the exception step until the except clause that catches it or the frame ends, kept through `finally` and `with` exits), C6 (`Frame.yielded`, "Yield" label for a generator yield, "Returns" for a real return). All points closed.

Minor findings:

- C4, `tracer/stepscope_tracer/tracer.py` `cleanup_lines`: a `with` statement inside a `finally` that runs while an exception propagates still hides the row for the rest of the `finally` (`kinds[with.lineno]` overwrites the enclosing True; entering the `with` comes from outside its body). Not listed in `docs/known-issues.md`. Fix: fall back to the enclosing kind when `prev_line` is outside the body.
- C4, `viewers.arg_repr` (used by `exception_text`): a plain `str` argument is cut at 100 characters with no closing quote and no marker (`ValueError('aaaa...a)` for `'a' * 150`), so it is not the repr Python prints. Fix: use the full `repr` for the exact `str`/`int`/`float`/`bool`/`None` types and rely on the 200-character cap.
- C4, `src/viz/Frames.test.tsx` and `scripts/bc-frames.mjs`: the cross-frame re-raise (a function that leaves through a bare `raise` in `except`: the row comes back at its return step and on the caller) is covered only by pytest (`test_a_bare_reraise_clears_the_row_in_the_except_clause_and_shows_it_again_on_its_way_out`). The vitest and browser-check re-raise case is module level, where no step can show the row. Fix: add a re-raising function to `exception_flight`.
- C4 and C6: the fixtures `exception_flight` and `generator_yield` are inline entries of `PROGRAMS` in `scripts/gen_fixtures.py`, not programs in `fixtures/programs` listed in `VIZBUGS`, on purpose: `scripts/viz-geometry.test.ts` pins `VIZBUGS` to 20 names.
- The Italian texts ("Eccezione: ...", "Restituisce") are asserted only in vitest, not in browser-check.

Candidates: none.

## Corr T2: function, class and exception encoding (C3, C5, C7): status and candidates

Closed: C2, C3, C7 (`prior-findings2.md` has no C2 lines; its C3 minors were fixed or are merged below). Parked: C5 on `wip/corr-t2-C5`.

**Parked C5 on a requirement conflict**

CONFLICT: C5 works (class cards show the dunder methods of the class body), but with the layout and routing rules unchanged, 13 pinned routing rule checks fail at steps of banca, descrittori_meta, lista_doppia and lru. Keeping the rules as they are, the gate cannot pass. Which do you choose? Proposed option: accept the loss. Update the pinned `CORNERS` of `bc-routing.mjs` to the new fixtures. For the 13 rule checks, add a "C5 known limit" entry to `docs/known-issues.md` and limit the three rules (3 px from cards, 12 px shared line, 5 px arrowhead) at those steps to what the old layout kept, or exempt the arrows from a class card to its method cards, until the PT-like layout round. The alternative is to change the track allocator in `route.ts`, which this round forbids. The working copy holds the full implementation and the acceptance tests, staged and not committed; the gate was not completed.

**What C5 does**
- The change was applied clean from wip/corr-t2-C5: `_own_method` in `encoder.py`, plus two tests in `test_state.py`.
- A class card shows a dunder only when its `__dict__` value is a function, or the function of a staticmethod, classmethod or property, from a user file, and not an `__annotate__`. It never shows the automatic ones (`__dict__`, `__module__`, `__doc__`, `__slots__`, `__hash__ = None`, `__classcell__`, `__firstlineno__`, `__static_attributes__`), the generated ones (dataclass, `total_ordering`) or the inherited ones.
- Files changed: `encoder.py`, `test_state.py`, `types.contract.test.ts` (2 tests), `scripts/bc-classes.mjs` (new, 18 checks) with a hook in `browser-check.mjs`, the `ClassObject.attrs` comment in `types.ts`, the 4.4 class row in `docs/TDD.md`, and 15 regenerated `fixtures/traces/*.json` (only class attrs and oids change).
- Red then green: the new vitest, pytest and `bc-classes` checks fail on the base and pass with the fix. `npm test` passes (1878 tests).
- Browser-check with C5: 22 failures. 10 are allocator pins (`CORNERS`: albero_bst 52 and 96, ciclo_weakref_with 25, descrittori_meta 14, 31 and 37, banca 53, bst_passi 237, lista_doppia 68), which only need regenerating. 13 are routing rule checks (descrittori_meta 14, 31, 37; banca 53; lista_doppia 67, 68; lru 98, 104), all passing on the base. Cause: a class now sends 3 to 5 method arrows through the same narrow gutter, and the track allocator in `route.ts` has room for 3 tracks at 3 px (2 px for a third, Q4).
- Not re-run for C5: ruff, typecheck, lint, build and the full pytest matrix.

**Minor findings**
- `encoder.py` snapshot: on Python 3.12+ (PEP 709) a module global with the same name as a captured variable of an inlined comprehension gets the 'remembered' tag for the whole run (`i = 10; fs = [lambda: i for i in range(3)]`). Module globals are never cells. Fix: skip `remembered` for `is_module` frames, or widen the known-issues text ('two comprehensions that share a name', 'only early').
- Objects reached only through an inlined closure row (chiusure `wrapper.cache`, `chiamate`, counters' `stato`) get no layout parent: `layout.ts` `childRefs` ignores function `cells`, so they open a far lane with long crossing arrows. `docs/known-issues.md` 'Closure cells (C3)' covers only the shared cell card. Add one sentence. No overlap, no card moves.
- `src/trace/reconstruct.ts`: the `Snapshot.heapSize` doc says 'Number of objects in `state.heap`', but `state.heap` is now the `showCells` view and `heapSize` counts raw keys (`reconstruct.memory.test.ts` asserts the raw count). Say 'raw heap'. The header comment should also say that `showCells` is a display-only transform that the Python reference `tracer/tests/reconstruct.py` does not have (that file is generic and needed no change).
- `encoder.py` dict builder (~line 401): the hidden `__classcell__` is subtracted from `len` only when it falls in the preview slice, so a class namespace over `preview` (100) entries still counts it. TDD 4.4 says `len` never counts it. Qualify the sentence, or test membership on the whole dict.
- Context rule, needs a decision: `viewers.exception_links` shows `__context__` only with no cause and `__suppress_context__` false (as Python prints). The point's literal wording ('when `__suppress_context__` is false or `__cause__` is None') would show it for `raise X from None`. TDD 4.4 documents the Python reading. Confirm it. A pytest test covers `from None` (args only); no vitest or browser-check test does.
- A class body that returns the super() cell now shows `ret None` on its frame and 'None' in its call row. Python returns the cell, so these steps always differ from the oracle (corpus 20 step 12, corpus 29 step 5, gerarchia 16 and 22, descrittori_meta 13). By design (TDD 4.4); the oracle test of TDD section 8 must exclude them. No test pins it, and frame `ret None` is asserted only in pytest.
- Tests: the namespace entry `__classcell__` / `__classdictcell__` (the dict a metaclass `__new__` receives, and its `len`) and the absence of any `cell` object in the heap are checked only by pytest. No fixture shows the case, so an encoder regression would pass vitest and browser-check. Add a super()-using class body under a metaclass to a fixture (descrittori_meta has a `__new__`) and assert no `__classcell__` entry and the right `len`.
- Tests: nothing tests the 'fingerprint covers cell contents' requirement in isolation (`test_state.py` checks only final cell values 17, 110, 5; the code is `kind == 'cell'` in `encoder.py`). A mutant that left cell contents out could pass if the frame variables carry the change.
- Tests: the 'C3: no two cards overlap' check in `scripts/bc-cells.mjs` also passes on the base. It is a guard, not a red-then-green test.

**Candidates**
- The tests of C7 (`exceptions.test.ts`, `bc-exceptions.mjs`) cover only `eccezioni_utente`, where the cause and context are library exceptions (KeyError, ZeroDivisionError). An arrow to a user-defined exception as cause or context is not asserted, although the card path is the same.

## PT-like layout round (planned)

- C5, postponed from the correctness round (Gabriele, 17/12): class cards show the dunder methods defined in the class body (`__init__`, `__enter__`, `__exit__`, `__str__`...), not the automatic or inherited ones. Implementation and acceptance tests on `wip/corr-t2-C5` (b0b6dfd: encoder `_own_method`, `test_state.py`, `types.contract.test.ts`, `scripts/bc-classes.mjs`, TDD 4.4 class row). Reason for postponing: with the current layout and routing rules, 13 pinned routing rule checks of browser-check fail (banca 53, descrittori_meta 14/31/37, lista_doppia 67/68, lru 98/104: 3 px from cards, 12 px shared line, 5 px arrowhead) and 10 allocator pins need regenerating, because the 3-5 method arrows of a class go through one narrow gutter; the PT-like layout must place method cards so those rules hold. Until then the oracle test lists the difference as one entry of `ALLOWED` in `tracer/tests/oracle/allowed.py` (the entry whose reason starts with "C5, postponed"): it is removed, or narrowed to the automatic dunders (`__dict__`, `__doc__`, `__module__`, `__weakref__`, `__firstlineno__`, `__static_attributes__`), when C5 lands.

## Corr O2: oracle test with no pending differences (C8b): status and candidates

Closed: C8b (`PENDING` is gone; `ALLOWED` has 17 entries, each with its PRD/TDD rule, programs, kind and, where it depends on it, the Python versions; a stale entry fails the test). C5 is not in this round.

Minor findings:

- The oracle reads no more through a Stepscope rule: dunder names, imported modules, the `.0` of a genexpr, the generator state, generator locals, the implicit `__class__` cell, user exceptions (args, `__cause__`, `__context__`) and the class namespace are reported as Python holds them; the inlined comprehension variables are `comp:<name>` (found with `ast` and the `dis` positions of the comprehension, 3.12+). The old generator rule (state `suspended` at the yield step) was a copy of Stepscope: CPython reports `running` there on 3.9 and 3.14 (`suspended` on 3.10 to 3.13), which is now an entry for those versions.
- The oracle itself had one imprecision, found by the fixtures: a frame that leaves by an exception after a `finally` block has a return event without a value that the old code reported as `None` (`exception_flight`, step 20). It is now told by the exception event of the caller (same exception object).
- Fixtures against the oracle (`fixtures/traces`, 3.13, every program of one file): no difference at the committed `expected_states` that is not a design entry, except the ones below, which are design and outside the corpus entries: `Punto.__slotnames__` (set by `copy`, a dunder of the class card, C5 postponed), `Slotted.v` (the class card leaves out the slot descriptors, `encoder._class`; TDD 4.4 does not say so), a `weakref` repr (`<ReferenceType>`, TDD 4.4 opaque objects), `from collections import deque` (hidden class of a library module, F35), the echo of the typed reply in the stdout of `input_reply` (TDD 4.6), a 1500-character string cut at 1000 and a `SimpleNamespace` (TDD 4.4), the numpy and pandas cards of `libs` (TDD 4.4 views; the oracle shows their repr), and the `x` and `y` that a function (or its parameter) shares with a comprehension (`comprehension`, TDD 4.4).
- `docs/TDD.md` 4.4 says that dunder names are not shown only for the global frame ('Frame globale'); the tracer applies it to the variables of every frame (class bodies, the free variable `__class__`). The `ALLOWED` entries for class and function frames cite that sentence. A line in 4.4 for all frames would state what the code does.

Candidates: none.

## Corr F: oracle acceptance (C8b): status and candidates

Closed: C8b. All points closed.

Minor findings:

- `tracer/tests/oracle/oracle.py:297` (`Oracle.unleave`): a return with no value is recognised by the caller's exception event with the same exception object. It is wrong when a function catches an exception, returns that object normally, and the caller raises it (`def f(): try: raise ValueError('x')` / `except ValueError as e: return e`, then `raise f()`): the oracle records no return value, Python returned `e`. Seen on 3.9, 3.12, 3.13. False failure only (Stepscope shows the value), no corpus program has it. Fix when needed: restrict `unleave` to a frame whose last event before the return was in a `finally` block, or check the return arg.
- `tracer/tests/oracle/oracle.py:246` (`Oracle.frame_vars`, `held.pop(name, None)`): a module-level comprehension that rebinds a global (`x = 5`, `r = [x * 2 for x in range(2)]`) drops the global `x` in the oracle (3.12: steps 3-9; 3.13 and 3.14: before the first iteration), while Python keeps it and TDD 4.4 'Comprehension' shows it. Stepscope is correct. False failure only; corpus 10 does not rebind a global.
- `tracer/tests/oracle/oracle.py:19`: the docstring points to `Oracle.comprehension_names`, which does not exist (the class is `Comprehensions`).
- Counts by kind against main (diff.py style, 3.13, traces of this branch with defaults, cells and `comp:` read): var 82 to 36, content 106 to 44, ret 0 to 2, step 93 to 93; (a) items 119 to 5. The 5 left are design entries of `ALLOWED`: the order in 13 (C1b), the `ret` of a class body that is the `__class__` cell in 20 and 29 (C7), the `__class__` cell in 20 (C3). No real (a) item is left; the (d) items of corpus 12 (base, valori, ok) are names the old reference oracle missed and the repo oracle now reads.
- The corpus files keep their last line `# ruff: noqa`; `ruff.toml` is unchanged.

Candidates:

- The fixture differences listed in 'Corr O2' name only part of the dunder and encoding cases. Also left, same kind (C5 class-card dunders): `descrittori_meta` (`Positivo.__get__`, `__set__`, `__set_name__`, and `MetaRegistro.__new__` as a staticmethod) and `class_instances` (`Slotted.__slots__`). The C5 round should take them as its fixture scope. `primitives_heap` and `limit_pause` cannot be compared with the oracle (heap-primitive mode, step limit), and `generator_yield` has 41 Stepscope steps against 42 in the oracle (the StopIteration at the end of `yield from`, b1). None is a tracer bug in C1-C7.
