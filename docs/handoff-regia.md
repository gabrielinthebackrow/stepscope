# Handoff: Stepscope development direction (regia)

Development moves from the owner's PC to the CloudBlast VPS. This file has what the new direction needs to continue from commit `fa001b3` plus this handoff commit.

## Current state

- Repository: `https://github.com/gabrielinthebackrow/stepscope` (public). `main` = `origin/main`.
- Spec: `docs/PRD.md` and `docs/TDD.md` (Italian; F*/N* are PRD requirement IDs). TDD section 10 orders the implementation into eight steps, all for a single 1.0.0 release.
- Done: steps 1-3 (tracer, Tauri skeleton and runner, editor, visualization, timeline, state rebuild), plus the fix phases A-D from the independent review of `c470e6c`, all merged into `main` with the full gate green.
- Step 4 (console and input, call tree, problems, breakpoints, advanced navigation, multi-file projects) was launched and then stopped a few minutes in, for this move. Nothing from that run was merged. Its closed list is committed (see below).
- The demo build in `~/Downloads/stepscope-demo/` on the PC is stale (pre phase A-D). Rebuild it before showing the app.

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
   - A requirement conflict, or a product choice not decided by the PRD/TDD, stops the lane. Ask the coordinator, with one proposed option.
4. **Commits and merges.**
   - One commit per closed point.
   - A lane that does not pass is saved as WIP. It goes on its branch if the gate passes, otherwise on `wip/<branch>`, with its open findings written in `docs/plan-next-steps.md`.
   - Merge into main with the full gate after every merge.
5. **No changes to PRD or TDD requirements** without the user's approval. Implementation details in the TDD may change.
6. **End of each step.**
   - Send the coordinator a summary: closed points, merges, gate result and cost.
   - The coordinator then runs an independent verification with GPT 6.2 Sol (high). Its findings enter the next step's list.
7. **Order of the remaining steps.** Run steps 4, 5, 6, 7 and 8 one after another, without waiting for confirmation between steps.

## Rules

- **Worktrees.**
  - Every lane works in its own git worktree under the work directory: `WORK/wt-*`, on its own branch.
  - Merges go into an integration branch in `WORK/wt-s4m` (branch `step4`), and `main` is then fast-forwarded.
  - The main clone stays clean on `main`. Agents never edit it.
- **Isolation problem seen in the first step 4 run.** Two developer agents edited the main clone instead of their worktree, although the prompt forbade it.
  - Cause: the agents' cwd was the pi launch directory, not the worktree.
  - `docs/workflows/step4.js` now fails the gate while the main clone has uncommitted changes, and tells the agent why.
  - Better fix on the VPS: launch pi with cwd = the repository and use the workflow `withWorktree(name, ...)` scopes, which set the agents' cwd. Otherwise, give each agent a clone it cannot escape.
- **Large files.** Builds, cargo targets, repository copies and large data go on disk under `WORK/<agent>/`, never in `/tmp` (a small RAM disk on the PC).
- **Each worktree needs `npm ci`.** A cargo target per worktree is several GB.
- **Workflow launch.** Use the workflow tool directly, not from codemode. Launch in foreground, with no budget. Concurrency was 12.
- **Do not touch:**
  - PRD and TDD requirements, in particular TDD section 4.6 (pending Q2, below);
  - third-party or generated files: `node_modules`, `src-tauri/resources/python` (fetched), `src-tauri/target`.

### Gate commands (run from the worktree root)

Prefix: `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH`

| Name | Commands |
|---|---|
| FE | `npm run typecheck && npm run lint && npm test && npm run build` |
| RUST | `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings)` |
| PY_FAST | `for v in 3.9 3.13; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests \|\| exit 1; done` |
| PY_FULL | `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests \|\| exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests` |
| Full gate (after every merge) | `FE && npm run browser-check && RUST && PY_FULL` |

Lane gates:
- Rust and tracer lanes: `FE && RUST && PY_FAST`.
- UI lanes: `FE && npm run browser-check`, plus `RUST` when a lane touches `src-tauri`.

### Models per role (pi-ext-roles)

Project-level aliases in `<pi cwd>/.pi/pi-ext-roles/settings.json` (on the VPS: copied into the main clone, excluded via `.git/info/exclude`). They override the user-level file.

