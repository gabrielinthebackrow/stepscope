// Browser-check section of the function-defaults point (correctness round, C2): what a function card shows from the real engine. Its
// defaults (`__defaults__`, `__kwdefaults__`) are rows `param = value` in a "default arguments" section, a reference is an arrow to the
// card of the object, and that object stays in the heap between the calls. Fixture `valori_predefiniti` (fixtures/programs): `conta`
// holds a list as the default of `visti` and nothing else refers to it; `scala` has `b=2` and the keyword-only `k=10, nome="s"`;
// two lambdas `i=i`.
// browser-check.mjs calls it at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, jump, openTrace } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The app's step (0-based) at `n1 = conta(1)` returned and `n2 = conta(2)` is next: line 9, nothing but `conta` holds the list. */
const BETWEEN_CALLS = 8;

/** Page function: the cards that are functions, with the text of their head, their rows of defaults and the oids their dots refer to. */
const functionCards = () =>
  [...document.querySelectorAll("[data-oid]")]
    .filter((el) => el.querySelector(".viz-head span")?.textContent.trim().match(/^(function|lambda)$/))
    .map((el) => ({
      oid: el.dataset.oid,
      signature: el.querySelector(".viz-body")?.textContent.trim() ?? "",
      section: [...el.querySelectorAll(".viz-body div")].some((d) => d.textContent.trim() === "default arguments"),
      rows: [...el.querySelectorAll("tr")].map((tr) => ({
        name: tr.firstElementChild?.textContent.trim() ?? "",
        value: tr.lastElementChild?.textContent.trim() ?? "",
        to: tr.querySelector("[data-to]")?.dataset.to ?? null,
      })),
    }));

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkDefaults({ browser, url, check }) {
  const total = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "valori_predefiniti.json"), "utf8")).steps.length;
  const { page } = await openTrace(browser, url, "valori_predefiniti", { inject: false });
  try {
    await jump(page, BETWEEN_CALLS, total);
    await fit(page);
    const cards = await page.evaluate(functionCards);
    const conta = cards.find((c) => c.signature.startsWith("conta("));
    const scala = cards.find((c) => c.signature.startsWith("scala("));
    check(conta?.section === true && scala?.section === true, `C2: the cards of conta and scala have a "default arguments" section (${cards.map((c) => `${c.signature}:${c.section}`).join(" ")})`);
    check(
      JSON.stringify(scala?.rows.map((r) => [r.name, r.value])) === JSON.stringify([["b =", "2"], ["k =", "10"], ["nome =", '"s"']]),
      `C2: scala shows its positional and keyword-only defaults as rows in parameter order (${JSON.stringify(scala?.rows)})`,
    );
    const geo = await collect(page);
    const list = geo.cards.find((c) => c.oid === conta?.rows[0]?.to);
    check(
      conta?.rows.length === 1 && conta.rows[0].name === "visti =" && list !== undefined && list.label.startsWith("list"),
      `C2: at step ${BETWEEN_CALLS + 1} (between the calls) the default of conta is a reference to a list card that is in the heap (row ${JSON.stringify(conta?.rows[0])}, card ${list?.label})`,
    );
    const arrow = buildArrows(geo).find((a) => a.src === conta?.oid && a.to === list?.oid);
    const end = arrow?.pts.at(-1);
    check(
      arrow !== undefined && end !== undefined && (Math.abs(end[0] - list.x) < 4 || Math.abs(end[0] - (list.x + list.w)) < 4) && end[1] >= list.y && end[1] <= list.y + list.h,
      `C2: an arrow runs from the default row of conta to the edge of the list card, left or, for a card on the left of the dot, right (end ${end?.map((n) => Math.round(n))}, card x ${list && Math.round(list.x)}..${list && Math.round(list.x + list.w)}, y ${list && Math.round(list.y)}..${list && Math.round(list.y + list.h)})`,
    );
    const crossing = geo.cards.flatMap((a, i) => geo.cards.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.oid}/${b.oid}`));
    check(crossing.length === 0, `C2: the cards with the new rows overlap none (${crossing.join(" ") || "none"})`);

    // The end of the program: the two lambdas `i=i` are told apart by their defaults.
    await jump(page, total - 1, total);
    const last = await page.evaluate(functionCards);
    const lambdas = last.filter((c) => c.signature.startsWith("<lambda>("));
    check(
      JSON.stringify(lambdas.map((c) => c.rows.map((r) => `${r.name} ${r.value}`))) === JSON.stringify([["i = 0"], ["i = 1"]]),
      `C2: the two lambdas i=i show i = 0 and i = 1 (${JSON.stringify(lambdas.map((c) => c.rows.map((r) => `${r.name} ${r.value}`)))})`,
    );
  } finally {
    await page.close();
  }
}
