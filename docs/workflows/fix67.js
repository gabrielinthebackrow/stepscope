// Steps 6-7 end-of-run fix lane (coordinator, 7/12, quota reset): on step67 (= main 9d900eb), with the step67-s2.js rules.
// Parallel: lane fix67-a (FL1, then lane 17 re-merged), step67u merged then lane fix67-b (UP5, UP7, UP8, RL7), lane fix67-c
// (RC4 verify step, CA7, Q1-Q23 marks and texts, lane 18 status, workflow scripts). When the CI side run bb52b43e ends:
// step67c merged, then lane fix67-d (CI2). End: one release dry run, the real N2 check at scale 1, main fast-forwarded.
// Launch with pi's cwd = REPO (clean, on main), concurrency 8, args { repo, work, coordinator, gates, ciRun }.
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
// Relaunch support (coordinator, 6/12): lanes to leave out (their points run elsewhere), lane branches whose closed points
// are kept (the lane starts from that branch and skips them), and parked points whose diff is applied before they start.
const SKIP_LANES = (args && args.skipLanes) || [];
const RESUME = (args && args.resume) || {};
const WIPS = (args && args.wips) || {};
// Lanes whose points all closed (status commit included) before a stop: no agent turns, the lane branch goes straight to the merge queue.
const FINISHED = (args && args.finished) || [];
// Points left to the fix lane (parked or waiting for the user): not retried.
const SKIP_POINTS = (args && args.skipPoints) || [];

