// S8-2 (PRD F38): a run that ends with a syntax error shows what Python reports: the Console has the SyntaxError line with its
// line and column, the status pill has it as its title, and the red marker is on the line of the error.
// The program is opened from the Recent menu, as the native dialogs cannot be driven.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SYNTAX_ERROR_LINE = /^SyntaxError: .+ \(line 1, column \d+\)$/;

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });

describe("a program with a syntax error", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "bad.py"), "def f(:\n    pass\n");
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens the program and runs it", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "bad.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "bad.py", "bad.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Syntax error"), "the run did not end with a syntax error");
  });

  it("writes the SyntaxError line in the Console and in the title of the pill", async () => {
    await $('[role="tab"]=Console').click();
    const row = await $('[data-testid="syntax-error"]');
    await row.waitForDisplayed({ timeout: 10_000 });
    assert.match(await row.getText(), SYNTAX_ERROR_LINE);
    const pill = await $('//header//span[normalize-space()="Syntax error"]');
    assert.match(await pill.getAttribute("title"), SYNTAX_ERROR_LINE);
  });

  it("puts the marker on line 1", async () => {
    const marker = await $(".squiggly-error");
    await marker.waitForExist({ timeout: 10_000, timeoutMsg: "no marker in the editor" });
    const onLine = await browser.execute(() => {
      const mark = document.querySelector(".squiggly-error").getBoundingClientRect();
      const first = [...document.querySelectorAll(".view-lines .view-line")].reduce((a, b) => (a.getBoundingClientRect().top <= b.getBoundingClientRect().top ? a : b)).getBoundingClientRect();
      const mid = (mark.top + mark.bottom) / 2;
      return mid >= first.top - 1 && mid <= first.bottom + 1;
    });
    assert.equal(onLine, true, "the marker is not on the first line");
  });
});
