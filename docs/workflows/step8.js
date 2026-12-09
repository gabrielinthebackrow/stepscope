// Step 8 run (the last before 1.0.0): lanes from the closed list in docs/workflows/step8-points.json (docs/plan-next-steps.md,
// "Step 8 (one run before 1.0.0)"), in two stages (ten lanes, then two); lanes merge into the integration branch step8 in
// finish order, up to 3 per full gate; after stage 2 a release dry run, the packaged updater check and the PF1 numbers; then
// main fast-forwards.
// Launch with pi's cwd = REPO (clean, on main), concurrency 16, args { repo, work, coordinator, gates, n2Scale }.
// Method as in step67.js / step67-s2.js (relaunch support, streaming merges), with:
// - agent shells get STEPSCOPE_N2_SCALE (args.n2Scale, the coordinator sets it for the load of the day) and CARGO_BUILD_JOBS=4
//   from <worktree>/.pi/settings.json (shellCommandPrefix; .pi/ is in .git/info/exclude); N2-NOISE makes the orchestrator re-gate;
// - git stash is forbidden (refs/stash is shared by all worktrees); the reviewer flags files outside the point;
// - every lane gate checks cargo fmt (in RUST), ruff on the changed .py files and actionlint on the changed workflows; the full
//   gate after a merge runs everything, the E2E specs and full ruff included;
// - GitHub Actions points (lanes 8 and 12): the developer pushes a snapshot commit (HEAD unchanged) to a run branch.
const REPO = (args && args.repo) || "/root/git/personale/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
// Orchestrator gates running at once (the agents also run gates inside their turns).
const GATES = (args && args.gates) || 3;
const COORD = (args && args.coordinator) || "";
const N2_SCALE = String((args && args.n2Scale) || 6);
// CARGO_BUILD_JOBS=4: ten lanes build at once beside production.
const ENV_LINE = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE} CARGO_BUILD_JOBS=4`;
const PATHS = ENV_LINE;
const INT = "step8";
// Relaunch support (as in step67.js): lanes to leave out (their points run elsewhere), lane branches whose closed points
// are kept (the lane starts from that branch and skips them), and parked points whose diff is applied before they start.
const SKIP_LANES = (args && args.skipLanes) || [];
const RESUME = (args && args.resume) || {};
const WIPS = (args && args.wips) || {};
// Lanes whose points all closed (status commit included) before a stop: no agent turns, the lane branch goes straight to the merge queue.
const FINISHED = (args && args.finished) || [];
// Points left to the fix lane (parked or waiting for the user): not retried.
const SKIP_POINTS = (args && args.skipPoints) || [];

// The user's answers to Q24-Q33 and A9 (placeholder: all as recommended until the coordinator sends them).
const DECISIONS = (args && args.decisions) || "the user approved Q24-Q33 as recommended";
const USER_ACTIONS = (args && args.userActions) || "User actions A1 and A2 are done (updater public key /root/.tauri/stepscope.key.pub, GitHub secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD set); never print, copy or commit the private key or its password in /root/.tauri. A9 (icons): the current icons stay (the user may send artwork before the release build; that is not a point). The other user actions (A3, A6, A7, A8, A10) come after the run.";
const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Step 8 (one run before 1.0.0)" has the product decisions (Q24-Q33) and the closed list of points: follow the decisions exactly: ${DECISIONS}; a point that names a PRD/TDD text change for them may make it. ${USER_ACTIONS} A missing user action is never a CONFLICT and never opens a report: if it limits what you can check, say so in the body of the report (a report that starts with CONFLICT parks the point, so start with CONFLICT only for a real requirement conflict). The decisions of steps 4, 5 and 6-7 (Q1-Q23) still hold for the behavior those steps built. Line numbers quoted by the points were read on main 17c2f2d: find the code by name if it moved.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change; a point that says to amend a TDD section has that approval). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the decisions of steps 4 to 8, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (budget 16 ms x ${N2_SCALE} in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix (PF2 adds an N2 spec in the window with the budget its point gives): never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). Never check out a lane branch (or any branch named in your prompt) in another worktree: the orchestrator must be able to move it; for a baseline use "git worktree add --detach <path> <commit>". For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
GitHub Actions points: GitHub runs are allowed only where the point asks for one. Trigger a run by pushing a snapshot of the working copy without committing in it: git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>. Run branches: gh-run/<your lane branch> for ci.yml and native.yml, release-dry-run/<your lane branch> for release.yml. Follow it with gh run list --branch <run branch>, gh run watch <id> --exit-status, gh run view <id> --log, and quote the run id and the log lines the point asks for. Delete any draft release a dry run creates, unless the point says otherwise.
Environment: headless Linux server, 16 threads and 62 GB shared with the other lanes and with production services: keep test runs to what the point needs (run e2e and browser-check inside your turn only when the point is about them; the orchestrator runs the gate), run heavy commands under nice -n 10; everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy, rustfmt), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), ruff via "uvx --no-config ruff@0.13.3 check --config ruff.toml", actionlint, gh (authenticated), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Repository copies, builds, cargo targets and large data go under ${WORK}/<your-agent-name>/ and are removed when done. Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the closed list in docs/plan-next-steps.md, section "Step 8 (one run before 1.0.0)" (read its decisions Q24-Q33 and its Execution plan first). The point text below is authoritative, including its acceptance test.`;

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
    await tellCoordinator(`Step 8: ${point.id} parked (${r.status})`, `${ph.name}: point ${point.id} is parked on ${wip}; the lane goes on with the points that do not depend on it.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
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

// Merge a lane branch into step8 with the full gate; roll back on failure. Runs inside the "s8m" withWorktree scope.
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
    await mdev.send(prompt("{ctx}\n\nThe merge of branch {b} into {int} in {dir} has conflicts. Resolve every conflict keeping the behavior of both sides (both branches implement closed points of the Step 8 list; see git log of each side). For docs/plan-next-steps.md keep every section of both sides (each lane appends its own 'status and candidates' section; keep them in lane order). Then `git add` the resolved files. Do not commit and do not run the full gate yet; run the tests of the conflicting areas. Report what you resolved.", { ctx: contextFor(MERGE), b: l.branch, int: INT, dir: MERGE }));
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
    if (isConflict(rep)) { await tellCoordinator(`Step 8: merge of ${l.branch}`, rep); break; }
    g = await gate(MERGE, full);
  }
  if (!g.ok) {
    await shell(rollback);
    await tellCoordinator(`Step 8: merge of ${l.branch} rolled back`, "Full gate fails after the merge:\n" + g.output.slice(-3000));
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

// ---------- Step 8 ----------
// docs/workflows/step8-points.json: { lanes: { laneN: { name, branch, stage, gate, points: [{ id, title, body, deps }] } }, mergeOrder }.
const R = JSON.parse((await shell(`cat ${REPO}/docs/workflows/step8-points.json`)).stdout);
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
  G_UI,
  G_UI_RUST,
  G_RUST_PY: `${FE} && ${RUST} && ${PY_FAST}`,
  G_PY: `${FE} && ${PY_FULL}`,
  G_UI_PY: `${G_UI} && ${PY_FAST}`,
  G_ALL_FAST: `${G_UI_RUST} && ${PY_FAST}`,
  G_E2E: `${G_UI_RUST} && npm run e2e`,
  G_FE_RUST: `${FE} && ${RUST}`,
  G_RUST_PY_FULL: `${FE} && ${RUST} && ${PY_FULL}`,
};
const closed = new Set();
// The E2E suite and full ruff exist on main since steps 6-7: the full gate runs them after every merge.
const fullGate = () => `${G_UI_RUST} && ${PY_FULL} && ${RUFF} tracer scripts e2e && npm run e2e`;

const lane = (key) => {
  const l = R.lanes[key];
  if (!GATES_BY_NAME[l.gate]) throw new Error(`unknown gate ${l.gate} for ${key}`);
  return { key, name: l.name, branch: l.branch, stage: l.stage, points: l.points, gateName: l.gate, e2e: l.gate === "G_E2E" };
};
// agent.create needs a literal name (workflow preflight).
const DEVS = {
  lane1: () => agent.create({ name: "s8-lane1-dev", role: "developer" }),
  lane2: () => agent.create({ name: "s8-lane2-dev", role: "developer" }),
  lane3: () => agent.create({ name: "s8-lane3-dev", role: "developer" }),
  lane4: () => agent.create({ name: "s8-lane4-dev", role: "developer" }),
  lane5: () => agent.create({ name: "s8-lane5-dev", role: "developer" }),
  lane6: () => agent.create({ name: "s8-lane6-dev", role: "developer" }),
  lane7: () => agent.create({ name: "s8-lane7-dev", role: "developer" }),
  lane8: () => agent.create({ name: "s8-lane8-dev", role: "developer" }),
  lane9: () => agent.create({ name: "s8-lane9-dev", role: "developer" }),
  lane10: () => agent.create({ name: "s8-lane10-dev", role: "developer" }),
  lane11: () => agent.create({ name: "s8-lane11-dev", role: "developer" }),
  lane12: () => agent.create({ name: "s8-lane12-dev", role: "developer" }),
};
const SETTINGS = JSON.stringify({ shellCommandPrefix: ENV_LINE });
// Worktree setup: reset to base, agent shell prefix in .pi/settings.json (git-excluded), npm ci.
const prepare = (base, branchCmd) => shell(`${PATHS}; git reset -q --hard ${base} && ${branchCmd} mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 1800000, env: { SETTINGS } });
async function runLane(l, path, base) {
  // A resumed lane starts from its branch; the points committed there (subject "<id>: ...") are closed already.
  const from = RESUME[l.key] || base;
  let kept = [];
  if (RESUME[l.key]) {
    const k = await shell(`git log --format=%s ${base}..${from}`);
    kept = k.stdout.split("\n").map((s) => s.split(":")[0]).filter((id) => l.points.some((p) => p.id === id));
  }
  const setup = await prepare(from, `git branch -f ${l.branch} HEAD &&`);
  if (setup.exitCode !== 0) return { done: kept, parked: [{ point: "setup", status: (setup.stdout + setup.stderr).slice(-1500) }], skipped: [], gateOk: false };
  const [head, sha] = setup.stdout.trim().split("\n");
  if (FINISHED.includes(l.key)) { log(`${l.name}: finished before the stop, kept ${kept.join(", ")}`); return { done: kept, parked: [], skipped: [], gateOk: true }; }
  const ready = [];
  const skipped = [];
  for (const p of l.points.filter((q) => !kept.includes(q.id) && !SKIP_POINTS.includes(q.id))) {
    const missing = p.deps.filter((d) => !closed.has(d) && !l.points.some((q) => q.id === d));
    if (missing.length) skipped.push(`${p.id} (needs ${missing.join(", ")})`); else ready.push(p);
  }
  log(`${l.name}: worktree ${path} at ${head}${kept.length ? `, kept ${kept.join(", ")}` : ""}`);
  const dev = DEVS[l.key]();
  const r = await runPhase({ ...l, dir: path, ctx: contextFor(path), gate: `${changedChecks(sha)} && ${GATES_BY_NAME[l.gateName]}`, points: ready }, dev);
  return { ...r, done: [...kept, ...r.done], skipped: [...skipped, ...r.skipped] };
}
const keysOf = (stage) => R.mergeOrder.filter((k) => R.lanes[k].stage === stage && !SKIP_LANES.includes(k));
let mdev = null;
const inMerge = (fn) => withWorktree("s8m", async ({ path }) => {
  if (!mdev) {
    const s = await prepare(INT, "");
    if (s.exitCode !== 0) return { merged: false, why: "merge worktree setup: " + s.stdout + s.stderr };
    mdev = agent.create({ name: "s8-merge-dev", role: "developer" });
  }
  return fn(path);
});
// Lanes merge in finish order while the others still run: the merger takes up to 3 waiting lanes per full gate.
async function runStageStreaming(stage, base) {
  phase(`Stage ${stage}`);
  const queue = [];
  let left = keysOf(stage).length;
  let wake = null;
  const signal = () => { if (wake) { const w = wake; wake = null; w(); } };
  const tasks = {};
  for (const k of keysOf(stage)) {
    tasks[k] = async () => {
      const r = await withWorktree(`s8-${k}`, ({ path }) => runLane(lane(k), path, base));
      queue.push({ k, r });
      left--;
      signal();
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
      const batch = [];
      for (const q of queue.splice(0, 3)) {
        if (q.r.done.length) batch.push({ l: lane(q.k), points: q.r.done }); else merges.push({ lane: q.k, merged: false, why: "no closed points" });
      }
      if (batch.length) merges.push(...await inMerge((path) => mergeBatch(batch, path, mdev)));
    }
    return merges;
  };
  const res = await parallel(...[`stage ${stage}`, tasks]);
  const merges = res.merger;
  delete res.merger;
  return { lanes: res, merges };
}

