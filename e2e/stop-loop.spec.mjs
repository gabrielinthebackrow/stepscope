// X3 (PRD criterion 2, F12): Stop on an infinite loop. The program takes about 100 steps per second, so the 10,000-step limit
// is not reached first. After Stop the status says Stopped, no tracer process of this run is left, and the committed steps
// can still be stepped back.
// The program is opened from the Recent menu, as the native dialogs cannot be driven.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = "import time\nwhile True:\n    time.sleep(0.01)\n";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
/** The step counter "4 / 24" as numbers: the shown step and the number of steps committed so far. */
const counter = async () => {
  const text = await browser.execute(() => document.querySelector('[title^="Go to step"]')?.textContent ?? "");
  const m = /^(\d+) \/ (\d+)$/.exec(text);
  return m ? { shown: Number(m[1]), total: Number(m[2]) } : null;
};
const statusText = () => $("header").getText();

/**
 * Pids of the tracer processes of this e2e run (Linux). Every process of a run carries STEPSCOPE_RUN=<trace path>, and the
 * trace path is under the scratch folder that wdio.conf.mjs made for this run alone, so tracers of other lanes are not seen.
 */
function tracers() {
  const tag = `STEPSCOPE_RUN=${process.env.STEPSCOPE_E2E_SCRATCH}/`;
  const found = [];
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      if (readFileSync(`/proc/${pid}/environ`, "latin1").split("\0").some((entry) => entry.startsWith(tag))) found.push(Number(pid));
    } catch {
      // the process ended, or is not ours
    }
  }
  return found;
}

describe("stop an infinite loop", () => {
  let folder;

  before(async () => {
    assert.equal(process.platform, "linux", "the tracer scan reads /proc");
    assert.ok(process.env.STEPSCOPE_E2E_SCRATCH, "wdio.conf.mjs gives the scratch folder of the run");
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "loop.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("runs the loop and the step count grows while it is live", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "loop.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "loop.py", "loop.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await counter())?.total >= 20, "the step count did not reach 20");
    const before = (await counter()).total;
    await waitFor(async () => (await counter()).total > before + 20, "the step count does not grow while live");
    assert.ok((await statusText()).includes("Running"), "the status is Running");
    assert.ok(tracers().length > 0, "the tracer of the run is found by its tag");
  });

  it("Stop ends the run: the status says Stopped and no tracer is left", async () => {
    await $("button=Stop").click();
    await waitFor(async () => (await statusText()).includes("Stopped"), "the status did not become Stopped");
    await waitFor(() => tracers().length === 0, `tracer processes are left: ${tracers()}`);
  });

  it("steps back over the committed steps", async () => {
    // A live run stays at the step the user looks at (step 1 here): go to the last committed step, then back.
    const { total } = await counter();
    assert.ok(total > 20, `steps are kept after Stop (${total})`);
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await counter())?.shown === total, "Last step did not go to the last committed step");
    await $('[aria-label="Previous step (Left)"]').click();
    await waitFor(async () => (await counter())?.shown === total - 1, "Previous step did not go back one step");
    await $('[aria-label="First step (Home)"]').click();
    await waitFor(async () => (await counter())?.shown === 1, "First step did not go to step 1");
    assert.equal((await counter()).total, total);
    assert.ok((await statusText()).includes("Stopped"), "the status stays Stopped");
  });
});
