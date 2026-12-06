# Handoff: Stepscope development direction (regia)

Development moves from the CloudBlast VPS to the OVH server, starting with step 5. This file has what the new direction needs to continue from the commit that adds it.

## Current state

- Repository: `https://github.com/gabrielinthebackrow/stepscope` (public). `main` = `origin/main`.
- Spec: `docs/PRD.md` and `docs/TDD.md` (Italian; F*/N* are PRD requirement IDs). TDD section 10 orders the implementation into eight steps, all for a single 1.0.0 release.
- Done: steps 1-4, merged into `main` with the full gate green (including `npm run e2e`), and the fix phases A-D.
  - Step 4: 44 points closed (the list, C3.1 and X1.1 of the recovery run, M4.1 of the re-review). History in `docs/plan-next-steps.md`, "Step 4 recovery run" and "Step 4 re-review of the points of run 2716a813".
  - The coordinator ran the independent verification of step 4 (gpt-6.2-sol, snapshot 6a50e2f): 13 major and 11 minor findings. Evidence: `/root/.cache/stepscope-work/sol4/sol4-summary.md` and `sol4-reports.json`, on both servers.
- Step 5 is prepared, not launched:
  - the list is in `docs/plan-next-steps.md`, "## Step 5": decisions Q1-Q19, the closed list, the execution plan, "Not in step 5" and the source items;
  - it has 51 points in 9 lanes, in two stages. It covers F13-F15, F27-F29, criterion 3, the seven review findings, and the 24 Sol findings (S1-S24; S17 was merged into F4);
  - the points are in `docs/workflows/step5-points.json` and the script is `docs/workflows/step5.js`.
- **Decisions Q1-Q19 of step 5 were approved by the user on 5/12, as written** (Q10: N10 read as "no automatic connection", no PRD change). If the user later changes one, update its points first, in the plan and in the JSON.

## Development method

Full text: `docs/plan-next-steps.md`, sections "Method" and "Decisions". In short:

1. **Closed list first.** Every step starts from a fixed list of points, each with an acceptance test. The test fails before the change and passes after it. Build the list from:
   - the PRD requirements and TDD acceptance criteria of that step;
   - the `## Step N` section of `docs/plan-next-steps.md`;
   - the `... status and candidates` sections that touch that step;
   - the findings of the independent verification of the previous step.

   Write the list in `docs/plan-next-steps.md` and commit it before launching.
2. **Points one at a time.** A developer handles one point at a time. A reviewer and a tests expert then check that point only, plus regressions it causes.
   - Findings outside the point are candidates and do not block, unless they are a crash, data loss or wrong state in an ordinary program.
3. **Splitting and conflicts.**
   - A point still open after 2 rounds is split into sub-points, each with its own test.
   - A requirement conflict, or a product choice not decided by the PRD/TDD, parks the point. Ask the coordinator, with one proposed option.
4. **Commits and merges.**
   - One commit per closed point.
   - Lanes merge into an integration branch (`stepN`) with the full gate after every merge. Then `main` fast-forwards.
