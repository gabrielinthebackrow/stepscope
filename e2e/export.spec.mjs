// X5 (PRD F39): the PNG and SVG buttons write the current step to the file picked in the save dialog. The native dialog
// cannot be driven, so the spec answers the IPC call of the dialog plugin with a path of its own.
// The real dialog adds the picked file to the fs scope; this answer does not, so the path is in the app's data folder, which
// the default fs permissions let the plugin write (the scratch XDG_DATA_HOME of wdio.conf.mjs).
// html-to-image draws through <foreignObject>, which WebKit has tainted before: the files are read back from the disk.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = "def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\n\nprint(fact(5))\n";
const APP_ID = "io.github.gabrielinthebackrow.stepscope";
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });

describe("export the current step", () => {
  let folder;
  let saved; // where the dialog answers

  before(async () => {
    saved = join(process.env.STEPSCOPE_E2E_SCRATCH, "data", APP_ID, "export");
    mkdirSync(saved, { recursive: true });
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "sample.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "sample.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "sample.py", "sample.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    // Every save dialog answers with a file of the scratch folder, named after the default name it was offered. The page cannot
    // wrap `__TAURI_INTERNALS__.invoke` (it is not writable), but every call travels as a POST to the ipc:// protocol through
    // `fetch`, which is looked up at each call.
    await browser.execute((dir) => {
      const real = window.fetch;
      window.fetch = async (url, init) => {
        if (!String(url).includes("plugin%3Adialog%7Csave")) return real(url, init);
        const { defaultPath } = JSON.parse(init.body).options;
        return new Response(JSON.stringify(`${dir}/${defaultPath}`), { headers: { "Tauri-Response": "ok", "Content-Type": "application/json" } });
      };
    }, saved);
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("PNG writes a PNG with a size", async () => {
    await $("button=PNG").click();
    const file = join(saved, "sample.py-step-1.png");
    await waitFor(() => existsSync(file) && statSync(file).size > 0, "the PNG was not written");
    const bytes = readFileSync(file);
    assert.deepEqual([...bytes.subarray(0, 8)], PNG_SIGNATURE);
    assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0, "the IHDR size is 0");
  });

  it("SVG writes an SVG document", async () => {
    await $("button=SVG").click();
    const file = join(saved, "sample.py-step-1.svg");
    await waitFor(() => existsSync(file) && statSync(file).size > 0, "the SVG was not written");
    assert.ok(readFileSync(file, "utf8").startsWith("<svg"));
  });

  it("the buttons work again and no error is shown", async () => {
    await waitFor(async () => (await $("button=SVG").isEnabled()) && (await $("button=PNG").isEnabled()), "the buttons stay busy");
    const alerts = await browser.execute(() => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent).filter(Boolean));
    assert.deepEqual(alerts, []);
  });
});
