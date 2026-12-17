// Browser-check section of the correctness round (C1): what the frame cards show while a comprehension runs (PEP 709, inlined from
// Python 3.12), read from the real engine. The fixture `comprehension` has a comprehension at module level, in a function whose own
// variable has the name of its loop variable, and in a class body.
// browser-check.mjs calls it at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fit, key, openTrace, settle } from "./viz-geometry.mjs";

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
