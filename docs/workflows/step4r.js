// Step 4 recovery run (after run 2716a813): lanes continue from their branches, then merge into step4, then main.
// Launch with pi's cwd = REPO (clean, on main), args { repo, work, coordinator }. Fixes over step4.js, for the next scripts:
// - the workflow runtime commits a snapshot of the worktree after every agent turn, so a point's diff is taken against
//   the lane branch (kept at the last closed point), and commitPoint squashes the snapshots into one commit per point;
// - a merge whose conflicts the runtime snapshot already committed is recognized, and gets the merge message;
// - a CONFLICT or BLOCKED report goes to the coordinator at once (orca), the point is parked on wip/<lane>-<id>, and the
//   lane goes on with the points that do not depend on it; gate-fix prompts never ask for a product change.
const REPO = (args && args.repo) || "/root/Downloads/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
// Orchestrator gates running at once (the agents also run gates inside their turns).
const GATES = (args && args.gates) || 2;
// The VPS is about 3 times slower per thread than the reference PC: browser-check scales its N2 budget (16 ms) by this.
const N2_SCALE = (args && args.n2Scale) || 3;
const COORD = (args && args.coordinator) || "";
const PATHS = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE}`;

const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit or push: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Step 4" has the approved product decisions (Q1-Q18) and the closed list of points: follow the decisions exactly.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change); in particular keep the TDD 4.6 text on raw stdin (decision Q2: fd 0 stays at EOF; T1 may add its echo sentence). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the Step 4 decisions, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
Environment: headless Linux VPS, 10 cores shared with other lanes (keep test runs to what you need), everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Repository copies, builds, cargo targets and large data go under ${WORK}/<your-agent-name>/ and are removed when done. Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the closed list in docs/plan-next-steps.md, section "Step 4" (read the Step 4 decisions Q1-Q18 first). The point text below is authoritative, including its acceptance test.`;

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

const CRITERION = `Severity (mandatory): "blocking" only if (a) the point is not done as specified, (b) its acceptance test is missing or does not really fail without the fix, or (c) the change causes a regression an ordinary student program or ordinary app usage can hit. A new problem outside the point is "candidate" (it does not block), unless it is a crash, data loss or wrong state in an ordinary program: then "blocking". Everything else is "minor". At most 8 findings. Do not re-raise items already in docs/known-issues.md or docs/plan-next-steps.md. If the point cannot be satisfied without changing a PRD/TDD requirement or two requirements conflict, set "conflict" to the question.`;

const env = (dir) => `${PATHS}; cd ${dir}`;
// A semaphore without timers: at most GATES orchestrator gates at once on the 10 cores.
let gateSlots = GATES;
const gateWaiters = [];
async function gate(dir, cmd) {
  // Guard: in the first run, two developers edited REPO instead of their worktree.
  const dirty = await shell(`cd ${REPO} && git status --porcelain`);
  if (dirty.stdout.trim()) return { ok: false, output: `The main clone ${REPO} has uncommitted changes. Agents must never edit it: your changes belong in ${dir}. Changed in ${REPO}:\n${dirty.stdout}` };
  if (gateSlots > 0) gateSlots--; else await new Promise((resolve) => gateWaiters.push(resolve));
  let r;
  try {
    r = await shell(`${env(dir)}; ${cmd}`, { timeoutMs: 5400000 });
  } finally {
    const next = gateWaiters.shift();
    if (next) next(); else gateSlots++;
  }
  const tail = (s) => (s || "").slice(-5000);
  return { ok: r.exitCode === 0, output: tail(r.stdout) + "\n" + tail(r.stderr) };
}
const isConflict = (s) => typeof s === "string" && /^\s*(CONFLICT|BLOCKED)\b/.test(s);
async function tellCoordinator(subject, body) {
  if (!COORD) return;
  await shell(`orca orchestration send --to ${COORD} --type status --subject "$SUBJECT" --body "$BODY"`, { env: { SUBJECT: subject, BODY: body.slice(0, 6000) } });
}
const list = (xs) => xs.map((f, n) => `${n + 1}. ${f}`).join("\n");

