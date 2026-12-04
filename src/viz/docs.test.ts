// Checks of the layout section of the TDD (6.2) for sentences that were left malformed (plan-next-steps, round 6).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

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

test("D3.7: the plan's memory item (frontend#17) does not ask to bound the slot memory, which the TDD requires for the whole trace", () => {
  const plan = doc("plan-next-steps.md");
  const at = plan.findIndex((l) => l.includes("**frontend#17**"));
  expect(at).toBeGreaterThanOrEqual(0);
  const item = plan.slice(at, at + 5).join("\n");
  expect(item).toContain("Layout memory is not bounded");
  expect(item).not.toMatch(/bound or compact historical slot metadata(?! is not)/);
});

describe("D9: the section 'Graph layout: status and open items' of the plan matches the code and the tests", () => {
  const plan = doc("plan-next-steps.md");
  const start = plan.findIndex((l) => l.startsWith("## Graph layout: status and open items"));
  const rest = plan.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  const section = (end < 0 ? rest : rest.slice(0, end)).join("\n");

  /** Source and test files whose text the section may quote. */
  const sources = (): string => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (/\.(ts|tsx|mjs)$/.test(e.name)) files.push(join(dir, e.name));
      }
    };
    walk(join(import.meta.dirname, ".."));
    walk(join(import.meta.dirname, "../../scripts"));
    return files.map((f) => readFileSync(f, "utf8")).join("\n");
  };

  test("the section exists and says what each point D1 to D8 closed", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    for (let n = 1; n <= 8; n++) expect(section, `D${n}`).toMatch(new RegExp(`\\bD${n}\\b`));
  });

  test("it describes nothing that was removed: no `<details>` panel drawn over cards, no open minor findings of round 6", () => {
    expect(section).not.toContain("<details>");
    expect(section).not.toMatch(/Minor findings of round 6, open/);
    expect(section).not.toMatch(/none open \(D3\.1 to D3\.6\)/);
  });

  test("every test it quotes by title, and every function or constant it names, exists in the code", () => {
    const code = sources();
    const titles = [...section.matchAll(/"([^"\n]{25,})"/g)].map((m) => m[1] as string);
    expect(titles.length).toBeGreaterThan(5);
    for (const t of titles) expect(code, `test title: ${t}`).toContain(t);
    const names = [...section.matchAll(/`([a-z]+[A-Z][A-Za-z]*|[A-Z][a-z]+[A-Z][A-Za-z]*|[A-Z][A-Z_]{5,})`/g)].map((m) => m[1] as string);
    expect(names.length).toBeGreaterThan(3);
    for (const n of names) expect(code, `name: ${n}`).toContain(n);
  });

  test("every file it names exists", () => {
    const root = join(import.meta.dirname, "../..");
    const files = [...section.matchAll(/`((?:docs|src|scripts)\/[\w./-]+\.(?:ts|tsx|mjs|md))`/g)].map((m) => m[1] as string);
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) expect(existsSync(join(root, f)), f).toBe(true);
  });
});
