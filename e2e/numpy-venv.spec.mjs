// X1 (PRD criterion 3, integration#5): numpy and pandas from a user venv chosen in the UI. The spec makes the venv with `uv`
// (so `uv` must be installed), writes a program that builds an ndarray and a DataFrame, opens it from the Recent menu,
// chooses the venv python as a custom path and checks the two cards. Negative control: with the Stepscope environment the
// same program ends with ModuleNotFoundError.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = [
  "import numpy as np",
  "import pandas as pd",
  "",
  "a = np.arange(6).reshape(2, 3)",
  'df = pd.DataFrame({"x": [1, 2], "y": [0.5, 1.5]})',
  "",
].join("\n");

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const headerHas = (text) => async () => (await $("header").getText()).includes(text);
const selector = () => $('select[aria-label="Python interpreter"]');
/** The cards of the visualization: label, chips, numeric cells and column heads (name and dtype) of each. */
const cards = () =>
  browser.execute(() =>
    [...document.querySelectorAll(".viz-box")].map((box) => ({
      label: box.querySelector(".viz-head span")?.textContent ?? "",
      chips: [...box.querySelectorAll(".viz-chip")].map((c) => c.textContent),
      nums: [...box.querySelectorAll("td.num")].map((c) => c.textContent),
      heads: [...box.querySelectorAll("thead th")].map((th) => [...th.children].map((c) => c.textContent)),
    })),
  );
const consoleLines = () =>
  browser.execute(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].map((line) => line.textContent));

/** Runs a command; a failure or a missing program is an error that says what was being done. */
function sh(what, cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 240_000 });
  if (r.error?.code === "ENOENT") throw new Error(`${what}: \`${cmd}\` is not installed or not on PATH. This spec needs uv (https://docs.astral.sh/uv/).`);
  if (r.error || r.status !== 0) throw new Error(`${what} failed (${r.error?.message ?? `status ${r.status}`}): ${r.stderr}`);
}

describe("numpy and pandas from a user venv (criterion 3)", () => {
  let folder;
  let python;

  before(async function () {
    this.timeout(300_000);
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    const venv = join(folder, "venv");
    // The path as `uv venv` made it, not resolved: it is what the user types.
    python = process.platform === "win32" ? join(venv, "Scripts", "python.exe") : join(venv, "bin", "python");
    sh("creating the venv", "uv", ["venv", "--python", "3.13", venv]);
    sh("installing numpy and pandas", "uv", ["pip", "install", "--python", python, "numpy", "pandas"]);
    writeFileSync(join(folder, "ac3.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens ac3.py from the Recent menu", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "ac3.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "ac3.py", "ac3.py did not open");
  });

  it("chooses the venv python as a custom path", async () => {
    await selector().selectByVisibleText("Custom path...");
    const field = await $('[aria-label="Absolute path of the python executable"]');
    await field.waitForDisplayed({ timeout: 10_000 });
    await field.setValue(python);
    await $("button=OK").click();
    await field.waitForExist({ reverse: true, timeout: 10_000, timeoutMsg: "the dialog did not close" });
    assert.equal(await selector().getValue(), python);
  });

  it("runs it and shows the ndarray and the DataFrame at the last step", async () => {
    await $("button=Run").click();
    await waitFor(headerHas("Finished"), "the run did not finish");
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await cards()).some((c) => c.label === "dataframe"), "the DataFrame card did not appear");
    const all = await cards();
    const array = all.find((c) => c.label === "ndarray");
    assert.ok(array, `an ndarray card is shown (${JSON.stringify(all)})`);
    assert.deepEqual(array.chips, ["(2, 3)", "int64"]);
    assert.deepEqual(array.nums, ["0", "1", "2", "3", "4", "5"]);
    const frame = all.find((c) => c.label === "dataframe");
    assert.deepEqual(frame.heads.slice(1), [["x", "int64"], ["y", "float64"]]);
  });

  it("negative control: with the Stepscope environment the run ends with ModuleNotFoundError", async () => {
    await selector().selectByVisibleText("Stepscope (Python 3.13)");
    assert.equal(await selector().getValue(), "");
    await $("button=Run").click();
    await waitFor(headerHas("Raised an exception"), "the run did not end with an exception");
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await consoleLines()).some((l) => l.includes("ModuleNotFoundError: No module named 'numpy'")), "the console did not show the ModuleNotFoundError");
  });
});
