// Steps 6-7 CI side run (coordinator decision of 6/12): CI2 counts as done; the red legs of its first run (47641175558)
// become points CIa-CId plus DP (the dist-packages item pulled in from step 8). Branch step67c starts from
// wip/step67-lane21-CI2 (step67 + CI1 + CI2) so ci.yml with the full matrix is there; each point is verified by a
// push-triggered CI run on gh-run/step67c. Not merged here: the end-of-run fix lane merges it (and reviews CI2).
// Real tracer failures on Windows found by CIb become points CIb1.. in the same run. A final CI run checks every leg.
// Launch with pi's cwd = REPO, concurrency 3, args { repo, work, coordinator, gates: 1 }.
const REPO = (args && args.repo) || "/root/git/personale/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
// Orchestrator gates running at once (the agents also run gates inside their turns).
const GATES = (args && args.gates) || 3;
const COORD = (args && args.coordinator) || "";
const N2_SCALE = "6";
// CARGO_BUILD_JOBS=4: twelve lanes build at once beside production (coordinator, 6/12).
const ENV_LINE = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE} CARGO_BUILD_JOBS=4`;
const PATHS = ENV_LINE;
const INT = "step67";

const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Steps 6 and 7" has the product decisions (Q1-Q23) and the closed list of points: follow the decisions exactly: the user approved all of Q1-Q23 as recommended (including Q8, Q14 and Q17); a point that names a PRD/TDD text change for them may make it. User actions A1 and A2 are done (updater public key /root/.tauri/stepscope.key.pub, GitHub secrets set); never print, copy or commit the private key or its password in /root/.tauri. A missing user action that does not block the point you are doing is not a CONFLICT: mention it in the body of the report, never at its start (a report that starts with CONFLICT parks the point). The Step 4 and Step 5 decisions still hold for the behavior those steps built. Line numbers in src-tauri/ quoted by the points were read before the rustfmt commit ae2ca59: find the code by name.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change; a point that says to amend a TDD section has that approval). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the Step 4, 5 or 6-7 decisions, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (budget 16 ms x ${N2_SCALE} in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix (except point W3, which is about them): never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
GitHub Actions points: GitHub runs are allowed only where the point asks for one. Trigger a run by pushing a snapshot of the working copy without committing in it: git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>. Run branches: gh-run/<your lane branch> for ci.yml and native.yml, release-dry-run/<your lane branch> for release.yml. Follow it with gh run list --branch <run branch>, gh run watch <id> --exit-status, gh run view <id> --log, and quote the run id and the log lines the point asks for. Delete any draft release a dry run creates, unless the point says otherwise.
Environment: headless Linux server, 16 threads and 62 GB shared with the lanes of the main run and with production services: keep test runs to what the point needs (run e2e and browser-check inside your turn only when the point is about them; the orchestrator runs the gate), run heavy commands under nice -n 10; everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy, rustfmt), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), ruff via "uvx --no-config ruff@0.13.3 check --config ruff.toml", actionlint, gh (authenticated), docker (an ubuntu:24.04 image is present; apt inside containers is allowed), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Repository copies, builds, cargo targets and large data go under ${WORK}/<your-agent-name>/ and are removed when done. Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the coordinator decision on CI2 (one point per cause of the red legs of CI2's first CI run), not from the closed list; docs/plan-next-steps.md section "Steps 6 and 7" (decisions Q1-Q23) still applies. The point text below is authoritative, including its acceptance test.`;

