// Browser-check sections of the frame cards (correctness round), read from the real engine. checkFrames (C1): what the cards show while
// a comprehension runs (PEP 709, inlined from Python 3.12). The fixture `comprehension` has a comprehension at module level, in a function whose own
// variable has the name of its loop variable, and in a class body.
// checkException (C4) and checkYield (C6) follow it. browser-check.mjs calls them at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fit, jump, key, openTrace, settle } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Page function: each frame card as its title and rows: a variable `{ name, text, to }` (`to`: the object its arrow goes to) or the separator of the comprehension's variables. */
const readFrames = () =>
  [...document.querySelectorAll(".viz-frame")].map((card) => ({
    title: card.querySelector("span")?.textContent ?? "",
    rows: [...card.querySelectorAll("[data-var], [data-comp-separator]")].map((row) =>
      row.hasAttribute("data-comp-separator")
        ? { separator: row.textContent }
        : { name: row.firstElementChild.textContent, text: row.lastElementChild.textContent, to: row.querySelector("[data-to]")?.dataset.to ?? null },
    ),
  }));

/** Page function: the cards that are on screen, `flash` for the ones that flash amber as changed. */
const readCards = () => [...document.querySelectorAll("[data-oid]")].map((el) => ({ oid: el.dataset.oid, flash: /flash-[ab]/.test(el.className) }));

/**
 * Page function: for each row of a frame card with an arrow, whether the arrow that starts at its dot ends at the left edge of the card
 * of the object it refers to (an arrow that is not redrawn when only a comprehension variable changes stays on the old card).
 */
const readArrows = () => {
  const at = (p, length) => {
    const pt = p.getPointAtLength(length);
    const m = p.getScreenCTM();
    return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f };
  };
  const arrows = [...document.querySelectorAll("path.arrow")].map((p) => ({ start: at(p, 0), end: at(p, p.getTotalLength()) }));
  return [...document.querySelectorAll(".viz-frame [data-var]")].flatMap((row) => {
    const dot = row.querySelector("[data-to]");
    const card = dot && document.querySelector(`[data-oid="${dot.dataset.to}"]`)?.getBoundingClientRect();
    if (!dot || !card) return [];
    const d = dot.getBoundingClientRect();
    const mine = arrows.filter((a) => Math.hypot(a.start.x - (d.x + d.width / 2), a.start.y - (d.y + d.height / 2)) < 8);
    const ends = mine.some((a) => Math.abs(a.end.x - card.left) < 8 && a.end.y >= card.top - 2 && a.end.y <= card.bottom + 2);
    const kids = [...row.parentElement.children];
    return [{ name: row.firstElementChild.textContent, comp: (() => { const sep = kids.findIndex((e) => e.hasAttribute("data-comp-separator")); return sep >= 0 && kids.indexOf(row) > sep; })(), ends }];
  });
};

/** One entry per step of the fixture: the line of the step, its frames and its cards, the window fitted to the cards. */
async function walk(browser, url) {
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "comprehension.json"), "utf8"));
  const { page } = await openTrace(browser, url, trace);
  try {
    const steps = [];
    for (let i = 0; i < trace.steps.length; i++) {
      if (i > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await fit(page);
      steps.push({ step: i + 1, line: trace.steps[i].line, frames: await page.evaluate(readFrames), cards: await page.evaluate(readCards), arrows: await page.evaluate(readArrows) });
    }
    return steps;
  } finally {
    await page.close();
  }
}