// args.stages [2]: relaunch at the stage boundary; step8 keeps the stage 1 merges and its point commits fill `closed`.
const STAGES = (args && args.stages) || [1, 2];
const setup = await shell(`cd ${REPO} && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && ${STAGES.includes(1) ? `git branch -f ${INT} main` : `git merge-base --is-ancestor main ${INT}`} && git log --oneline -1`);
if (setup.exitCode !== 0) throw new Error("REPO must be clean on main (and step8 must contain main): " + setup.stdout + setup.stderr);
if (!STAGES.includes(1)) {
  const ids = new Set(Object.values(R.lanes).flatMap((l) => l.points.map((p) => p.id)));
  const subj = await shell(`cd ${REPO} && git log --no-merges --format=%s main..${INT}`);
  subj.stdout.split("\n").map((s) => s.split(":")[0]).filter((id) => ids.has(id)).forEach((id) => closed.add(id));
  log(`stage 2 only: ${closed.size} points closed on ${INT}`);
}
const s1 = STAGES.includes(1) ? await runStageStreaming(1, "main") : "not run here";
const s2 = await runStageStreaming(2, INT);

const ITEMS_SCHEMA = { type: "object", required: ["runId", "items"], properties: { runId: { type: "string" }, items: { type: "array", items: { type: "object", required: ["point", "ok", "evidence"], properties: { point: { type: "string" }, ok: { type: "boolean" }, evidence: { type: "string" } }, additionalProperties: false } } }, additionalProperties: false };
async function reportBad(subject, r) {
  const bad = (r.items || []).filter((i) => !i.ok);
  if (bad.length) await tellCoordinator(subject, `${r.runId}:\n${list(bad.map((i) => `${i.point}: ${i.evidence}`))}`);
}