const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Steps 6 and 7" has the product decisions (Q1-Q23) and the closed list of points: follow the decisions exactly: the user approved all of Q1-Q23 as recommended (including Q8, Q14 and Q17); a point that names a PRD/TDD text change for them may make it. User actions A1 and A2 are done (updater public key /root/.tauri/stepscope.key.pub, GitHub secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD set); never print, copy or commit the private key or its password in /root/.tauri. The other user actions are not done. This is the end-of-run fix lane: UP1-UP4 and UP6 are on branch step67u (merged into step67 by this run before the updater lane starts). A missing user action is never a CONFLICT and never opens a report: if it limits what you can check, say so in the body of the report (a report that starts with CONFLICT parks the point, so start with CONFLICT only for a real requirement conflict). The Step 4 and Step 5 decisions still hold for the behavior those steps built. Line numbers in src-tauri/ quoted by the points were read before the rustfmt commit ae2ca59: find the code by name.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change; a point that says to amend a TDD section has that approval). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the Step 4, 5 or 6-7 decisions, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (budget 16 ms x ${N2_SCALE} in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix (except point W3, which is about them): never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
GitHub Actions points: GitHub runs are allowed only where the point asks for one. Trigger a run by pushing a snapshot of the working copy without committing in it: git add -A && c=$(git commit-tree $(git write-tree) -p HEAD -m "<point> run") && git reset -q && git push -f origin $c:refs/heads/<run branch>. Run branches: gh-run/<your lane branch> for ci.yml and native.yml, release-dry-run/<your lane branch> for release.yml. Follow it with gh run list --branch <run branch>, gh run watch <id> --exit-status, gh run view <id> --log, and quote the run id and the log lines the point asks for. Delete any draft release a dry run creates, unless the point says otherwise.
Environment: headless Linux server, 16 threads and 62 GB shared with eleven other lanes and with production services: keep test runs to what the point needs (run e2e and browser-check inside your turn only when the point is about them; the orchestrator runs the gate), run heavy commands under nice -n 10; everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy, rustfmt), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), ruff via "uvx --no-config ruff@0.13.3 check --config ruff.toml", actionlint, gh (authenticated), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Repository copies, builds, cargo targets and large data go under ${WORK}/<your-agent-name>/ and are removed when done. Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the closed list in docs/plan-next-steps.md, section "Steps 6 and 7" (read its decisions Q1-Q23 and its Execution plan first). The point text below is authoritative, including its acceptance test.`;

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
    let wipNote = "";
    if (WIPS[point.id]) {
      const w = WIPS[point.id];
      const a = await shell(`${env(ph.dir)}; git diff ${w}^ ${w} > ${WORK}/s67-${point.id}.patch && git diff --stat ${w}^ ${w} && (git apply -3 ${WORK}/s67-${point.id}.patch 2>&1 && echo APPLIED-CLEAN || echo APPLIED-WITH-CONFLICTS); git status --short; rm -f ${WORK}/s67-${point.id}.patch`);
      wipNote = `This point has a change from an earlier run on ${w} (parked by mistake in run 105b90f1, or left unfinished when run 43ef94c0 was stopped for the quota). It has been applied to the working copy with git apply -3:\n${a.stdout}\nResolve any conflict markers, check the change against the point text and the current code, complete or correct it where needed, and show that the acceptance test fails without the change (in a scratch worktree under the work folder, never with git stash) and passes with it.\n\n`;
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

// Merge a lane branch into step67 with the full gate; roll back on failure. Runs inside the "s67m" withWorktree scope.
// git merge of one lane, with the merge developer resolving conflicts; on failure the worktree is back at its HEAD before.
async function mergeOnly(l, MERGE, mdev, points) {
  const msg = `Merge ${l.branch} into ${INT}: ${points.join(", ") || "no closed points"}`;
  const pre = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const rollback = `git merge --abort 2>/dev/null; git reset -q --hard ${pre} && git clean -fdq`;
  const m = await shell(`${env(MERGE)}; git merge --no-ff -m "$MSG" ${l.branch}`, { timeoutMs: 300000, env: { MSG: msg } });
  if (m.exitCode !== 0) {
    await mdev.send(prompt("{ctx}\n\nThe merge of branch {b} into {int} in {dir} has conflicts. Resolve every conflict keeping the behavior of both sides (both branches implement closed points of the Steps 6 and 7 list; see git log of each side). For docs/plan-next-steps.md keep every section of both sides (each lane appends its own 'status and candidates' section; keep them in lane order). Then `git add` the resolved files. Do not commit and do not run the full gate yet; run the tests of the conflicting areas. Report what you resolved.", { ctx: contextFor(MERGE), b: l.branch, int: INT, dir: MERGE }));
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
    if (isConflict(rep)) { await tellCoordinator(`Steps 6-7: merge of ${l.branch}`, rep); break; }
    g = await gate(MERGE, full);
  }
  if (!g.ok) {
    await shell(rollback);
    await tellCoordinator(`Steps 6-7: merge of ${l.branch} rolled back`, "Full gate fails after the merge:\n" + g.output.slice(-3000));
    return { lane: l.key, merged: false, why: "full gate fails after merge: " + g.output.slice(-1500) };
  }
  // The fixes after the merge (runtime snapshots) become one commit.
  await shell(`${env(MERGE)}; git add -A && git reset -q --soft ${merged} && (git diff --cached --quiet || git commit -qm "$FIX") && git branch -f ${INT} HEAD && git push -q -f origin HEAD:refs/heads/${INT}`, { timeoutMs: 300000, env: { FIX: `Fix after merging ${l.branch}` } });
  if (l.e2e) e2eMerged = true;
  points.forEach((id) => closed.add(id));
  return { lane: l.key, merged: true, points };
}

// Stage 2 (coordinator, 6/12): 1-3 finished lanes merged together under ONE full gate. If the gate still fails after one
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
  const full = `${fullGate()}${!e2eMerged && inBatch.some((i) => i.l.e2e) ? " && npm run e2e" : ""}`;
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
    if (i.l.e2e) e2eMerged = true;
    i.points.forEach((id) => closed.add(id));
    out.push({ lane: i.l.key, merged: true, points: i.points, batch: names });
  }
  return out;
}

// ---------- Fix lane ----------
const R = JSON.parse((await shell(`cat ${REPO}/docs/workflows/step67-points.json`)).stdout);
const FE = `npm run typecheck && npm run lint && npm test && npm run build`;
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo fmt --all -- --check && cargo test && cargo clippy --all-targets -- -D warnings)`;
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const RUFF = `uvx --no-config ruff@0.13.3 check --config ruff.toml`;
const changedChecks = (base) => `CH=$( (git diff --name-only --diff-filter=d ${base}; git ls-files -o --exclude-standard) | sort -u); PYF=$(printf '%s\\n' "$CH" | grep '\\.py$' || true); WF=$(printf '%s\\n' "$CH" | grep -E '^\\.github/workflows/.*\\.ya?ml$' || true); { [ -z "$PYF" ] || ${RUFF} $PYF; } && { [ -z "$WF" ] || actionlint $WF; }`;
const G_UI = `${FE} && npm run browser-check`;
const G_UI_RUST = `${G_UI} && ${RUST}`;
const closed = new Set();
// LT1 and lane 11 (E2E) are merged on step67: the full gate has the full ruff and the E2E specs.
let e2eMerged = true;
closed.add("LT1");
const fullGate = () => `${G_UI_RUST} && ${PY_FULL} && ${RUFF} tracer scripts e2e && npm run e2e`;
const SETTINGS = JSON.stringify({ shellCommandPrefix: ENV_LINE });
const prepare = (base, branchCmd) => shell(`${PATHS}; git fetch -q origin && git reset -q --hard ${base} && ${branchCmd} mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 1800000, env: { SETTINGS } });
// A merge developer per parallel branch: an agent handle may only be used in the scope that created it (run e9f76c93
// failed on that when lane A reused the handle lane B's branch created). agent.create needs literal names.
const MDEV_NEW = {
  a: () => agent.create({ name: "fix67-merge-a-dev", role: "developer" }),
  b: () => agent.create({ name: "fix67-merge-b-dev", role: "developer" }),
  c: () => agent.create({ name: "fix67-merge-c-dev", role: "developer" }),
  d: () => agent.create({ name: "fix67-merge-d-dev", role: "developer" }),
  top: () => agent.create({ name: "fix67-merge-dev", role: "developer" }),
};
const MDEV = {};
let mergeReady = false;
const inMerge = (h, fn) => withWorktree("s67m", async ({ path }) => {
  if (!mergeReady) {
    const s = await prepare(INT, "");
    if (s.exitCode !== 0) return { merged: false, why: "merge worktree setup: " + s.stdout + s.stderr };
    mergeReady = true;
  }
  if (!MDEV[h]) MDEV[h] = MDEV_NEW[h]();
  return fn(path, MDEV[h]);
});
// One merge at a time in the merge worktree (merges come from several parallel tasks).
let mergeBusy = false;
const mergeWaiters = [];
async function serialMerge(h, fn) {
  if (mergeBusy) await new Promise((resolve) => mergeWaiters.push(resolve)); else mergeBusy = true;
  try { return await inMerge(h, fn); } finally { const next = mergeWaiters.shift(); if (next) next(); else mergeBusy = false; }
}

const P = {};
for (const l of Object.values(R.lanes)) for (const p of l.points) P[p.id] = p;
const RUNS = "/root/.pi/workflows/projects/stepscope-fd49f5d0c983/sessions/*/runs/*/state.json";
const pt = (id, title, body) => ({ id, title, deps: [], body });
const fromList = (id, note) => ({ ...P[id], deps: [], body: note ? `${note}\n\n${P[id].body}` : P[id].body });

const LANES = {
  a: { key: "fa", name: "Fix lane A: runner test", branch: "fix67-a", gate: RUST, points: [
    pt("FL1", "two_threads_in_input_get_their_own_answers is deterministic", `- **Source:** run 9c288295: the merge of lane 17 was rolled back because src-tauri/tests/runner.rs two_threads_in_input_get_their_own_answers failed under load with output 'ab1\\n2\\ngotgot  a 1\\nb 2\\n': two threads interleave their prints, a timing race (coordinator decision).
- **What to do:** make the test deterministic without weakening what it checks (each thread gets its own answer): for example assert on the answer each thread printed (per thread, as a set) instead of the exact interleaved output, or serialize the prints in the test program. Do not change the runner's input routing unless the test shows a real bug there (then it is a CONFLICT-free fix of the runner with its own evidence).
- **Acceptance test:** show the race: run the test 30 times under load (for example with another cargo build or stress running) and quote failures before the change, then 30 runs with no failure after; and show the test still fails if each thread got the other's answer (break the routing in a scratch copy under the work folder).`),
  ] },
  b: { key: "fb", name: "Fix lane B: updater", branch: "fix67-b", gate: G_UI_RUST, points: [
    fromList("UP5", "UP1-UP4 and UP6 were merged from step67u into step67 by this run; the updater public key is in tauri.conf.json."),
    fromList("UP7"), fromList("UP8"),
    fromList("RL7", "UP6 (signed update files, real public key) and lane 22 (release.yml, RL1, RL2, RL6) are merged. The GitHub secrets for signing are set, so a release dry run (release-dry-run/<your lane branch>) now produces .sig files and latest.json."),
  ] },
  c: { key: "fc", name: "Fix lane C: release step and docs", branch: "fix67-c", gate: FE, points: [
    pt("RC4V", "The Mac release step verifies the ad hoc signature", `- **Source:** release dry run 47862848132 (run 9c288295): both Mac legs show Signature=adhoc, but release.yml's step "Minimum macOS version and signature (RC3, RC4)" runs only \`codesign -dv "$app"\`, so no log shows the \`codesign --verify --deep --strict\` exit code that RC4's acceptance names.
- **What to do:** add \`codesign --verify --deep --strict "$app"\` to that step so its exit code is in the log and a failure fails the leg; keep the -dv output.
- **Acceptance:** actionlint passes; the step text shows the verify command; the GitHub evidence comes from the final release dry run of this fix lane (no dry run in this point).`),
    pt("CA7X", "CA7: the console at the minimum height with a long prompt is a known issue", `- **Source:** point CA7 (parked on wip/step67-lane16-CA7 as a product question); the user chose the option with no layout change (coordinator, 6/12).
- **What to do:** no code change. Add one line to docs/known-issues.md: at the minimum window size a long input prompt leaves a small console; the user can drag the panel border. In docs/plan-next-steps.md mark CA7 as decided (no layout change, the 60 px acceptance dropped, known issue recorded). The wip branch code is not used.
- **Acceptance:** the two doc changes; the gate passes.`),
    pt("QAP", "Q1-Q23 approved; PRD/TDD texts of Q8 and Q17", `- **Source:** the user approved all decisions Q1-Q23 of "Steps 6 and 7" as recommended, including Q8, Q14 and Q17 (coordinator, 6/12 14:38).
- **What to do:** in docs/plan-next-steps.md, section "Steps 6 and 7", mark Q1-Q23 approved (replace "proposed"). Write the PRD/TDD text changes those decisions need, from the texts the developers wrote in their reports (search the run states: grep -l in ${RUNS} for "criterion 8", "criterio 8", "TDD 7", "TDD 8", "Windows E2E"; quote which report you used): the criterion 8 reading (Q8: the messages a student meets in normal use are translated) and TDD 7 and 8 on Windows E2E (Q17). Q14's TDD 7 sentence on deb and rpm was already written by UP6 on branch step67u (merged separately): do not touch it. Change only what those decisions say; PRD/TDD in Italian like the rest of those files.
- **Acceptance:** the diff of PRD/TDD matches the decisions word for word in meaning; docs tests and the gate pass.`),
    pt("L18S", "Lane 18 status section", `- **Source:** lane 18's end-of-lane gate failed after its points closed (its points were merged into step67 with the full gate), so its "status and candidates" section is only on branch origin/wip/step67-lane18-end.
- **What to do:** take that section from \`git diff origin/step67-lane18 origin/wip/step67-lane18-end -- docs/plan-next-steps.md\` into docs/plan-next-steps.md (after the other stage 2 lane sections), dropping items already fixed on step67. Do not investigate the old gate failure beyond one line saying what it was if the run log shows it (grep the run 9c288295 state in ${RUNS}).
- **Acceptance:** the section is there; the gate passes.`),
    pt("WFS", "The steps 6-7 workflow scripts are in docs/workflows", `- **What to do:** copy, unchanged, ${WORK}/step67-s2.js, ${WORK}/step67c.js, ${WORK}/step67u6.js and ${WORK}/fix67.js into docs/workflows/ (same names). If a docs test lists the workflow files, update it. No other change.
- **Acceptance:** the files are identical to the sources (cmp); the gate passes.`),
  ] },
  d: { key: "fd", name: "Fix lane D: CI matrix", branch: "fix67-d", gate: FE, points: [
    fromList("CI2", `The CI2 change (the python matrix of ci.yml) is already in step67: it came with branch step67c (its commit 7543db9 "WIP CI2: parked", parked only because its first CI run 47641175558 was red), together with the fixes of the red legs (CIa, DP, CIc, CId, CIb and any CIb follow-ups), merged by this run. Check the ci.yml python and python-libs jobs against the point text and fix what is missing. Acceptance: a CI run on gh-run/<your lane branch> green on every leg (quote the leg list); a leg that GitHub cannot start for runner capacity is recorded, not looped on.`),
  ] },
};
const DEV = {
  a: () => agent.create({ name: "fix67-a-dev", role: "developer" }),
  b: () => agent.create({ name: "fix67-b-dev", role: "developer" }),
  c: () => agent.create({ name: "fix67-c-dev", role: "developer" }),
  d: () => agent.create({ name: "fix67-d-dev", role: "developer" }),
};
async function runFix(k, path) {
  const l = LANES[k];
  const s = await prepare(INT, `git branch -f ${l.branch} HEAD &&`);
  if (s.exitCode !== 0) return { done: [], parked: [{ point: "setup", status: (s.stdout + s.stderr).slice(-1500) }], skipped: [], gateOk: false };
  const [head, sha] = s.stdout.trim().split("\n");
  log(`${l.name}: worktree ${path} at ${head}`);
  return runPhase({ ...l, dir: path, ctx: contextFor(path), gate: `${changedChecks(sha)} && ${l.gate}` }, DEV[k]());
}
const asLane = (k) => ({ key: LANES[k].key, branch: LANES[k].branch, e2e: false });
const mergeFix = async (k, r) => {
  if (await isIn(`origin/${LANES[k].branch}`)) return { lane: LANES[k].key, merged: true, points: r.done, note: "already in " + INT };
  return r.done.length ? serialMerge(k, (path, md) => mergeLane(asLane(k), path, md, r.done)) : { lane: LANES[k].key, merged: false, why: "no closed points" };
};
// Relaunch: a branch already merged into step67 is skipped; a lane whose branch has its status commit is not run again.
const isIn = async (ref) => (await shell(`git fetch -q origin && git rev-parse -q --verify ${ref} >/dev/null && git merge-base --is-ancestor ${ref} ${INT}`)).exitCode === 0;
async function laneOrRun(k, wt) {
  const l = LANES[k];
  const g = await shell(`git fetch -q origin && git log --format=%s main..origin/${l.branch} 2>/dev/null`);
  const subj = g.stdout.split("\n");
  if (subj.some((x) => x.startsWith(`${l.name}: status, minors`))) {
    const done = l.points.map((p) => p.id).filter((id) => subj.some((x) => x.startsWith(id + ":")));
    log(`${l.name}: finished before the relaunch, kept ${done.join(", ")}`);
    return { done, parked: [], skipped: [], gateOk: true, kept: true };
  }
  return withWorktree(wt, ({ path }) => runFix(k, path));
}

