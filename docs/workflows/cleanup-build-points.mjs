// Builds points.json for cleanup.js from the approved plan (cleanup-plan.md, section 2), the reviewer reports and the
// coordinator's decisions (10/12). Each point is a group of plan items closed together under one review.
import { readFileSync, writeFileSync } from "node:fs";

const DIR = "/root/.cache/stepscope-work/cleanup";
const plan = readFileSync(`${DIR}/cleanup-plan.md`, "utf8");
const reports = JSON.parse(readFileSync(`${DIR}/cleanup-reports.json`, "utf8"));
const byId = new Map(Object.values(reports).flatMap((a) => a.items).map((i) => [i.id, i]));

// Plan item blocks: "- **<key> <title>**" at column 0 plus the indented lines below it, section 2 only.
const sec2 = plan.slice(plan.indexOf("## 2."), plan.indexOf("## 3."));
const items = new Map();
let cur = null;
for (const line of sec2.split("\n")) {
  const m = /^- \*\*(.+?)\*\*\s*$/.exec(line);
  if (m) { cur = m[1]; items.set(cur, [line]); continue; }
  if (cur && /^ {2,}\S/.test(line)) items.get(cur).push(line);
  else if (cur && line.trim() !== "") cur = null;
}
const planItem = (prefix) => {
  const hits = [...items.keys()].filter((k) => k === prefix || k.startsWith(prefix + " "));
  if (hits.length !== 1) throw new Error(`plan item ${prefix}: ${hits.length} matches`);
  return items.get(hits[0]).join("\n");
};
const evidence = (ids) => ids.map((id) => {
  const r = byId.get(id);
  if (!r) throw new Error(`report item ${id} missing`);
  return `Reviewer report ${id} (read at 14909ea): ${JSON.stringify(r)}`;
}).join("\n");

const DECISIONS = {
  D2: "Decision D2 (S6, approved by the user): use the root-aware dirName from src/lib/path.ts (together with baseName of S1+U6+S7) for the run root, and delete the controller's copy. Acceptance test first (must fail before): running '/x.py' sends cfg.root '/', and 'C:\\\\x.py' sends 'C:\\\\'. This is an approved behavior change (a file at a filesystem or drive root becomes runnable).",
  D3: "Decision D3 (S13, option A, approved by the user): read stepscope.recent inside try/catch and keep only an array of strings (Array.isArray(v) ? v.filter(isString) : []); the key stays in localStorage (TDD 8 e2e hook unchanged). Acceptance test first (must fail before): with localStorage 'stepscope.recent' = '{' and then = '{}', initTabs resolves, the sample tab is shown and recent is [].",
  D6: "Decision D6 (U17, approved by the user): one copyText helper used by Problems.tsx and UpdateDialog.tsx; it rejects with the translated t('errors.noClipboard') when the clipboard is missing. Acceptance test first (must fail before): UpdateDialog's copy with no navigator.clipboard shows the translated no-clipboard text.",
  D7v: "Decision D7 (V16 part, approved by the user): delete the one-off doc-wording guards in src/viz/docs.test.ts (D3.4 and D3.7) and move the D9 cross-reference block into src/docs.decisions.test.ts; src/viz/docs.test.ts goes away if nothing else is left in it. Also look at src/viz/layout.test.ts:335-341 (reads known-issues.md): move it to src/docs.decisions.test.ts if it is a doc-wording check. The moved checks keep their assertions.",
  D7b: "Decision D7 (B20 part, approved by the user): delete the two describe blocks of scripts/docs.test.ts:60-77 ('contract comments' and 'plan-next-steps.md status sections').",
  D10: "Decision D10 (approved by the user): with U3+B2, reword docs/TDD.md:59 ('shadcn/ui (Radix)') to match what is really used (no Radix, no shadcn dependency; the components are hand-written with Tailwind). This is the only spec text change allowed in the whole cleanup.",
};