// The GitHub evidence of RL8, NO1 and RL10 comes from one release dry run of the merged step8 (Execution plan).
let dryRun = "not run: no lane 8 point merged";
if (R.lanes.lane8.points.some((p) => closed.has(p.id))) {
  phase("Release dry run");
  dryRun = await inMerge((path) => agent(prompt("{ctx}\n\nRelease dry run of the merged {int} branch (docs/plan-next-steps.md, Step 8, Execution plan, 'Post-merge release dry run'). Do not edit files. Push the current HEAD of {dir} with git push -f origin HEAD:refs/heads/release-dry-run/{int}, follow the release.yml run (gh run list --branch release-dry-run/{int}, gh run watch <id> --exit-status), then check in the logs: RL8 the `command -v python3` assertion on the Linux smoke in a bare container, and the Windows and macOS no-Python assertions; RL8 the AppImage smoke starting from an empty runtime folder; RL8 no taskkill error line on Windows; NO1 the notices file listed by check-bundle for every installer; RL10 the cleanup job removing the dry-run draft; and as before RC2 no msi, RC4 Signature=adhoc on both Mac legs, RL7 latest.json check green, RL4 the four smoke legs green. Skip an item whose point is not in this list of closed points: {closed}. Afterwards make sure the dry-run draft release and the branch release-dry-run/{int} are gone. Report one item per check with ok and the quoted evidence.", { ctx: contextFor(path), int: INT, dir: path, closed: [...closed].join(", ") }), { role: "reviewer", outputSchema: ITEMS_SCHEMA }));
  await reportBad("Step 8: release dry run findings", dryRun);
}

