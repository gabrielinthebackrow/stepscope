// Steps 6-7 native fix side run (coordinator, 8/12): native.yml was red on step67 (clippy on macOS/Windows, fixed in 0067c1f
// on fix67-native); its next run 47982328888 shows a Windows-only test failure. Point NW1 on branch fix67-native, verified by
// native.yml runs on gh-run/fix67-native. Lands on step67 before the main fast-forward.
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

const SRC = `The point comes from a red native.yml run on step67 (coordinator: main must not move with native red), not from the closed list; docs/plan-next-steps.md section "Steps 6 and 7" (decisions Q1-Q23) still applies. The point text below is authoritative, including its acceptance test.`;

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

// ---------- Native side run ----------
const RUST = `node scripts/fetch-python.mjs && node scripts/prepare-resources.mjs && (cd src-tauri && cargo fmt --all -- --check && cargo test && cargo clippy --all-targets -- -D warnings)`;
const RUFF = `uvx --no-config ruff@0.13.3 check --config ruff.toml`;
const changedChecks = (base) => `CH=$( (git diff --name-only --diff-filter=d ${base}; git ls-files -o --exclude-standard) | sort -u); PYF=$(printf '%s\\n' "$CH" | grep '\\.py$' || true); WF=$(printf '%s\\n' "$CH" | grep -E '^\\.github/workflows/.*\\.ya?ml$' || true); { [ -z "$PYF" ] || ${RUFF} $PYF; } && { [ -z "$WF" ] || actionlint $WF; }`;
const SETTINGS = JSON.stringify({ shellCommandPrefix: ENV_LINE });
const BRANCH = "fix67-native";
const points = [
  { id: "NW1", deps: [], title: "An install right after done waits for the process exit on Windows", body: `Source: native.yml run 47982328888 on gh-run/${BRANCH} (gh run view 47982328888 --log-failed), job native (windows-2025): src-tauri/tests/packages.rs an_install_right_after_done_waits_for_the_process_to_exit fails with "the install did not wait for the exit" (tests\\packages.rs:619). The same test passes on Linux and macOS. It is point CA6's test (lane 18, "Installing right after a run finished is not refused"): after done, pip_install must wait for the run's process to exit (the program's interpreter finalization: a __del__ that sleeps 1 s and then writes a marker file) instead of refusing.
Find out from the code and from native runs whether on Windows (a) the install does not wait for the process (a real bug: fix the runner so it waits, as on the other systems), or (b) the process is ended before its finalization runs (for example killed by the Job Object or by closing the run after done: then decide from the PRD/TDD and the CA6 point whether that is right on Windows; if it is a product choice not decided anywhere, report CONFLICT with one proposed option), or (c) the test assumes something false on Windows (then fix the test so it still checks that the install waits). There is no Windows here: verify with native.yml runs on gh-run/${BRANCH} as the context explains (push a snapshot; follow it with gh run watch; you may add temporary debug output in a run snapshot, never in the committed working copy). Do not skip or ignore the test on Windows to hide a real failure.
Acceptance: the cause with the log lines that prove it; a native.yml run on gh-run/${BRANCH} green on windows-2025 and macos-15 (quote the run id and the test result lines); Linux cargo test and clippy green (the gate).` },
];

return await withWorktree("n67", async ({ path }) => {
  phase("Setup");
  const s = await shell(`${PATHS}; git fetch -q origin && git reset -q --hard origin/${BRANCH} && git branch -f ${BRANCH} HEAD && mkdir -p .pi && printf '%s\\n' "$SETTINGS" > .pi/settings.json && test -z "$(git status --porcelain)" && git log --oneline -1 && git rev-parse HEAD`, { timeoutMs: 600000, env: { SETTINGS } });
  if (s.exitCode !== 0) throw new Error("setup failed: " + s.stdout + s.stderr);
  const [head, sha] = s.stdout.trim().split("\n");
  log(`worktree ${path} at ${head}`);
  const dev = agent.create({ name: "n67-dev", role: "developer" });
  const res = await runPhase({ key: "native", name: "Steps 6-7 native fix side run", branch: BRANCH, dir: path, ctx: contextFor(path), gate: `${changedChecks(sha)} && ${RUST}`, points }, dev);
  // Final check: native.yml on the branch tip.
  phase("Final native run");
  const fin = `gh-run/${BRANCH}-final`;
  const c = await shell(`${env(path)}; git push -q -f origin ${BRANCH}:refs/heads/${fin} && sleep 30 && id=$(gh run list --branch ${fin} --workflow native.yml --limit 1 --json databaseId -q '.[0].databaseId') && ci=$(gh run list --branch ${fin} --workflow ci.yml --limit 1 --json databaseId -q '.[0].databaseId'); [ -n "$ci" ] && gh run cancel $ci >/dev/null 2>&1; echo "run $id" && (gh run watch $id --exit-status >/dev/null 2>&1; true) && gh run view $id --json conclusion,jobs -q '"conclusion " + .conclusion, (.jobs[] | "\\(.conclusion) \\(.name)")'; git push -q origin --delete ${fin}`, { timeoutMs: 5400000 });
  log(c.stdout.slice(-2000));
  await tellCoordinator("Steps 6-7 native fix side run finished", `done: ${res.done.join(", ") || "none"}\nparked: ${res.parked.map((p) => `${p.point} (${p.status}) ${p.wip}`).join(", ") || "none"}\nend gate: ${res.gateOk}\nbranch ${BRANCH}\nFinal native run:\n${c.stdout.slice(-1500)}`);
  return { ...res, finalNative: c.stdout.slice(-2000) };
});
