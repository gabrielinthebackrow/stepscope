// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
//
// P9 (corridor rules): an arrow from a card never runs over the text of its own card, at any step of the programs with classes whose
// method cards stand above the class (not the arrows to a card wholly on its left: P10).
//
// P11 (arrows leave cells downward): in matrici, hanoi and record_json no arrow comes within 5 px of the centre of another dot of its own
// card (the neighbouring cells), farther than 9 px from its own dot, at any step. The dots of other cards, which an arrow to a card beyond
// its siblings on the row runs over, are counted and not asserted (V4, P5).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, key, nearForeignDots, openTrace, overOwnText, settle } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Programs for the check of the text of the own card (V10: banca from step 9, descrittori at 14 and 22, lista_concatenata at 14). */
const OWN_TEXT = ["banca", "descrittori_meta", "lista_concatenata"];

/** Programs with lists of references in a row (V5: matrici 6 and 17, hanoi from 30, record_json 4 and 12). */
const CELLS = ["matrici", "hanoi", "record_json"];

/** @param {{ browser?: import("playwright-core").Browser, url?: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkRouting({ browser, url, check }) {
  if (!browser || !url) return; // the test of the lane modules calls them with the check function only
  for (const name of OWN_TEXT) {
    const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));
    const { page, total } = await openTrace(browser, url, trace, { size: [2420, 1380] });
    try {
      const over = [];
      let arrows = 0;
      let toLeft = 0;
      for (let step = 0; step < total; step++) {
        if (step > 0) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const geo = await collect(page);
        if (!geo) continue;
        for (const a of buildArrows(geo)) {
          if (a.src === null || String(a.src).startsWith("frame")) continue; // only the arrows that start in a card
          // An arrow to a card wholly on the left of its dot is a curve over its own card, whatever the line: the targets on the left are P10 (V6).
          const target = geo.cards.find((c) => c.oid === a.to);
          if (a.d.includes("C") && target && target.x + target.w < (a.pts[0]?.[0] ?? 0)) {
            toLeft++;
            continue;
          }
          arrows++;
          const px = overOwnText(a, geo.texts);
          if (px > 0) over.push(`${step}: ${a.from?.label} ${px}px`);
        }
      }
      check(arrows > 0 && over.length === 0, `${name}: no arrow runs over the text of its own card at any of ${total} steps (${arrows} arrows from cards, ${toLeft} to a card on the left not counted; ${over.length} over text: ${over.slice(0, 4).join("; ")})`);
    } finally {
      await page.close();
    }
  }
  for (const name of CELLS) {
    const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));
    const { page, total } = await openTrace(browser, url, trace, { size: [2420, 1380] });
    try {
      const near = [];
      let arrows = 0;
      let crossing = 0;
      for (let step = 0; step < total; step++) {
        if (step > 0) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const geo = await collect(page);
        if (!geo) continue;
        for (const a of buildArrows(geo)) {
          const card = geo.cards.find((c) => c.oid === a.src);
          if (!card) continue; // only the arrows that start in a card
          arrows++;
          const own = geo.dots.filter((d) => d.cx >= card.x && d.cx <= card.x + card.w && d.cy >= card.y && d.cy <= card.y + card.h);
          const px = nearForeignDots(a, own, { skip: 9, radius: 5 });
          if (px > 0) near.push(`${step}: ${a.from?.label} ${px}px`);
          if (nearForeignDots(a, geo.dots.filter((d) => !own.includes(d)), { skip: 9, radius: 5 }) > 0) crossing++;
        }
      }
      check(arrows > 0 && near.length === 0, `${name}: no arrow runs within 5 px of another dot of its own card, at any of ${total} steps (${arrows} arrows from cards; ${near.length} arrow-steps near a dot of the own card: ${near.slice(0, 4).join("; ")}; not asserted, V4/P5: ${crossing} arrow-steps near a dot of another card)`);
    } finally {
      await page.close();
    }
  }
}