5. **No changes to PRD or TDD requirements** without the user's approval. Implementation details in the TDD may change.
6. **End of each step.**
   - Send the coordinator a summary: closed points, merges, gate result and cost (`usage` in the run's `state.json`).
   - The coordinator then runs an independent verification with GPT 6.2 Sol (high). Its findings enter the next step's list.
7. **Order of the remaining steps.** Run steps 5, 6, 7 and 8 one after another, without waiting for confirmation between steps.

### What step 4 taught (built into `step5.js`)

- **Runtime snapshots.** The workflow runtime commits a snapshot of the worktree after every agent turn. So:
  - each lane keeps a local branch at its last closed point;
  - a point's diff is `git diff <lane branch>`;
  - `commitPoint` squashes the snapshots into one commit named after the point.
- **Reviews use the lane branch diff.** In the first step 4 run, reviewers looked at the uncommitted diff, which was usually empty. Their blocking=0 results could not be trusted, so a re-review pass was needed. Reviewer prompts now name `git diff <lane branch>`.
- **CONFLICT and BLOCKED go to the coordinator at once.** The script sends them with `orca orchestration send`. The point is parked on `wip/<lane branch>-<id>` and the worktree returns to the last closed point. The lane goes on with the points that do not depend on it.
- **Gate-fix prompts never ask for a product change.** If the only fix is a product or requirement change, the developer answers CONFLICT.
- **Merges committed by a snapshot.** When the snapshot after the merge agent's turn already committed a resolved merge, the script recognizes it and only fixes the message.
- **Shell text goes through `env`.** Commit messages and gate commands are passed as environment variables, never interpolated: backticks in point titles were run by the shell and dropped from the step 4 commit messages.
- **Agent cwd.** Each lane runs in a workflow `withWorktree` scope, which sets the cwd of its agents and shell calls. `gate()` also fails while the main clone has uncommitted changes, and tells the agent why.

## Rules

- **Worktrees.** Lanes and the merge worktree are workflow `withWorktree` scopes (under `~/.pi/workflows/.../runs/<id>/worktrees`), each on its own branch. The main clone stays clean on `main`, and agents never edit it.
- **Large files.** Builds, cargo targets, repository copies and large data go under `WORK/<agent>/`. They never go in `/tmp`.
- **Disk.** Every worktree needs `npm ci`, and each cargo target takes several GB. After a run, delete `src-tauri/target` and `node_modules` in its worktrees.
- **Workflow launch.** Use the workflow tool directly, not from codemode. Launch in the foreground, with no budget.
- **Do not touch:**
  - PRD and TDD requirements (TDD 4.6 on raw stdin is the approved Step 4 decision Q2);
  - third-party or generated files: `node_modules`, `src-tauri/resources/python` (fetched), `src-tauri/target`.

### Gate commands (run from the worktree root)

Prefix: `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH`. On OVH every gate runs under `nice -n 10`, because contai and CLIProxyAPI run in production there (`step5.js` does this in `gate()`). browser-check uses the default 16 ms N2 budget. `STEPSCOPE_N2_SCALE` is not set on OVH (it was 3 on the VPS).

| Name | Commands |
|---|---|
| FE | `npm run typecheck && npm run lint && npm test && npm run build` |
| RUST | `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings)` |
| PY_FAST | `for v in 3.9 3.13; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests \|\| exit 1; done` |
| PY_FULL | `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests \|\| exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests` |
| Full gate (after every merge) | `FE && npm run browser-check && RUST && PY_FULL`, plus `npm run e2e` once a lane with an E2E gate has merged |

Bundling: `bundle.createUpdaterArtifacts` is `true`, so a bundling `tauri build` needs `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). The gates do not bundle (`e2e/run.mjs` uses `--no-bundle`). To bundle locally without the key: `tauri build --config '{"bundle":{"createUpdaterArtifacts":false}}'`.

Lane gates of step 5: G_UI, G_UI_RUST, G_RUST_PY, G_PY, G_UI_PY, G_ALL_FAST, G_E2E. Their definitions are in the "Execution plan" of "## Step 5" and in `GATES_BY_NAME` in `step5.js`.

On OVH (coordinator, 4/12, on 8bd2594 in `/root/git/personale/stepscope`), the full gate took about 13 min: FE 41 s, browser-check 110 s at 16 ms, RUST 35 s, PY_FULL 604 s. `CARGO_TARGET_DIR` is not set, so the target is `src-tauri/target`.

### Models per role (pi-ext-roles)

Project-level aliases: copy `docs/workflows/pi-ext-roles-settings.json` to `<main clone>/.pi/pi-ext-roles/settings.json`, and add `.pi/` to `.git/info/exclude`. They override the user-level file.

| Role | Model |
|---|---|
| developer | `cliproxyapi/claude-sonnet-5-5:high` |
| reviewer | `cliproxyapi/claude-opus-5-5:high` |
| tests-expert | `cliproxyapi/claude-sonnet-5-5:medium` |
| scout, summarizer | `cliproxyapi/claude-sonnet-5-5:medium` |
| oracle | `cliproxyapi/claude-opus-5-5:high` (read-only role: it cannot edit files) |
| researcher | `cliproxyapi/claude-haiku-5-5:high` (web: `cliproxyapi/gpt-6-luna:xhigh`) |

Workflow agents use Anthropic models only. The independent verification after each step is run by the coordinator with `gpt-6.2-sol:high`.

## Step 5: how to launch on OVH

1. **Approval.** Done: decisions Q1-Q19 were approved on 5/12.
2. **Paths.** Main clone `/root/git/personale/stepscope`, clean on `main` and up to date with `origin/main`. Work dir `/root/.cache/stepscope-work`.
3. **Pre-launch checks**, on `main`, in a scratch worktree under the work dir, under `nice -n 10`:
   - `npm run browser-check` at the default budget;
   - `npm run e2e`. It has not been tried on OVH yet; webkitgtk-webdriver, xvfb and tauri-driver 2.2.0 are installed.

   If either fails, report it to the coordinator before launching. It is not a lane fix.
4. **Launch.** Launch from pi with cwd = the main clone:
   - `scriptPath: docs/workflows/step5.js`;
   - `args: {"repo": "/root/git/personale/stepscope", "work": "/root/.cache/stepscope-work", "coordinator": "<coordinator terminal id>", "gates": 3}`;
   - `foreground: true`, `concurrency: 12`, no budget.

   The server has 16 threads and 62 GB. Stage 1 runs 5 lanes and stage 2 runs 4. `gates` caps the orchestrator gates running at once, and the agents also run tests inside their turns. Lower `gates` to 2 if the production services suffer.
5. **What the script does.**
   - Stage 1 lanes start from `main`, and stage 2 lanes start from `step5`. Each lane closes its points in order (test first, then fix, gate, review), with one commit per point on `step5-laneN` (pushed).
   - Each lane ends by appending its "status and candidates" section to `docs/plan-next-steps.md`.
   - The lanes of each stage merge into `step5` in `mergeOrder`, with the full gate after each merge. A merge that fails is rolled back and reported to the coordinator.
   - At the end, `main` fast-forwards to `step5` and is pushed.
   - The return value lists each lane's done, parked and skipped points, and each merge.
6. **After the run.** Clean the worktrees' targets, then send the summary. If points were parked or merges rolled back, write a small follow-up script for them, as `step4r.js` and `step4f.js` did for step 4.

## Open items

- **User may revise step 4 decisions.** Each change becomes a point.
- **Platform tests.** Windows and macOS testing will be done by people the user knows. There are no CI runners yet; CI is step 7.
- **Orca coordination.** The coordinator is an Orca terminal. Send to it with `orca orchestration send --to <id> --type status --subject ... --body ...`, and read its messages with `orca orchestration check --terminal <own id>`. Terminal IDs are specific to each machine.
