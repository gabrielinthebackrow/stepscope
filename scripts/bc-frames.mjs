// Browser-check section of the frame cards (correctness round, C4): what a card shows, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the page.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { jump, openTrace } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The frame cards that show an exception row at the current step: [{ frame, text, red, inside }]. */
async function exceptionRows(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".viz-frame")].flatMap((card) => {
      const row = card.querySelector("[data-exc]");
      if (!row) return [];
      // The computed color may be in oklch: a canvas turns it into RGB.
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = getComputedStyle(row).color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const box = row.getBoundingClientRect();
      const outer = card.getBoundingClientRect();
      return [{
        frame: card.querySelector(".font-semibold").textContent,
        text: row.textContent,
        red: r > 150 && r > g + 60 && r > b + 60,
        inside: box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5 && row.scrollWidth <= row.clientWidth + 1,
      }];
    }),
  );
}

export async function checkFrames({ browser, url, check }) {
  // C4: the exception in flight is on the card of the frame it is in, from its step until it is handled or the frame ends
  // (exception_flight: through a finally and two frames, swallowed by a with block, re-raised in an except clause, raised in a
  // comprehension).
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "exception_flight.json"), "utf8"));
  const { page, total } = await openTrace(browser, url, trace);
  try {
    const zero = "ZeroDivisionError('integer division or modulo by zero')";
    const worse = "ValueError('w')";
    const bad = "ValueError(\"invalid literal for int() with base 10: 'x'\")";
    const expected = new Map([
      [16, []],
      [17, [["inner", zero]]], // the exception step
      [18, [["inner", zero]]], // a line of the finally: it stays
      [20, [["inner", zero]]], // the frame returns by the exception
      [21, [["outer", zero]]], // the caller has it at its own exception step
      [23, [["Global frame", zero]]],
      [24, []], // the except clause that caught it
      [31, [["Global frame", "ValueError('swallowed')"]]],
      [34, [["Global frame", "ValueError('swallowed')"]]], // __exit__ of the with block runs
      [36, []],
      [39, [["Global frame", "KeyError('k')"]]],
      [40, []], // the except clause of a re-raise
      [49, []], // the line of the comprehension, before it raises
      [50, [["convert", bad]]], // the exception step in a comprehension
      [51, [["convert", bad]]], // 3.12+: the line of the comprehension runs again, the exception still unwinds
      [52, [["convert", bad]]], // convert returns by the exception
      [53, [["Global frame", bad]]],
      [54, []], // the except clause that caught it
      [62, []], // the line of a nested comprehension, before it raises
      [63, [["matrix", bad]]], // the exception step
      [64, [["matrix", bad]]], // 3.12+: the line runs again for each level of the comprehension
      [65, [["matrix", bad]]],
      [66, [["matrix", bad]]], // matrix returns by the exception
      [67, [["Global frame", bad]]],
      [68, []], // the except clause that caught it
      [75, []], // the raise line
      [76, [["other", worse]]], // the exception step
      [77, [["other", worse]]], // the except clause that does not match: the row stays
      [78, [["other", worse]]], // the finally that runs while it propagates
      [79, [["other", worse]]],
      [80, [["Global frame", worse]]],
      [81, []], // the except clause that caught it
    ]);
    const problems = [];
    let styled = true;
    let seen = 0;
    for (const [step, rows] of expected) {
      await jump(page, step, total);
      const found = await exceptionRows(page);
      const want = rows.map(([frame, text]) => `${frame}: Exception: ${text}`);
      const got = found.map((r) => `${r.frame}: ${r.text}`);
      if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`step ${step + 1}: ${got.join(" | ") || "no row"} (wanted ${want.join(" | ") || "no row"})`);
      seen += found.length;
      if (found.some((r) => !r.red || !r.inside)) styled = false;
    }
    check(problems.length === 0, `C4 exception_flight: the red row "Exception: Type('message')" is on the frame the exception is in, from its step to its handler or the end of the frame (${problems.join("; ") || `all ${expected.size} steps as wanted`})`);
    check(seen > 0 && styled, `C4 exception_flight: the ${seen} rows shown are red and inside their frame card, with no overflow`);
  } finally {
    await page.close();
  }
}

/** The return rows of the frame cards at the current step: [{ frame, label, value, accent, inside }]. */
async function returnRows(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".viz-frame")].flatMap((card) => {
      const row = card.querySelector("[data-ret]");
      if (!row) return [];
      const label = row.firstElementChild;
      const box = row.getBoundingClientRect();
      const outer = card.getBoundingClientRect();
      return [{
        frame: card.querySelector(".font-semibold").textContent,
        label: label.textContent,
        value: row.textContent.slice(label.textContent.length),
        inside: box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5,
      }];
    }),
  );
}

export async function checkYield({ browser, url, check }) {
  // C6: the step where a generator yields is labelled Yield, a real return Returns (generator_yield: send, yield from, a return
  // with a value, close(), the end of the module).
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "generator_yield.json"), "utf8"));
  const { page, total } = await openTrace(browser, url, trace);
  try {
    const expected = new Map([
      [11, []], // the line of the yield
      [12, [["average", "Yield", "None"]]], // next(g)
      [20, [["average", "Yield", "10.0"]]], // g.send(10): the value that comes back out
      [24, []], // close(): the generator leaves by GeneratorExit
      [30, [["inner", "Yield", "1"]]], // yield from: the delegate yields
      [31, [["outer", "Yield", "1"]]], // and the delegating generator passes it on
      [35, [["inner", "Returns", '"fine"']]], // the return of the delegate: a real return
      [37, [["outer", "Yield", '"fine"']]],
      [39, [["outer", "Returns", "None"]]], // the end of the generator
      [40, [["Global frame", "Returns", "None"]]],
    ]);
    const problems = [];
    let inside = true;
    for (const [step, rows] of expected) {
      await jump(page, step, total);
      const found = await returnRows(page);
      const got = found.map((r) => `${r.frame}: ${r.label} ${r.value}`);
      const want = rows.map(([frame, label, value]) => `${frame}: ${label} ${value}`);
      if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`step ${step + 1}: ${got.join(" | ") || "no row"} (wanted ${want.join(" | ") || "no row"})`);
      if (found.some((r) => !r.inside)) inside = false;
    }
    check(problems.length === 0, `C6 generator_yield: the row of a yield says "Yield" with the yielded value, a real return says "Returns" (${problems.join("; ") || `all ${expected.size} steps as wanted`})`);
    check(inside, "C6 generator_yield: the label and the value are inside the frame card");
  } finally {
    await page.close();
  }
}
