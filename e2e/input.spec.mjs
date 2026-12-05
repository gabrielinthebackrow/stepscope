// X4 (PRD F9, F36, criterion 5): `input()` answered from the console. The run waits for the input field, the spec types
// `Ada` and Enter, the run ends, and the console shows the typed reply (the echo, T1) and the program's own output.
// The program is opened from the Recent menu, as the native dialogs cannot be driven.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = 'n = input("Name? ")\nprint("Hi", n)\n';
const PROMPT = "Name?";
// No space: wdio drops a space key sent as a character.
const REPLY = "Ada";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
/** The lines of the console, one per line of output (a line is one element, without its line break). */
const consoleLines = () =>
  browser.execute(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].map((line) => line.textContent));

describe("input() from the console", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "ask.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens the program and runs it until it asks for input", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "ask.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "ask.py", "ask.py did not open");
    await $("button=Run").click();
    // The prompt is the visible label of the field and its accessible name.
    await $(`label*=${PROMPT}`).waitForExist({ timeout: 60_000, timeoutMsg: "the console input field did not appear" });
    assert.ok(!(await $("header").getText()).includes("Finished"), "the run waits for the reply");
  });

  it("sends the typed reply with Enter and the run ends", async () => {
    const field = await $(`[id="${await $(`label*=${PROMPT}`).getAttribute("for")}"]`);
    await field.click();
    await browser.keys(REPLY.split(""));
    assert.equal(await field.getValue(), REPLY);
    await browser.keys("Enter");
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    assert.equal(await $(`label*=${PROMPT}`).isExisting(), false, "the field is gone once the request is answered");
  });

  it("shows the reply and the output of the program in the console", async () => {
    // The finished run stays at its first step: the console shows the output of the steps before it. Go to the last step.
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await consoleLines()).includes(`Hi ${REPLY}`), "the console did not show `Hi Ada`");
    assert.deepEqual(await consoleLines(), [`${PROMPT} ${REPLY}`, `Hi ${REPLY}`]);
  });
});