const RELAUNCH = !!(args && args.relaunch);
const setup = await shell(`cd ${REPO} && git fetch -q origin && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && test "$(git rev-parse main)" = "$(git rev-parse origin/main)" && ${RELAUNCH ? `git branch -f ${INT} origin/${INT} && git merge-base --is-ancestor main ${INT}` : `git branch -f ${INT} main`} && git log --oneline -1`);
if (setup.exitCode !== 0) throw new Error("REPO must be clean on main = origin/main: " + setup.stdout + setup.stderr);
const CI_RUN = (args && args.ciRun) || "";

phase("Fix lanes");
const res = await parallel("fix lanes", {
  a: async () => {
    const r = await laneOrRun("a", "fix67-a");
    const m = await mergeFix("a", r);
    // Lane 17 (H10, H11, H16, DOC1, DOC2) after FL1: its merge was rolled back on the flaky runner test.
    const l17 = R.lanes.lane17;
    const m17 = (await isIn(`origin/${l17.branch}`)) ? { lane: "lane17", merged: true, note: "already in " + INT } : await serialMerge("a", (path, md) => mergeLane({ key: "lane17", branch: `origin/${l17.branch}`, e2e: false }, path, md, l17.points.map((p) => p.id)));
    return { lane: r, merges: [m, m17] };
  },
  b: async () => {
    const mu = (await isIn("origin/step67u")) ? { lane: "step67u", merged: true, note: "already in " + INT } : await serialMerge("b", (path, md) => mergeLane({ key: "step67u", branch: "origin/step67u", e2e: false }, path, md, ["UP1", "UP2", "UP3", "UP4", "UP6"]));
    if (!mu.merged) return { merges: [mu], lane: "not run: step67u not merged" };
    const r = await laneOrRun("b", "fix67-b");
    return { lane: r, merges: [mu, await mergeFix("b", r)] };
  },
  c: async () => {
    const r = await laneOrRun("c", "fix67-c");
    return { lane: r, merges: [await mergeFix("c", r)] };
  },
  d: async () => {
    // Wait for the CI side run (it pushes step67c); a shell wait keeps the workflow free of timers.
    const w = await shell(`for i in $(seq 1 1440); do s=$(node -e 'console.log(require(process.argv[1]).state)' $(ls -d /root/.pi/workflows/projects/stepscope-fd49f5d0c983/sessions/*/runs/${CI_RUN}*)/state.json); [ "$s" = running ] || { echo "$s"; exit 0; }; sleep 60; done; echo timeout`, { timeoutMs: 90000000 });
    log(`CI side run ${CI_RUN}: ${w.stdout.trim()}`);
    const subj = await shell(`git fetch -q origin && git log --no-merges --format=%s origin/wip/step67-lane21-CI2..origin/step67c | sed 's/:.*//'`);
    const ids = subj.stdout.split("\n").filter((x) => /^C[A-Za-z0-9]+$|^DP$/.test(x));
    if (!ids.length) return { merges: [{ lane: "step67c", merged: false, why: "no closed points on step67c" }], lane: "not run" };
    const mc = (await isIn("origin/step67c")) ? { lane: "step67c", merged: true, note: "already in " + INT } : await serialMerge("d", (path, md) => mergeLane({ key: "step67c", branch: "origin/step67c", e2e: false }, path, md, ids));
    if (!mc.merged) return { merges: [mc], lane: "not run: step67c not merged" };
    const r = await laneOrRun("d", "fix67-d");
    return { lane: r, merges: [mc, await mergeFix("d", r)] };
  },
});
await tellCoordinator("Steps 6-7 fix lane: lanes and merges done", JSON.stringify(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { done: v.lane && v.lane.done, parked: v.lane && v.lane.parked, merges: v.merges.map((m) => `${m.lane}:${m.merged ? "merged" : "NOT merged " + (m.why || "").slice(0, 200)}`) }]))));

