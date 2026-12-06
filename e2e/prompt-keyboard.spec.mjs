// T6 (PRD F9, C2): a long `input()` prompt can be read with the keyboard. Window 1000x640, the divider dragged to its minimum,
// a program asks for input with a 30-line menu: from the reply field Shift+Tab reaches the prompt, PageDown scrolls it to the
// last option, Tab goes back to the field and the typed reply reaches the program. The program is opened from the Recent menu.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const OPTIONS = 30;
const MENU = ["Menu", ...Array.from({ length: OPTIONS }, (_, i) => `${i + 1}) option number ${i + 1}`), "Choice? "].join("\\n");
const PROGRAM = `v = input("${MENU}")\nprint("got", v)\n`;
const LAST = `${OPTIONS}) option number ${OPTIONS}`;
// No space: wdio drops a space key sent as a character.
const REPLY = "7";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const consoleLines = () =>
  browser.execute(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].map((line) => line.textContent));
/** What has the focus: the element's tag and, for the prompt, its role. */
const focused = () =>
  browser.execute(() => {
    const el = document.activeElement;
    return { tag: el?.tagName ?? "", role: el?.getAttribute("role") ?? "", id: el?.id ?? "" };
  });
/** True when the rect of the last option is inside the rect of the prompt area. */
const lastOptionInView = () =>
  browser.execute((last) => {
    const area = document.querySelector('[data-testid="console"]').nextElementSibling.querySelector("label");
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(last);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + last.length);
      const r = range.getBoundingClientRect();
      const box = area.getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    }
    return false;
  }, LAST);

describe("a long input() prompt with the keyboard", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "menu.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens the program in a small window with the bottom panel at its minimum", async () => {
    await browser.setWindowSize(1000, 640);
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "menu.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "menu.py", "menu.py did not open");
    const divider = await $('[role="separator"][aria-orientation="horizontal"]');
    const bottom = await browser.execute(() => window.innerHeight - 1);
    await browser
      .action("pointer")
      .move({ origin: divider })
      .down()
      .move({ origin: "viewport", x: 500, y: bottom, duration: 300 })
      .up()
      .perform();
    await browser.releaseActions();
  });

  it("gives the reply field the focus when the program asks", async () => {
    await $("button=Run").click();
    await $("label*=Choice?").waitForExist({ timeout: 60_000, timeoutMsg: "the console input field did not appear" });
    const id = await $("label*=Choice?").getAttribute("for");
    await waitFor(async () => (await focused()).id === id, "the reply field does not have the focus");
  });

  it("reaches the prompt with Shift+Tab and reads it to the last option with PageDown", async () => {
    await browser.keys(["Shift", "Tab"]);
    assert.deepEqual(await focused(), { tag: "LABEL", role: "region", id: "" }, "Shift+Tab focuses the prompt area");
    assert.equal(await lastOptionInView(), false, "the last option is below the visible part of the prompt");
    // WebKit animates the scroll: a key can arrive before the previous page has ended, so give it more presses than pages.
    for (let i = 0; i < 4 * OPTIONS && !(await lastOptionInView()); i++) {
      await browser.keys("PageDown");
      await browser.pause(100);
    }
    assert.equal(await lastOptionInView(), true, "PageDown scrolls the prompt until its last option is in view");
  });

  it("goes back to the field with Tab and sends the reply", async () => {
    await browser.keys("Tab");
    const id = await $("label*=Choice?").getAttribute("for");
    assert.equal((await focused()).id, id, "Tab goes back to the reply field");
    await browser.keys(REPLY.split(""));
    await browser.keys("Enter");
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await consoleLines()).includes(`got ${REPLY}`), "the program did not get the reply");
  });
});