const group = (id, title, keys, opts = {}) => {
  const ids = opts.ids || keys.flatMap((k) => k.split(" ")[0].split("+"));
  const body = [
    `Plan items of this point (closed list, approved by the user):`,
    ...keys.map(planItem),
    ...(opts.decisions || []).map((d) => DECISIONS[d]),
    ...(opts.extra ? [opts.extra] : []),
    `Evidence and suggested changes from the read-only reviewer reports (line numbers at 14909ea; the plan text above wins where they differ):`,
    evidence(ids.filter((i) => byId.has(i))),
  ].join("\n\n");
  return { id, title, body, deps: opts.deps || [], items: ids };
};

const lanes = {
  l1: {
    name: "Cleanup L1: Rust backend",
    branch: "cleanup-l1",
    gate: "G_RUST",
    files: "src-tauri/** (including Cargo.toml, Cargo.lock and capabilities/default.json)",
    points: [
      group("C1-1", "R1, R2+B1 (Rust part), R7, R11: one coded, no os plugin, direct install result, one closing text", ["R1", "R2+B1 (Rust part)", "R7", "R11"], { ids: ["R1", "R2", "B1", "R7", "R11"], extra: "R2+B1 here is only the Rust side (Cargo.toml, Cargo.lock, lib.rs, capabilities). The npm package @tauri-apps/plugin-os and THIRD-PARTY-NOTICES.md belong to lane L5 and the final step: do not touch them. If the frontend imports @tauri-apps/plugin-os anywhere, stop and report it (that would make the Rust removal a behavior change)." }),
      group("C1-2", "R5, R12, R13: one contained spawn helper, pip_install uses busy_of, shared last stderr line", ["R5", "R12", "R13"], { extra: "Order: R5 before R13. R5 touches Windows-only code (CREATE_NO_WINDOW, job objects): after the change run native.yml once on Windows and macOS for this lane (see GitHub Actions points in the context: push a snapshot to gh-run/<lane branch>, workflow native.yml) and quote the run id and the result of the Windows suspended/contained tests. A macOS job that GitHub cancels with no step run is not a failure." }),
      group("C1-3", "R6, R8, R9, R10: shared read-only connection, test-only wrappers to the tests, shared test helpers", ["R6", "R8", "R9", "R10"]),
    ],
  },
  l2: {
    name: "Cleanup L2: tracer",
    branch: "cleanup-l2",
    gate: "G_PY",
    files: "tracer/**",
    points: [
      group("C2-1", "P1, P2, P3, P4, P15: faster recursion and stdio tests, merged 1000-deep test, unused fixtures", ["P1", "P2", "P3", "P4", "P15"], { extra: "For P1, P2 and P3 quote the test time before and after (same Python version, same command) and show the planted bug each item names still makes the test fail (in a scratch copy under the work folder, never in the working copy)." }),
      group("C2-2", "P6, P7, P8, P9, P10: lazy traceback text, unused STOPS, module_of inlined, shared constants, _unwatch", ["P6", "P7", "P8", "P9", "P10"], { extra: "test_fixtures must stay byte-identical: regenerating the fixtures must give no diff." }),
      group("C2-3", "P11, P12, P13, P14: simpler stdin checks, stale raw-stdin texts, one sys.path setup, Run.printed", ["P11", "P12", "P13", "P14"]),
    ],
  },
  l3: {
    name: "Cleanup L3: frontend app",
    branch: "cleanup-l3",
    gate: "G_UI",
    files: "src/controller.ts, src/controller.test.tsx, src/store.ts, src/session.ts, src/session.test.ts, src/settings/settings.ts, src/settings/defaults.ts (new), src/i18n/index.ts (and the i18n catalogs only if D6 needs an existing key moved, no new UI text), src/editor/font.ts, src/lib/path.ts (new), src/trace/{client,mock,states,key-tables,cache}.ts, src/test-support.ts, src/errors.contract.test.ts, src/App.tsx, src/App.test.tsx, src/App.boundary.test.tsx, src/components/{TopBar,SettingsDialog,SettingsDialog.test,BottomTabs,ErrorBoundary,GoToDialog,InterpreterDialog,InterpreterSelect.test,UpdateDialog,UpdateDialog.test}.tsx, src/editor/{Editor.tsx,Editor.test.tsx,Editor.monaco.test.tsx,breakpoints.test.ts}, src/test-monaco.tsx, src/monaco.test.ts, src/panels/{Problems.tsx,Problems.test.tsx}, src/lib/clipboard.ts or similar (new, D6), plus the test files U7 names, plus new test files for the decisions",
    points: [
      group("C3-1", "S1+U6+S7 with D2: one runnable-tab helper, one baseName, root-aware dirName", ["S1+U6+S7"], { ids: ["S1", "U6", "S7", "S6"], decisions: ["D2"] }),
      group("C3-2", "D3 and D6: corrupt recent list tolerated, one copyText helper", [], { ids: ["S13", "U17"], decisions: ["D3", "D6"] }),
      group("C3-3", "S2, S17, S3, S14: one settings defaults copy, one LANGUAGES, unused fileIdOf and exports", ["S2", "S17", "S3", "S14"], { extra: "Order: S2 before S17." }),
      group("C3-4", "S4, S5, S8, S11, S12, S15, S20: controller helpers and session start", ["S4", "S5", "S8", "S11", "S12", "S15", "S20"], { extra: "Order: S11 before S20." }),
      group("C3-5", "S9, S10, S16: one fixture query table, no duplicate catalog test, channelFor", ["S9", "S10", "S16"]),
      group("C3-6", "U1: StepBoundary", ["U1"], { extra: "Measure as the report does: render counts per component and step p50/p95 over 280 cached steps in Chromium, before (baseline worktree at the lane base) and after; quote both. Do not commit a bench build mode or render counters unless the repo already has them." }),
      group("C3-7", "U4, U5, U7, U8, U9, U10, U11, U12: small component and test cleanups", ["U4", "U5", "U7", "U8", "U9", "U10", "U11", "U12"]),
    ],
  },
  l4: {
    name: "Cleanup L4: visualizer, timeline, browser-check",
    branch: "cleanup-l4",
    gate: "G_UI",
    files: "src/viz/**, src/timeline/**, src/components/GoToDialog.test.tsx (new), scripts/browser-check.mjs, src/docs.decisions.test.ts",
    points: [
      group("C4-1", "V1, V2, V13: slot list built once per measure, smaller big-heap tests, no per-call sizes map", ["V1", "V2", "V13"], { extra: "For V1 rerun the reviewer's benchmark (in a scratch file under the work folder, not committed): same checksum, quote the time before and after. For V2 quote the test time before and after." }),
      group("C4-2", "V3, V7, V8, V9, V10, V11, V12, V19, V20: viz dead fields and shared helpers", ["V3", "V7", "V8", "V9", "V10", "V11", "V12", "V19", "V20"]),
      group("C4-3", "V4, V5, V6, V18: browser-check helpers, DEV bridge, stale comments", ["V4", "V5", "V6 Reuse", "V18"], { ids: ["V4", "V5", "V6", "V18"], extra: "V5: also show that the release dist (npm run build) contains no __export bridge. V6: only the browser-check.mjs part (src/test-support.ts belongs to lane L3)." }),
      group("C4-4", "V14, V15, V17 and D7 (V16): weak tests out, GoToDialog tests in their own file, fake timers, doc-wording guards", ["V14", "V15", "V17"], { ids: ["V14", "V15", "V17", "V16"], decisions: ["D7v"] }),
      group("C4-5", "Timeline refresher stop: check the possible bug", [], { ids: [], extra: "Separate bug check (coordinator, 10/12), from the viz reviewer's side note: in src/timeline/Timeline.tsx, timelineRefresher().stop clears the timer but leaves `timer` set, and a get_timeline request still in flight can call `ask` again after stop, which starts a new get_timeline after unmount. Today Timeline is always mounted, so it may matter only at teardown or in tests. Check whether it is real. If it is: write a test that fails on the current code (for example: stop, then resolve the in-flight request, then assert no new get_timeline call and that a later start works), then make the smallest fix. If it is not real, begin your report with OBSOLETE: and give the evidence (code path and a test or trace); the reason goes into the lane status section." }),
    ],
  },
  l5: {
    name: "Cleanup L5: dependencies, build, CI, scripts",
    branch: "cleanup-l5",
    gate: "G_L5",
    files: "package.json, package-lock.json, components.json, src/index.css, src/lib/utils.ts, vite.config.ts, .gitignore, tsconfig.tsbuildinfo, .github/workflows/native.yml, scripts/{prepare-update-test.test.ts,readme.test.ts,fetch-python.mjs,check-bundle.mjs,check-bundle.test.ts,config.test.ts,heap-memory.test.ts,docs.test.ts}, src/trace/reconstruct.memory.test.ts (new path), e2e/n2.spec.mjs, docs/TDD.md line 59 only (D10), docs/plan-next-steps.md",
    points: [
      group("C5-1", "U2, U3+B2 with D10, R2+B1 (npm part): clsx-only cn, scaffold leftovers, no os plugin package", ["U2", "U3+B2", "R2+B1 (npm part)"], { ids: ["U2", "U3", "B2", "B1"], decisions: ["D10"], extra: "R2+B1 npm part: only `npm uninstall @tauri-apps/plugin-os` (package.json and package-lock.json). Do NOT run scripts/notices.mjs and do not edit THIRD-PARTY-NOTICES.md: the notices are regenerated once by the orchestrator after lanes L1 and L5 are both merged. Quote the dist sizes (index JS and CSS) before and after." }),
      group("C5-2", "B5, B7, B8, B9, B11, B12, B13, B15: script and test cleanups, untracked tsbuildinfo", ["B5", "B7", "B8", "B9", "B11", "B12", "B13", "B15"]),
      group("C5-3", "B14, B6 and D7 (B20): heap-memory test moved, separate vitest projects, process-only doc tests out", ["B14", "B6"], { ids: ["B14", "B6", "B20"], decisions: ["D7b"], extra: "Order: B14 before B6. Quote the vitest test count before and after (it must stay the same except for the tests D7 deletes) and the scripts project duration before and after." }),
      group("C5-4", "B4: native.yml aligned with ci.yml", ["B4"], { extra: "After the change run actionlint, then native.yml once on GitHub for this lane (push a snapshot to gh-run/<lane branch>; see GitHub Actions points in the context) and quote the run id and the result of the windows-2025 and macos-15 jobs. A macOS job that GitHub cancels with no step run gets one rerun; if cancelled again with no step run it is accepted (say so)." }),
      group("C5-5", "Deferred items and kept wip branches recorded in docs/plan-next-steps.md", [], { ids: ["B21"], extra: "Docs only. Append to docs/plan-next-steps.md a section 'Cleanup before 1.0.0: deferred to after 1.0' that lists, one line each with the plan's wording and file:line: D1 (R3), D4 (P16), D5 (P17), D8 (B3 option a) and section 3 of /root/.cache/stepscope-work/cleanup/cleanup-plan.md (R4, P5, S18, S19, S21, V21, U13, U14, U15, B16, B17, B18, B19). Then a list 'wip branches kept for review' with the 16 branches of report B21 (unique commits), each with one line on what it holds (read `git log -1 --stat origin/<branch>`). Do not delete any branch: the orchestrator does that after the merge." }),
    ],
  },
};
for (const l of Object.values(lanes)) for (const p of l.points) if (p.body.length > 30000) throw new Error(`${p.id} too long`);
writeFileSync(`${DIR}/impl/points.json`, JSON.stringify({ lanes, mergeOrder: ["l2", "l1", "l4", "l3", "l5"] }, null, 1));
const used = new Set(Object.values(lanes).flatMap((l) => l.points.flatMap((p) => p.items)));
console.log("plan items:", [...items.keys()].join(" | "));
console.log("report ids used:", used.size, "sizes:", Object.values(lanes).flatMap((l) => l.points.map((p) => `${p.id}=${p.body.length}`)).join(" "));
