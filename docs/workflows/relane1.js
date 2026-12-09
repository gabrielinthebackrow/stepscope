// Step 8 lane 1 re-land (coordinator, 9/12): the merge ad8444d took step8-lane1 at 3de02dc (SV10 only); EX5, EX6, BC1, IN1 and
// SV15 are squashed in a176a52, which is on no merged branch. One developer applies that diff onto main, resolves the overlap
// with fix 8 lane D (EX7, EX8, EX8.1) keeping both, shows each acceptance test red on main and green; reviewer + tests-expert
// (max 2 rounds); the lane gate, then the full gate with e2e; CI and native of the head with s8/relane1/ci-check.sh (one rerun of
// failed or cancelled jobs; macOS jobs cancelled again with no step run are accepted); main fast-forwarded. The helpers come from
// fix8.js with the hardening of 9/12 (commitPoint checks the branch moved; status section must be written).
// Launch with pi's cwd = REPO (clean, on main), args { repo, work, coordinator, gates, n2Scale }.
const REPO = (args && args.repo) || "/root/git/personale/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
// Orchestrator gates running at once (the agents also run gates inside their turns).
const GATES = (args && args.gates) || 1;
const COORD = (args && args.coordinator) || "";
const N2_SCALE = String((args && args.n2Scale) || 6);
// CARGO_BUILD_JOBS=4: one lane beside production.
const ENV_LINE = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE} CARGO_BUILD_JOBS=4 VITEST_MAX_WORKERS=4 CARGO_PROFILE_DEV_DEBUG=line-tables-only CARGO_PROFILE_TEST_DEBUG=line-tables-only`;
const PATHS = ENV_LINE;
// Disk rules (9/12): each worktree gets its own TMPDIR on disk, traversable by every user (the atomic_write sticky-folder test drops
// to uid 65534, so not under /root).
const TMP_ROOT = "/var/tmp/stepscope-gate";
const tmpOf = (dir) => `${TMP_ROOT}/${dir.split("/").filter(Boolean).pop()}`;
const INT = "relane1";
// Relaunch support (as in step67.js): lanes to leave out (their points run elsewhere), lane branches whose closed points
// are kept (the lane starts from that branch and skips them), and parked points whose diff is applied before they start.
const SKIP_LANES = (args && args.skipLanes) || [];
const RESUME = (args && args.resume) || {};
const WIPS = (args && args.wips) || {};
// Lanes whose points all closed (status commit included) before a stop: no agent turns, the lane branch goes straight to the merge queue.
const FINISHED = (args && args.finished) || [];
// Points left to the fix lane (parked or waiting for the user): not retried.
const SKIP_POINTS = (args && args.skipPoints) || [];

const USER_ACTIONS = (args && args.userActions) || "User actions A1 and A2 are done (updater public key /root/.tauri/stepscope.key.pub, GitHub secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD set); never print, copy or commit the private key or its password in /root/.tauri. A9 (icons): the current icons stay (the user may send artwork before the release build; that is not a point). The other user actions (A3, A6, A7, A8, A10) come later.";
const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Step 8 (one run before 1.0.0)" has the product decisions Q24-Q33 (approved by the user: follow them exactly), and its sections "Step 8 ... status and candidates" and "Fix 8 ... status and candidates" hold the findings of the step 8 run and its fix lane. N4 is decided (9/12, PRD section 7): do not touch it. ${USER_ACTIONS} A missing user action is never a CONFLICT and never opens a report: if it limits what you can check, say so in the body of the report (a report that starts with CONFLICT parks the point, so start with CONFLICT only for a real requirement conflict). The decisions of steps 4, 5 and 6-7 (Q1-Q23) still hold for the behavior those steps built. Line numbers quoted by the points were read on main 0bdeabf: find the code by name if it moved.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change; a point that says to amend a TDD section has that approval). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the decisions of steps 4 to 8, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (budget 16 ms x ${N2_SCALE} in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix (PF2 adds an N2 spec in the window with the budget its point gives): never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). Never check out a lane branch (or any branch named in your prompt) in another worktree: the orchestrator must be able to move it; for a baseline use "git worktree add --detach <path> <commit>". For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
GitHub Actions points: GitHub runs are allowed only where the point asks for one. Trigger a run by pushing a snapshot of the working copy without committing in it: git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>. Run branches: gh-run/<your lane branch> for ci.yml and native.yml, release-dry-run/<your lane branch> for release.yml. Follow it with gh run list --branch <run branch>, gh run watch <id> --exit-status, gh run view <id> --log, and quote the run id and the log lines the point asks for. Delete any draft release a dry run creates, unless the point says otherwise.
Environment: headless Linux server, 16 threads and 62 GB shared with the other lanes and with production services: keep test runs to what the point needs (run e2e and browser-check inside your turn only when the point is about them; the orchestrator runs the gate), run heavy commands under nice -n 10; everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy, rustfmt), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), ruff via "uvx --no-config ruff@0.13.3 check --config ruff.toml", actionlint, gh (authenticated), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Your shell has TMPDIR=${tmpOf(dir)} on disk: use it (not /tmp) for test temp folders. Repository copies, builds and large data go under ${WORK}/<your-agent-name>/ and are removed when done; never set CARGO_TARGET_DIR outside the working copy (a scratch worktree builds in its own target, removed with it). Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the step 8 fix lane list (coordinator, 9/12: the fix lane items and the step 8 minors and candidates that an ordinary student or a normal install or update can hit). The point text below is authoritative, including its acceptance test.`;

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

