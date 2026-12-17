// Correctness round "corr" (Gabriele approved 17/12, coordinator msg_f92b79ac02cf): points C1-C8 from the verify report
// /root/.cache/stepscope-work/verify/wt/verify/REPORT.md (Stepscope vs an independent settrace oracle and Python Tutor's backend).
// Stage 1: lanes ct1 (C1 comprehension scope), ct2 (C2 defaults, C3 cells, C5 dunders, C7 exception args), ce (C4 exception row,
// C6 yield label), co (C8a permanent oracle test with a PENDING list) in parallel, merged in finish order with the full gate.
// Stage 2: lane cf (C8b: PENDING emptied, oracle acceptance, fixtures vs oracle). Then before/after shots reviewed by a reviewer,
// a fresh release dry run, CI and native. main is NOT fast-forwarded by the workflow (noFf): Gabriele approves the look of C2/C3/C4 first.
// Relaunch 17/12 after run cb434f7c (e2e N2 under load failed every lane end and merge; gate timeout 90 min killed one merge gate):
// e2e with STEPSCOPE_N2_REPORT=1 in the orchestrator gates, N2 measured in the final phase, gate timeout 3 h, filesystem rule.
// Derived from vizfix.js. Claude models only. Launch with pi's cwd = REPO (clean, on main), args { repo, work, coordinator, gates, n2Scale, points }.
const REPO = (args && args.repo) || "/root/git/personale/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
// Orchestrator gates running at once (the agents also run gates inside their turns).
const GATES = (args && args.gates) || 1;
const COORD = (args && args.coordinator) || "";
const N2_SCALE = String((args && args.n2Scale) || 6);
// CARGO_BUILD_JOBS=4: three lanes build at once beside production.
const ENV_LINE = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE} CARGO_BUILD_JOBS=4 VITEST_MAX_WORKERS=4 CARGO_PROFILE_DEV_DEBUG=line-tables-only CARGO_PROFILE_TEST_DEBUG=line-tables-only`;
const PATHS = ENV_LINE;
// Disk rules (9/12): each worktree gets its own TMPDIR on disk, traversable by every user (the atomic_write sticky-folder test drops
// to uid 65534, so not under /root).
const TMP_ROOT = "/var/tmp/stepscope-gate";
const tmpOf = (dir) => `${TMP_ROOT}/${dir.split("/").filter(Boolean).pop()}`;
const INT = "corr";
// Relaunch support (as in step67.js): lanes to leave out (their points run elsewhere), lane branches whose closed points
// are kept (the lane starts from that branch and skips them), and parked points whose diff is applied before they start.
const SKIP_LANES = (args && args.skipLanes) || [];
const RESUME = (args && args.resume) || {};
const WIPS = (args && args.wips) || {};
// Lanes whose points all closed (status commit included) before a stop: no agent turns, the lane branch goes straight to the merge queue.
const FINISHED = (args && args.finished) || [];
// Points left to the fix lane (parked or waiting for the user): not retried.
const SKIP_POINTS = (args && args.skipPoints) || [];
// Review findings of points closed before a pause (file written by the orchestrator), for the lane status sections.
const PRIOR = (args && args.priorFindings) || "";

const USER_ACTIONS = (args && args.userActions) || "User actions A1 and A2 are done (updater public key /root/.tauri/stepscope.key.pub, GitHub secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD set); never print, copy or commit the private key or its password in /root/.tauri. A9 (icons): the current icons stay (the user may send artwork before the release build; that is not a point). The other user actions (A3, A6, A7, A8, A10) come later.";
const contextFor = (dir, files) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them; the product decisions Q1-Q33 hold for the behavior they built. N4 is decided (9/12, PRD section 7): do not touch it. ${USER_ACTIONS} A missing user action is never a CONFLICT and never opens a report: if it limits what you can check, say so in the body of the report (a report that starts with CONFLICT parks the point, so start with CONFLICT only for a real requirement conflict). Line numbers quoted by the points were read on 7f41f99, the base of this round.
This run is the correctness round "corr" (approved by the user, Gabriele, on 17/12). Product behavior changes only as the points C1-C8 say; the TDD/PRD text changes needed to state the behavior of those points are approved (TDD 4.4 rows for function, cell, class, instance, the frame/comprehension rule, the viz pane exception row and yield label, TDD section 8 for the oracle test, docs/known-issues.md). Any other PRD/TDD requirement change is a CONFLICT. Keep the layout algorithm as is (src/viz/layout.ts and src/viz/route.ts rules): new rows and new small cards go through the existing layout; a PT-like layout is a separate future round. Your lane owns only these files (other lanes change other files at the same time): ${files || "any file the merge needs (you are the merge developer)"}. Do not edit a file outside that list; if a point needs one, say so in your report instead.
Filesystem rule (17/12, after an agent replaced /dev/null): never write, link, move or delete anything outside your working copy, its TMPDIR and your folder under the work folder; no system paths (/dev, /proc, /sys, /etc, /usr, /var outside your TMPDIR, /root outside those folders), never use a system path as the target of ln, cp, mv, rm or a redirection other than reading or discarding output (> /dev/null is fine), no sudo, no package installs (apt, pip install into an interpreter, npm -g); production services run on this host. Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change; a point that says to amend a TDD section has that approval). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the decisions of steps 4 to 8, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (budget 16 ms x ${N2_SCALE} in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix (PF2 adds an N2 spec in the window with the budget its point gives): never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). Never check out a lane branch (or any branch named in your prompt) in another worktree: the orchestrator must be able to move it; for a baseline use "git worktree add --detach <path> <commit>". For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
GitHub Actions points: GitHub runs are allowed only where the point asks for one. Trigger a run by pushing a snapshot of the working copy without committing in it: git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>. Run branches: gh-run/<your lane branch> for ci.yml and native.yml, release-dry-run/<your lane branch> for release.yml. Follow it with gh run list --branch <run branch>, gh run watch <id> --exit-status, gh run view <id> --log, and quote the run id and the log lines the point asks for. Delete any draft release a dry run creates, unless the point says otherwise.
Environment: headless Linux server, 16 threads and 62 GB shared with the other lanes and with production services: keep test runs to what the point needs (run e2e and browser-check inside your turn only when the point is about them; the orchestrator runs the gate), run heavy commands under nice -n 10; everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy, rustfmt), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), ruff via "uvx --no-config ruff@0.13.3 check --config ruff.toml", actionlint, gh (authenticated), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Your shell has TMPDIR=${tmpOf(dir)} on disk: use it (not /tmp) for test temp folders. Repository copies, builds and large data go under ${WORK}/<your-agent-name>/ and are removed when done; never set CARGO_TARGET_DIR outside the working copy (a scratch worktree builds in its own target, removed with it). Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the verify report /root/.cache/stepscope-work/verify/wt/verify/REPORT.md (Stepscope on main 7f41f99 compared step by step with an independent settrace oracle and Python Tutor's backend on 38 programs) and the coordinator's GO of 17/12 approved by Gabriele. The point text below is authoritative, including its labels and acceptance tests. Line numbers quoted by the report and the points were read on main 7f41f99 (the base of this round).`;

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

