// Browser-check section of the closure-cells point (correctness round, C3): what the real engine draws for closures. Fixture
// `variabili_ricordate` (fixtures/programs): two counters over `valore` (two cells, 17 and 110), `aggiungi` and `leggi` that share the
// cell `totale` (5), two lambdas that share the cell `i` (late binding, 1), and a frame step inside a closure.
// A function card has a "remembered variables" section with `name = value` rows; a cell that one function reaches is its row's value,
// one that functions share is one small card that their rows are arrows to; a frame tags the variables it shares with a closure.
// browser-check.mjs calls it at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, jump, openTrace } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Page function: the function cards (head `function` or `lambda`) with their signature and the rows of their sections, and the cell cards. */
const read = () => {
  const cards = [...document.querySelectorAll("[data-oid]")].map((el) => ({ el, head: el.querySelector(".viz-head span")?.textContent.trim() ?? "" }));
  return {
    functions: cards
      .filter((c) => /^(function|lambda)$/.test(c.head))
      .map(({ el }) => ({
        oid: el.dataset.oid,
        signature: el.querySelector(".viz-body")?.textContent.trim() ?? "",
        sections: [...el.querySelectorAll(".viz-body > div")].map((d) => d.textContent.trim()).filter((t) => /arguments|variables/.test(t)),
        rows: [...el.querySelectorAll("tr")].map((tr) => ({ name: tr.firstElementChild?.textContent.trim(), value: tr.lastElementChild?.textContent.trim(), to: tr.querySelector("[data-to]")?.dataset.to ?? null })),
      })),
    cells: cards.filter((c) => c.head === "cell").map(({ el }) => ({ oid: el.dataset.oid, text: el.querySelector(".viz-body")?.textContent.trim() })),
  };
};

/** Page function: the variables of a frame (the last one when `last`), with the tag after their name. */
const frameVars = (name) => {
  const frames = [...document.querySelectorAll(".viz-frame")];
  const frame = frames.find((f) => f.querySelector(".font-mono")?.textContent === name);
  return [...(frame?.querySelectorAll("[data-var]") ?? [])].map((v) => ({ name: v.firstElementChild?.textContent, tag: v.querySelector(".viz-chip")?.textContent ?? null }));
};

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkCells({ browser, url, check }) {
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "variabili_ricordate.json"), "utf8"));
  const total = trace.steps.length;
  const { page } = await openTrace(browser, url, "variabili_ricordate", { inject: false });
  try {
    await jump(page, total - 1, total);
    await fit(page);
    const { functions, cells } = await page.evaluate(read);
    const named = (n) => functions.filter((f) => f.signature.startsWith(`${n}(`));
    const text = (f) => f.rows.map((r) => `${r.name} ${r.value}`).join("; ");
    const counters = named("incrementa");
    check(
      counters.length === 2 && counters.every((f) => f.sections.includes("remembered variables")) && JSON.stringify(counters.map(text)) === JSON.stringify(["valore = 17", "valore = 110"]),
      `C3: the two counters are told apart by their remembered variables, valore = 17 and valore = 110 (${counters.map((f) => `${f.sections}: ${text(f)}`).join(" | ")})`,
    );
    const [add] = named("aggiungi");
    const [read_] = named("leggi");
    const late = named("<lambda>");
    const shared = (f, name) => f?.rows.find((r) => r.name === `${name} =`)?.to;
    check(
      cells.length === 2 && cells.every((c) => c.text === "5" || c.text === "1"),
      `C3: only the cells that functions share are cards (two: 5 and 1; the cells of the two counters are in their rows): ${cells.map((c) => c.text).join(", ")}`,
    );
    check(
      shared(add, "totale") !== undefined && shared(add, "totale") === shared(read_, "totale") && cells.some((c) => c.oid === shared(add, "totale") && c.text === "5"),
      `C3: aggiungi and leggi point to one cell card holding 5 (${shared(add, "totale")}, ${shared(read_, "totale")})`,
    );
    check(
      late.length === 2 && shared(late[0], "i") !== undefined && shared(late[0], "i") === shared(late[1], "i") && cells.some((c) => c.oid === shared(late[0], "i") && c.text === "1"),
      `C3: the two lambdas point to one cell card holding 1, the late binding (${late.map((f) => shared(f, "i"))})`,
    );
    const geo = await collect(page);
    const arrows = buildArrows(geo);
    const ends = (src, to) => {
      const a = arrows.find((x) => x.src === src && x.to === to);
      const end = a?.pts.at(-1);
      const card = geo.cards.find((c) => c.oid === to);
      return a !== undefined && card !== undefined && end !== undefined && end[1] >= card.y && end[1] <= card.y + card.h && (Math.abs(end[0] - card.x) < 4 || Math.abs(end[0] - (card.x + card.w)) < 4);
    };
    check(
      ends(add?.oid, shared(add, "totale")) && ends(read_?.oid, shared(read_, "totale")),
      "C3: an arrow runs from the row of each of the two functions to the edge of their shared cell card",
    );
    const crossing = geo.cards.flatMap((a, i) => geo.cards.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.oid}/${b.oid}`));
    check(crossing.length === 0, `C3: no two cards overlap (${crossing.join(" ") || "none"})`);

    // A step inside incrementa (`valore += passo`, the first call): the free variable is not drawn like the parameter.
    const inside = trace.steps.find((s) => s.line === 4 && s.event === 1 && s.depth === 2);
    await jump(page, inside.idx, total);
    const inner = await page.evaluate(frameVars, "incrementa");
    check(
      JSON.stringify(inner) === JSON.stringify([{ name: "passo", tag: null }, { name: "valore", tag: "remembered" }]),
      `C3: in the frame of incrementa the free variable valore is tagged remembered and the parameter passo is not (${JSON.stringify(inner)})`,
    );
    // The frame that defines the closure: its variable that the closure keeps is tagged too.
    const outer = trace.steps.find((s) => s.line === 6 && s.event === 1 && s.depth === 2);
    await jump(page, outer.idx, total);
    const made = await page.evaluate(frameVars, "crea_contatore");
    check(
      JSON.stringify(made) === JSON.stringify([{ name: "valore", tag: "remembered" }, { name: "incrementa", tag: null }]),
      `C3: in the frame of crea_contatore the variable valore that the closure keeps is tagged remembered, incrementa is not (${JSON.stringify(made)})`,
    );
  } finally {
    await page.close();
  }
}