const env = (dir) => `${PATHS} TMPDIR=${tmpOf(dir)}; cd ${dir}`;
// A semaphore without timers: at most GATES orchestrator gates at once on the 16 threads; gates run under nice -n 10 (production services share the server).
let gateSlots = GATES;
const gateWaiters = [];
async function gate(dir, cmd) {
  const dirty = await shell(`cd ${REPO} && git status --porcelain`);
  if (dirty.stdout.trim()) return { ok: false, output: `The main clone ${REPO} has uncommitted changes. Agents must never edit it: your changes belong in ${dir}. Changed in ${REPO}:\n${dirty.stdout}` };
  if (gateSlots > 0) gateSlots--; else await new Promise((resolve) => gateWaiters.push(resolve));
  let r;
  try {
    r = await shell(`${env(dir)}; install -d -m 755 ${TMP_ROOT} $TMPDIR && find $TMPDIR -mindepth 1 -delete; nice -n 10 bash -c "$GATE"`, { timeoutMs: 5400000, env: { GATE: cmd } });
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
  // Hardening (9/12): step 8 lane 1 lost five points because `git branch -f` failed silently (the lane branch was checked
  // out in a scratch worktree) and every later commit squashed onto the stale ref. A failed commit now stops the run.
  const r = await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m "$MSG" && git branch -f ${ph.branch} HEAD && test "$(git rev-parse ${ph.branch})" = "$(git rev-parse HEAD)" && git push -q -f origin HEAD:refs/heads/${ph.branch}`, { timeoutMs: 300000, env: { MSG: msg } });
  if (r.exitCode !== 0) {
    const why = `commitPoint failed on ${ph.branch} for "${msg}": ${(r.stdout + r.stderr).slice(-1500)}`;
    await tellCoordinator(`${INT}: commit failed on ${ph.branch}`, why);
    throw new Error(why);
  }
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
    let wipNote = "";
    if (WIPS[point.id]) {
      const w = WIPS[point.id];
      const a = await shell(`${env(ph.dir)}; git diff ${w}^ ${w} > ${WORK}/s8-${point.id}.patch && git diff --stat ${w}^ ${w} && (git apply -3 ${WORK}/s8-${point.id}.patch 2>&1 && echo APPLIED-CLEAN || echo APPLIED-WITH-CONFLICTS); git status --short; rm -f ${WORK}/s8-${point.id}.patch`);
      wipNote = `This point has a change from an earlier run on ${w} (parked, or left unfinished when that run stopped). It has been applied to the working copy with git apply -3:\n${a.stdout}\nResolve any conflict markers, check the change against the point text and the current code, complete or correct it where needed, and show that the acceptance test fails without the change (in a scratch worktree under the work folder, never with git stash) and passes with it.\n\n`;
    }
    let r = await closePoint(ph, dev, point, (first ? `${ph.ctx}\n\n${SRC}\n\n` : "") + wipNote);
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
      continue;
    }
    const wip = await parkPoint(ph, point.id, r.status);
    const p = { point: point.id, status: r.status, question: r.question, open: r.open, wip };
    parked.push(p);
    minors.push(...(r.minors || [])); candidates.push(...(r.candidates || []));
    log(`${ph.name} ${point.id}: parked (${r.status}) on ${wip}`);
    await tellCoordinator(`Fix 8: ${point.id} parked (${r.status})`, `${ph.name}: point ${point.id} is parked on ${wip}; the lane goes on with the points that do not depend on it.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
    await dev.send(prompt("Point {id} is parked ({status}): your changes for it were moved to the branch {wip} and the working copy is back at the last closed point. The open items go to the user and the coordinator. Do not change anything now; go on with the next point when asked, and do not redo {id}.", { id: point.id, status: r.status, wip }));
  }
  // Record candidates, minors and (if stopped) the open items in plan-next-steps, then save.
  const stopText = parked.length || skippedHere.length ? [...parked.map((p) => p.status === "conflict" ? `Parked ${p.point} on ${p.wip} on a requirement conflict:\n${p.question}` : `Parked ${p.point} on ${p.wip}, not closed. Open:\n${list(p.open || [])}`), ...skippedHere.map((s) => `Skipped ${s.point} (needs ${s.needs.join(", ")})`)].join("\n") : "All points closed.";
  await dev.send(prompt("{extra}Phase '{name}' ends. Do not change code. Append to docs/plan-next-steps.md a section '{name}: status and candidates' with: one line on the closed points ({done}); {stop}; then the minor findings and the out-of-list candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { extra: first ? `${ph.ctx}\n\n` : "", name: ph.name, done: done.join(", ") || "none", stop: stopText, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  // Hardening (9/12): three lanes ended with an empty status commit. The section must be in the working copy.
  const wrote = await shell(`${env(ph.dir)}; git add -A && ! git diff --cached --quiet ${ph.branch} -- docs/plan-next-steps.md`);
  if (wrote.exitCode !== 0) await dev.send(prompt("docs/plan-next-steps.md has no new section: `git diff {b} -- docs/plan-next-steps.md` is empty. Append the section '{name}: status and candidates' now, as asked, and do not change code.", { b: ph.branch, name: ph.name }));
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



// ---------- Step 8 lane 1 re-land ----------
const S8 = JSON.parse((await shell(`cat ${REPO}/docs/workflows/step8-points.json`)).stdout);
const IDS = ["EX5", "EX6", "BC1", "IN1", "SV15"];
const POINTS = S8.lanes.lane1.points.filter((p) => IDS.includes(p.id));
if (POINTS.length !== IDS.length) throw new Error("lane 1 points not found in step8-points.json");
const LOST = (args && args.lost) || "a176a52";
const FROM = (args && args.lostBase) || "3de02dc";
const BRANCH = "relane1";
const FE = `npm run typecheck && npm run lint && npm test && npm run build`;
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo fmt --all -- --check && cargo test && cargo clippy --all-targets -- -D warnings)`;
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const RUFF = `uvx --no-config ruff@0.13.3 check --config ruff.toml`;
const changedChecks = (base) => `CH=$( (git diff --name-only --diff-filter=d ${base}; git ls-files -o --exclude-standard) | sort -u); PYF=$(printf '%s\\n' "$CH" | grep '\\.py$' || true); WF=$(printf '%s\\n' "$CH" | grep -E '^\\.github/workflows/.*\\.ya?ml$' || true); { [ -z "$PYF" ] || ${RUFF} $PYF; } && { [ -z "$WF" ] || actionlint $WF; }`;
const G_UI = `${FE} && npm run browser-check`;
const fullGate = () => `${G_UI} && ${RUST} && ${PY_FULL} && ${RUFF} tracer scripts e2e && npm run e2e`;
const prepare = (path, base, branchCmd) => {
  const SETTINGS = JSON.stringify({ shellCommandPrefix: `${ENV_LINE} TMPDIR=${tmpOf(path)}; install -d -m 755 ${TMP_ROOT} ${tmpOf(path)}` });
  return shell(`${env(path)}; git reset -q --hard ${base} && ${branchCmd} mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 1800000, env: { SETTINGS } });
};
const pointsText = POINTS.map((p) => `### ${p.id}: ${p.title}\n${p.body}`).join("\n\n");

