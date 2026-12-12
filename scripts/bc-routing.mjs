// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
//
// P9 (corridor rules): an arrow from a card never runs over the text of its own card, at any step of the programs with classes whose
// method cards stand above the class.
// P10 (targets to the left): at any step of aliasing no arrow runs over the head of a card other than its target, and at any step of
// lru none runs over the dot of another arrow.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, key, nearForeignDots, openTrace, overOwnText, settle } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Programs for the check of the text of the own card (V10: banca from step 9, descrittori at 14 and 22, lista_concatenata at 14). */
const OWN_TEXT = ["banca", "descrittori_meta", "lista_concatenata"];
/** Samples of an arrow inside the head of a card that is not its target that make it run over it (P10), and the distance from the dot ignored. */
const HEAD_PX = 6;
const DOT_SKIP = 9;
/** A target whose left edge is farther than this left of the dot is on the left (P10, as LEFT_EDGE of Viz.tsx). */
const LEFT_EDGE = 20;
/** Distance from a dot of another arrow that no sample comes within (P10). */
const DOT_RADIUS = 6;

/** Calls `each(geo, step)` at every step of the program `name`, with the whole heap in view; returns the number of steps. */
async function walk(browser, url, name, each) {
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));
  const { page, total } = await openTrace(browser, url, trace, { size: [2420, 1380] });
  try {
    for (let step = 0; step < total; step++) {
      if (step > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await fit(page);
      const geo = await collect(page);
      if (geo) each(geo, step);
    }
  } finally {
    await page.close();
  }
  return total;
}

/** Samples of the arrow, farther than DOT_SKIP from its dot, inside the head of a card other than its target. */
function overHeads(a, cards) {
  const [x0, y0] = a.pts[0] ?? [0, 0];
  const found = [];
  for (const c of cards) {
    if (c.oid === a.to || !c.head) continue;
    const px = a.pts.filter(([x, y]) => Math.hypot(x - x0, y - y0) > DOT_SKIP && x > c.head.x && x < c.head.x + c.head.w && y > c.head.y && y < c.head.y + c.head.h).length;
    if (px > HEAD_PX) found.push(`${c.oid}:${px}`);
  }
  return found;
}

/** @param {{ browser?: import("playwright-core").Browser, url?: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkRouting({ browser, url, check }) {
  if (!browser || !url) return; // the test of the lane modules calls them with the check function only
  for (const name of OWN_TEXT) {
    const over = [];
    let arrows = 0;
    const total = await walk(browser, url, name, (geo, step) => {
      for (const a of buildArrows(geo)) {
        if (a.src === null || String(a.src).startsWith("frame")) continue; // only the arrows that start in a card
        arrows++;
        const px = overOwnText(a, geo.texts);
        if (px > 0) over.push(`${step}: ${a.from?.label} ${px}px`);
      }
    });
    check(arrows > 0 && over.length === 0, `${name}: no arrow runs over the text of its own card at any of ${total} steps (${arrows} arrows from cards; ${over.length} over text: ${over.slice(0, 4).join("; ")})`);
  }

  // P10 asserts the arrows to a card on the left of the dot. The arrows to the right (from list and dict items through the cards of their
  // siblings on the row) are V4 (P5): counted and shown in the message, not asserted.
  const heads = [];
  let lefts = 0;
  let rightHeads = 0;
  const rightSteps = new Set();
  const aliasing = await walk(browser, url, "aliasing", (geo, step) => {
    for (const a of buildArrows(geo)) {
      const target = geo.cards.find((c) => c.oid === a.to);
      const left = target !== undefined && target.x < (a.pts[0]?.[0] ?? 0) - LEFT_EDGE;
      if (left) lefts++;
      const cards = overHeads(a, geo.cards);
      if (cards.length === 0) continue;
      if (left) heads.push(`${step}: ${a.from?.label} over ${cards.join(",")}`);
      else {
        rightHeads++;
        rightSteps.add(step);
      }
    }
  });
  check(heads.length === 0, `aliasing: no arrow to a card on the left runs over the head of another card (own card included), at any of ${aliasing} steps (${lefts} arrow-steps to the left; ${heads.length} over a head: ${heads.slice(0, 4).join("; ")}; not asserted, V4/P5: ${rightHeads} arrow-steps to other targets over a head, at ${rightSteps.size} steps)`);

  const near = [];
  const lru = await walk(browser, url, "lru", (geo, step) => {
    for (const a of buildArrows(geo)) {
      const px = nearForeignDots(a, geo.dots, { radius: DOT_RADIUS });
      if (px > 0) near.push(`${step}: ${a.from?.label} ${px}px`);
    }
  });
  check(near.length === 0, `lru: no arrow comes within ${DOT_RADIUS} px of the dot of another arrow, at any of ${lru} steps (${near.length} arrow-steps: ${near.slice(0, 4).join("; ")})`);
}
