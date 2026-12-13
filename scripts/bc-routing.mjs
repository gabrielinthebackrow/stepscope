// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
//
// P9 (corridor rules): an arrow from a card never runs over the text of its own card, at any step of the programs with classes whose
// method cards stand above the class (not the arrows to a card wholly on its left: P10, and not the arrows from a list, tuple, set or
// dict: those have no corridor, TDD 6.2.4, so a target placed over their columns gets a curve).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, key, openTrace, overOwnText, settle } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Programs for the check of the text of the own card (V10: banca from step 9, descrittori at 14 and 22, lista_concatenata at 14). */
const OWN_TEXT = ["banca", "descrittori_meta", "lista_concatenata"];

/** @param {{ browser?: import("playwright-core").Browser, url?: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkRouting({ browser, url, check }) {
  if (!browser || !url) return; // the test of the lane modules calls them with the check function only
  for (const name of OWN_TEXT) {
    const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));
    const kinds = new Map(); // oid -> kind of its object, from the heap deltas of every step
    for (const st of trace.steps) for (const [oid, o] of Object.entries(st.data?.hset ?? {})) kinds.set(oid, o.k);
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
          if (!["instance", "class"].includes(kinds.get(String(a.src)))) continue; // only instances and classes have a corridor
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
}
