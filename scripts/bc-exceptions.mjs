// Browser-check section of the user-exceptions point (correctness round, C7): what the card of an exception instance shows from the real
// engine. An instance of a class the user defined shows, besides its attributes, `args` (a tuple card) and, as Python prints them,
// `__cause__` (raise ... from e) or `__context__` (raised while another exception was handled): rows that are arrows to the exception
// objects. Fixture `eccezioni_utente` (fixtures/programs): ErroreConfig raised from a KeyError, ErroreDopo raised in an except block.
// Also the call tree: the body of a class that uses super() ends like any class body (`→ None`), it is not labelled as a call that raised.
// browser-check.mjs calls it at the end with its context { browser, url, check }.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, collect, fit, jump, openTrace } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Page function: the cards of instances (chip `instance`) with the class name and the rows (attribute, oid its dot refers to), and the other cards' heads. */
const read = () => {
  const cards = [...document.querySelectorAll("[data-oid]")].map((el) => ({
    el,
    head: [...el.querySelectorAll(".viz-head span")].map((s) => s.textContent.trim()),
  }));
  return {
    instances: cards
      .filter((c) => c.head.includes("instance"))
      .map(({ el, head }) => ({
        oid: el.dataset.oid,
        cls: head[0],
        rows: [...el.querySelectorAll("tr")].map((tr) => ({ name: tr.firstElementChild?.textContent.trim() ?? "", to: tr.querySelector("[data-to]")?.dataset.to ?? null })),
      })),
    heads: Object.fromEntries(cards.map((c) => [c.el.dataset.oid, { head: c.head, text: c.el.querySelector(".viz-body")?.textContent.trim() ?? "" }])),
  };
};

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkExceptions({ browser, url, check }) {
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "eccezioni_utente.json"), "utf8"));
  const total = trace.steps.length;
  const { page } = await openTrace(browser, url, "eccezioni_utente", { inject: false });
  try {
    for (const [line, cls, rows, what] of [
      [15, "ErroreConfig", ["args", "chiave", "__cause__"], "raised from a KeyError: args, chiave and the cause (not the context, which Python does not print then)"],
      [27, "ErroreDopo", ["args", "__context__"], "raised while another exception was handled: args and the context"],
    ]) {
      const step = trace.steps.find((s) => s.line === line && s.event === 1);
      await jump(page, step.idx, total);
      await fit(page);
      const { instances, heads } = await page.evaluate(read);
      const card = instances.find((c) => c.cls === cls);
      check(
        card !== undefined && JSON.stringify(card.rows.map((r) => r.name)) === JSON.stringify(rows),
        `C7 ${cls} at step ${step.idx + 1} ${what} (${JSON.stringify(card?.rows.map((r) => r.name))})`,
      );
      const geo = await collect(page);
      const arrows = buildArrows(geo);
      const arrowTo = (name) => {
        const row = card?.rows.find((r) => r.name === name);
        const target = geo.cards.find((c) => c.oid === row?.to);
        const end = arrows.find((a) => a.src === card?.oid && a.to === row?.to)?.pts.at(-1);
        return target !== undefined && end !== undefined && end[1] >= target.y && end[1] <= target.y + target.h && (Math.abs(end[0] - target.x) < 4 || Math.abs(end[0] - (target.x + target.w)) < 4) ? row.to : null;
      };
      const args = arrowTo("args");
      check(args !== null && heads[args]?.head[0] === "tuple" && heads[args].text.includes(cls === "ErroreConfig" ? "manca b" : "durante"), `C7 ${cls}: the args row is an arrow to a tuple card with the message (${JSON.stringify(heads[args ?? ""])})`);
      const chain = arrowTo(rows.at(-1));
      check(chain !== null && /Error\(/.test(heads[chain]?.text ?? ""), `C7 ${cls}: the ${rows.at(-1)} row is an arrow to the card of the exception (${JSON.stringify(heads[chain ?? ""])})`);
    }
  } finally {
    await page.close();
  }
  const tree = await openTrace(browser, url, "gerarchia", { inject: false });
  try {
    await tree.page.getByRole("tab", { name: "Call tree" }).click();
    await tree.page.waitForSelector("[data-depth], .font-mono.font-medium");
    const rows = await tree.page.evaluate(() =>
      [...document.querySelectorAll("span.font-mono.font-medium")].map((s) => ({ func: s.textContent.trim(), row: s.parentElement.textContent.replace(/\s+/g, " ").trim() })),
    );
    for (const name of ["Cane", "Uccello"]) {
      const row = rows.find((r) => r.func === name)?.row;
      check(row !== undefined && row.includes("→ None") && !/raised|eccezione/.test(row), `C7 call tree: the body of class ${name} (it uses super()) reads → None, not "raised" (${JSON.stringify(row)})`);
    }
  } finally {
    await tree.page.close();
  }
}
