// E2E1 (PRD criteria 6 and 7, TDD 8): the two criteria in the real window, and the CSP of the webview.
// Criterion 7: two variables on one list show two arrows to one card, and after `b = a.copy()` there are two cards.
// Criterion 6: an uncaught IndexError is marked on the timeline, underlined in the editor and shown with its traceback.
// CSP: a `securitypolicyviolation` listener is installed as soon as the session has the page, and the last test asserts that
// it collected nothing. The listener cannot exist before the page does, so what the page did while it loaded (it starts the
// editor worker) is not seen: the spec starts the two kinds of worker that `worker-src` allows (a file of the app and a blob)
// once the listener is there, and the whole run that follows is watched.
// The sample tab is unsaved and Run would ask where to save it in a native dialog that cannot be driven: both programs are
// written under $HOME, put in the recent list and opened from the Recent menu, one after the other (two tabs).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SHARED = "a = [1, 2, 3]\nb = a\nb = a.copy()\n";
const FAILING = "items = [1, 2, 3]\nprint(items[5])\n";

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const header = () => $("header").getText();
const counter = () => browser.execute(() => document.querySelector('[title^="Go to step"]')?.textContent ?? "");

/** Opens `name` (a file of the recent list) from the Recent menu, runs it and waits for the end of the run. Returns its status line. */
async function openAndRun(name, ending) {
  await $('[aria-label="Recent files"]').click();
  await $(`[role="menuitem"][title$="/${name}"]`).click();
  await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === name, `${name} did not open`);
  await $("button=Run").click();
  await waitFor(async () => (await header()).includes(ending), `the run of ${name} did not end with "${ending}"`);
}

/** The variables of the global frame with the card each one points to, and how many cards and arrows are drawn. */
const picture = () =>
  browser.execute(() => {
    const vars = {};
    for (const row of document.querySelectorAll(".viz-frame [data-var]")) {
      vars[row.firstElementChild.textContent] = row.querySelector("[data-to]")?.getAttribute("data-to") ?? null;
    }
    return {
      vars,
      cards: document.querySelectorAll("[data-oid]").length,
      arrows: document.querySelectorAll("path.arrow").length,
    };
  });

/** True when the strip of the timeline has an opaque pixel of the danger colour: the bar of an uncaught exception (a caught one is a faint tick in the top 3 px). */
const uncaughtBarOnTimeline = () =>
  browser.execute(() => {
    const canvas = document.querySelector('canvas[aria-label="Timeline"]');
    const rgb = (css) => {
      const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      probe.fillStyle = css;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data];
    };
    const danger = rgb(getComputedStyle(canvas).getPropertyValue("--danger").trim());
    const row = canvas.getContext("2d").getImageData(0, Math.round(8 * (window.devicePixelRatio || 1)), canvas.width, 1).data;
    for (let x = 0; x < canvas.width; x++) {
      if ([0, 1, 2, 3].every((k) => Math.abs(row[x * 4 + k] - danger[k]) <= 2)) return true;
    }
    return false;
  });

describe("acceptance criteria 6 and 7 in the window", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "shared.py"), SHARED);
    writeFileSync(join(folder, "failing.py"), FAILING);
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.execute((paths) => localStorage.setItem("stepscope.recent", JSON.stringify(paths)), [join(folder, "shared.py"), join(folder, "failing.py")]);
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await browser.execute(() => {
      window.__csp = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
      // The file does not exist: the policy is checked before the file is asked for, so only a block is reported.
      for (const url of [new URL("/csp-probe.js", location.href).href, URL.createObjectURL(new Blob([""]))]) {
        try {
          new Worker(url).terminate();
        } catch {
          // a blocked worker may throw here: the event is the evidence
        }
      }
    });
    await browser.pause(500); // the violation events are queued tasks
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("criterion 7: two variables on one list show two arrows to one card", async () => {
    await openAndRun("shared.py", "Finished");
    // The trace has the three lines and the end: walk it and keep what each step draws.
    const total = Number((await counter()).split("/")[1]);
    assert.ok(total >= 3, `the trace has the three lines (${total} steps)`);
    const seen = [];
    for (let n = 1; n <= total; n++) {
      await waitFor(async () => (await counter()).startsWith(`${n} /`), `the counter did not reach step ${n}`);
      // The arrows are measured a moment after the cards: wait until each pointing variable has its arrow.
      await waitFor(async () => {
        const p = await picture();
        return p.arrows === Object.values(p.vars).filter(Boolean).length;
      }, `the arrows of step ${n} were not drawn`);
      seen.push(await picture());
      if (n < total) await browser.keys("ArrowRight");
    }
    const shared = seen.find((p) => p.vars.a && p.vars.a === p.vars.b);
    assert.ok(shared, `no step has a and b on one object: ${JSON.stringify(seen)}`);
    assert.equal(shared.cards, 1, "one card for the one list");
    assert.equal(shared.arrows, 2, "two arrows, one per variable");
    const copied = seen.find((p) => p.vars.a && p.vars.b && p.vars.a !== p.vars.b);
    assert.ok(copied, `no step has a and b on two objects after the copy: ${JSON.stringify(seen)}`);
    assert.equal(copied.cards, 2, "after b = a.copy() there are two cards");
    assert.equal(copied.arrows, 2, "and still one arrow per variable");
    assert.ok(seen.indexOf(shared) < seen.indexOf(copied), "the shared state comes before the copy");
  });

  it("criterion 6: an uncaught IndexError is marked on the timeline", async () => {
    await openAndRun("failing.py", "Raised an exception");
    await waitFor(uncaughtBarOnTimeline, "the timeline has no uncaught bar");
  });

  it("criterion 6: the line of the error is underlined in the editor", async () => {
    // Monaco draws the error marker as an element of the overlays; the line it belongs to is the one that lies at its height.
    await waitFor(() => browser.execute(() => document.querySelectorAll(".view-overlays .squiggly-error").length > 0), "the editor has no error underline");
    const underlined = await browser.execute(() => {
      const lines = [...document.querySelectorAll(".view-lines > div")].map((line) => ({ text: line.textContent.replace(/\s+/g, ""), box: line.getBoundingClientRect() }));
      return [...document.querySelectorAll(".view-overlays .squiggly-error")].map((mark) => {
        const box = mark.getBoundingClientRect();
        const y = box.top + box.height / 2;
        return lines.find((line) => y >= line.box.top && y <= line.box.bottom)?.text;
      });
    });
    // The error is on the second line (`print(items[5])`), not on the first.
    assert.deepEqual(underlined, ["print(items[5])"]);
  });

  it("criterion 6: the Problems panel shows the traceback", async () => {
    await $("#bottom-tab-problems").click();
    await waitFor(async () => (await $$("[data-origin]")).length > 0, "the Problems list is empty");
    const [row] = await $$("[data-origin]");
    assert.match(await row.getText(), /IndexError/);
    await row.click();
    await $("[data-traceback]").waitForExist({ timeout: 30_000, timeoutMsg: "no traceback was shown" });
    const traceback = await $("[data-traceback]").getText();
    assert.match(traceback, /Traceback/);
    assert.match(traceback, /IndexError: list index out of range/);
  });

  it("the webview reported no CSP violation", async () => {
    const violations = await browser.execute(() => window.__csp);
    assert.ok(Array.isArray(violations), "the listener was installed");
    assert.deepEqual(violations, []);
  });
});