const CHECK_SCHEMA = {
  type: "object",
  required: ["findings"],
  properties: {
    conflict: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["severity", "text"],
        properties: { severity: { type: "string", enum: ["blocking", "minor", "candidate"] }, text: { type: "string" } },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

const CRITERION = `Severity (mandatory): "blocking" only if (a) the point is not done as specified, (b) its acceptance test is missing or does not really fail without the fix, (c) the change causes a regression an ordinary student program or ordinary app usage can hit, or (d) the diff changes a file that the point does not need (for example files of another point). A new problem outside the point is "candidate" (it does not block), unless it is a crash, data loss or wrong state in an ordinary program: then "blocking". The N2 timing checks of browser-check run at STEPSCOPE_N2_SCALE=${N2_SCALE} on this loaded server: a failure there blocks only if this point's change makes those timings clearly worse (compare with a baseline worktree). For a point verified by a GitHub Actions run, read that run's logs (gh run view <id> --log) instead of re-running it. Everything else is "minor". At most 8 findings. Do not re-raise items already in docs/known-issues.md or docs/plan-next-steps.md. If the point cannot be satisfied without changing a PRD/TDD requirement or two requirements conflict, set "conflict" to the question.`;

const env = (dir) => `${PATHS}; cd ${dir}`;
// A semaphore without timers: at most GATES orchestrator gates at once on the 16 threads; gates run under nice -n 10 (production services share the server).
let gateSlots = GATES;
const gateWaiters = [];
async function gate(dir, cmd) {
  const dirty = await shell(`cd ${REPO} && git status --porcelain`);
  if (dirty.stdout.trim()) return { ok: false, output: `The main clone ${REPO} has uncommitted changes. Agents must never edit it: your changes belong in ${dir}. Changed in ${REPO}:\n${dirty.stdout}` };
  if (gateSlots > 0) gateSlots--; else await new Promise((resolve) => gateWaiters.push(resolve));
  let r;
  try {
    r = await shell(`${env(dir)}; nice -n 10 bash -c "$GATE"`, { timeoutMs: 5400000, env: { GATE: cmd } });
  } finally {
    const next = gateWaiters.shift();
    if (next) next(); else gateSlots++;
  }
  const tail = (s) => (s || "").slice(-5000);
  return { ok: r.exitCode === 0, output: tail(r.stdout) + "\n" + tail(r.stderr) };
}
const isConflict = (s) => typeof s === "string" && /^\s*(CONFLICT|BLOCKED)\b/.test(s);
const isNoise = (s) => typeof s === "string" && /^\s*N2-NOISE\b/.test(s);
async function tellCoordinator(subject, body) {
  if (!COORD) return;
  await shell(`orca orchestration send --to ${COORD} --type status --subject "$SUBJECT" --body "$BODY"`, { env: { SUBJECT: subject, BODY: body.slice(0, 6000) } });
}
const list = (xs) => xs.map((f, n) => `${n + 1}. ${f}`).join("\n");

const NEW_METHOD = "Method: first write the acceptance test and run it to show it fails on the current code (quote the failure). Then make the smallest sound fix and show the test passes. If the point is already satisfied or obsolete, prove it with evidence instead (begin the report with OBSOLETE:).";

// One point: dev writes the failing test, fixes, gate; reviewer + tests-expert on the point only. Max 2 rounds.
async function closePoint(ph, dev, point, extra) {
  let rep = await dev.send(prompt("{extra}Point {id}: {title}\n{body}\n\n{method}\nThen run the gate and make it pass:\n{gate}\nReport: files changed, the acceptance test(s) and their before/after results, gate result.", { extra: extra || "", id: point.id, title: point.title, body: point.body, method: NEW_METHOD, gate: ph.gate }));
  if (isConflict(rep)) return { status: "conflict", question: rep };
  let open = [];
  const minors = [];
  const candidates = [];
  for (let round = 1; round <= 2; round++) {
    let g = await gate(ph.dir, ph.gate);
    for (let k = 0; k < 3 && !g.ok; k++) {
      rep = await dev.send(prompt("The gate fails. Fix the cause within point {id} (not the test expectations unless they are wrong per spec), rerun:\n{gate}\nIf the only failures are the N2 timing checks of browser-check, change nothing and reply starting with N2-NOISE: and the failing lines. If the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { id: point.id, gate: ph.gate, out: g.output }));
      if (isConflict(rep)) return { status: "conflict", question: rep };
      if (isNoise(rep)) log(`${ph.name} ${point.id}: N2-NOISE reported, re-gating`);
      g = await gate(ph.dir, ph.gate);
    }
    if (!g.ok) return { status: "gate", open: ["gate fails: " + g.output.slice(-1500)], minors, candidates };
    const scope = `Point ${point.id}: ${point.title}\n${point.body}\n\nDeveloper report:\n${rep}\n\nThe working copy is ${ph.dir}; the point's changes are \`git -C ${ph.dir} diff ${ph.branch}\` (the branch ${ph.branch} is at the last closed point; the workflow commits a snapshot of the worktree after every agent turn, so the plain uncommitted diff is usually empty). List the changed files and flag any file the point does not need.`;
    const c = await parallel("checks", {
      review: () => agent(prompt("{ctx}\n\n{src}\n\nVerify this single point and only it, plus regressions caused by its changes. Reproduce the evidence of the point (it must no longer reproduce) and run the relevant tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, scope, crit: CRITERION }), { role: "reviewer", outputSchema: CHECK_SCHEMA }),
      tests: () => agent(prompt("{ctx}\n\n{src}\n\nCheck the acceptance test(s) of this single point: they must fail without the fix (try reverting the fix in a scratch copy under {work}/, never in the working copy and never with git stash) and pass with it, and assert the behavior the point specifies. Report only problems with this point's tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, work: WORK, scope, crit: CRITERION }), { role: "tests-expert", outputSchema: CHECK_SCHEMA }),
    });
    const all = [...c.review.findings.map((f) => ({ ...f, text: "[review] " + f.text })), ...c.tests.findings.map((f) => ({ ...f, text: "[tests] " + f.text }))];
    const conflict = c.review.conflict || c.tests.conflict;
    if (conflict) return { status: "conflict", question: conflict, report: rep };
    open = all.filter((f) => f.severity === "blocking").map((f) => f.text);
    minors.push(...all.filter((f) => f.severity === "minor").map((f) => f.text));
    candidates.push(...all.filter((f) => f.severity === "candidate").map((f) => f.text));
    log(`${ph.name} ${point.id}: round ${round} blocking=${open.length}`);
    if (open.length === 0) return { status: "ok", minors, candidates, report: rep };
    if (round < 2) {
      rep = await dev.send(prompt("Reviewer and tests expert found these blocking problems for point {id}. Fix them (or prove one wrong with evidence), rerun the gate:\n{gate}\n\n{open}", { id: point.id, gate: ph.gate, open: list(open) }));
      if (isConflict(rep)) return { status: "conflict", question: rep };
    }
  }
  return { status: "open", open, minors, candidates, report: rep };
}

async function commitPoint(ph, msg) {
  // The worktree's own branch is the workflow's; the lane branch is a local ref at the last closed point (never checked
  // out). The runtime snapshots since then are squashed into one commit with the point's message.
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m "$MSG" && git branch -f ${ph.branch} HEAD && git push -q -f origin HEAD:refs/heads/${ph.branch}`, { timeoutMs: 300000, env: { MSG: msg } });
}

// A point that cannot close is parked: its changes go to wip/<lane>-<id> and the worktree returns to the last closed point.
async function parkPoint(ph, id, why) {
  const wip = `wip/${ph.branch}-${id}`;
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m "$MSG" && git branch -f ${wip} HEAD && git push -q -f origin HEAD:refs/heads/${wip}; git reset -q --hard ${ph.branch} && git clean -fdq`, { timeoutMs: 300000, env: { MSG: `WIP ${id}: parked (${why}), open items in docs/plan-next-steps.md` } });
  return wip;
}

async function runPhase(ph, dev) {
  phase(ph.name);
  const done = [];
  const minors = [];
  const candidates = [];
  const parked = [];
  const skippedHere = [];
  let first = true;
  for (const point of ph.points) {
    const blockedBy = point.deps.filter((d) => parked.some((p) => p.point === d) || skippedHere.some((s) => s.point === d));
    if (blockedBy.length) { skippedHere.push({ point: point.id, needs: blockedBy }); continue; }
    let r = await closePoint(ph, dev, point, first ? `${ph.ctx}\n\n${SRC}\n\n` : "");
    first = false;
    if (r.status === "open") {
      // Split: each open blocking finding becomes a sub-point with its own test, max 2 rounds each.
      log(`${ph.name} ${point.id}: not closed in 2 rounds, splitting into ${r.open.length} sub-points`);
      minors.push(...r.minors); candidates.push(...r.candidates);
      let subOk = true;
      for (let s = 0; s < r.open.length; s++) {
        const sub = { id: `${point.id}.${s + 1}`, title: `sub-point of ${point.id}`, body: `Original point: ${point.title}\n${point.body}\n\nThis sub-point is only this open finding:\n${r.open[s]}` };
        const rs = await closePoint(ph, dev, sub, "Smaller task: fix only this sub-point, with its own acceptance test.\n\n");
        minors.push(...(rs.minors || [])); candidates.push(...(rs.candidates || []));
        if (rs.status !== "ok") { r = rs; subOk = false; break; }
      }
      if (subOk) r = { status: "ok", minors: [], candidates: [] };
    }
    if (r.status === "ok") {
      minors.push(...r.minors); candidates.push(...r.candidates);
      await commitPoint(ph, `${point.id}: ${point.title}`);
      done.push(point.id);
      if (ph.after) for (const np of await ph.after(point, r)) { ph.points.push(np); log(`${ph.name}: new point ${np.id}: ${np.title}`); }
      continue;
    }
    const wip = await parkPoint(ph, point.id, r.status);
    const p = { point: point.id, status: r.status, question: r.question, open: r.open, wip };
    parked.push(p);
    minors.push(...(r.minors || [])); candidates.push(...(r.candidates || []));
    log(`${ph.name} ${point.id}: parked (${r.status}) on ${wip}`);
    await tellCoordinator(`Steps 6-7: ${point.id} parked (${r.status})`, `${ph.name}: point ${point.id} is parked on ${wip}; the lane goes on with the points that do not depend on it.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
    await dev.send(prompt("Point {id} is parked ({status}): your changes for it were moved to the branch {wip} and the working copy is back at the last closed point. The open items go to the user and the coordinator. Do not change anything now; go on with the next point when asked, and do not redo {id}.", { id: point.id, status: r.status, wip }));
  }
  // Record candidates, minors and (if stopped) the open items in plan-next-steps, then save.
  const stopText = parked.length || skippedHere.length ? [...parked.map((p) => p.status === "conflict" ? `Parked ${p.point} on ${p.wip} on a requirement conflict:\n${p.question}` : `Parked ${p.point} on ${p.wip}, not closed. Open:\n${list(p.open || [])}`), ...skippedHere.map((s) => `Skipped ${s.point} (needs ${s.needs.join(", ")})`)].join("\n") : "All points closed.";
  await dev.send(prompt("{extra}Phase '{name}' ends. Do not change code. Append to docs/plan-next-steps.md a section '{name}: status and candidates' with: one line on the closed points ({done}); {stop}; then the minor findings and the out-of-list candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { extra: first ? `${ph.ctx}\n\n` : "", name: ph.name, done: done.join(", ") || "none", stop: stopText, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  let g = await gate(ph.dir, ph.gate);
  // One re-gate: an N2 timing failure on the loaded server is not a lane failure.
  if (!g.ok) g = await gate(ph.dir, ph.gate);
  if (g.ok) {
    await commitPoint(ph, `${ph.name}: status, minors and candidates in docs/plan-next-steps.md`);
  } else {
    await parkPoint(ph, "end", "gate failing at the end of the lane");
  }
  await shell(`git push -q origin --delete gh-run/${ph.branch} release-dry-run/${ph.branch} 2>/dev/null; true`);
  return { done, parked: parked.map((p) => ({ point: p.point, status: p.status, wip: p.wip })), skipped: skippedHere.map((x) => `${x.point} (needs ${x.needs.join(", ")})`), gateOk: g.ok, minors: minors.length, candidates: candidates.length };
}

// ---------- CI side run ----------
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const RUFF = `uvx --no-config ruff@0.13.3 check --config ruff.toml`;
const changedChecks = (base) => `CH=$( (git diff --name-only --diff-filter=d ${base}; git ls-files -o --exclude-standard) | sort -u); PYF=$(printf '%s\\n' "$CH" | grep '\\.py$' || true); WF=$(printf '%s\\n' "$CH" | grep -E '^\\.github/workflows/.*\\.ya?ml$' || true); { [ -z "$PYF" ] || ${RUFF} $PYF; } && { [ -z "$WF" ] || actionlint $WF; }`;
const SETTINGS = JSON.stringify({ shellCommandPrefix: ENV_LINE });
const prepare = (base, branchCmd) => shell(`${PATHS}; git fetch -q origin && git reset -q --hard ${base} && ${branchCmd} mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 1800000, env: { SETTINGS } });

const BRANCH = "step67c";
const BASE = "origin/wip/step67-lane21-CI2";
const RUN0 = "47641175558";
const CI_NOTE = `Source: CI2 first run ${RUN0} (gh run view ${RUN0} --log-failed). ci.yml (from CI1 and CI2, already in the base) runs on every push; verify with a CI run on the run branch gh-run/${BRANCH} as the context explains (the python job is "uv run --no-project --python <v> --with pytest python -m pytest -q tracer/tests" on ubuntu-24.04, windows-2025 and macos-15). Legs that fail for causes of the other points (CIa, DP, CIb, CIc, CId) are not yours: quote only the legs of this point. Do not mark tests skip or xfail to hide a real failure, and do not add continue-on-error.`;
const points = [
  { id: "CIa", deps: [], title: "The tracer on Ubuntu 24.04's system CPython 3.12 prints no RuntimeWarning for comprehension variables", body: `${CI_NOTE}
On leg python (ubuntu-24.04, 3.12) uv picked the runner's system interpreter (/usr/bin/python3.12, the Ubuntu 24.04 build), not a uv-managed one. Under the tracer, programs with a list comprehension print to stderr, for example:
  main.py:6: RuntimeWarning: assigning None to unbound local 'i'
    pool = [Rec() for i in range(1000)]
(the same for "recs = [Rec() for i in range(300)]", "others = [[0] * 100 for i in range(1000)]"; comprehension locals are inlined in 3.12, PEP 709). Five tests of tracer/tests/test_state.py fail: test_a_holder_that_dies_after_the_young_window_is_found_by_the_periodic_sweep_later, test_a_holder_that_dies_soon_after_retention_frees_its_objects_at_once, test_objects_are_released_within_the_documented_delay_among_other_retained_data, test_objects_held_by_a_hidden_holder_are_released_by_the_periodic_check, test_objects_nothing_references_any_more_are_released_at_the_next_step. Ubuntu 24.04's python3 is exactly what a student picks (Q4 detection), so this is a real user bug: a correct program must not get a warning in its output from the tracer, and its trace must stay right.
Reproduce with the distro build, not only uv's 3.12: a docker ubuntu:24.04 container with apt's python3 (python3-pytest from apt, or a venv), with the working copy mounted, running tracer/tests. Find out why uv's 3.12 does not show it (patch level or build option) and say it in the report. Find the cause in the tracer and fix it there.
Acceptance: a tracer test asserting no warning and the right output for a comprehension program, failing before the fix on the distro 3.12 in the container (quote it) and passing after on the container and on uv 3.9-3.14; then a CI run on gh-run/${BRANCH} where python (ubuntu-24.04, 3.12) has no test_state failure (test_project_at_the_filesystem_root... is point DP).` },
  { id: "DP", deps: [], title: "A project at the filesystem root does not trace Debian dist-packages", body: `${CI_NOTE}
Pulled in from the items kept for step 8 (docs/plan-next-steps.md, the Debian/Ubuntu system Python dist-packages item). On leg python (ubuntu-24.04, 3.12), with the runner's system Python, tracer/tests/test_project.py::test_project_at_the_filesystem_root_traces_the_project_and_not_the_libraries fails: AssertionError: assert {'/usr/lib/py...y', 'util.py'} == {'main.py', 'util.py'}. Debian/Ubuntu system Pythons load apt packages from /usr/lib/python3/dist-packages, which is in sys.path but is no sysconfig path, and DEFAULT_EXCLUDES lacks dist-packages, so with --root / the program records steps inside /usr/lib/python3/dist-packages (the _distutils_hack shim of distutils-precedence.pth; "import yaml; yaml.safe_dump(...)" gave 2882 steps in 19 files instead of 4). Fix it in the tracer (for example also exclude the site.getsitepackages() entries, or add dist-packages to DEFAULT_EXCLUDES; pick the simplest that is right) and update the plan item as done.
Acceptance: that test (or a sharper one) fails before the fix on the distro python3 in a docker ubuntu:24.04 container (quote it) and passes after, there and on uv 3.9-3.14; then the CI run on gh-run/${BRANCH} has the test green on python (ubuntu-24.04, 3.12).` },
  { id: "CIc", deps: [], title: "macOS 15 with Python 3.9: the stale-pyc and recursion-limit tests", body: `${CI_NOTE}
Leg python (macos-15, 3.9) fails two tests:
- tracer/tests/test_project.py::test_a_module_runs_from_its_current_source_not_from_a_stale_pyc: FileNotFoundError: [Errno 2] No such file or directory: '.../proj/__pycache__'.
- tracer/tests/test_recursion.py::test_lowering_the_limit_below_the_current_depth_is_refused_as_natively: AssertionError: assert '6 14 24\\nrefused\\n5\\n' == '8 20 None\\nrefused\\n5\\n'.
The other macOS legs pass. For each, find out from the log and the code whether the test assumes something that is not true on macOS with 3.9 (then fix the test so it still checks the behavior) or the tracer behaves differently from native Python there (then fix the tracer: "as natively" means the traced output must equal the native output on the same interpreter). There is no macOS here: use CI runs (you may add a temporary debug print or a temporary narrowed ci.yml in a run snapshot, never in the working copy that gets committed).
Acceptance: explain the cause of each with the log lines that prove it; the CI run on gh-run/${BRANCH} has python (macos-15, 3.9) green, and the macOS legs that were green stay green.` },
  { id: "CId", deps: [], title: "Ubuntu 3.11: test_many_small_writes_of_one_step_still_coalesce", body: `${CI_NOTE}
Leg python (ubuntu-24.04, 3.11) failed tracer/tests/test_stdio.py::test_many_small_writes_of_one_step_still_coalesce: AssertionError: assert 4 == -(-38890 // 16384). Other legs passed it. Check whether it is flaky (for example run it 100 times on uv 3.11 here, also under load with nice/stress, and read what the count depends on: timing, chunking, buffer flushes) and whether the coalescing really breaks or the test asserts an exact count that depends on timing. Fix the coalescing if it is wrong per the PRD/TDD, else make the test deterministic while it still checks coalescing (it must still fail if writes stop being coalesced: show it by breaking the coalescing in a scratch copy).
Acceptance: the cause with evidence, the repeated local runs, and the CI run on gh-run/${BRANCH} with the test green on every leg where the harness runs it.` },
  { id: "CIb", deps: [], title: "The tracer test harness runs on Windows", body: `${CI_NOTE}
On all 6 windows-2025 legs nearly every test fails with "ValueError: preexec_fn is not supported on Windows platforms" (tracer/tests/harness.py:65), so the tracer is not tested on Windows at all. Port the harness: keep what preexec_fn does on POSIX; on Windows use the equivalent where there is one. Tests that are POSIX-only by nature (signals, file modes, fork, POSIX paths) get pytest skipif on win32 with a reason that says why. A difference in the test only (path separators, CRLF in captured output, temp path forms) is fixed in the test or the harness. A real tracer failure on Windows (a program that behaves differently under the tracer than under plain Python on the same Windows interpreter, or a tracer crash) is not part of CIb: do not fix, skip or xfail it; list it in your report.
Acceptance: the CI run ${RUN0} is the "before"; a CI run on gh-run/${BRANCH} where the windows legs run the tracer tests for real (quote passed/failed/skipped counts per leg, and the skip reasons). End your report with a line "WINDOWS FAILURES:" followed by one line per real tracer failure (test id and the log lines that show it, with the legs), or "WINDOWS FAILURES: none".` },
];

const FOLLOW_SCHEMA = { type: "object", required: ["failures"], properties: { failures: { type: "array", items: { type: "object", required: ["title", "tests", "evidence"], properties: { title: { type: "string" }, tests: { type: "string" }, evidence: { type: "string" } }, additionalProperties: false } } }, additionalProperties: false };

return await withWorktree("s67c", async ({ path }) => {
  phase("Setup");
  const s = await prepare(BASE, `git branch -f ${BRANCH} HEAD &&`);
  if (s.exitCode !== 0) throw new Error("setup failed: " + s.stdout + s.stderr);
  const [head, sha] = s.stdout.trim().split("\n");
  await shell(`${PATHS}; git push -q -f origin HEAD:refs/heads/${BRANCH}`);
  const W = (args && args.wips) || {};
  for (const id of Object.keys(W)) {
    const a = await shell(`${env(path)}; git diff ${W[id]}^ ${W[id]} | git apply -3 2>&1 && echo APPLIED-CLEAN || echo APPLIED-WITH-CONFLICTS; git status --short`);
    const pt = points.find((q) => q.id === id);
    pt.body = `This point has an unfinished change from run d3fd5fac (stopped for the quota), on ${W[id]}; it is applied to the working copy:\n${a.stdout}\nCheck it against the point text, complete or correct it, and meet the acceptance below.\n\n${pt.body}`;
  }
  log(`worktree ${path} at ${head}`);
  const dev = agent.create({ name: "s67c-dev", role: "developer" });
  const ph = { key: "ci", name: "Steps 6-7 CI side run", branch: BRANCH, dir: path, ctx: contextFor(path), gate: `${changedChecks(sha)} && ${PY_FULL}`, points };
  // After CIb: each real tracer failure on Windows becomes its own point, verified by the windows legs.
  ph.after = async (point, r) => {
    if (point.id !== "CIb") return [];
    const f = await agent(prompt("{ctx}\n\nPoint CIb ported the tracer test harness to Windows. From the developer report below and the logs of the last CI run on gh-run/{branch} (gh run list --branch gh-run/{branch}; gh run view <id> --log-failed), list the real tracer failures on Windows: a program that behaves differently under the tracer than under plain Python on the same Windows interpreter, or a tracer crash. Group failures with one cause into one item. Leave out test-only differences (paths, CRLF) and anything already fixed. Do not edit files.\n\nDeveloper report:\n{rep}", { ctx: ph.ctx, branch: BRANCH, rep: (r && r.report) || "(see the commit of CIb on " + BRANCH + ")" }), { role: "scout", outputSchema: FOLLOW_SCHEMA });
    const np = f.failures.map((x, n) => ({ id: `CIb${n + 1}`, deps: ["CIb"], title: x.title, body: `${CI_NOTE}\nA real tracer failure on Windows found by point CIb (its harness port is committed). Tests: ${x.tests}\nEvidence:\n${x.evidence}\nFind the cause and fix it in the tracer so the traced program behaves as under plain Python on Windows; if the fix needs a product choice, report CONFLICT. Acceptance: the failing test(s) above are the acceptance test (sharpen or add one if they do not isolate the cause); the CI run on gh-run/${BRANCH} has them green on every windows leg, and Linux/macOS stay green.` }));
    if (np.length) await tellCoordinator(`Steps 6-7 CI side run: ${np.length} Windows tracer failure point(s)`, np.map((p) => `${p.id}: ${p.title}\n  ${p.body.split("Tests: ")[1].split("\n")[0]}`).join("\n"));
    return np;
  };
  const res = await runPhase(ph, dev);
  // Final check: the branch tip on its own run branch, every leg.
  phase("Final CI run");
  const fin = `gh-run/${BRANCH}-final`;
  const c = await shell(`${env(path)}; git push -q -f origin ${BRANCH}:refs/heads/${fin} && sleep 20 && id=$(gh run list --branch ${fin} --workflow ci.yml --limit 1 --json databaseId -q '.[0].databaseId') && echo "run $id" && (gh run watch $id --exit-status >/dev/null 2>&1; true) && gh run view $id --json conclusion,jobs -q '"conclusion " + .conclusion, (.jobs[] | "\\(.conclusion) \\(.name)")'; git push -q origin --delete ${fin}`, { timeoutMs: 5400000 });
  log(c.stdout.slice(-3000));
  await tellCoordinator("Steps 6-7 CI side run finished", `done: ${res.done.join(", ") || "none"}\nparked: ${res.parked.map((p) => `${p.point} (${p.status}) ${p.wip}`).join(", ") || "none"}\nskipped: ${res.skipped.join(", ") || "none"}\nend gate: ${res.gateOk}\nFinal CI run on ${BRANCH}:\n${c.stdout.slice(-2500)}`);
  return { ...res, finalCi: c.stdout.slice(-3000) };
});
