// T10 (PRD 8.1): at the smallest window, 1000x640, with three tabs and the badge of a run that raised an exception, the
// Save and Recent buttons stay visible and clickable: only the tab strip scrolls, the file commands keep their size.
// The program is opened from the Recent menu, as the native dialogs cannot be driven.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = "raise ValueError('boom')\n";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const tabCount = () => browser.execute(() => document.querySelectorAll('header [role="tab"]').length);

describe("top bar at 1000x640", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "boom.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.setWindowSize(1000, 640);
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens three tabs and runs a program that raises an exception", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "boom.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "boom.py", "boom.py did not open");
    await $('[aria-label="New file"]').click();
    await waitFor(async () => (await tabCount()) === 3, "the third tab did not open");
    await $('//header//*[@role="tab"][normalize-space()="boom.py"]').click();
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Raised an exception"), "the run did not end with an exception");
    const size = await browser.getWindowSize();
    assert.deepEqual([size.width, size.height], [1000, 640]);
  });

  it("shows the Save and Recent buttons, clickable without scrolling the bar", async () => {
    for (const label of ["Save", "Recent files"]) {
      const button = await $(`header [aria-label="${label}"]`);
      assert.equal(await button.isDisplayed(), true, `${label} is not displayed`);
      assert.equal(await button.isClickable(), true, `${label} is not clickable`);
    }
    // The bar itself does not scroll: the tab strip does.
    const overflow = await browser.execute(() => {
      const bar = document.querySelector("header");
      return bar.scrollWidth - bar.clientWidth;
    });
    assert.ok(overflow <= 0, `the bar overflows by ${overflow}px`);
  });

  it("opens the Recent menu", async () => {
    await $('header [aria-label="Recent files"]').click();
    await $('[role="menuitem"]').waitForDisplayed({ timeout: 10_000 });
  });
});
