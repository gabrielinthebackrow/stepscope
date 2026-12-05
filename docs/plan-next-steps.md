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

- **N2 at 16 ms on reference hardware before the release.** The VPS gates run browser-check with `STEPSCOPE_N2_SCALE=3` (budget 48 ms): the VPS (virtualized AMD EPYC 7663, headless, no GPU) is about 2-3 times slower per thread than the PC. Check N2 with the default scale 1 on reference hardware before the release. VPS baseline of 4/12 on main (idle machine): list of 3,000 objects p95 30-31 ms; 621 objects with a retargeted arrow, median p95 18 ms; 30 x 40 grid, median p95 36-37 ms. Report a clear growth against these numbers at the end of any step, even when the gate passes.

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