const CRITERION = `Severity (mandatory): "blocking" only if (a) the point is not done as specified (including its decision), (b) an acceptance test (vitest or the lane's browser-check module) is missing, does not fail on the lane base, or does not assert what the point specifies, (c) the change causes a regression an ordinary student program or ordinary app usage can hit (a wrong or missing variable or object in a frame or card compared with what Python holds, a card overlap, an arrow ending on the wrong object, a card moving that F34 says must stay), (d) the diff changes a file outside the lane's files or a file the point does not need, or (e) the TDD/known-issues text the point names is not updated. A new problem outside the point is "candidate" (it does not block), unless it is a crash, data loss or wrong state in an ordinary program: then "blocking". The N2 timing checks of browser-check run at STEPSCOPE_N2_SCALE=${N2_SCALE} on this loaded server: a failure there blocks only if this point's change makes those timings clearly worse (compare with a baseline worktree, same host, alternating runs). For a point verified by a GitHub Actions run, read that run's logs instead of re-running it. Everything else is "minor". At most 8 findings. Do not re-raise items already in docs/known-issues.md or docs/plan-next-steps.md. If the point cannot be satisfied without changing a PRD/TDD requirement beyond the approved decisions, set "conflict" to the question.`;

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
    r = await shell(`${env(dir)}; install -d -m 755 ${TMP_ROOT} $TMPDIR && find $TMPDIR -mindepth 1 -delete; nice -n 10 bash -c "$GATE"`, { timeoutMs: 10800000, env: { GATE: cmd } });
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

const NEW_METHOD = "Method: first write the acceptance tests (vitest, plus the real-engine checks in the lane's browser-check module) and run them to show they fail on the current code (quote the failures). Then make the smallest sound fix and show they pass. Re-apply the prototypes by hand where they help; check every hunk against the current code. If the point is already satisfied or obsolete, prove it with evidence instead (begin the report with OBSOLETE:).";

