// T14 (PRD F38, S9): in a small window with the bottom panel at its minimum height, the traceback of the selected problem is
// readable: its first line lies fully inside the detail area and Copy is visible, with the list not scrolled and no further
// `get_problems` page asked. The program raises and catches 1,200 exceptions, one group each. It is opened from the Recent menu.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = "for i in range(1200):\n    try:\n        raise ValueError(i)\n    except ValueError:\n        pass\n";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });

describe("the traceback of a problem at the minimum panel height", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "many.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("runs the program and shows its problems with the bottom panel at its minimum", async () => {
    await browser.setWindowSize(1000, 640);
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "many.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "many.py", "many.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    await $("#bottom-tab-problems").click();
    await waitFor(async () => (await $$("[data-origin]")).length > 0, "the Problems list is empty");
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

  it("shows the first traceback line and Copy of the selected problem, with the list unscrolled and no new page", async () => {
    // Count the IPC calls from here on (the first page is loaded already). The page cannot wrap `__TAURI_INTERNALS__.invoke` (it is
    // not writable), but every call travels as a POST to the ipc:// protocol through `fetch`, which is looked up at each call.
    await browser.execute(() => {
      const real = window.fetch;
      window.__calls = { get_problems: 0, get_traceback: 0 };
      window.fetch = (url, init) => {
        for (const cmd of Object.keys(window.__calls)) if (String(url).includes(cmd)) window.__calls[cmd] += 1;
        return real(url, init);
      };
    });
    await (await $$("[data-origin]"))[0].click();
    await $("[data-traceback]").waitForExist({ timeout: 30_000, timeoutMsg: "no traceback was shown" });
    const m = await browser.execute(() => {
      const box = (el) => el.getBoundingClientRect();
      const panel = box(document.querySelector('[data-testid="problems"]'));
      const detail = document.querySelector('[data-testid="problems-detail"]');
      const d = box(detail);
      const pre = document.querySelector("[data-traceback]");
      const range = document.createRange();
      range.setStart(pre.firstChild, 0);
      range.setEnd(pre.firstChild, 1);
      const line = box(range);
      const copy = box([...detail.querySelectorAll("button")].find((b) => b.textContent === "Copy traceback"));
      const inside = (b, outer) => b.top >= outer.top - 0.5 && b.bottom <= outer.bottom + 0.5 && b.left >= outer.left && b.right <= outer.right;
      return {
        panelH: panel.height,
        detailH: d.height,
        lineH: line.height,
        lineInDetail: inside(line, d),
        lineInPanel: inside(line, panel),
        copyInDetail: inside(copy, d),
        copyInPanel: inside(copy, panel),
        listTop: document.querySelector('[data-testid="problems-list"]').scrollTop,
        calls: window.__calls,
      };
    });
    assert.ok(m.lineH > 0, "the first line of the traceback has a box");
    assert.ok(m.lineInDetail && m.lineInPanel, `the first traceback line (${m.lineH} px) is not fully inside the detail (${m.detailH} px) and the panel (${m.panelH} px)`);
    assert.ok(m.copyInDetail && m.copyInPanel, "Copy is not fully visible in the detail area");
    assert.equal(m.listTop, 0, "the list is not scrolled");
    assert.ok(m.calls.get_traceback >= 1, "the counter sees the get_traceback of the selection (it counts IPC calls)");
    assert.equal(m.calls.get_problems, 0, "no get_problems page was asked");
    // The counter can fail: scrolling the list to its end asks the next page.
    await browser.execute(() => {
      const list = document.querySelector('[data-testid="problems-list"]');
      list.scrollTop = list.scrollHeight;
    });
    await waitFor(async () => (await browser.execute(() => window.__calls.get_problems)) > 0, "scrolling to the end of the list asked no page");
  });
});
