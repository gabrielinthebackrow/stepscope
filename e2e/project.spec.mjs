// E2E2 (PRD criterion 4): two modules that import each other run as a project, in the real window.
// A folder cannot be opened without a native dialog, so the spec does what the app does at start when the last session had a
// folder open: it writes session.json (the folder and its pinned entry, no tab) into the app data folder of the scratch
// area, and starts the session again. Run then opens the pinned a.py and runs it as a project: the editor follows the steps
// from a.py into b.py (a read-only "b.py (trace)" tab, the file as it ran) and back, and the frames are those of both files.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The entry a.py runs as `__main__`; b.py's `import a` runs it once more as the module `a`. ping is in a.py, pong in b.py.
const A = 'import b\n\n\ndef ping(n):\n    return n if n == 0 else b.pong(n - 1)\n\n\nif __name__ == "__main__":\n    print(b.pong(3))\n';
const B = "import a\n\n\ndef pong(n):\n    return n if n == 0 else a.ping(n - 1)\n";
/** The data folder of the app, as tauri-driver starts it (XDG_DATA_HOME of wdio.conf.mjs plus the identifier of tauri.conf.json). */
const DATA = (scratch) => join(scratch, "data", "io.github.gabrielinthebackrow.stepscope");

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const counter = () => browser.execute(() => document.querySelector('[title^="Go to step"]')?.textContent ?? "");
/** The names of the function frames of the current step, innermost last. */
const frames = () =>
  browser.execute(() =>
    [...document.querySelectorAll(".viz-frame")].map((f) => f.firstElementChild.firstElementChild.textContent).filter((name) => name !== "Global frame"),
  );

describe("two modules that import each other (criterion 4)", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "a.py"), A);
    writeFileSync(join(folder, "b.py"), B);
    mkdirSync(DATA(process.env.STEPSCOPE_E2E_SCRATCH), { recursive: true });
    const session = { version: 1, project: { root: folder, entry: join(folder, "a.py") }, active: null, tabs: [] };
    writeFileSync(join(DATA(process.env.STEPSCOPE_E2E_SCRATCH), "session.json"), JSON.stringify({ session }));
    await browser.reloadSession();
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("runs the pinned entry as a project to the end", async () => {
    // Run opens the pinned file (no tab was restored) and runs it with the folder as the project root.
    await $("button=Run").click();
    await waitFor(async () => /Finished|Raised an exception|Internal error/.test(await $("header").getText()), "the run did not end");
    assert.ok((await $("header").getText()).includes("Finished"), "the run ended with an error (a module cannot import the other)");
    const tabs = await $$('header [role="tab"]').map((tab) => tab.getText());
    assert.ok(tabs.includes("a.py"), `a.py has its tab: ${tabs}`);
  });

  it("has steps and frames in both files", async () => {
    const total = Number((await counter()).split("/")[1]);
    assert.ok(total > 2, `the trace has steps (${total})`);
    const seen = [];
    for (let n = 1; n <= total; n++) {
      await waitFor(async () => (await counter()).startsWith(`${n} /`), `the counter did not reach step ${n}`);
      // The editor follows the step: the selected tab is the file of the step.
      await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) !== "untitled.py", `no file tab is selected at step ${n}`);
      const open = await $('header [role="tab"][aria-selected="true"]').getText();
      seen.push({ file: open, frames: await frames() });
      if (n < total) await browser.keys("ArrowRight");
    }
    const inner = (file, frame) => seen.some((s) => s.file === file && s.frames.at(-1) === frame);
    assert.ok(inner("a.py", "ping"), `a step in a.py inside ping: ${JSON.stringify(seen)}`);
    assert.ok(inner("b.py (trace)", "pong"), `a step in b.py inside pong: ${JSON.stringify(seen)}`);
    const files = seen.map((s) => s.file);
    const crossings = files.filter((file, i) => i > 0 && file !== files[i - 1]).length;
    assert.ok(crossings >= 4, `the walk goes from a.py into b.py and back (${crossings} changes of file)`);
  });
});