const setup = await shell(`cd ${REPO} && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && git fetch -q origin && test "$(git rev-parse main)" = "$(git rev-parse origin/main)" && git log --oneline -1`, { timeoutMs: 300000 });
if (setup.exitCode !== 0) throw new Error("REPO must be clean on main, equal to origin/main: " + setup.stdout + setup.stderr);
log(`base: ${setup.stdout.trim()}`);

const result = await withWorktree("rl1", async ({ path }) => {
  phase("Setup");
  const s = await prepare(path, "main", `git branch -f ${BRANCH} HEAD &&`);
  if (s.exitCode !== 0) throw new Error("setup: " + s.stdout + s.stderr);
  const [head, base] = s.stdout.trim().split("\n");
  const a = await shell(`${env(path)}; git diff ${FROM} ${LOST} > ${WORK}/relane1.patch && git diff --stat ${FROM} ${LOST} | tail -1 && (git apply -3 ${WORK}/relane1.patch 2>&1 && echo APPLIED-CLEAN || echo APPLIED-WITH-CONFLICTS); git status --short; rm -f ${WORK}/relane1.patch`);
  log(`worktree ${path} at ${head}; ${a.stdout.trim().split("\n").slice(-14).join(" | ")}`);
  const ph = { name: "Step 8 lane 1 re-land", branch: BRANCH, dir: path, ctx: contextFor(path), gate: `${changedChecks(base)} && ${G_UI}` };
  const dev = agent.create({ name: "rl1-dev", role: "developer" });

  phase("Re-land");
  let rep = await dev.send(prompt(`{ctx}

{src}

Task: re-land five points of step 8 lane 1 that were reported closed but never merged. The merge ad8444d took the lane branch at ${FROM} (SV10 only); the lane's later work is squashed in commit ${LOST} (the diff ${FROM}..${LOST}: 11 files), which is on no merged branch. That diff has been applied to your working copy (main) with git apply -3:
{applied}
Since then main gained fix 8 lane D (EX7: blurred box-shadow dropped in the exported SVG, browser-check section 22; EX8: clamped multi-line values with overflow visible in the export clone, pinSingleLines measuring first then writing, and EX8.1; EX8 also recovered the EX5 part of src/viz/export.ts, its unit tests and the 19b/19b2 checks from 9072a5b, an earlier snapshot of EX5) and other step 8 and fix 8 points. See git log main -- <file> and the "Fix 8 lane D" and "Step 8 lane 1 merge" sections of docs/plan-next-steps.md.

1. Resolve every conflict marker and every duplicate (EX5 code that is now on main twice) keeping the behavior of both sides: all of EX5, EX6, BC1, IN1 and SV15 as in ${LOST}, and all of EX7, EX8 and EX8.1 as on main. Number the browser-check sections without clashes and keep its header list in order.
2. For each of the five points, show its acceptance test red on main (a baseline: git worktree add --detach under {work}/rl1-dev/ at ${base}, removed at the end) and green on the working copy; quote the failing and passing lines. If a point's acceptance test cannot be red on main because main already holds that part (EX5's recovered part), say which part and show the remaining parts red.
3. Run the gate and make it pass:
{gate}
Report: how each conflict or duplicate was resolved, the red/green evidence per point, the gate result. If the only way is a product or PRD/TDD change, begin with CONFLICT:.

The five points:
{points}`, { ctx: ph.ctx, src: "The points come from the closed list of docs/plan-next-steps.md, section \"Step 8 (one run before 1.0.0)\"; their text below is authoritative, including the acceptance tests.", applied: a.stdout.trim().slice(-3000), work: WORK, gate: ph.gate, points: pointsText }));
  if (isConflict(rep)) { await tellCoordinator("relane1: CONFLICT", rep); return { status: "conflict", report: rep }; }

  let open = [];
  const minors = [];
  const candidates = [];
  for (let round = 1; round <= 2; round++) {
    let g = await gate(path, ph.gate);
    for (let k = 0; k < 3 && !g.ok; k++) {
      rep = await dev.send(prompt("The gate fails. Fix the cause within the re-land (keep both sides), rerun:\n{gate}\nIf the only failures are the N2 timing checks of browser-check, change nothing and reply starting with N2-NOISE:.\n\nOutput tail:\n{out}", { gate: ph.gate, out: g.output }));
      if (isConflict(rep)) { await tellCoordinator("relane1: CONFLICT", rep); return { status: "conflict", report: rep }; }
      g = await gate(path, ph.gate);
    }
    if (!g.ok) { await tellCoordinator("relane1: gate red", g.output.slice(-3000)); return { status: "gate", output: g.output.slice(-3000) }; }
    const scope = `The five points:\n${pointsText}\n\nDeveloper report:\n${rep}\n\nThe working copy is ${path}; the re-land is \`git -C ${path} diff ${base}\` (base = main ${base}; the workflow commits snapshots after every agent turn, so compare with ${base}). The lost commit is ${LOST} (diff ${FROM}..${LOST}). Also check that nothing of EX7, EX8 and EX8.1 on main was lost or weakened.`;
    const c = await parallel("checks", {
      review: () => agent(prompt("{ctx}\n\nVerify the re-land of EX5, EX6, BC1, IN1 and SV15 (each point as specified, against the current code) and regressions it causes, EX7/EX8/EX8.1 included. Reproduce the evidence of each point (it must no longer reproduce) and run the relevant tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, scope, crit: CRITERION }), { role: "reviewer", outputSchema: CHECK_SCHEMA }),
      tests: () => agent(prompt("{ctx}\n\nCheck the acceptance tests of EX5, EX6, BC1, IN1 and SV15 in the re-land: each must fail on main {base} where main lacks the point (use git worktree add --detach under {work}/, never the working copy, never git stash) and pass with the re-land, and assert what the point specifies. Also check that the EX7, EX8 and EX8.1 tests still guard their behavior. Report only problems with these tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, base, work: WORK, scope, crit: CRITERION }), { role: "tests-expert", outputSchema: CHECK_SCHEMA }),
    });
    const all = [...c.review.findings.map((f) => ({ ...f, text: "[review] " + f.text })), ...c.tests.findings.map((f) => ({ ...f, text: "[tests] " + f.text }))];
    const conflict = c.review.conflict || c.tests.conflict;
    if (conflict) { await tellCoordinator("relane1: CONFLICT from the checks", conflict); return { status: "conflict", report: conflict }; }
    open = all.filter((f) => f.severity === "blocking").map((f) => f.text);
    minors.push(...all.filter((f) => f.severity === "minor").map((f) => f.text));
    candidates.push(...all.filter((f) => f.severity === "candidate").map((f) => f.text));
    log(`relane1: round ${round} blocking=${open.length}`);
    if (!open.length) break;
    if (round < 2) {
      rep = await dev.send(prompt("Reviewer and tests expert found these blocking problems. Fix them (or prove one wrong with evidence), rerun the gate:\n{gate}\n\n{open}", { gate: ph.gate, open: list(open) }));
      if (isConflict(rep)) { await tellCoordinator("relane1: CONFLICT", rep); return { status: "conflict", report: rep }; }
    }
  }
  if (open.length) { await tellCoordinator("relane1: blocking findings left after 2 rounds", list(open)); return { status: "open", open }; }
  await commitPoint(ph, `${IDS.join(", ")}: re-land of step 8 lane 1 (lost in ${LOST}, merge ad8444d took ${FROM})`);

  phase("Status section");
  await dev.send(prompt("Do not change code. Append to docs/plan-next-steps.md, right after the section \"Step 8 lane 1 merge (found 9/12, open)\", a section 'Step 8 lane 1 re-land: status and candidates': one line saying EX5, EX6, BC1, IN1 and SV15 are re-landed from {lost} onto main (how the overlap with EX7 and EX8 was resolved, in one sentence); change the heading of the 'Step 8 lane 1 merge' section from 'open' to 'fixed by the re-land'; then the minor findings and the candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { lost: LOST, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  const wrote = await shell(`${env(path)}; git add -A && ! git diff --cached --quiet ${BRANCH} -- docs/plan-next-steps.md`);
  if (wrote.exitCode !== 0) await dev.send(prompt("docs/plan-next-steps.md has no new section: `git diff {b} -- docs/plan-next-steps.md` is empty. Append the section now, as asked.", { b: BRANCH }));

  phase("Full gate");
  let g = await gate(path, fullGate());
  for (let k = 0; k < 3 && !g.ok; k++) {
    const r = await dev.send(prompt("The full gate fails. Fix the cause (keep every behavior), rerun:\n{gate}\nIf the only failures are the N2 timing checks (browser-check or e2e/n2.spec.mjs), change nothing and reply starting with N2-NOISE:. If the only fix is a product behavior or a PRD/TDD change, reply starting with CONFLICT:.\n\nOutput tail:\n{out}", { gate: fullGate(), out: g.output }));
    if (isConflict(r)) { await tellCoordinator("relane1: CONFLICT at the full gate", r); return { status: "conflict", report: r }; }
    g = await gate(path, fullGate());
  }
  if (!g.ok) { await tellCoordinator("relane1: full gate red", g.output.slice(-3000)); return { status: "full gate", output: g.output.slice(-3000) }; }
  await commitPoint(ph, `Step 8 lane 1 re-land: status, minors and candidates in docs/plan-next-steps.md`);
  // The subject check of the hardened merge, here on the re-land branch itself.
  const subj = (await shell(`git log --no-merges --format=%s main..${BRANCH}`)).stdout;
  const have = new Set(subj.split("\n").filter((x) => x.includes(":")).flatMap((x) => x.split(":")[0].split(",").map((y) => y.trim())));
  const lost = IDS.filter((id) => !have.has(id));
  if (lost.length) throw new Error(`relane1 has no commit for ${lost.join(", ")}`);
  return { status: "ok", head: (await shell(`git rev-parse ${BRANCH}`)).stdout.trim(), minors: minors.length, candidates: candidates.length };
});
if (result.status !== "ok") return result;

phase("CI and native");
const ci = await shell(`REPO=${REPO} bash ${WORK}/s8/relane1/ci-check.sh ${result.head} ${BRANCH}`, { timeoutMs: 6 * 3600000 });
log(ci.stdout.trim().split("\n").slice(-12).join(" | "));
if (ci.exitCode !== 0) {
  await tellCoordinator("relane1: CI or native not green, main not moved", `${result.head}\n${ci.stdout.slice(-3000)}`);
  return { ...result, ci: ci.stdout.slice(-3000), main: "not fast-forwarded" };
}
phase("Fast-forward main");
const ff = await shell(`${PATHS}; cd ${REPO} && test -z "$(git status --porcelain)" && git merge -q --ff-only ${BRANCH} && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
const main = ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr;
await tellCoordinator("relane1 ended", `main: ${main}\nre-land head ${result.head}\n${ci.stdout.slice(-2000)}`);
return { ...result, ci: ci.stdout.slice(-2000), main };