// One point: dev writes the failing test, fixes, gate; reviewer + tests-expert on the point only. Max 2 rounds.
async function closePoint(ph, dev, point, extra) {
  let rep = await dev.send(prompt("{extra}Point {id}: {title}\n{body}\n\n{method}\nThen run the gate and make it pass:\n{gate}\nReport: files changed, the acceptance tests and their before/after results, the browser-check counters before/after where the point gives numbers, the TDD/known-issues text changed, gate result.", { extra: extra || "", id: point.id, title: point.title, body: point.body, method: NEW_METHOD, gate: ph.gate }));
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
      review: () => agent(prompt("{ctx}\n\n{src}\n\nVerify this single point and only it, plus regressions caused by its changes. Reproduce the defect of the point on the lane base and show it no longer reproduces (with the oracle and the corpus of /root/.cache/stepscope-work/verify/wt/verify on the programs and steps the point names, read-only, and the lane's browser-check module), and run the relevant tests. For a UI change, look at a screenshot of the card at a step the point names (bench build, node scripts/viz-geometry.mjs or the shot script /root/.cache/stepscope-work/verify/wt/verify/shotscript/st_shots.mjs adapted in a scratch copy). Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, scope, crit: CRITERION }), { role: "reviewer", outputSchema: CHECK_SCHEMA }),
      tests: () => agent(prompt("{ctx}\n\n{src}\n\nCheck the acceptance tests of this single point (vitest and the lane's browser-check module): they must fail without the fix (try reverting the fix in a scratch copy under {work}/, never in the working copy and never with git stash) and pass with it, and assert the behavior the point specifies with exact values where the point gives them. Existing tests changed by the point must change only as the point says (for example the inverted 'older wins' case). Report only problems with this point's tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, work: WORK, scope, crit: CRITERION }), { role: "tests-expert", outputSchema: CHECK_SCHEMA }),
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
      wipNote = `This point has a change from an earlier run on ${w} (parked, or left unfinished when that run stopped). It has been applied to the working copy with git apply -3:\n${a.stdout}\nResolve any conflict markers, check the change against the point text and the current code, complete or correct it where needed, and show that the acceptance test fails without the change (in a scratch worktree under the work folder, never with git stash) and passes with it.${PRIOR ? ` Review findings from before the pause for this point, if any, are the lines starting with ${point.id} in ${PRIOR}: fix the blocking ones.` : ""}\n\n`;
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
    await tellCoordinator(`${INT}: ${point.id} parked (${r.status})`, `${ph.name}: point ${point.id} is parked on ${wip}; the lane goes on with the points that do not depend on it.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
    await dev.send(prompt("Point {id} is parked ({status}): your changes for it were moved to the branch {wip} and the working copy is back at the last closed point. The open items go to the user and the coordinator. Do not change anything now; go on with the next point when asked, and do not redo {id}.", { id: point.id, status: r.status, wip }));
  }
  // Record candidates, minors and (if stopped) the open items in plan-next-steps, then save.
  const stopText = parked.length || skippedHere.length ? [...parked.map((p) => p.status === "conflict" ? `Parked ${p.point} on ${p.wip} on a requirement conflict:\n${p.question}` : `Parked ${p.point} on ${p.wip}, not closed. Open:\n${list(p.open || [])}`), ...skippedHere.map((s) => `Skipped ${s.point} (needs ${s.needs.join(", ")})`)].join("\n") : "All points closed.";
  await dev.send(prompt("{extra}Phase '{name}' ends. Do not change code. Append to docs/plan-next-steps.md a section '{name}: status and candidates' with: one line on the closed points ({done}); {stop}; then the minor findings and the out-of-list candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { extra: (first ? `${ph.ctx}\n\n` : "") + (ph.prior && ph.prior.length && PRIOR ? `The points ${ph.prior.join(", ")} were closed before a pause; their review findings are the lines starting with those ids in ${PRIOR}: include them below with the others (minor and candidate only; blocking ones were fixed).\n\n` : ""), name: ph.name, done: [...(ph.prior || []), ...done].join(", ") || "none", stop: stopText, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  // Hardening (9/12): three lanes ended with an empty status commit. The section must be in the working copy.
  const wrote = await shell(`${env(ph.dir)}; git add -A && ! git diff --cached --quiet ${ph.branch} -- docs/plan-next-steps.md`);
  if (wrote.exitCode !== 0) await dev.send(prompt("docs/plan-next-steps.md has no new section: `git diff {b} -- docs/plan-next-steps.md` is empty. Append the section '{name}: status and candidates' now, as asked, and do not change code.", { b: ph.branch, name: ph.name }));
  let g = await gate(ph.dir, ph.endGate);
  // One re-gate: an N2 timing failure on the loaded server is not a lane failure.
  if (!g.ok) g = await gate(ph.dir, ph.endGate);
  if (g.ok) {
    await commitPoint(ph, `${ph.name}: status, minors and candidates in docs/plan-next-steps.md`);
  } else {
    await parkPoint(ph, "end", "gate failing at the end of the lane");
  }
  await shell(`git push -q origin --delete gh-run/${ph.branch} release-dry-run/${ph.branch} 2>/dev/null; true`);
  return { done, parked: parked.map((p) => ({ point: p.point, status: p.status, wip: p.wip })), skipped: skippedHere.map((x) => `${x.point} (needs ${x.needs.join(", ")})`), gateOk: g.ok, minors: minors.length, candidates: candidates.length };
}


// Merge a lane branch into corr with the full gate; roll back on failure. Runs inside the "corrm" withWorktree scope.
// git merge of one lane, with the merge developer resolving conflicts; on failure the worktree is back at its HEAD before.
async function mergeOnly(l, MERGE, mdev, points) {
  const msg = `Merge ${l.branch} into ${INT}: ${points.join(", ") || "no closed points"}`;
  const pre = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const rollback = `git merge --abort 2>/dev/null; git reset -q --hard ${pre} && git clean -fdq`;
  // Hardening (9/12): the lane ref must hold a commit for every closed point it brings (subject "<id>: ..." or "<id>, <id>: ...").
  const subj = await shell(`git log --no-merges --format=%s HEAD..${l.branch}`);
  const ids = new Set(subj.stdout.split("\n").filter((s) => s.includes(":")).flatMap((s) => s.split(":")[0].split(",").map((x) => x.trim())));
  const lost = points.filter((id) => !ids.has(id));
  if (subj.exitCode !== 0 || lost.length) {
    const why = `lane ref ${l.branch} has no commit for ${lost.join(", ") || "(git log failed)"}: not merged`;
    await tellCoordinator(`${INT}: merge of ${l.branch} refused`, why);
    return { ok: false, why };
  }
  const m = await shell(`${env(MERGE)}; git merge --no-ff -m "$MSG" ${l.branch}`, { timeoutMs: 300000, env: { MSG: msg } });
  if (m.exitCode !== 0) {
    await mdev.send(prompt("{ctx}\n\nThe merge of branch {b} into {int} in {dir} has conflicts. Resolve every conflict keeping the behavior of both sides (both branches implement points C1-C8 of the correctness round, from /root/.cache/stepscope-work/verify/wt/verify/REPORT.md; lanes ct1, ct2 and ce may all touch tracer/stepscope_tracer, src/trace, src/viz/Frames.tsx, src/i18n and docs/TDD.md; see git log of each side). For the generated fixtures (fixtures/traces/*.json) do not merge the JSON by hand: resolve the code first, then regenerate them with uv run --no-project --python 3.13 --with numpy --with pandas python scripts/gen_fixtures.py. For docs/plan-next-steps.md keep every section of both sides (each lane appends its own 'status and candidates' section; keep them in lane order). For tracer/tests/oracle/allowed.py keep the PENDING entries of points not merged yet. Then `git add` the resolved files. Do not commit and do not run the full gate yet; run the tests of the conflicting areas. Report what you resolved.", { ctx: contextFor(MERGE), b: l.branch, int: INT, dir: MERGE }));
    // The runtime snapshot after the agent's turn may already have committed the merge: then only its message changes.
    const u = await shell(`if git rev-parse -q --verify MERGE_HEAD >/dev/null; then git add -A && git commit -q -m "$MSG"; else test "$(git rev-parse HEAD^2 2>/dev/null)" = "$(git rev-parse ${l.branch})" && git commit -q --amend -m "$MSG"; fi && ! git diff ${pre} HEAD | grep -qE '^\\+(<<<<<<<|>>>>>>>)( |$)'`, { env: { MSG: msg } });
    if (u.exitCode !== 0) {
      await shell(rollback);
      return { ok: false, why: "conflicts not resolved (or markers left): " + u.stdout + u.stderr };
    }
  }
  return { ok: true };
}

async function mergeLane(l, MERGE, mdev, points) {
  phase(`Merge ${l.key}`);
  const pre = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const rollback = `git merge --abort 2>/dev/null; git reset -q --hard ${pre} && git clean -fdq`;
  const mo = await mergeOnly(l, MERGE, mdev, points);
  if (!mo.ok) return { lane: l.key, merged: false, why: mo.why };
  const merged = (await shell(`git rev-parse HEAD`)).stdout.trim();
  // A lane may add packages: the merge worktree installs what the merged lockfile says.
  const full = fullGate();
  let g = await gate(MERGE, `npm ci --silent --no-audit --no-fund >/dev/null && ${full}`);
  for (let k = 0; k < 3 && !g.ok; k++) {
    const rep = await mdev.send(prompt("{ctx}\n\nAfter merging {b} into {int} the full gate fails. Fix the cause (an interaction between the merged branches, most likely), keep both behaviors, rerun:\n{gate}\nIf the only failures are the N2 timing checks of browser-check, change nothing and reply starting with N2-NOISE:. If the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { ctx: contextFor(MERGE), b: l.branch, int: INT, gate: full, out: g.output }));
    if (isConflict(rep)) { await tellCoordinator(`${INT}: merge of ${l.branch}`, rep); break; }
    g = await gate(MERGE, full);
  }
  if (!g.ok) {
    await shell(rollback);
    await tellCoordinator(`${INT}: merge of ${l.branch} rolled back`, "Full gate fails after the merge:\n" + g.output.slice(-3000));
    return { lane: l.key, merged: false, why: "full gate fails after merge: " + g.output.slice(-1500) };
  }
  // The fixes after the merge (runtime snapshots) become one commit.
  await shell(`${env(MERGE)}; git add -A && git reset -q --soft ${merged} && (git diff --cached --quiet || git commit -qm "$FIX") && git branch -f ${INT} HEAD && git push -q -f origin HEAD:refs/heads/${INT}`, { timeoutMs: 300000, env: { FIX: `Fix after merging ${l.branch}` } });
  points.forEach((id) => closed.add(id));
  return { lane: l.key, merged: true, points };
}

// Both stages: 1-3 finished lanes merged together under ONE full gate. If the gate still fails after one
// fix round, the batch is rolled back and each lane is merged alone with mergeLane.
async function mergeBatch(items, MERGE, mdev) {
  if (items.length === 1) return [await mergeLane(items[0].l, MERGE, mdev, items[0].points)];
  phase(`Merge ${items.map((i) => i.l.key).join("+")}`);
  const pre = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const rollback = `git merge --abort 2>/dev/null; git reset -q --hard ${pre} && git clean -fdq`;
  const out = [];
  const inBatch = [];
  for (const i of items) {
    const mo = await mergeOnly(i.l, MERGE, mdev, i.points);
    if (mo.ok) inBatch.push(i); else out.push({ lane: i.l.key, merged: false, why: mo.why });
  }
  if (!inBatch.length) return out;
  const merged = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const names = inBatch.map((i) => i.l.branch).join(", ");
  const full = fullGate();
  let g = await gate(MERGE, `npm ci --silent --no-audit --no-fund >/dev/null && ${full}`);
  if (!g.ok) {
    const rep = await mdev.send(prompt("{ctx}\n\nAfter merging {b} into {int} the full gate fails. Fix the cause (an interaction between the merged branches, most likely), keep every behavior, rerun:\n{gate}\nIf the only failures are the N2 timing checks of browser-check, change nothing and reply starting with N2-NOISE:. If the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { ctx: contextFor(MERGE), b: names, int: INT, gate: full, out: g.output }));
    if (!isConflict(rep)) g = await gate(MERGE, full);
  }
  if (!g.ok) {
    log(`batch ${names}: full gate fails after one fix round, merging one lane per gate`);
    await shell(rollback);
    for (const i of inBatch) out.push(await mergeLane(i.l, MERGE, mdev, i.points));
    return out;
  }
  await shell(`${env(MERGE)}; git add -A && git reset -q --soft ${merged} && (git diff --cached --quiet || git commit -qm "$FIX") && git branch -f ${INT} HEAD && git push -q -f origin HEAD:refs/heads/${INT}`, { timeoutMs: 300000, env: { FIX: `Fix after merging ${names}` } });
  for (const i of inBatch) {
    i.points.forEach((id) => closed.add(id));
    out.push({ lane: i.l.key, merged: true, points: i.points, batch: names });
  }
  return out;
}


// ---------- Lanes ----------
// args.points: { lanes: { key: { name, branch, gate, points: [{ id, title, body, deps }] } }, mergeOrder }.
const R = JSON.parse((await shell(`cat ${(args && args.points) || WORK + "/corr/points.json"}`)).stdout);
const FE = `npm run typecheck && npm run lint && npm test && npm run build`;
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo fmt --all -- --check && cargo test && cargo clippy --all-targets -- -D warnings)`;
const PY_FAST = `for v in 3.9 3.13; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done`;
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const RUFF = `uvx --no-config ruff@0.13.3 check --config ruff.toml`;
// Lint of the files the lane changed since its base (committed points and the working copy): ruff on .py, actionlint on workflows.
const changedChecks = (base) => `CH=$( (git diff --name-only --diff-filter=d ${base}; git ls-files -o --exclude-standard) | sort -u); PYF=$(printf '%s\\n' "$CH" | grep '\\.py$' || true); WF=$(printf '%s\\n' "$CH" | grep -E '^\\.github/workflows/.*\\.ya?ml$' || true); { [ -z "$PYF" ] || ${RUFF} $PYF; } && { [ -z "$WF" ] || actionlint $WF; }`;
const G_UI = `${FE} && npm run browser-check`;
const G_UI_RUST = `${G_UI} && ${RUST}`;
const GATES_BY_NAME = {
  "FE only": FE,
  G_UI_PY: `${G_UI} && ${PY_FULL}`,
  G_UI,
  G_UI_RUST,
  G_PY: `${FE} && ${PY_FULL}`,
  G_FE_RUST: `${FE} && ${RUST}`,
  G_RUST: `${FE} && ${RUST}`,
  G_L5: G_UI_RUST,
};
const closed = new Set((args && args.closedBefore) || []);
// Relaunch 17/12: run cb434f7c lost 5 h because the e2e n2.spec 621-object check (p95 under 16 ms x scale 6) failed at every
// lane end and merge (p95 130-171 ms) with four lanes loading the host, also on lane co, whose app is identical to main. The
// orchestrator gates now run e2e with STEPSCOPE_N2_REPORT=1 (the p95 is printed, as in CI); N2 is measured in the final phase,
// base against head alternating on the quieter host (task "n2").
const E2E = `STEPSCOPE_N2_REPORT=1 npm run e2e`;
const fullGate = () => `${G_UI_RUST} && ${PY_FULL} && ${RUFF} tracer scripts e2e && ${E2E}`;
const lane = (key) => {
  const l = R.lanes[key];
  if (!DEVS[key]) throw new Error(`no developer handle for lane ${key}`);
  if (!GATES_BY_NAME[l.gate]) throw new Error(`unknown gate ${l.gate} for ${key}`);
  return { key, name: l.name, branch: l.branch, points: l.points, gateName: l.gate, files: l.files };
};
// agent.create needs a literal name (workflow preflight).
const DEVS = {
  ct1: () => agent.create({ name: "corr-t1-dev", role: "developer" }),
  ct2: () => agent.create({ name: "corr-t2-dev", role: "developer" }),
  ce: () => agent.create({ name: "corr-e-dev", role: "developer" }),
  co: () => agent.create({ name: "corr-o-dev", role: "developer" }),
  cf: () => agent.create({ name: "corr-f-dev", role: "developer" }),
};
// Worktree setup: reset to base, agent shell prefix (with this worktree's TMPDIR) in .pi/settings.json (git-excluded), npm ci.
const prepare = (path, base, branchCmd) => {
  const SETTINGS = JSON.stringify({ shellCommandPrefix: `${ENV_LINE} TMPDIR=${tmpOf(path)}; install -d -m 755 ${TMP_ROOT} ${tmpOf(path)}` });
  return shell(`${env(path)}; git reset -q --hard ${base} && ${branchCmd} mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 1800000, env: { SETTINGS } });
};
const BASE = (args && args.base) || "main";
// Relaunch after a pause (10/12): RESUME[key] = lane ref to start from; its closed points (one commit "<id>: ..." each since
// BASE) are kept and skipped. FINISHED lanes (status commit included) go straight to the merge queue with no agent turn.
async function runLane(l, path, base) {
  const start = RESUME[l.key] || base;
  const setup = await prepare(path, start, `git branch -f ${l.branch} HEAD &&`);
  if (setup.exitCode !== 0) return { done: [], parked: [{ point: "setup", status: (setup.stdout + setup.stderr).slice(-1500) }], skipped: [], gateOk: false, path };
  const [head] = setup.stdout.trim().split("\n");
  const sha = (await shell(`git -C ${path} rev-parse ${base}`)).stdout.trim();
  const subj = (await shell(`git -C ${path} log --no-merges --format=%s ${sha}..HEAD`)).stdout;
  const prior = l.points.map((p) => p.id).filter((id) => subj.split("\n").some((s) => s.startsWith(id + ":")));
  if (FINISHED.includes(l.key)) {
    log(`${l.name}: finished before the pause at ${head}, closed ${prior.join(", ")}`);
    return { done: prior, parked: [], skipped: [], gateOk: true, minors: 0, candidates: 0, path };
  }
  const points = l.points.filter((p) => !SKIP_POINTS.includes(p.id) && !prior.includes(p.id));
  log(`${l.name}: worktree ${path} at ${head}; kept ${prior.join(", ") || "none"}`);
  const dev = DEVS[l.key]();
  const gate = `${changedChecks(sha)} && ${GATES_BY_NAME[l.gateName]}`;
  const r = await runPhase({ ...l, dir: path, ctx: contextFor(path, l.files), gate, endGate: `${gate} && ${E2E}`, points, prior }, dev);
  return { ...r, done: [...prior, ...r.done], path };
}
let mdev = null;
const inMerge = (fn) => withWorktree("corrm", async ({ path }) => {
  if (!mdev) {
    const s = await prepare(path, INT, "");
    if (s.exitCode !== 0) return { merged: false, why: "merge worktree setup: " + s.stdout + s.stderr };
    mdev = agent.create({ name: "corr-merge-dev", role: "developer" });
  }
  return fn(path);
});

// Relaunch after a pause (12/12): args.keepInt = the integration commit to keep (lanes already merged into it); INT is not reset to main.
const KEEP_INT = (args && args.keepInt) || "";
const intCmd = KEEP_INT ? `test "$(git rev-parse origin/${INT})" = "$(git rev-parse ${KEEP_INT})" && git branch -f ${INT} ${KEEP_INT}` : `git branch -f ${INT} main && git push -q -f origin ${INT}:refs/heads/${INT}`;
const setup = await shell(`cd ${REPO} && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && git fetch -q origin && test "$(git rev-parse main)" = "$(git rev-parse origin/main)" && ${intCmd} && git log --oneline -1 ${INT}`, { timeoutMs: 300000 });
if (setup.exitCode !== 0) throw new Error("REPO must be clean on main, equal to origin/main: " + setup.stdout + setup.stderr);
log(`base: ${setup.stdout.trim()}`);

// Stages: the lanes of a stage start from BASE (stage 1) or from the integration branch (later stages) and merge in finish
// order while the others still run; the merger takes up to 3 waiting lanes per full gate.
async function runStage(keys, base) {
  const queue = [];
  let left = keys.length;
  let wake = null;
  const signal = () => { if (wake) { const w = wake; wake = null; w(); } };
  const tasks = {};
  for (const k of keys) {
    tasks[k] = async () => {
      let r;
      try {
        r = await withWorktree(`corr-${k}`, ({ path }) => runLane(lane(k), path, base));
        queue.push({ k, r });
      } finally {
        left--;
        signal();
      }
      return r;
    };
  }
  tasks.merger = async () => {
    const merges = [];
    for (;;) {
      if (!queue.length) {
        if (left === 0) break;
        await new Promise((resolve) => { wake = resolve; });
        continue;
      }
      const taken = queue.splice(0, 3);
      const batch = [];
      for (const q of taken) {
        if (q.r.done.length) batch.push({ l: lane(q.k), points: q.r.done }); else merges.push({ lane: q.k, merged: false, why: "no closed points" });
      }
      if (batch.length) merges.push(...await inMerge((path) => mergeBatch(batch, path, mdev)));
      // Disk rules: a lane's cargo target and temp folder go as soon as it is merged (or has nothing to merge).
      for (const q of taken) {
        if (merges.some((m) => m.lane === q.k && m.merged) || !q.r.done.length) await shell(`rm -rf ${q.r.path}/src-tauri/target ${tmpOf(q.r.path)}`);
      }
    }
    return merges;
  };
  const r = await parallel(...["stage", tasks]);
  const m = r.merger;
  delete r.merger;
  return { lanes: r, merges: m };
}
const res = {};
const merges = [];
const stages = (R.stages || [R.mergeOrder]).map((st) => st.filter((k) => R.lanes[k] && !SKIP_LANES.includes(k))).filter((st) => st.length);
for (const st of stages) for (const k of st) lane(k); // fail at launch, not in a lane task
for (let n = 0; n < stages.length; n++) {
  phase(`Stage ${n + 1}: ${stages[n].join(", ")}`);
  if (n > 0) await shell(`cd ${REPO} && git fetch -q origin`);
  const st = await runStage(stages[n], n === 0 ? BASE : INT);
  Object.assign(res, st.lanes);
  merges.push(...st.merges);
  const failed = st.merges.filter((m) => !m.merged);
  if (n === 0 && n + 1 < stages.length && failed.length) {
    await tellCoordinator(`${INT}: stage 1 not merged, later stages not started`, list(failed.map((m) => `${m.lane}: ${m.why}`)));
    break;
  }
}
const notMerged = merges.filter((m) => !m.merged);
if (notMerged.length) await tellCoordinator(`${INT}: lanes not merged`, list(notMerged.map((m) => `${m.lane}: ${m.why}`)));

let notices = "n/a";

// Final checks in parallel: measurements (base 14909ea vs head), a fresh release dry run (reviewer), CI and native with ci-check.sh.
// GitHub capacity rule (user, 9/12): a cancelled CI/native job gets one rerun; macOS jobs cancelled again with no step run are accepted.
// FL-DRYRERUN (10/12): a release dry run is never rerun with --failed (cleanup deletes the draft); rerun the whole run.
const ITEMS_SCHEMA = { type: "object", required: ["runId", "green", "items"], properties: { runId: { type: "string" }, green: { type: "boolean" }, items: { type: "array", items: { type: "object", required: ["point", "ok", "evidence"], properties: { point: { type: "string" }, ok: { type: "boolean" }, evidence: { type: "string" } }, additionalProperties: false } } }, additionalProperties: false };
const MEASURE_SCHEMA = { type: "object", required: ["metrics"], properties: { metrics: { type: "array", items: { type: "object", required: ["name", "before", "after", "method"], properties: { name: { type: "string" }, before: { type: "string" }, after: { type: "string" }, method: { type: "string" } }, additionalProperties: false } }, notes: { type: "string" } }, additionalProperties: false };
const BASE_SHA = (args && args.baseSha) || "7f41f99";
let main = "not fast-forwarded";
let dry = null;
let ci = null;
let measure = null;
let n2 = null;
if (!closed.size) {
  main = "not fast-forwarded: nothing merged";
} else {
  phase("Final checks");
  const head = (await shell(`cd ${REPO} && git fetch -q origin && git rev-parse ${INT}`)).stdout.trim();
  const M = `${WORK}/corr/measure`;
  const fin = await parallel("final", {
    measure: () => agent(prompt(args && args.measurePrompt ? args.measurePrompt : "{ctx}\n\nVisual acceptance of the correctness round: base {base} (main before the round) against head {head}. Do not edit tracked files of any worktree. Create two detached worktrees: git -C {repo} worktree add --detach {m}/base {base} and git -C {repo} worktree add --detach {m}/head {head}; npm ci in each and a bench build of each (npx vite build --mode bench --outDir <worktree>/dist-bench). Run under nice -n 10.\nTraces: the before traces are {w}/wt/verify/traces/<program>.json (main 7f41f99). Regenerate the after traces of the same corpus programs ({w}/wt/verify/corpus/<program>.py) with the HEAD tracer: copy {w}/wt/verify/st_trace.py into {m}/head/verify-scratch/ and run it there with uv run --no-project --python 3.13 (it imports scripts/gen_fixtures.py and tracer/tests/harness.py of the worktree it runs in), output to {m}/after-traces/. Check the step count of each after trace equals the before one; if not, map the steps by line and event and say so.\nShots: adapt {w}/wt/verify/shotscript/st_shots.mjs (a copy in each worktree, never the original) to render a given trace at given steps with that worktree's dist-bench: 1400x1000, Fit pressed, steps reached with Home then ArrowRight. Save the viz pane as {w}/corr-shots/<program>-step<k>-before.png and -after.png, and the full window as -before-full.png / -after-full.png. The steps (tracer steps from 0; the UI shows k+1): 01_trappole_gabriele steps 13, 20, 34; 02 (the crea_contatore program) step 32; 04 and 07 at the step the verify report and {w}/shots/index.json give for their (a) item (defaults for 04, cells for 07); 11 step 7; 16 step 10; 30 step 65; 35 step 33. Add the Python Tutor shot of the same step next to it where {w}/shots/<program>/pt-step<k>.png exists (copy it as -pt.png). Also write {w}/corr-shots/index.md: one line per step with the three paths.\nReview: LOOK at every before/after pair (view_image) and answer per pair: does the after picture show the true state of Python at that step (the program and the oracle state {w}/wt/verify/out/raw/<program>.oracle.json; for the after state the oracle is still the reference); is the trap of the program understandable from the after picture; what changed from before; what is still confusing (concrete: card, row, arrow, value); any regression (overlap, a label cut, an arrow to the wrong card). Especially judge the look of C2 (default arguments section), C3 (remembered variables, the shared cell card, the free-variable tag) and C4 (the exception row): Gabriele approves these from your pairs.\nAt the end remove both worktrees (git -C {repo} worktree remove --force) and the folder {m} (keep {w}/corr-shots). Report one metric per pair: name '<program> step k', before = the before image path, after = the after image path, method = your verdict (true state yes/no, trap understandable yes/no, changes, confusing, regressions). Put general caveats in notes.", { ctx: contextFor(`${M}/head`, "none (measurement only)"), base: BASE_SHA, head, repo: REPO, m: M, w: "/root/.cache/stepscope-work/verify" }), { role: "reviewer", outputSchema: MEASURE_SCHEMA }),
    // Follow-up rounds (14/12): args.noDry skips the release dry run; args.noFf leaves the fast-forward to the orchestrator.
    dry: () => args && args.noDry ? Promise.resolve({ runId: "skipped (noDry)", green: true, items: [] }) : inMerge((path) => agent(prompt("{ctx}\n\nRelease dry run of {int} at {head}. Do not edit tracked files. Check that HEAD of {dir} is {head}, push it with git push -f origin HEAD:refs/heads/release-dry-run/{int}, follow the release.yml run (gh run list --branch release-dry-run/{int} --workflow release.yml, gh run watch <id> --exit-status). If a job fails or is cancelled, NEVER use gh run rerun --failed: the cleanup job always deletes the draft, so a partial rerun cannot rebuild latest.json. Rerun the whole run once instead (gh run rerun <id>, without --failed) after the first attempt has completed; a macOS build that GitHub cancels again with no step run (runner capacity) is accepted: list it. Any other job that is not green makes green false. Check in the logs: every build leg green; check-bundle passed and THIRD-PARTY-NOTICES.md is present in every installer, the latest.json the latest-json job uploads has every platform with only https://github.com/<repo>/releases/download/<tag>/<name> URLs and its check step passed; every smoke leg green; cleanup deleted the draft. Afterwards make sure the dry-run draft release and the branch release-dry-run/{int} are gone. Report one item per check with ok and the quoted evidence.", { ctx: contextFor(path), int: INT, dir: path, head }), { role: "reviewer", outputSchema: ITEMS_SCHEMA })),
    n2: () => agent(prompt("{ctx}\n\nN2 of the correctness round, measured on the host while the other final checks run on GitHub: base {base} against head {head}. Do not edit tracked files. Create two detached worktrees: git -C {repo} worktree add --detach {m}/n2base {base} and git -C {repo} worktree add --detach {m}/n2head {head}; npm ci in each. Run under nice -n 10, base and head alternating, 3 runs each: (1) STEPSCOPE_N2_REPORT=1 STEPSCOPE_N2_SCALE=1 npm run e2e -- --spec e2e/n2.spec.mjs (the first run of each builds the app; quote the 'N2 in the app' line of every run); (2) STEPSCOPE_N2_SCALE=1 npm run browser-check, the 'cached step' and N2 lines. Record the host load (uptime) before each run. Report the medians of p95 base vs head and whether head is worse beyond the run-to-run spread. At the end remove both worktrees (git -C {repo} worktree remove --force) and their folders.", { ctx: contextFor(`${M}/n2head`, "none (measurement only)"), base: BASE_SHA, head, repo: REPO, m: M }), { role: "tests-expert", outputSchema: MEASURE_SCHEMA }),
    ci: async () => {
      const c = await shell(`REPO=${REPO} bash ${WORK}/s8/relane1/ci-check.sh ${head} ${INT}`, { timeoutMs: 6 * 3600000 });
      return { ok: c.exitCode === 0, out: c.stdout.slice(-2500) };
    },
  });
  measure = fin.measure;
  n2 = fin.n2;
  dry = fin.dry;
  ci = fin.ci.out;
  if (args && args.noFf) {
    main = `not fast-forwarded (noFf): ${INT} is at ${head}; CI/native ok=${fin.ci.ok}`;
  } else if (dry.green && fin.ci.ok) {
    phase("Fast-forward main");
    const ff = await shell(`${PATHS}; cd ${REPO} && test -z "$(git status --porcelain)" && git fetch -q origin && test "$(git rev-parse origin/${INT})" = "${head}" && git merge -q --ff-only ${head} && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
    main = ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr;
  } else {
    await tellCoordinator(`${INT}: final checks not green, main not moved`, `dry run ${dry.runId} green=${dry.green}\n${list((dry.items || []).filter((i) => !i.ok).map((i) => `${i.point}: ${i.evidence}`))}\nCI/native:\n${ci}`);
  }
}
const n2text = n2 ? n2.metrics.map((x) => `${x.name}: ${x.before} -> ${x.after} (${x.method.slice(0, 120)})`).join("\n") : "none";
const mtext = measure ? measure.metrics.map((x) => `${x.name}: ${x.before} -> ${x.after} | ${x.method.slice(0, 300)}`).join("\n") : "none";
await tellCoordinator(`${INT} ended`, `main: ${main}\nclosed: ${[...closed].join(", ")}\nnot merged: ${JSON.stringify(notMerged)}\nnotices: ${notices.slice(0, 300)}\ndry run: ${dry ? `${dry.runId} green=${dry.green}` : "none"}\nCI/native: ${ci || "none"}\nvisual pairs:\n${mtext}\nN2:\n${n2text}`);
return { lanes: res, merges, notices, measure, n2, dry, ci, closed: [...closed], main };
