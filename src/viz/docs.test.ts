// Checks of the layout section of the TDD (6.2) for sentences that were left malformed (plan-next-steps, round 6).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const doc = (name: string): string[] => readFileSync(join(import.meta.dirname, "../../docs", name), "utf8").split("\n");
const lines = doc("TDD.md");

test("D3.4: the list of checks of the culling paragraph has a comma, or an 'e', between its items", () => {
  const culling = lines.find((l) => l.startsWith("Culling:")) ?? "";
  expect(culling).not.toBe("");
  // an item that follows a closing parenthesis directly: "(nessuna riga coperta) una lista concatenata"
  expect([...culling.matchAll(/\)\s+(?:un|una|i|\d)\b.{0,30}/g)].map((m) => m[0])).toEqual([]);
});

test("D3.4: the item of 6.2 about the objects an instance reaches has no parenthesis that explains nothing", () => {
  const item = lines.find((l) => l.includes("Gli oggetti riferiti dagli attributi di un'istanza")) ?? "";
  expect(item).not.toBe("");
  expect(item).not.toContain("(un passo raggiunto saltando)");
});

test("D3.4: the stability item of 6.2 is a sentence with a verb (positions are kept per oid for the whole trace)", () => {
  expect(lines.filter((l) => l.includes("traccia gli slot"))).toEqual([]);
  const item = lines.find((l) => l.includes("memorizzano per `oid`")) ?? "";
  expect(item).toContain("Per tutta la durata della traccia si memorizzano");
});

test("D3.4: the layout memory is not bounded: it is a known issue with its cost, and no longer an open item of the plan", () => {
  const issue = doc("known-issues.md").find((l) => l.startsWith("- **Layout memory")) ?? "";
  expect(issue).toContain("whole trace");
  expect(issue).toMatch(/\d+ MB/);
  expect(doc("plan-next-steps.md").filter((l) => l.startsWith("- Layout memory keeps one entry"))).toEqual([]);
});