| Role | Model |
|---|---|
| developer | `cliproxyapi/claude-sonnet-5-5:high` |
| reviewer | `cliproxyapi/claude-opus-5-5:high` |
| tests-expert | `cliproxyapi/claude-sonnet-5-5:medium` |
| scout, summarizer | `cliproxyapi/claude-sonnet-5-5:medium` |
| oracle | `cliproxyapi/claude-opus-5-5:high` |
| researcher | `cliproxyapi/claude-haiku-5-5:high` (web: `cliproxyapi/gpt-6-luna:xhigh`) |

Workflow agents use Anthropic models only. The independent verification after each step is run by the coordinator with `gpt-6.2-sol:high`.

## Step 4: closed list and how to relaunch

- **The list.** It is in `docs/plan-next-steps.md`, section "Step 4", subsections "Step 4 decisions" (Q1-Q18), "Step 4 closed list" (35 points) and "Execution plan".
  - The decisions were approved by the coordinator. The user may still change some, and a change then becomes an extra point.
- **The script.** `docs/workflows/step4.js` is the script of the stopped run, with these changes:
  - the paths come from `args`;
  - the main-clone guard in `gate()`;
  - the points are read from `docs/workflows/step4-points.json` (the same 35 points, lane assignment and dependencies).
- **Relaunch.**
  1. Make sure the main clone is clean on `main`.
  2. Launch the workflow tool from pi with cwd = the main clone, `scriptPath: <repo>/docs/workflows/step4.js`, `args: {"repo": "<main clone>", "work": "<work dir>"}`, `foreground: true`, `concurrency: 8` (VPS, 10 cores), and no budget.
  3. Each lane runs in a `withWorktree` scope (agents and shell calls have the worktree as cwd; the worktrees live in the workflow run directory under `~/.pi/workflows`). Lane commits go to local branches `step4-laneN` (also pushed). Stage 1 has four lanes in parallel; they merge into `step4` with the full gate, then stage 2 (three lanes, reset to `step4`) runs and merges. Finally `main` fast-forwards to `step4`.
  - If the list changes, regenerate the JSON from the plan section.
- **Abandoned partial work.** It is in `docs/workflows/step4-aborted/`, unreviewed and not gated. Use it only as a reference or a starting point for the same points:
  - `P1-cancel-gap-unreviewed.patch` and `P2-readonly-folder-save-unreviewed.patch` (written into the main clone by mistake);
  - `N0-bottom-tabs-partial.patch` (lane 3, in progress).

## Open items

- **Q2 (approved by the user).** Raw stdin (`open(0)`, `os.read(0, n)`) stays at EOF, a documented limit; TDD 4.6 no longer promises it.
- **User may revise decisions.** The user may still change any of Q1 and Q3-Q18. Each change becomes a point, or a change to a point.
- **Platform tests.** Windows and macOS testing will be done by people the user knows (no CI runners yet; CI is step 7).

## Local paths to adapt on the VPS

- **Paths.**

  | PC path | Use |
  |---|---|
  | `/home/gabriele/Downloads/stepscope` | main clone (`REPO` in `step4.js`) |
  | `/home/gabriele/.cache/stepscope-work` | work dir (`WORK`): worktrees, scratch, large files |
  | `~/Downloads/stepscope-demo/` | demo build and `COSA-PROVARE.md` (PC only) |
  | `~/.cache/ms-playwright` | Chromium for `npm run browser-check` (or set `PLAYWRIGHT_BROWSERS_PATH`) |
  | `~/.pi/agent/pi-ext-roles/` | roles and model aliases |
  | `$HOME/.cargo/bin`, `$HOME/.local/bin` | cargo and uv, the PATH prefix of every gate |

  `docs/plan-next-steps.md` mentions the old PC path once, in a historical "Repo hygiene" note. No code depends on these paths.
- **Toolchain needed on the VPS.**
  - node 22 and npm;
  - Rust stable with clippy;
  - uv, with CPython 3.9 to 3.14 installed;
  - Tauri 2 Linux dependencies (webkit2gtk-4.1 and the related packages);
  - Playwright Chromium;
  - git push access to the GitHub repository.
  - `node scripts/fetch-python.mjs` downloads the bundled CPython 3.13.
- **Orca coordination.** On the PC, coordination ran through Orca terminals (`orca orchestration send/check`). The terminal IDs are PC-specific.