const rowsOf = (s, title) => s.frames.find((f) => f.title === title)?.rows;
const names = (rows) => (rows ?? []).filter((r) => r.name !== undefined).map((r) => r.name);
/** The rows of a frame split at the separator: its own variables, then the comprehension's. */
const split = (rows) => {
  const at = (rows ?? []).findIndex((r) => r.separator !== undefined);
  return at < 0 ? { own: rows ?? [], comp: null } : { own: rows.slice(0, at), comp: rows.slice(at + 1), label: rows[at].separator };
};
const list = (steps) => steps.map((s) => s.step).join(" ") || "none";

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkFrames({ browser, url, check }) {
  const steps = await walk(browser, url);
  const global = "Global frame";

  // C1: the globals and their objects stay on screen, with their arrows, while the module comprehension (line 3) runs and after it.
  const after = steps.filter((s) => s.line >= 3);
  const lost = after.filter((s) => !["scores", "name"].every((n) => names(rowsOf(s, global)).includes(n)) || !rowsOf(s, global)?.find((r) => r.name === "scores")?.to);
  check(after.length > 6 && lost.length === 0, `C1 comprehension: from the first step of line 3 on, the Global frame lists scores (with its arrow) and name at every one of ${after.length} steps (missing at: ${list(lost)})`);
  const target = after[0] && rowsOf(after[0], global)?.find((r) => r.name === "scores")?.to;
  const gone = after.filter((s) => !s.cards.some((c) => c.oid === target));
  const flashed = after.filter((s) => s.cards.some((c) => c.oid === target && c.flash));
  check(target != null && gone.length === 0 && flashed.length === 0, `C1 comprehension: the list that scores refers to keeps its card and never flashes as changed over ${after.length} steps (card missing at: ${list(gone)}; flashing at: ${list(flashed)})`);

  // C1: the comprehension's own variable is listed after the frame's variables, under the separator labelled "comprehension".
  const inside = steps.filter((s) => s.line === 3 && split(rowsOf(s, global)).comp !== null);
  const seen = new Set(inside.flatMap((s) => split(rowsOf(s, global)).comp.map((r) => r.name + "=" + r.text)));
  const ordered = inside.every((s) => {
    const { own, comp, label } = split(rowsOf(s, global));
    return label === "comprehension" && comp.length === 1 && own.length >= 2 && names(own).includes("scores") && !names(own).includes("s");
  });
  check(inside.length >= 3 && ordered && ["s=7", "s=5", "s=9"].every((v) => seen.has(v)), `C1 comprehension: the Global frame shows s = 7, 5, 9 under a "comprehension" separator after scores and name, at ${inside.length} steps (${[...seen].join(" ")})`);

  // C1 (P8): in a function whose own x has the loop variable's name, x stays 100 for the whole comprehension (line 8) and the loop variable is a row under the separator.
  const body = steps.filter((s) => s.line === 8 && rowsOf(s, "total"));
  const parts = body.map((s) => split(rowsOf(s, "total")));
  const own100 = parts.filter((p) => p.own.find((r) => r.name === "x")?.text === "100");
  const loop = new Set(parts.flatMap((p) => (p.comp ?? []).filter((r) => r.name === "x").map((r) => r.text)));
  check(body.length >= 4 && own100.length === body.length && ["7", "5", "9"].every((v) => loop.has(v)), `C1 comprehension: in total() the frame's x is 100 at all ${body.length} steps of line 8 and the comprehension's x shows 7, 5, 9 under the separator (${[...loop].join(" ")})`);

  // C1: the arrow of a comprehension variable follows it: at each step of line 20 the arrow of p (a row under the separator) ends at the card of the list it refers to.
  const arrowed = steps.filter((s) => s.line === 20).flatMap((s) => s.arrows.filter((a) => a.comp && a.name === "p").map((a) => ({ step: s.step, ends: a.ends })));
  const astray = arrowed.filter((a) => !a.ends);
  check(arrowed.length >= 2 && astray.length === 0, `C1 comprehension: the arrow of the comprehension variable p ends at the card of its list at all ${arrowed.length} steps that show it (astray at: ${astray.map((a) => a.step).join(" ") || "none"})`);

  // C1: a class body keeps its namespace while its comprehension runs (line 15), the loop variable under the separator.
  const klass = steps.filter((s) => s.line === 15 && rowsOf(s, "Box"));
  const kept = klass.filter((s) => ["base", "items"].every((n) => names(split(rowsOf(s, "Box")).own).includes(n)));
  const looped = klass.filter((s) => split(rowsOf(s, "Box")).comp?.some((r) => r.name === "v"));
  check(klass.length >= 4 && kept.length === klass.length && looped.length >= 3, `C1 comprehension: the Box frame keeps base and items at all ${klass.length} steps of line 15 and shows v under the separator at ${looped.length} of them`);

  // C1b: the comprehension's variables are listed in the order of the code (the outer loop variable first), on a module and a function frame.
  const order = (title, line, want) => {
    const lists = steps.filter((s) => s.line === line).map((s) => (split(rowsOf(s, title)).comp ?? []).map((r) => r.name).join(""));
    return { lists, ok: lists.some((l) => l === want) && lists.every((l) => l.length < 2 || l === want) };
  };
  const grid = order(global, 21, "xy");
  check(grid.ok, `C1b comprehension: the Global frame lists the variables of [(x, y) for x in ... for y in ...] as x then y at every step of line 21 (${[...new Set(grid.lists)].join(" ")})`);
  const nested = order(global, 22, "ij");
  check(nested.ok, `C1b comprehension: the Global frame lists the variables of the nested comprehension as i then j at every step of line 22 (${[...new Set(nested.lists)].join(" ")})`);
  const mix = order("mix", 26, "xy");
  check(mix.ok, `C1b comprehension: the mix frame (whose own y is a parameter) lists the comprehension's variables as x then y at every step of line 26 (${[...new Set(mix.lists)].join(" ")})`);
}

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

export async function checkException({ browser, url, check }) {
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
