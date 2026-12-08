// T11 (PRD F14, Q5): the reason a Python is refused is readable. A custom interpreter with a 200-character path that does not
// exist is chosen and Run is pressed: the banner shows its whole text (nothing cut at the right edge) and the last segment of the
// path is visible. Window 1000x640. The program is opened from the Recent menu.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LAST = "final-segment-python";
// One long unbroken name, as a deep project or a long user name makes: it has no place to wrap but inside the word.
const MISSING = `/nonexistent/${"x".repeat(200 - "/nonexistent//".length - LAST.length)}/${LAST}`;

// Monaco has an alert of its own: the banner is the one with the Dismiss button.
const BANNER = '[role="alert"]:has([aria-label="Dismiss"])';

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });

describe("the banner of a refused interpreter", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "ok.py"), "print(1)\n");
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens the program and chooses a custom interpreter that does not exist", async () => {
    assert.equal(MISSING.length, 200);
    await browser.setWindowSize(1000, 640);
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "ok.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "ok.py", "ok.py did not open");
    await $('select[aria-label="Python interpreter"]').selectByVisibleText("Custom path...");
    const field = await $('[aria-label="Absolute path of the python executable"]');
    await field.waitForDisplayed({ timeout: 10_000 });
    await field.setValue(MISSING);
    await $("button=OK").click();
    await field.waitForExist({ reverse: true, timeout: 10_000, timeoutMsg: "the dialog did not close" });
  });

  it("shows the whole text of the refusal, with the end of the path in view", async () => {
    await $("button=Run").click();
    await $(BANNER).waitForExist({ timeout: 60_000, timeoutMsg: "no banner was shown" });
    const m = await browser.execute((last, selector) => {
      const banner = document.querySelector(selector);
      const text = banner.querySelector("span");
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      const at = node.data.indexOf(last);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + last.length);
      // A banner that scrolls vertically may be scrolled: the path is looked for in the viewport and inside the banner.
      const rects = [...range.getClientRects()];
      const b = banner.getBoundingClientRect();
      const t = text.getBoundingClientRect();
      return {
        text: text.textContent,
        found: at >= 0,
        scrollWidth: text.scrollWidth,
        clientWidth: text.clientWidth,
        bannerScrollWidth: banner.scrollWidth,
        bannerClientWidth: banner.clientWidth,
        inside: rects.length > 0 && rects.every((r) => r.left >= t.left - 0.5 && r.right <= t.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5),
        inWindow: rects.every((r) => r.right <= window.innerWidth && r.bottom <= window.innerHeight),
      };
    }, LAST, BANNER);
    assert.ok(m.found, `the banner names the path (${m.text})`);
    assert.ok(m.text.includes(MISSING), "the banner holds the whole path");
    assert.ok(m.scrollWidth <= m.clientWidth, `the banner text is cut at the right (scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth})`);
    assert.ok(m.bannerScrollWidth <= m.bannerClientWidth, "the banner does not overflow sideways");
    assert.ok(m.inside && m.inWindow, "the last segment of the path is not fully inside the banner and the window");
  });

  it("takes keyboard focus on its text, so a long reason can be scrolled", async () => {
    const text = await $(`${BANNER} span`);
    await text.click();
    const focused = await browser.execute((selector) => document.activeElement === document.querySelector(selector).querySelector("span"), BANNER);
    assert.ok(focused, "the banner text does not take focus");
  });
});
