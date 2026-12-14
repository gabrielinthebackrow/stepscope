// Builds points.json for vizfix.js from the approved visualizer plan (vizbugs-plan.md, decisions Q1-Q8 of 12/12) and the
// pan reports. Stage 1: lane va (fixtures, geometry helpers, browser-check hooks, Q8). Stage 2: vl, vr, vp in parallel.
import { readFileSync, writeFileSync } from "node:fs";

const W = "/root/.cache/stepscope-work/vizbugs";
const plan = readFileSync(`${W}/vizbugs-plan.md`, "utf8");
const sec3 = plan.slice(plan.indexOf("## 3."), plan.indexOf("## 4."));
const sec2 = plan.slice(plan.indexOf("## 2."), plan.indexOf("## 3."));
const block = (src, re, id) => {
  const starts = [...src.matchAll(re)];
  const i = starts.findIndex((m) => m[1] === id);
  if (i < 0) throw new Error(`block ${id} missing`);
  const from = starts[i].index;
  const nextHead = src.slice(from + 1).search(/\n(### |## )/);
  const to = Math.min(i + 1 < starts.length ? starts[i + 1].index : src.length, nextHead < 0 ? src.length : from + 1 + nextHead);
  return src.slice(from, to).trim();
};
const P = (id) => block(sec3, /^\*\*(P\d+[ab]?)\./gm, id);
const V = (id) => block(sec2, /^\*\*(V\d+)\./gm, id);
const pan = JSON.parse(readFileSync(`${W}/vizbugs2-result.json`, "utf8"));
const panFinding = (who, id) => JSON.stringify(pan[who].findings.find((f) => f.id === id));

const COMMON = `$W stands for ${W}. Inputs (read what the point needs): the plan ${W}/vizbugs-plan.md (approved by the user on 12/12 with all recommended decisions Q1-Q8), full reports ${W}/vizbugs-reports.json, the programs in ${W}/programs, ${W}/scratch-ds/programs and ${W}/scratch-alg/programs, the user's screenshots ${W}/shot1.png .. shot6.png. Prototypes to re-apply BY HAND (they were written on 14909ea; never apply them blindly): ${W}/scratch-user/harness/proto-fixes.diff (src/viz), ${W}/scratch-alg/harness/layout-fix.ts, /root/.cache/stepscope-work/vizfix/impl/alg-repo-fix.diff (Viz.tsx and layout.ts of scratch-alg/repo-fix against 14909ea). Geometry probes: ${W}/scratch-user/harness/assert.mjs and render.mjs, ${W}/scratch-alg/harness/analyze.py and render.mjs. Line numbers in the plan refer to 14909ea; the cleanup (lane L4: V1-V20 of the cleanup plan) moved and renamed code in src/viz and scripts/browser-check.mjs since: find the code by name on the current main. The plan's "Interaction with L4" section is history.`;
const DEC = {
  Q1: "Visualizer decision Q1 = B (approved): a blocked grower goes to the nearest free slot to its old corner. Update the TDD 6.2.3 text ('si sposta nel posto libero piu' vicino al suo').",
  Q2: "Visualizer decision Q2 = A (approved): empty list/set/dict measure as if holding one item; tuples and frozensets keep no growth room. Update TDD 6.2.2.",
  Q3: "Visualizer decision Q3 = A (approved): continuity wins: the card that stayed on screen keeps its slot, the returning object finds a new place. Invert the layout.test.ts 'older wins' case and fix the text of docs/known-issues.md (the 'visited in different orders' sentence) and TDD 6.2.3.",
  Q4: "Visualizer decision Q4 = C (approved): parallel arrows to different targets at least 6 px apart, at most 3 per gap, then the next clear line, else a curve. Route rules (approved): prefer the right side even if farther; never cross the source card's own text (go around it); orthogonal routes also to targets on the left; variables pointing far down lane 0 get a routed track. Update TDD 6.2.2 and 6.2.4 text.",
  Q5: "Visualizer decision Q5 (approved): (a) = A: a list, tuple, set or dict with at most 8 reference children lays them out in a column right of the parent; nothing wraps back to column 0; more than 8 keep the row rule. (b): trees stay stacked, with separated arrows (P7). Update TDD 6.2.2.",
  Q6: "Visualizer decision Q6 = A (approved): holes stay (F34); a re-arrange button is after 1.0: do not close holes.",
  Q7: "Visualizer decision Q7 = B (approved): dragging pans everywhere in the viz, also when the drag starts on a card or a frame. Shift+drag selects text (native selection stays available; update the TDD sentence on native text selection in cards to say Shift+drag). Use a small movement threshold (a few px) before capturing the pointer, so a plain click still reaches variables (F33 highlight) and buttons. Buttons, the inspector, popovers, the console and the editor are untouched. No global user-select:none. A pan never leaves a text selection, and a double click on empty canvas selects nothing. Keep the focus behavior measured in the Claude report: clicking the canvas takes focus away from the editor so the arrow keys step, and the TopBar Recent menu still closes on an outside click (do not preventDefault the press in a way that breaks either).",
  Q8: "Visualizer decision Q8 = A (approved): in GitHub CI the e2e n2.spec 621-object retarget check reports its p95 without failing; it keeps failing locally (npm run e2e on a developer machine) and browser-check keeps its N2 checks. Update the TDD/plan text that describes the n2 spec in CI. Background: that check failed on about 40% of GitHub e2e jobs since step 8 (median p95 32-114 ms against 48 ms on the same commit), see FL-N2CI in /root/.cache/stepscope-work/fix-lane.md.",
};
const BC = (file) => `Browser-check: the acceptance checks of this point that need a real engine go into ${file} (the lane's own browser-check module, called by scripts/browser-check.mjs; built on the shared helpers of scripts/viz-geometry.mjs). Each new check must fail on the lane base (show it in a scratch worktree under the work folder) and pass after the fix. Keep the existing browser-check sections and N2 numbers unchanged.`;
const pt = (id, title, parts, deps = []) => ({ id, title, body: parts.filter(Boolean).join("\n\n"), deps });

const lanes = {
  va: {
    name: "Vizfix A: fixtures, geometry checks, CI",
    branch: "vizfix-a",
    gate: "G_UI",
    files: "scripts/gen_fixtures.py, fixtures/traces/** and the fixture programs gen_fixtures.py reads (add the vizbugs programs where it expects program sources), src/trace/mock.ts and test-support only to register new fixtures, scripts/viz-geometry.mjs (new), scripts/viz-geometry.test.ts (new), scripts/browser-check.mjs (only the hook that imports and calls the lane modules), scripts/bc-layout.mjs, scripts/bc-routing.mjs, scripts/bc-pan.mjs (new, stubs), e2e/n2.spec.mjs, .github/workflows/ci.yml (the e2e step env only), docs/TDD.md and docs/plan-next-steps.md (the n2/N2 CI text only)",
    points: [
      pt("VA-1", "P12a: real-trace fixtures of the vizbugs programs", [P("P12a"), "Also add the programs the other lanes' acceptance checks name: hanoi, gerarchia, bst_passi, lista_doppia, pila_coda, trie, union_find, grafo (from the scratch-ds/scratch-alg programs). Fixture names = program names. The fixtures must regenerate byte-identically (run gen_fixtures twice, git diff empty) and must stay out of the release bundle (npm run build: grep the dist for a fixture-only string). Register them where the dev mock backend and browser-check can load them by name (the way class_instances is loaded).", COMMON]),
      pt("VA-2", "P12b: shared geometry helpers and the lane browser-check hooks", [P("P12b"), `Restructured for this round (orchestrator): the helpers go into scripts/viz-geometry.mjs (pure functions: an M/L/H/V/Q/C path sampler, collinear shared-run between arrows to different targets, arrow over its own card's text rects, arrow through a foreign card, arrowhead near another target's arrow, sample near a foreign dot, card move distance between steps, same-step revisit equality, and route stability under pan: same step, pan in steps across the heap and zoom, every arrow path in world coordinates must be identical), plus page-side helpers that collect cards, dots, text rects (Range.getClientRects) and arrow paths in world coordinates from the running app (load a fixture by name, go to a step, Home + ArrowRight order as in the app). Unit-test the pure helpers in scripts/viz-geometry.test.ts on synthetic paths. Add a CLI: node scripts/viz-geometry.mjs --dist <dist> <fixture...> [--steps a-b] prints per program the counters (shared segments, arrows over own label, arrows through foreign cards, arrowheads near foreign arrows, max card move per step, revisit differences, pan route changes) as JSON; it must work against a bench build of any commit, including 0643cdd whose bundle does not contain the new fixtures: inject the trace JSON by replacing a bundled fixture through page.route, as $W/scratch-user/harness/render.mjs does (it will be run on 0643cdd and on the final head). It must also be able to save a PNG of the viz pane at given steps (--shots <dir> --steps ...), Fit pressed at each step, as render.mjs does. Show the CLI counts on the current main for albero_bst, descrittori_meta, banca, matrici (they must be non-zero where the plan says the defects are). Then create scripts/bc-layout.mjs, scripts/bc-routing.mjs and scripts/bc-pan.mjs, each exporting one async function that receives the browser-check context and runs no check yet, and call the three from scripts/browser-check.mjs at the end (one 'section' each). The three lanes of stage 2 fill their own module.`, COMMON]),
      pt("VA-3", "Q8: the n2 spec reports its p95 in GitHub CI without failing", [DEC.Q8, "Implementation guide: an env switch set only in the e2e step of .github/workflows/ci.yml (for example STEPSCOPE_N2_REPORT=1) makes e2e/n2.spec.mjs print the p95 line and skip the budget assertion for that check; without the switch it fails as today. Acceptance test: a vitest or node test that runs the spec's decision function (extract it if needed) with p95 above budget: fails without the switch, passes with it; actionlint clean."]),
    ],
  },
  vl: {
    name: "Vizfix L: layout",
    branch: "vizfix-l",
    gate: "G_UI",
    files: "src/viz/layout.ts, src/viz/layout.test.ts, src/viz/layout.replay.test.ts (new, reads fixtures/traces), scripts/bc-layout.mjs, docs/TDD.md section 6.2.2-6.2.3, docs/known-issues.md (layout items), docs/plan-next-steps.md (only the one-line edit of the D2 entry that quotes the inverted 'older wins' test title, needed by src/docs.decisions.test.ts D9; approved by the orchestrator 12/12), scripts/viz-geometry.test.ts (only the one-line removal of the lane's own bc-* module from the stub list; approved 12/12)",
    points: [
      pt("VL-1", "P1: a blocked grower goes to the nearest free slot (V2)", [P("P1"), V("V2"), DEC.Q1, DEC.Q6, BC("scripts/bc-layout.mjs"), COMMON]),
      pt("VL-2", "P2: growth room for empty containers, none for tuples (V11, V13)", [P("P2"), V("V11"), V("V13"), DEC.Q2, BC("scripts/bc-layout.mjs"), COMMON]),
      pt("VL-3", "P3: same step, same drawing (V12)", [P("P3"), V("V12"), BC("scripts/bc-layout.mjs"), COMMON]),
      pt("VL-4", "P4: continuity wins (V3)", [P("P4"), V("V3"), DEC.Q3, BC("scripts/bc-layout.mjs"), COMMON], ["VL-3"]),
      pt("VL-5", "P5: short containers lay out children in a column (V4)", [P("P5"), V("V4"), DEC.Q5, BC("scripts/bc-layout.mjs"), COMMON]),
    ],
  },
  vr: {
    name: "Vizfix R: arrow routing",
    branch: "vizfix-r",
    gate: "G_UI",
    files: "src/viz/Viz.tsx (measure, corridor and arrow-path code; NOT the pointer/pan/viewport handlers, which lane P changes at the same time), src/viz/route.ts, src/viz/route.test.ts, src/viz/Viz.test.tsx (routing tests), scripts/bc-routing.mjs, docs/TDD.md sections 6.2.2 and 6.2.4, docs/known-issues.md (arrow items), scripts/viz-geometry.test.ts (only the one-line removal of the lane's own bc-* module from the stub list; approved 12/12)",
    points: [
      pt("VR-1", "P6: corridor choice and variable-route geometry as pure functions in route.ts", [P("P6"), "If the cleanup already moved part of this, do only the rest. Behavior-neutral: existing tests and browser-check unchanged.", COMMON]),
      pt("VR-2", "P7: one track allocator (V1, V7, V9) and routes that do not change when panning", [P("P7"), V("V1"), V("V7"), V("V9"), DEC.Q4, "New bug from the user (12/12), part of this point: 'sometimes, when I pan the canvas, some arrows change route (not their end point)'. Likely cause: the corridor choice / obstacle checks depend on which cards are mounted (culling, viewport + 300 px) or on measured vs estimated sizes, so panning changes routes. Reproduce first with a browser-check check (same step, pan in steps across the heap, record every arrow path in world coordinates; they must be identical at every pan offset and zoom, and after Fit), then fix it as part of the allocator: allocate from slots and references only, independent of culling and camera.", BC("scripts/bc-routing.mjs"), COMMON], ["VR-1"]),
      pt("VR-3", "P8: lane-0 variable routes (V8)", [P("P8"), V("V8"), DEC.Q4, BC("scripts/bc-routing.mjs"), COMMON], ["VR-2"]),
      pt("VR-4", "P9: corridor rules, never across the source's own text (V10)", [P("P9"), V("V10"), DEC.Q4, BC("scripts/bc-routing.mjs"), COMMON], ["VR-1"]),
      pt("VR-5", "P10: targets to the left (V6)", [P("P10"), V("V6"), DEC.Q4, BC("scripts/bc-routing.mjs"), COMMON], ["VR-1"]),
      pt("VR-6", "P11: arrows leave list cells downward (V5)", [P("P11"), V("V5"), BC("scripts/bc-routing.mjs"), COMMON]),
    ],
  },
  vp: {
    name: "Vizfix P: pan and viewport",
    branch: "vizfix-p",
    gate: "G_UI",
    files: "src/viz/Viz.tsx (pointer/pan handlers, the viewport element and focus reveal only; lane R changes the routing code of the same file at the same time), src/viz/pan.test.tsx (new; put the pan tests here, not in Viz.test.tsx), src/index.css only if needed, scripts/bc-pan.mjs, docs/TDD.md (the interaction text on pan and native text selection), docs/known-issues.md",
    points: [
      pt("VP-1", "Q7: dragging pans everywhere, Shift+drag selects, a pan leaves no selection", [DEC.Q7, "Bug 1 of the user (Windows, also Linux/macOS): panning selects card text. Reports (Claude, then GPT):", panFinding("claude", "B1-pan-selects-card-text"), panFinding("gpt", "PAN-1"), "The Claude prototype /root/.cache/stepscope-work/vizbugs/scratch-pan-claude/fix.diff and test.diff and the probes probe1d.mjs, probe1e.mjs, probe1f.mjs in that folder are the starting point; adapt them to Q7 B (the prototype kept 'a drag starting on a card selects text', which Q7 B changes: update that unit test). Real-engine checks (Chromium in browser-check; WebKit via playwright if browser-check supports it, else say so): drags from empty canvas, from a card, from a frame and from a variable pan by the drag delta and leave window.getSelection() empty; a double click on empty canvas selects nothing; Shift+drag inside a card selects its text; a plain click on a variable still highlights it (F33); clicking the canvas after the editor then ArrowLeft still steps; the Recent menu still closes on a canvas click.", BC("scripts/bc-pan.mjs"), COMMON]),
      pt("VP-2", "Stuck pan: end the pan on pointercancel and lostpointercapture", ["Bug 2a: after a native drag starts (pointercancel, lostpointercapture), the pan never ends and the view follows the mouse with no button pressed. Fix as in the Claude report, adapted to VP-1: end the pan on pointercancel and lostpointercapture, track the pointer id, clear the selection when a pan starts.", panFinding("claude", "B2-stuck-pan-after-native-drag"), BC("scripts/bc-pan.mjs"), COMMON], ["VP-1"]),
      pt("VP-3", "The viz viewport never scrolls; focus reveals by moving the camera", ["Bug 2b: Tab focus on an off-screen card control scrolls the overflow:hidden viewport, so the world and the toolbar shift and stay shifted. Fix: the viz viewport must never scroll (overflow: clip; check the minimum WebKitGTK the app supports, from the TDD/README/tauri config and the Linux CI image, and if overflow: clip may be unsupported there, reset scrollTop/scrollLeft on scroll instead or as well). A focused off-screen card control is revealed by moving the camera. Acceptance in browser-check: at 250% zoom, Tab/Shift+Tab into an off-screen card button: the button gets focus and is visible, scrollTop/scrollLeft of the viewport and all its ancestors stay 0, the zoom/Fit toolbar rect is unchanged.", panFinding("claude", "B2-viewport-scrolled-by-focus"), panFinding("gpt", "VIZ-2"), BC("scripts/bc-pan.mjs"), COMMON]),
    ],
  },
};
writeFileSync("/root/.cache/stepscope-work/vizfix/impl/points.json", JSON.stringify({ lanes, stages: [["va"], ["vl", "vr", "vp"]], mergeOrder: ["va", "vl", "vr", "vp"] }, null, 1));
for (const l of Object.values(lanes)) for (const p of l.points) console.log(p.id, p.body.length);

// ---------- Combined follow-up run (12/12 evening): parked points with the user's decisions, then the post-VL-5 rechecks ----------
// The wip of each point is applied by the script (its own diff, wip^..wip); the lanes start from vizfix (everything merged so far).
const byId = Object.fromEntries(Object.values(lanes).flatMap((l) => l.points.map((p) => [p.id, p])));
const DEC2 = {
  "VL-5": "User decision 12/12 on the conflict raised for this point (option A): keep P5 as implemented on the wip (column for containers with at most 8 reference children). Relax only the record_json P2 browser-check in scripts/bc-layout.mjs: a move is allowed if it is at most MAX_MOVE and it is a blocked growing card (the P1 rule); matrici keeps its '0 moves' check, and the P2 vitest tests stay as they are. Update TDD 6.2.2 (P5 column rule) and docs/known-issues.md (a dict in a column that gains an entry moves to the nearest free place, at most 240 px). The wip did not run the full gate yet: run it.",
  "VR-2": "User decision 12/12 on the conflict raised for this point (accept the developer's proposal): keep Q4 (6 px tracks, finite tracks, else a curve) and apply /root/.cache/stepscope-work/vizfix/impl/vr2-browser-check-60.patch to scripts/browser-check.mjs (approved for this point: the strict 'no arrow over a card that is not its own' check stays for 30 small variables; for 60 it checks that every variable has an arrow). Document the 60-variable limit in docs/known-issues.md. The one-line scripts/viz-geometry.test.ts edit is approved. The wip was written before VR-4, VR-5 and VR-6 existed (VR-4 is merged now; VR-5 and VR-6 follow as later points): resolve the overlap with VR-4 keeping both behaviors, and keep VR-4's acceptance checks green.",
  "VR-5": "Coordinator decision 12/12 (no product change): VR-5 is accepted as on the wip: the aliasing check asserts the arrows whose target is more than 20 px left of the dot and reports, without asserting, the arrows to other targets (V4/P5). Do not widen it now: point VC-1 of this run widens it after VL-5 (P5) is merged. Re-apply the wip on top of VR-2 (it was written without VR-2), keep both behaviors and run the gate.",
  "VR-6": "User decision 12/12 on the conflict raised for this point (option A): P11 exactly as written: every cell arrow is a Bezier whose first control point is (x1, y1+30). Remove the orthogonal route for cell arrows that the wip added, and its TDD 6.2.4 text. The browser-check asserts that no sample more than 9 px from its own dot lies within 5 px of another dot of the SAME card, and excludes targets far above (state the exclusion in the check name and message); hanoi from step 85 and the record_json dots of other cards go into docs/known-issues.md for now. Point VC-2 of this run re-runs the literal check after VL-5 (P5) is merged. Re-apply the wip on top of VR-2 and VR-5 (it was written without VR-2), keep both behaviors and run the gate.",
};
const withDec = (id, deps) => ({ ...byId[id], body: `${DEC2[id]}\n\n${byId[id].body}`, deps: deps || [] });
const lanes2 = {
  vl: { ...lanes.vl, name: "Vizfix L2: layout, parked points", points: [withDec("VL-5")] },
  vr: {
    ...lanes.vr,
    name: "Vizfix R2: routing, parked points",
    files: lanes.vr.files + ", scripts/browser-check.mjs (only the 60-variable check, per vr2-browser-check-60.patch, point VR-2)",
    points: [withDec("VR-2"), { ...byId["VR-3"], deps: ["VR-2"] }, withDec("VR-5"), withDec("VR-6")],
  },
  vc: {
    name: "Vizfix C: rechecks after P5",
    branch: "vizfix-c",
    gate: "G_UI",
    files: "scripts/bc-routing.mjs, scripts/bc-layout.mjs, docs/known-issues.md, docs/plan-next-steps.md (the vizfix status section only), screenshots under /root/.cache/stepscope-work/vizfix/shots/",
    points: [
      pt("VC-1", "Aliasing check over all arrows after P5 (VR-5 follow-up)", [`Coordinator decision 12/12. VR-5 (P10) left the aliasing check in scripts/bc-routing.mjs scoped to arrows whose target is more than 20 px left of the dot; it reports, without asserting, the arrows to other targets that cross the .viz-head of a card other than their target (V4/P5: before P5 there were 15 such arrow-steps at 11 of the 30 aliasing steps). P5 (VL-5) is now merged. Run the check over every arrow at every aliasing step. If no arrow has more than 6 px of samples inside the .viz-head of a card other than its target, make that the asserted check (P10's literal acceptance, as the plan states it) and rename it accordingly. If some remain, keep them reported (not asserted), list each one (program, step, arrow label -> target oid, path) in docs/known-issues.md and in your report. This point changes no product code. Acceptance: the check output with the counts before (lane base = vizfix before VL-5 is not available here: quote the VR-5 numbers above) and now.`, P("P10"), COMMON]),
      pt("VC-2", "Literal cell-arrow dot check after P5 (VR-6 follow-up)", [`User decision 12/12 (VR-6 option A). VR-6 (P11) asserts only dots of the arrow's own card and excludes targets far above; hanoi from step 85 and the record_json dots of other cards were left to known-issues. P5 (VL-5) is now merged. Re-run the literal P11 check in matrici, hanoi and record_json ("no sample more than 9 px from its own dot lies within 5 px of ANY other dot's centre") and report what remains: every residual as (program, step, arrow label -> target oid). Do not change the asserted check or any product code: add the literal variant as a reported (not asserted) line in scripts/bc-routing.mjs, and update the docs/known-issues.md entry with the residual list. Screenshots for the user's later choice of option B (an orthogonal route for cell arrows to targets far above): save PNGs of the viz pane (Fit) of hanoi at steps 85, 90 and the last step, before (main 0643cdd, bench build in a detached scratch worktree, using node scripts/viz-geometry.mjs --shots which injects the fixture trace) and after (this working copy), as /root/.cache/stepscope-work/vizfix/shots/hanoi-step<k>-before.png and -after.png; look at each pair and describe it in one line.`, P("P11"), COMMON]),
    ],
  },
};
writeFileSync("/root/.cache/stepscope-work/vizfix/impl/points2.json", JSON.stringify({ lanes: lanes2, stages: [["vl", "vr"], ["vc"]], mergeOrder: ["vl", "vr", "vc"] }, null, 1));

// ---------- Run 4 (13/12): VR-2 unparked (coordinator decision on the 2 px third track), VR-3, then lane vc and the final checks ----------
const VR2_THIRD = "Coordinator decision 13/12 (within the user's Q4 choice; the user is informed) on the conflict raised for this point in the previous run: accept the third track at 2 px from the cards, used only when an arrow has no other free line, as implemented on the wip and documented in TDD 6.2.4 and docs/known-issues.md. Also record in docs/known-issues.md the lista_doppia steps 54-66 arrowheads: the 2 px track at x=482 runs within about 3 px of the arrowheads into node 8. The wip is based on the current vizfix (it already contains VR-4); check it against the point text and the current code (VR-5 and VR-6 merged since, if their lane merged first), run the gate.";
const lanes3 = {
  vr: { ...lanes2.vr, name: "Vizfix R3: routing, VR-2 and VR-3", points: [{ ...lanes2.vr.points[0], body: `${VR2_THIRD}\n\n${lanes2.vr.points[0].body}` }, lanes2.vr.points[1]] },
  vc: { ...lanes2.vc, points: [lanes2.vc.points[0], { ...lanes2.vc.points[1], body: lanes2.vc.points[1].body + "\n\nAlso (coordinator 13/12): save before/after PNGs of lista_doppia at steps 54, 60 and 66 the same way (lista_doppia-step<k>-before.png / -after.png), zoomed so the arrowheads into node 8 and the track at about x=482 are visible (the 2 px third track of VR-2, recorded in known-issues), and describe each pair in one line." }] },
};
writeFileSync("/root/.cache/stepscope-work/vizfix/impl/points3.json", JSON.stringify({ lanes: lanes3, stages: [["vr"], ["vc"]], mergeOrder: ["vr", "vc"] }, null, 1));
