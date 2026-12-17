// Browser-check section of the class-dunders point (correctness round, C5): what a class card shows from the real engine. The dunder
// methods the user wrote in the class body (__init__, __enter__, __exit__, ...) are rows of the card, in definition order with the
// other attributes, each an arrow to the card of its function. Fixtures: `ciclo_weakref_with` (ScudoErrori has only __enter__ and
// __exit__: it was an empty card) and `gerarchia` (__init__ with super()).
// browser-check.mjs calls it at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, jump, openTrace } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Page function: the class cards (head `class`) with the name of the class and their rows (attribute name, oid its dot refers to). */
const classCards = () =>
  [...document.querySelectorAll("[data-oid]")]
    .filter((el) => el.querySelector(".viz-head span")?.textContent.trim() === "class")
    .map((el) => ({
      oid: el.dataset.oid,
      name: el.querySelector(".font-semibold")?.firstChild?.textContent.trim() ?? "",
      rows: [...el.querySelectorAll("tr")].map((tr) => ({ name: tr.firstElementChild?.textContent.trim() ?? "", to: tr.querySelector("[data-to]")?.dataset.to ?? null })),
    }));

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkClasses({ browser, url, check }) {
  for (const [fixture, expected] of [
    ["ciclo_weakref_with", { ScudoErrori: ["__enter__", "__exit__"], NodoCiclico: ["__init__"] }],
    ["gerarchia", { Animale: ["regno", "conteggio", "__init__", "verso", "descrivi"], Cane: ["specie", "__init__", "verso"], Uccello: ["__init__", "verso"] }],
  ]) {
    const total = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${fixture}.json`), "utf8")).steps.length;
    const { page } = await openTrace(browser, url, fixture, { inject: false });
    try {
      await jump(page, total - 1, total);
      await fit(page);
      const cards = await page.evaluate(classCards);
      const geo = await collect(page);
      const arrows = buildArrows(geo);
      for (const [name, rows] of Object.entries(expected)) {
        const card = cards.find((c) => c.name === name);
        check(
          card !== undefined && JSON.stringify(card.rows.map((r) => r.name)) === JSON.stringify(rows),
          `C5 ${fixture}: the card of class ${name} has the rows ${rows.join(", ")} (${JSON.stringify(card?.rows.map((r) => r.name))})`,
        );
        const dunders = (card?.rows ?? []).filter((r) => /^__.*__$/.test(r.name));
        const ends = dunders.filter((r) => {
          const target = geo.cards.find((c) => c.oid === r.to);
          const end = arrows.find((a) => a.src === card?.oid && a.to === r.to)?.pts.at(-1);
          return target !== undefined && end !== undefined && end[1] >= target.y && end[1] <= target.y + target.h && (Math.abs(end[0] - target.x) < 4 || Math.abs(end[0] - (target.x + target.w)) < 4);
        });
        check(dunders.length > 0 && ends.length === dunders.length, `C5 ${fixture}: each dunder row of ${name} is an arrow that ends on the edge of its function card (${ends.length} of ${dunders.length})`);
      }
      const crossing = geo.cards.flatMap((a, i) => geo.cards.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.oid}/${b.oid}`));
      check(crossing.length === 0, `C5 ${fixture}: no two cards overlap (${crossing.join(" ") || "none"})`);
    } finally {
      await page.close();
    }
  }
}
