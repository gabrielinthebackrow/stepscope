// PF2 (PRD N2): a cached step updates in under 16 ms in the engine of the packaged app (WebKitGTK here), not only in the
// headless Chromium of scripts/browser-check.mjs. Same measure as its check 1c: the reference heap of TDD 6.2 (621 objects,
// 20 lists of 30 instances) in view, one variable pointing to another list at every other step; ArrowLeft is dispatched in the
// page and timed from the key press to layout. The budget is 16 ms times STEPSCOPE_N2_SCALE (CI uses 3). With STEPSCOPE_N2_REPORT=1
// (set only by the e2e step of ci.yml: the shared runners are too noisy) the p95 is printed and the budget does not fail the spec.
// The sample tab is unsaved (Run would open a native dialog), so the program is a file under $HOME opened from Recent.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { median, percentile } from "../scripts/stats.mjs";

// The instances point to their neighbours and their list (about 2,400 arrows), so that a step which measures every arrow again
// (`measure(false)` in Viz.tsx, instead of only the one that moved) costs several times more than one that does not.
const PROGRAM = `class Cell:
    def __init__(self, v):
        self.v = v
        self.next = None
        self.prev = None
        self.row = None


grid = [[Cell(i * 30 + j) for j in range(30)] for i in range(20)]
for row in grid:
    for a, b in zip(row, row[1:]):
        a.next = b
        b.prev = a
        a.row = row
p = grid[0]
for n in range(200):
    p = grid[n % 20]
`;
const N2_SCALE = Number(process.env.STEPSCOPE_N2_SCALE ?? "1");
if (!(N2_SCALE >= 1)) throw new Error(`STEPSCOPE_N2_SCALE must be a number >= 1, got ${process.env.STEPSCOPE_N2_SCALE}`);
const N2_MS = 16 * N2_SCALE;
/** Steps per run, and runs: one run of 100 steps is noisy, so the median of the p95 values decides (as in browser-check 1c). */
const STEPS = 100;
const RUNS = 3;

/**
 * The message of the failed budget check, or null when it holds, or when STEPSCOPE_N2_REPORT=1 asks for a report only. On the shared
 * runners of GitHub CI the p95 is noisy (the median p95 of one commit went from 32 to 114 ms against 48), so the e2e step of ci.yml
 * sets the switch; everywhere else (a developer machine, the reference PC) the check fails as it always did. Exported for the unit
 * test in scripts/viz-geometry.test.ts.
 */
export function n2Failure(p95, budgetMs, env = process.env) {
  if (p95 < budgetMs) return null;
  if (env.STEPSCOPE_N2_REPORT === "1") return null;
  return `p95 ${p95.toFixed(1)} ms is not under ${budgetMs} ms`;
}

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 120_000, interval: 100, timeoutMsg });

describe("N2 in the real app", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "grid.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "grid.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "grid.py", "grid.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it(`a cached step that retargets an arrow updates in under ${N2_MS} ms (p95) with 621 objects in view`, async () => {
    // The last step holds the whole heap: show it, then fit the window to it.
    await browser.execute(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    await browser.pause(500);
    await $('[aria-label="Fit to window"]').click();
    await browser.pause(400);
    // The first step back loads the window of the trace around it: wait for it, so the steps below are cached.
    const counter = () => browser.execute(() => document.querySelector('[title^="Go to step"]')?.textContent ?? "");
    const last = await counter();
    await browser.keys("ArrowLeft");
    await waitFor(async () => (await counter()) !== last, "ArrowLeft did not move the cursor");
    await browser.setTimeout({ script: 100_000 }); // a slow engine takes minutes for the runs below, not the 30 s default
    const result = await browser.execute(
      async (steps, runs) => {
        const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
        const settle = () =>
          new Promise((r) => {
            const c = new MessageChannel();
            c.port1.onmessage = r;
            c.port2.postMessage(0);
          });
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const arrows = () => [...document.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d")).join("|");
        key("End");
        await pause(500);
        for (let i = 0; i < steps; i++) { // a first pass fills the cache
          key("ArrowLeft");
          await settle();
        }
        const out = [];
        let changed = 0;
        for (let run = 0; run < runs; run++) {
          key("End");
          await pause(500);
          const times = [];
          for (let i = 0; i < steps; i++) {
            const before = arrows();
            const t0 = performance.now();
            key("ArrowLeft");
            await settle();
            void document.body.offsetHeight;
            times.push(performance.now() - t0);
            if (arrows() !== before) changed++;
            await pause(0);
          }
          out.push(times);
        }
        return { out, changed, cards: document.querySelectorAll("[data-oid]").length };
      },
      STEPS,
      RUNS,
    );
    const p95s = result.out.map((times) => percentile(times, 0.95));
    const p95 = median(p95s);
    console.log(
      `N2 in the app: ${result.cards} cards, p95 of each run of ${STEPS} steps ${p95s.map((x) => x.toFixed(1)).join(", ")} ms, median ${p95.toFixed(1)} ms (budget ${N2_MS} ms, scale ${N2_SCALE}), arrows changed in ${result.changed} of ${STEPS * RUNS} steps`,
    );
    assert.ok(result.cards >= 621, `the 621 objects are in view (${result.cards} cards)`);
    assert.ok(result.changed >= (STEPS * RUNS) / 3, `the arrow is redrawn at the steps that retarget it (${result.changed})`);
    const failure = n2Failure(p95, N2_MS);
    if (failure === null && p95 >= N2_MS) console.log(`N2 in the app: p95 ${p95.toFixed(1)} ms is over ${N2_MS} ms, reported only (STEPSCOPE_N2_REPORT=1)`);
    assert.ok(failure === null, failure ?? "");
  });
});