phase("Release dry run");
const DRY_SCHEMA = { type: "object", required: ["runId", "items"], properties: { runId: { type: "string" }, items: { type: "array", items: { type: "object", required: ["point", "ok", "evidence"], properties: { point: { type: "string" }, ok: { type: "boolean" }, evidence: { type: "string" } }, additionalProperties: false } } }, additionalProperties: false };
const dryRun = await serialMerge("top", (path) => agent(prompt("{ctx}\n\nFinal release dry run of the merged {int} branch (docs/plan-next-steps.md, Steps 6 and 7, Execution plan, 'Post-merge release dry run'). Do not edit files. Push the current HEAD of {dir} with git push -f origin HEAD:refs/heads/release-dry-run/{int}, cancel the CI and native runs that push also starts, follow the release.yml run (gh run list --branch release-dry-run/{int}, gh run watch <id> --exit-status), then check in the logs and in the dry-run draft: RC2 no msi on Windows; RC3 Info.plist minimum system version 12.0; RC4 Signature=adhoc and the codesign --verify --deep --strict exit 0 on both Mac legs; BS6 the bundled Python line on both Mac legs; UP6 the .sig files next to the -setup.exe, the .AppImage and the .app.tar.gz; RL7 the latest.json check green (the four platforms with URL and signature); RL4 the four smoke legs green. If smoke-macos (macos-15, arm64) is not acquired by a runner (GitHub capacity), rerun that job once (gh run rerun <id> --job <job id>); if it is still not acquired, record it with the GitHub message and go on (no more reruns). Afterwards delete the dry-run draft release and the branch release-dry-run/{int}, and also the leftovers draft dry-run-47640828734 and branch release-dry-run/step67-lane22 if they still exist. Report one item per check with ok and the quoted evidence.", { ctx: contextFor(path), int: INT, dir: path }), { role: "reviewer", outputSchema: DRY_SCHEMA }));
const bad = (dryRun.items || []).filter((i) => !i.ok);
await tellCoordinator("Steps 6-7 fix lane: final release dry run", `Run ${dryRun.runId}: ${bad.length ? "findings:\n" + list(bad.map((i) => `${i.point}: ${i.evidence}`)) : "all checks ok"}`);

// The real N2 check: the browser-check timings at the 16 ms requirement (scale 1), 5 runs, in the merge worktree.
phase("N2 check at scale 1");
const n2 = await serialMerge("top", (path) => shell(`${env(path)}; npm run build >/dev/null 2>&1; for i in 1 2 3 4 5; do STEPSCOPE_N2_SCALE=1 npm run browser-check > ${WORK}/n2-run$i.log 2>&1; echo "run $i exit $?"; grep -iE 'N2|cached step|ms' ${WORK}/n2-run$i.log | grep -iE 'fail|ok|ms' | tail -6; done; uptime`, { timeoutMs: 7200000 }));
log(n2.stdout.slice(-4000));
await tellCoordinator("Steps 6-7 fix lane: N2 check at scale 1", n2.stdout.slice(-5000));

phase("Fast-forward main");
const ff = await shell(`${PATHS}; cd ${REPO} && git fetch -q origin && test -z "$(git status --porcelain)" && git merge -q --ff-only ${INT} && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
const out = { lanes: res, dryRun, n2: n2.stdout.slice(-3000), main: ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr };
await tellCoordinator("Steps 6-7 fix lane finished", `main: ${out.main}`);
return out;