// Sol's packaged updater checks, repeated on the merged product (Execution plan, 'Post-merge updater check').
let updaterCheck = "not run: no lane 12 point merged";
if (["SV5", "SV6", "SV7"].some((id) => closed.has(id))) {
  phase("Packaged updater check");
  updaterCheck = await inMerge((path) => agent(prompt("{ctx}\n\nPackaged updater check of the merged {int} branch (docs/plan-next-steps.md, Step 8, Execution plan, 'Post-merge updater check'; Sol's evidence for SV5-SV7 is in /root/.cache/stepscope-work/sol67/sol67-reports.json, area release). Do not edit tracked files in {dir}: work in a copy under {work}/s8-updater-check/ and remove it at the end. Build two signed AppImages from the merged code, versions 1.0.0 and 1.0.1, with a throwaway updater key made with `npm run tauri signer generate` (never the key in /root/.tauri) and the endpoint pointing to a local HTTPS feed (a self-signed certificate trusted for the run). Check, for each closed point among {pts}: SV6 with the manifest held 8 s after the window opens, the update badge appears without a reload and the feed sees one manifest request; SV5 a feed that sends the package headers and one byte and then holds makes the dialog show the translated update error and re-enable Later (use the injected short deadline if the point added one; otherwise wait the real one) and the old file is unchanged; SV7 with FUSE disabled (unshare a mount namespace as Sol did) and 1.0.0 started with --appimage-extract-and-run, Install brings up 1.0.1. Run the app under Xvfb. Report one item per point with ok and the quoted evidence; runId is the version pair you built.", { ctx: contextFor(path), int: INT, dir: path, work: WORK, pts: ["SV5", "SV6", "SV7"].filter((id) => closed.has(id)).join(", ") }), { role: "tests-expert", outputSchema: ITEMS_SCHEMA }));
  await reportBad("Step 8: packaged updater check findings", updaterCheck);
}

// PF1 once on the server, for the release notes of A8.
let perf = "not run: PF1 not merged";
if (closed.has("PF1")) {
  phase("PF1 numbers");
  perf = await inMerge(async (path) => {
    const r = await shell(`${env(path)}; nice -n 10 bash -c 'cd src-tauri && cargo test --release --test perf -- --ignored --nocapture' 2>&1 | tail -40`, { timeoutMs: 3600000 });
    return r.stdout.trim();
  });
}

phase("Fast-forward main");
const ff = await shell(`${PATHS}; cd ${REPO} && test -z "$(git status --porcelain)" && git merge -q --ff-only ${INT} && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
return { stage1: s1, stage2: s2, dryRun, updaterCheck, perf, closed: [...closed], main: ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr };
