// X1: the main flow in the real app: the sample, Run, the run ends, keyboard navigation, a variable and an arrow.
// The sample tab is unsaved, so Run would ask where to save it in a native dialog that cannot be driven. The same program is
// therefore written to a file under $HOME, put in the recent list and opened from the Recent menu.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = "def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\n\nprint(fact(5))\n";
/** The trace of PROGRAM has 24 steps. At step 4 the call fact(5) has started: the frame of fact holds n = 5. */
const STEPS = 24;
const CHOSEN = 4;
const EXPECTED_N = "5";

/** Monaco draws each line in its own element, without the line breaks and the blank lines: compare without whitespace. */
const squeeze = (text) => text.replace(/\s+/g, "");
/** The text of the step counter: "4 / 24". */
const counter = () => browser.execute(() => document.querySelector('[title^="Go to step"]')?.textContent ?? "");
const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const atStep = (n) => waitFor(async () => (await counter()) === `${n} / ${STEPS}`, `the counter did not reach ${n} / ${STEPS}`);

describe("main flow", () => {
  let folder;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "sample.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens with the sample tab", async () => {
    const tab = await $('header [role="tab"][aria-selected="true"]');
    assert.equal(await tab.getText(), "untitled.py");
    const shown = () => browser.execute(() => document.querySelector(".view-lines")?.textContent ?? "").then(squeeze);
    await waitFor(async () => (await shown()) === squeeze(PROGRAM), "the editor did not show the sample");
  });

  it("opens the program from the Recent menu and runs it to the end", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "sample.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    // The file is read asynchronously: the tab appears a moment after the click.
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "sample.py", "sample.py did not open");
    await $("button=Run").click();
    await atStep(1);
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    assert.equal(await counter(), `1 / ${STEPS}`);
  });

  it("steps forward and back with the keyboard", async () => {
    for (let n = 2; n <= CHOSEN; n++) {
      await browser.keys("ArrowRight");
      await atStep(n);
    }
    await browser.keys("ArrowLeft");
    await atStep(CHOSEN - 1);
    await browser.keys("ArrowRight");
    await atStep(CHOSEN);
  });

  it("shows the value of a variable at the chosen step", async () => {
    const vars = await browser.execute(() =>
      [...document.querySelectorAll(".viz-frame")].map((frame) => ({
        frame: frame.firstElementChild.textContent,
        vars: [...frame.querySelectorAll("[data-var]")].map((v) => [v.firstElementChild.textContent, v.textContent.slice(v.firstElementChild.textContent.length)]),
      })),
    );
    assert.deepEqual(vars.map((f) => f.frame), ["Global frameline 7", "factline 1"]);
    assert.deepEqual(vars[1].vars, [["n", EXPECTED_N]]);
  });

  it("draws an arrow from a variable to its object card", async () => {
    // Page function: where the arrows start and end on the screen, and the dot of `fact` and the card it refers to.
    const where = () =>
      browser.execute(() => {
        const screen = (path, length) => {
          const m = path.getScreenCTM();
          const p = path.getPointAtLength(length);
          return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
        };
        const row = [...document.querySelectorAll("[data-var]")].find((v) => v.firstElementChild.textContent === "fact");
        const dot = row?.querySelector("[data-to]")?.getBoundingClientRect();
        const target = row?.querySelector("[data-to]")?.getAttribute("data-to");
        const card = document.querySelector(`[data-oid="${target}"]`)?.getBoundingClientRect();
        return {
          dot: dot && { x: dot.left + dot.width / 2, y: dot.top + dot.height / 2 },
          card: card && { left: card.left, right: card.right, top: card.top, bottom: card.bottom },
          cardText: document.querySelector(`[data-oid="${target}"]`)?.textContent,
          arrows: [...document.querySelectorAll("path.arrow")].map((p) => ({ from: screen(p, 0), to: screen(p, p.getTotalLength()) })),
        };
      });
    await waitFor(async () => (await where()).arrows.length === 1, "the arrow of `fact` was not drawn");
    const { dot, card, cardText, arrows } = await where();
    assert.ok(dot && card, "the variable `fact` has a dot and refers to a card");
    assert.match(cardText, /fact\(n\)/);
    const [{ from, to }] = arrows;
    const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
    assert.ok(near(from.x, dot.x, 4) && near(from.y, dot.y, 4), `the arrow starts at the dot of \`fact\` (${JSON.stringify({ from, dot })})`);
    const m = 6;
    assert.ok(to.x >= card.left - m && to.x <= card.right + m && to.y >= card.top - m && to.y <= card.bottom + m, `the arrow ends at the card (${JSON.stringify({ to, card })})`);
  });
});