// One point: dev writes the failing test, fixes, gate; reviewer + tests-expert on the point only. Max 2 rounds.
async function closePoint(ph, dev, point, extra) {
  let rep = await dev.send(prompt("{extra}Point {id}: {title}\n{body}\n\nMethod: first write the acceptance test and run it to show it fails on the current code (quote the failure). Then make the smallest sound fix and show the test passes. If the point is already satisfied or obsolete, prove it with evidence instead (begin the report with OBSOLETE:). Then run the gate and make it pass:\n{gate}\nReport: files changed, the acceptance test(s) and their before/after results, gate result.", { extra: extra || "", id: point.id, title: point.title, body: point.body, gate: ph.gate }));
  if (isConflict(rep)) return { status: "conflict", question: rep };
  let open = [];
  const minors = [];
  const candidates = [];
  for (let round = 1; round <= 2; round++) {
    let g = await gate(ph.dir, ph.gate);
    for (let k = 0; k < 2 && !g.ok; k++) {
      rep = await dev.send(prompt("The gate fails. Fix the cause within point {id} (not the test expectations unless they are wrong per spec), rerun:\n{gate}\nIf the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { id: point.id, gate: ph.gate, out: g.output }));
      if (isConflict(rep)) return { status: "conflict", question: rep };
      g = await gate(ph.dir, ph.gate);
    }
    if (!g.ok) return { status: "gate", open: ["gate fails: " + g.output.slice(-1500)], minors, candidates };
    const scope = `Point ${point.id}: ${point.title}\n${point.body}\n\nDeveloper report:\n${rep}\n\nThe working copy is ${ph.dir}; the point's changes are \`git -C ${ph.dir} diff ${ph.branch}\` (the branch ${ph.branch} is at the last closed point; the workflow commits a snapshot of the worktree after every agent turn, so the plain uncommitted diff is usually empty).`;
    const c = await parallel("checks", {
      review: () => agent(prompt("{ctx}\n\n{src}\n\nVerify this single point and only it, plus regressions caused by its changes. Reproduce the evidence of the point (it must no longer reproduce) and run the relevant tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, scope, crit: CRITERION }), { role: "reviewer", outputSchema: CHECK_SCHEMA }),
      tests: () => agent(prompt("{ctx}\n\n{src}\n\nCheck the acceptance test(s) of this single point: they must fail without the fix (try reverting the fix in a scratch copy under {work}/, never in the working copy) and pass with it, and assert the behavior the point specifies. Report only problems with this point's tests. Do not edit files in the working copy.\n\n{scope}\n\n{crit}", { ctx: ph.ctx, src: SRC, work: WORK, scope, crit: CRITERION }), { role: "tests-expert", outputSchema: CHECK_SCHEMA }),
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
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m ${JSON.stringify(msg)} && git branch -f ${ph.branch} HEAD && git push -q -f origin HEAD:refs/heads/${ph.branch}`, { timeoutMs: 300000 });
}

// A point that cannot close is parked: its changes go to wip/<lane>-<id> and the worktree returns to the last closed point.
async function parkPoint(ph, id, why) {
  const wip = `wip/${ph.branch}-${id}`;
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m ${JSON.stringify(`WIP ${id}: parked (${why}), open items in docs/plan-next-steps.md`)} && git branch -f ${wip} HEAD && git push -q -f origin HEAD:refs/heads/${wip}; git reset -q --hard ${ph.branch} && git clean -fdq`, { timeoutMs: 300000 });
  return wip;
}

async function runPhase(ph, dev) {
  phase(ph.name);
  const done = [];
  const minors = [];
  const candidates = [];
  const parked = [];
  const skippedHere = [];
  for (const point of ph.points) {
    const blockedBy = point.deps.filter((d) => parked.some((p) => p.point === d) || skippedHere.some((s) => s.point === d));
    if (blockedBy.length) { skippedHere.push({ point: point.id, needs: blockedBy }); continue; }
    let r = await closePoint(ph, dev, point, "");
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
    await tellCoordinator(`Step 4 recovery: ${point.id} parked (${r.status})`, `${ph.name}: point ${point.id} is parked on ${wip}; the lane goes on with the points that do not depend on it.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
    await dev.send(prompt("Point {id} is parked ({status}): your changes for it were moved to the branch {wip} and the working copy is back at the last closed point. The open items go to the user and the coordinator. Do not change anything now; go on with the next point when asked, and do not redo {id}.", { id: point.id, status: r.status, wip }));
  }
  // Record candidates, minors and (if stopped) the open items in plan-next-steps, then save.
  const stopText = parked.length || skippedHere.length ? [...parked.map((p) => p.status === "conflict" ? `Parked ${p.point} on ${p.wip} on a requirement conflict:\n${p.question}` : `Parked ${p.point} on ${p.wip}, not closed. Open:\n${list(p.open || [])}`), ...skippedHere.map((s) => `Skipped ${s.point} (needs ${s.needs.join(", ")})`)].join("\n") : "All points closed.";
  await dev.send(prompt("Phase '{name}' ends. Do not change code. Append to docs/plan-next-steps.md a section '{name}: status and candidates' with: one line on the closed points ({done}); {stop}; then the minor findings and the out-of-list candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { name: ph.name, done: done.join(", ") || "none", stop: stopText, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  const g = await gate(ph.dir, ph.gate);
  if (g.ok) {
    await commitPoint(ph, `${ph.name}: status, minors and candidates in docs/plan-next-steps.md`);
  } else {
    await parkPoint(ph, "end", "gate failing at the end of the lane");
  }
  return { done, parked: parked.map((p) => ({ point: p.point, status: p.status, wip: p.wip })), skipped: skippedHere.map((x) => `${x.point} (needs ${x.needs.join(", ")})`), gateOk: g.ok, minors: minors.length, candidates: candidates.length };
}

// ---------- Step 4 recovery ----------
// Lanes and points of this run (docs/workflows/step4r-points.json): { lanes: { key: { name, branch, base, has, points } } }.
// `base` is the branch a lane continues from; `has` lists the points already closed on it.
const R = JSON.parse((await shell(`cat ${REPO}/docs/workflows/step4r-points.json`)).stdout);
const PY_FAST = `for v in 3.9 3.13; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done`;
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const FE = `npm run typecheck && npm run lint && npm test && npm run build`;
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings)`;
const G_UI = `${FE} && npm run browser-check`;
const G_UI_RUST = `${FE} && npm run browser-check && ${RUST}`;
const G_E2E = `${G_UI_RUST} && npm run e2e`;
const G_FULL = `${FE} && npm run browser-check && ${RUST} && ${PY_FULL}`;
const GATES_BY_NAME = { G_UI, G_UI_RUST, G_E2E };
// Once the E2E lane (it adds `npm run e2e`) is in step4, the full gate also runs the E2E specs.
let fullGate = G_FULL;

const lane = (key) => {
  const l = R.lanes[key];
  return { key, name: l.name, branch: l.branch, base: l.base, has: l.has || [], points: l.points, gate: GATES_BY_NAME[l.gate] };
};

// Points closed and merged into step4 (seeded with what main already has).
const closed = new Set(R.merged);
async function runLane(l, path, makeDev) {
  const setup = await shell(`${PATHS}; git reset -q --hard ${l.base} && git branch -f ${l.branch} HEAD && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1`, { timeoutMs: 1800000 });
  if (setup.exitCode !== 0) return { done: [], parked: [{ point: "setup", status: (setup.stdout + setup.stderr).slice(-1500) }], skipped: [], gateOk: false };
  const ready = [];
  const skipped = [];
  for (const p of l.points) {
    const missing = p.deps.filter((d) => !closed.has(d) && !l.has.includes(d) && !l.points.some((q) => q.id === d));
    if (missing.length) skipped.push(`${p.id} (needs ${missing.join(", ")})`); else ready.push(p);
  }
  log(`${l.name}: worktree ${path} at ${setup.stdout.trim()}`);
  const r = await runPhase({ ...l, dir: path, ctx: contextFor(path), points: ready }, makeDev());
  return { ...r, skipped: [...skipped, ...r.skipped] };
}

// Merge a lane branch into step4 with the full gate; roll back on failure. Runs inside an "s4m" withWorktree scope.
async function mergeLane(l, MERGE, mdev, points) {
  phase(`Merge lane ${l.key}`);
  const msg = `Merge ${l.branch} into step4: ${points.join(", ") || "no closed points"}`;
  const pre = (await shell(`git rev-parse HEAD`)).stdout.trim();
  const rollback = `git merge --abort 2>/dev/null; git reset -q --hard ${pre} && git clean -fdq`;
  const m = await shell(`${env(MERGE)}; git merge --no-ff -m ${JSON.stringify(msg)} ${l.branch}`, { timeoutMs: 300000 });
  if (m.exitCode !== 0) {
    await mdev.send(prompt("{ctx}\n\nThe merge of branch {b} into step4 in {dir} has conflicts. Resolve every conflict keeping the behavior of both sides (both branches implement closed points of the Step 4 list; see git log of each side). For docs/plan-next-steps.md keep every section of both sides (each lane appends its own 'status and candidates' section; keep them in lane order). Then `git add` the resolved files. Do not commit and do not run the full gate yet; run the tests of the conflicting areas. Report what you resolved.", { ctx: contextFor(MERGE), b: l.branch, dir: MERGE }));
    // The runtime snapshot after the agent's turn may already have committed the merge: then only its message changes.
    const u = await shell(`if git rev-parse -q --verify MERGE_HEAD >/dev/null; then git add -A && git commit -q -m ${JSON.stringify(msg)}; else test "$(git rev-parse HEAD^2 2>/dev/null)" = "$(git rev-parse ${l.branch})" && git commit -q --amend -m ${JSON.stringify(msg)}; fi && ! git diff ${pre} HEAD | grep -qE '^\\+(<<<<<<<|>>>>>>>)( |$)'`);
    if (u.exitCode !== 0) {
      await shell(rollback);
      return { lane: l.key, merged: false, why: "conflicts not resolved (or markers left): " + u.stdout + u.stderr };
    }
  }
  const merged = (await shell(`git rev-parse HEAD`)).stdout.trim();
  // A lane may add packages (N2, X1): the merge worktree installs what the merged lockfile says.
  const full = l.e2e ? `${G_FULL} && npm run e2e` : fullGate;
  let g = await gate(MERGE, `npm ci --silent --no-audit --no-fund >/dev/null && ${full}`);
  for (let k = 0; k < 2 && !g.ok; k++) {
    const rep = await mdev.send(prompt("{ctx}\n\nAfter merging {b} into step4 the full gate fails. Fix the cause (an interaction between the merged branches, most likely), keep both behaviors, rerun:\n{gate}\nIf the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { ctx: contextFor(MERGE), b: l.branch, gate: full, out: g.output }));
    if (isConflict(rep)) { await tellCoordinator(`Step 4 recovery: merge of ${l.branch}`, rep); break; }
    g = await gate(MERGE, full);
  }
  if (!g.ok) {
    await shell(rollback);
    return { lane: l.key, merged: false, why: "full gate fails after merge: " + g.output.slice(-1500) };
  }
  // The fixes after the merge (runtime snapshots) become one commit.
  await shell(`${env(MERGE)}; git add -A && git reset -q --soft ${merged} && (git diff --cached --quiet || git commit -qm ${JSON.stringify(`Fix after merging ${l.branch}`)}) && git branch -f step4 HEAD && git push -q -f origin HEAD:refs/heads/step4`, { timeoutMs: 300000 });
  if (l.e2e) fullGate = full;
  points.forEach((id) => closed.add(id));
  return { lane: l.key, merged: true, points };
}

const setup = await shell(`cd ${REPO} && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && git branch -f step4 main && git log --oneline -1`);
if (setup.exitCode !== 0) return { setupFailed: "REPO must be clean on main: " + setup.stdout + setup.stderr };

// Stage A: lanes 2, 3 and 7 continue; meanwhile lanes 4 and 6 (closed in run 2716a813) merge into step4.
phase("Stage A");
const merges = [];
const A = await parallel("stage A", {
  "2": () => withWorktree("s4r-lane2", ({ path }) => runLane(lane("2"), path, () => agent.create({ name: "s4r-lane2-dev", role: "developer" }))),
  "3": () => withWorktree("s4r-lane3", ({ path }) => runLane(lane("3"), path, () => agent.create({ name: "s4r-lane3-dev", role: "developer" }))),
  "7": () => withWorktree("s4r-lane7", ({ path }) => runLane(lane("7"), path, () => agent.create({ name: "s4r-lane7-dev", role: "developer" }))),
  m: () => withWorktree("s4m", async ({ path }) => {
    const s = await shell(`${PATHS}; git reset -q --hard step4 && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1`, { timeoutMs: 1800000 });
    if (s.exitCode !== 0) return [{ lane: "setup", merged: false, why: s.stdout + s.stderr }];
    const mdevA = agent.create({ name: "s4r-merge-dev-a", role: "developer" });
    const out = [];
    for (const k of R.mergeFirst) {
      const l = R.lanes[k];
      out.push(await mergeLane({ key: k, branch: l.branch }, path, mdevA, l.has));
    }
    return out;
  }),
});
merges.push(...A.m);

// The stage A lanes merge in order 2, 3, 7 (their points closed in run 2716a813 plus the ones closed now).
let mdev = null;
const mergeIn = (l, points) => withWorktree("s4m", async ({ path }) => {
  if (!mdev) mdev = agent.create({ name: "s4r-merge-dev", role: "developer" });
  return mergeLane(l, path, mdev, points);
});
for (const k of ["2", "3", "7"]) {
  const l = lane(k);
  const points = [...l.has, ...A[k].done];
  if (!points.length) { merges.push({ lane: k, merged: false, why: "no closed points" }); continue; }
  merges.push(await mergeIn({ ...l, e2e: k === "7" }, points));
}

// Stage B: the points skipped for dependencies, from step4.
phase("Stage B");
const B = await parallel("stage B", {
  "5": () => withWorktree("s4r-lane5", ({ path }) => runLane(lane("5"), path, () => agent.create({ name: "s4r-lane5-dev", role: "developer" }))),
  "6": () => withWorktree("s4r-lane6", ({ path }) => runLane(lane("6"), path, () => agent.create({ name: "s4r-lane6-dev", role: "developer" }))),
  "8": () => withWorktree("s4r-lane8", ({ path }) => runLane(lane("8"), path, () => agent.create({ name: "s4r-lane8-dev", role: "developer" }))),
});
for (const k of ["5", "6", "8"]) {
  const l = lane(k);
  if (!B[k].done.length) { merges.push({ lane: k, merged: false, why: "no closed points" }); continue; }
  merges.push(await mergeIn(l, B[k].done));
}

phase("Fast-forward main");
const ff = await shell(`${PATHS}; cd ${REPO} && test -z "$(git status --porcelain)" && git merge -q --ff-only step4 && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
return { stageA: A, stageB: B, merges, closed: [...closed], main: ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr };
