// Step 5 N2 fix lane: the points parked by the step 5 run only on the browser-check N2 timing checks (S2, S13, U3) are
// re-applied from their wip branches on main, verified and re-gated with STEPSCOPE_N2_SCALE=3 (coordinator decision of
// 5/12), then S14 (it needed S13). One worktree on branch step5n; full gate (with e2e) at the end; main fast-forwards.
// Launch with pi's cwd = REPO (clean, on main), args { repo, work, coordinator }.
// Changes from step5.js, from what step 5 taught:
// - agent shells get STEPSCOPE_N2_SCALE=3 from <worktree>/.pi/settings.json (shellCommandPrefix; .pi/ is in
//   .git/info/exclude, so git never sees it): in step 5 the agents ignored the PATH line of the context and ran at 16 ms;
// - N2 timing failures are not the agents' to fix: they answer N2-NOISE and the orchestrator re-gates;
// - git stash is forbidden (refs/stash is shared by all worktrees of the repo); no waiting for an idle host;
// - the reviewer flags any changed file outside the point.
const REPO = (args && args.repo) || "/root/git/personale/stepscope";
const WORK = (args && args.work) || "/root/.cache/stepscope-work";
const COORD = (args && args.coordinator) || "";
const N2_SCALE = "3";
const PATHS = `export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH STEPSCOPE_N2_SCALE=${N2_SCALE}`;
const BRANCH = "step5n";

const contextFor = (dir) => `Project: Stepscope, a desktop step-by-step Python execution visualizer (like Python Tutor, without limits). Tauri 2 (Rust) + React/TypeScript frontend + Python tracer.
Working copy: ${dir} (a git worktree of ${REPO} on its own branch; it is your current directory). Work only inside ${dir}. Never edit ${REPO} or other worktrees. Do not commit or push: the orchestrator commits after verification.
Spec: ${dir}/docs/PRD.md and ${dir}/docs/TDD.md (Italian; F*/N* are PRD requirement IDs). Write code, comments, test names and new docs in English; UI strings go through src/i18n (en and it). docs/plan-next-steps.md starts with the development Method and the user's Decisions: follow them. Its section "Step 5" has the product decisions (Q1-Q19) and the closed list of points: follow the decisions exactly. The Step 4 decisions still hold for the behavior step 4 built.
Hard rules: do not change PRD requirements or TDD requirements without the user's approval (implementation details in the TDD may change); in particular keep the TDD 4.6 text on raw stdin (Step 4 decision Q2: fd 0 stays at EOF). If a point can only be done by changing a requirement, two requirements conflict, or a product choice (look or behavior) is decided neither by PRD/TDD nor by the Step 4 or Step 5 decisions, stop and begin your report with "CONFLICT:" followed by the question and one proposed option. Never add product behavior or edit PRD/TDD requirements to make a gate or a test pass: report CONFLICT instead.
N2 timing checks: your shell has STEPSCOPE_N2_SCALE=${N2_SCALE} (48 ms budget in scripts/browser-check.mjs) because the server is shared and loaded; 16 ms stays the requirement. The N2 "cached step updates in under ... ms" checks of browser-check are not yours to investigate or fix: never change N2 budgets, thresholds or timing code to pass them, and do not wait for the host to become idle. If those are the only failures, begin your report with "N2-NOISE:" and quote the failing lines; the orchestrator re-gates.
Git: never use git stash (refs/stash is shared by every worktree of this repository, so another lane can pop your changes). For a baseline without your change use "git worktree add" under ${WORK}/<your-agent-name>/, or "git diff > file", "git checkout -- <files>", then "git apply file".
Environment: headless Linux server, 16 threads and 62 GB shared with production services (keep test runs to what you need; run heavy test commands under nice -n 10), everything runs as root. Before every shell command run: ${PATHS}. node 22 + npm, Rust stable (clippy), uv with CPython 3.9-3.14 ("uv run --no-project --python 3.9 --with pytest python -m pytest"), Tauri Linux deps, Chromium via playwright for scripts/browser-check.mjs, webkitgtk-webdriver, xvfb and tauri-driver for npm run e2e.
Root bypasses file permissions: a test that depends on them (read-only files or folders) passes vacuously as root. Keep such real-permission cases (skipped as root), and add a variant that does not depend on permissions (for example an injected error) so the acceptance test really fails before the fix on this machine.
Temporary files: /tmp is a RAM disk, only small files there. Repository copies, builds, cargo targets and large data go under ${WORK}/<your-agent-name>/ and are removed when done. Stop any long-running process you start.
Rules: simplest working solution, thin diffs, no speculative features, no needless abstractions. Verify by running code; do not guess APIs.`;

const SRC = `The point comes from the closed list in docs/plan-next-steps.md, section "Step 5" (read the Step 5 decisions Q1-Q19 first). The point text below is authoritative, including its acceptance test.`;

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

const CRITERION = `Severity (mandatory): "blocking" only if (a) the point is not done as specified, (b) its acceptance test is missing or does not really fail without the fix, (c) the change causes a regression an ordinary student program or ordinary app usage can hit, or (d) the diff changes a file that the point does not need (for example files of another point). A new problem outside the point is "candidate" (it does not block), unless it is a crash, data loss or wrong state in an ordinary program: then "blocking". The N2 timing checks of browser-check run at STEPSCOPE_N2_SCALE=${N2_SCALE} on this loaded server: a failure there blocks only if this point's change makes those timings clearly worse (compare with a baseline worktree). Everything else is "minor". At most 8 findings. Do not re-raise items already in docs/known-issues.md or docs/plan-next-steps.md. If the point cannot be satisfied without changing a PRD/TDD requirement or two requirements conflict, set "conflict" to the question.`;

const env = (dir) => `${PATHS}; cd ${dir}`;
async function gate(dir, cmd) {
  const dirty = await shell(`cd ${REPO} && git status --porcelain`);
  if (dirty.stdout.trim()) return { ok: false, output: `The main clone ${REPO} has uncommitted changes. Agents must never edit it: your changes belong in ${dir}. Changed in ${REPO}:\n${dirty.stdout}` };
  const r = await shell(`${env(dir)}; nice -n 10 bash -c "$GATE"`, { timeoutMs: 5400000, env: { GATE: cmd } });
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

// One point: as step5.js, plus N2-NOISE (the orchestrator re-gates instead of a fix round).
async function closePoint(ph, dev, point, extra, method) {
  let rep = await dev.send(prompt("{extra}Point {id}: {title}\n{body}\n\n{method}\nThen run the gate and make it pass:\n{gate}\nReport: files changed, the acceptance test(s) and their before/after results, gate result.", { extra: extra || "", id: point.id, title: point.title, body: point.body, method, gate: ph.gate }));
  if (isConflict(rep)) return { status: "conflict", question: rep };
  let open = [];
  const minors = [];
  const candidates = [];
  for (let round = 1; round <= 2; round++) {
    let g = await gate(ph.dir, ph.gate);
    for (let k = 0; k < 3 && !g.ok; k++) {
      rep = await dev.send(prompt("The gate fails. Fix the cause within point {id} (not the test expectations unless they are wrong per spec), rerun:\n{gate}\nIf the only failures are the N2 timing checks of browser-check, change nothing and reply starting with N2-NOISE: and the failing lines. If the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { id: point.id, gate: ph.gate, out: g.output }));
      if (isConflict(rep)) return { status: "conflict", question: rep };
      if (isNoise(rep)) log(`${point.id}: N2-NOISE reported, re-gating`);
      g = await gate(ph.dir, ph.gate);
    }
    if (!g.ok) return { status: "gate", open: ["gate fails: " + g.output.slice(-1500)], minors, candidates };
    const scope = `Point ${point.id}: ${point.title}\n${point.body}\n\nDeveloper report:\n${rep}\n\nThe working copy is ${ph.dir}; the point's changes are \`git -C ${ph.dir} diff ${ph.branch}\` (the branch ${ph.branch} is at the last closed point; the workflow commits a snapshot of the worktree after every agent turn, so the plain uncommitted diff is usually empty). List the changed files and flag any file the point does not need.`;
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
    log(`${point.id}: round ${round} blocking=${open.length}`);
    if (open.length === 0) return { status: "ok", minors, candidates, report: rep };
    if (round < 2) {
      rep = await dev.send(prompt("Reviewer and tests expert found these blocking problems for point {id}. Fix them (or prove one wrong with evidence), rerun the gate:\n{gate}\n\n{open}", { id: point.id, gate: ph.gate, open: list(open) }));
      if (isConflict(rep)) return { status: "conflict", question: rep };
    }
  }
  return { status: "open", open, minors, candidates, report: rep };
}

async function commitPoint(ph, msg) {
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m "$MSG" && git branch -f ${ph.branch} HEAD && git push -q -f origin HEAD:refs/heads/${ph.branch}`, { timeoutMs: 300000, env: { MSG: msg } });
}
async function parkPoint(ph, id, why) {
  const wip = `wip/${ph.branch}-${id}`;
  await shell(`${env(ph.dir)}; git add -A && git reset -q --soft ${ph.branch} && git commit -q --allow-empty -m "$MSG" && git branch -f ${wip} HEAD && git push -q -f origin HEAD:refs/heads/${wip}; git reset -q --hard ${ph.branch} && git clean -fdq`, { timeoutMs: 300000, env: { MSG: `WIP ${id}: parked (${why}), open items in docs/plan-next-steps.md` } });
  return wip;
}

const R = JSON.parse((await shell(`cat ${REPO}/docs/workflows/step5-points.json`)).stdout);
const pointOf = (id) => {
  for (const l of Object.values(R.lanes)) for (const p of l.points) if (p.id === id) return p;
  throw new Error(`no point ${id}`);
};
const FE = `npm run typecheck && npm run lint && npm test && npm run build`;
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings)`;
const PY_FAST = `for v in 3.9 3.13; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done`;
const PY_FULL = `for v in 3.9 3.10 3.11 3.12 3.13 3.14; do uv run --no-project --python $v --with pytest python -m pytest -q tracer/tests || exit 1; done && uv run --no-project --python 3.13 --with pytest --with numpy --with pandas python -m pytest -q tracer/tests`;
const G_UI = `${FE} && npm run browser-check`;
const G_ALL_FAST = `${G_UI} && ${RUST} && ${PY_FAST}`;
const G_FULL_E2E = `${G_UI} && ${RUST} && ${PY_FULL} && npm run e2e`;

// wip: the parked commit (one squashed commit on top of the lane branch at that time); its diff is re-applied on main.
const PLAN = [
  { id: "S2", wip: "origin/wip/step5-lane4-S2", gate: G_UI },
  { id: "S13", wip: "origin/wip/step5-lane4-S13", gate: G_UI },
  { id: "U3", wip: "origin/wip/step5-lane7-U3", gate: G_UI },
  { id: "S14", wip: null, gate: G_ALL_FAST },
];
const NEW_METHOD = "Method: first write the acceptance test and run it to show it fails on the current code (quote the failure). Then make the smallest sound fix and show the test passes. If the point is already satisfied or obsolete, prove it with evidence instead (begin the report with OBSOLETE:).";
const WIP_METHOD = "Method: the implementation written for this point in the step 5 run has been applied to the working copy (see above). Resolve any conflict markers, check the change against the current code and the point text, and complete or correct it where needed. Show that the acceptance test fails without the change (revert it in a scratch worktree under the work folder, never with git stash) and passes with it.";

const setup = await shell(`cd ${REPO} && test -z "$(git status --porcelain)" && test "$(git rev-parse --abbrev-ref HEAD)" = main && git log --oneline -1`);
if (setup.exitCode !== 0) return { setupFailed: "REPO must be clean on main: " + setup.stdout + setup.stderr };

return await withWorktree("s5n", async ({ path }) => {
  phase("Setup");
  const s = await shell(`${PATHS}; git reset -q --hard main && git branch -f ${BRANCH} HEAD && mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && npm ci --silent --no-audit --no-fund >/dev/null && git log --oneline -1`, { timeoutMs: 1800000, env: { SETTINGS: JSON.stringify({ shellCommandPrefix: `export STEPSCOPE_N2_SCALE=${N2_SCALE}` }) } });
  if (s.exitCode !== 0) return { setupFailed: s.stdout + s.stderr };
  log(`worktree ${path} at ${s.stdout.trim()}`);
  const dev = agent.create({ name: "s5n-dev", role: "developer" });
  const ctx = contextFor(path);
  const done = [];
  const parked = [];
  const minors = [];
  const candidates = [];
  let first = true;
  for (const item of PLAN) {
    const point = pointOf(item.id);
    const blockedBy = point.deps.filter((d) => parked.some((p) => p.point === d));
    if (blockedBy.length) { parked.push({ point: item.id, status: `skipped (needs ${blockedBy.join(", ")})` }); continue; }
    phase(item.id);
    const ph = { dir: path, ctx, branch: BRANCH, gate: item.gate };
    let extra = first ? `${ctx}\n\n${SRC}\n\n` : "";
    first = false;
    if (item.wip) {
      const a = await shell(`${env(path)}; git diff ${item.wip}^ ${item.wip} > ${WORK}/s5n-${item.id}.patch && git diff ${item.wip}^ ${item.wip} --stat && (git apply -3 ${WORK}/s5n-${item.id}.patch 2>&1 && echo APPLIED-CLEAN || echo APPLIED-WITH-CONFLICTS); git status --short; rm -f ${WORK}/s5n-${item.id}.patch`);
      extra += `This point was implemented in the step 5 run and parked only because the browser-check N2 timing checks failed on the loaded server (the gate then ran at 16 ms). Its change from ${item.wip} has been applied to the working copy with git apply -3:\n${a.stdout}\n`;
    }
    const r = await closePoint(ph, dev, point, extra, item.wip ? WIP_METHOD : NEW_METHOD);
    minors.push(...(r.minors || [])); candidates.push(...(r.candidates || []));
    if (r.status === "ok") {
      await commitPoint(ph, `${point.id}: ${point.title}`);
      done.push(point.id);
      continue;
    }
    const wip = await parkPoint(ph, point.id, r.status);
    parked.push({ point: point.id, status: r.status, wip });
    log(`${point.id}: parked (${r.status}) on ${wip}`);
    await tellCoordinator(`Step 5 fix lane: ${point.id} parked (${r.status})`, `Point ${point.id} is parked on ${wip}.\n\n${r.status === "conflict" ? r.question : list(r.open || [])}`);
    await dev.send(prompt("Point {id} is parked ({status}): your changes for it were moved to the branch {wip} and the working copy is back at the last closed point. Do not change anything now; go on with the next point when asked, and do not redo {id}.", { id: point.id, status: r.status, wip }));
  }

  phase("Notes");
  const stopText = parked.length ? parked.map((p) => `${p.point}: ${p.status}${p.wip ? ` on ${p.wip}` : ""}`).join("; ") : "all points closed";
  await dev.send(prompt("The fix lane ends. Do not change code. Append to docs/plan-next-steps.md a section 'Step 5 N2 fix lane: status and candidates' with: one line saying these points were parked in the step 5 run only on the N2 timing checks and re-gated here with STEPSCOPE_N2_SCALE={scale}; one line on the closed points ({done}); {stop}; then the minor findings and the out-of-list candidates below as bullets (file and line when given; merge duplicates; drop items that were fixed). Keep it short.\n\nMinor findings:\n{minors}\n\nCandidates:\n{cands}", { scale: N2_SCALE, done: done.join(", ") || "none", stop: stopText, minors: list(minors) || "(none)", cands: list(candidates) || "(none)" }));
  await commitPoint({ dir: path, branch: BRANCH }, "Step 5 N2 fix lane: status, minors and candidates in docs/plan-next-steps.md");

  phase("Full gate");
  let g = await gate(path, G_FULL_E2E);
  for (let k = 0; k < 2 && !g.ok; k++) {
    const rep = await dev.send(prompt("The full gate fails on the fix lane branch. Fix the cause (keep the behavior of every closed point), rerun:\n{gate}\nIf the only failures are the N2 timing checks, change nothing and reply starting with N2-NOISE:. If the only fix is a product behavior or a PRD/TDD requirement change, do not make it: reply starting with CONFLICT: and one proposed option.\n\nOutput tail:\n{out}", { gate: G_FULL_E2E, out: g.output }));
    if (isConflict(rep)) { await tellCoordinator("Step 5 fix lane: full gate", rep); break; }
    g = await gate(path, G_FULL_E2E);
  }
  if (!g.ok) {
    await tellCoordinator("Step 5 fix lane: full gate fails, main not moved", g.output.slice(-3000));
    return { done, parked, fullGate: "fails: " + g.output.slice(-1500), main: "not moved" };
  }
  await shell(`${env(path)}; git add -A && git reset -q --soft ${BRANCH} && (git diff --cached --quiet || git commit -qm "Fix after the step 5 N2 fix lane full gate") && git branch -f ${BRANCH} HEAD && git push -q -f origin HEAD:refs/heads/${BRANCH}`, { timeoutMs: 300000 });

  phase("Fast-forward main");
  const ff = await shell(`${PATHS}; cd ${REPO} && test -z "$(git status --porcelain)" && git merge -q --ff-only ${BRANCH} && git push -q origin main && git log --oneline -1`, { timeoutMs: 300000 });
  return { done, parked, fullGate: "ok", main: ff.exitCode === 0 ? ff.stdout.trim() : "ff failed: " + ff.stdout + ff.stderr };
});
