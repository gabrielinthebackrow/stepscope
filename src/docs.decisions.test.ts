// The PRD and TDD texts that the approved decisions Q8 and Q17 of "Steps 6 and 7" amend (docs/plan-next-steps.md).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const doc = (name: string): string => readFileSync(join(import.meta.dirname, "../docs", name), "utf8");
const prd = doc("PRD.md");
const tdd = doc("TDD.md");
const plan = doc("plan-next-steps.md");

describe("Q8: criterion 8 reads 'the messages a student meets in normal use'", () => {
  const criterion = prd.split("\n").find((l) => l.startsWith("8. ")) ?? "";

  test("criterion 8 keeps its requirement and names the translated and the untranslated messages", () => {
    expect(criterion).toContain("completamente tradotta in italiano e inglese, senza stringhe mancanti");
    expect(criterion).toContain("messaggi dell'applicazione");
    expect(criterion).toContain("uso normale");
    expect(criterion).toMatch(/output di Python.*traceback.*output di pip.*sistema operativo/);
    expect(criterion).toContain("restano in inglese");
  });
});

describe("Q17: end-to-end on Linux in CI, on Windows by hand before the release", () => {
  test("TDD 7 and the TDD 8 table no longer promise an automated Windows e2e", () => {
    expect(tdd).not.toContain("e2e su Linux e Windows");
    expect(tdd).not.toContain("tauri-driver (Linux, Windows)");
  });

  test("TDD 7 and 8 say Linux in CI and Windows by hand, from the written list", () => {
    expect(tdd).toContain("e2e su Linux in CI (job `e2e` di `ci.yml`); su Windows a mano prima del rilascio, dalla lista scritta (`docs/manual-checks.md`)");
    expect(tdd).toContain("WebdriverIO + tauri-driver (Linux in CI; Windows a mano prima del rilascio)");
  });
});

describe("Q1-Q23 are approved in the plan", () => {
  const section = plan.slice(plan.indexOf("## Steps 6 and 7"));
  const decisions = section.slice(0, section.indexOf("### Closed list"));

  test("the decisions heading says approved, not proposed", () => {
    expect(decisions).toContain("### Decisions (approved)");
    expect(decisions).not.toContain("### Decisions (proposed)");
  });
});

describe("D3.1: known-issues.md describes a swinging card as it behaves", () => {
  test("a swinging card jumps on every step, not once", () => {
    const entry = doc("known-issues.md").split("\n").find((l) => l.startsWith("- **") && /grown|swing/i.test(l.slice(0, 80))) ?? "";
    expect(entry).not.toMatch(/jump once/i);
    expect(entry).toMatch(/swings? across/i);
    expect(entry).toMatch(/on every (forward )?step/i);
  });
});

describe("D9: the section 'Graph layout: status and open items' of the plan matches the code and the tests", () => {
  const lines = plan.split("\n");
  const start = lines.findIndex((l) => l.startsWith("## Graph layout: status and open items"));
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  const section = (end < 0 ? rest : rest.slice(0, end)).join("\n");

  /** Source and test files, and the known issues, whose text the section may quote (it names issues by their heading). */
  const sources = (): string => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (/\.(ts|tsx|mjs)$/.test(e.name)) files.push(join(dir, e.name));
      }
    };
    walk(import.meta.dirname);
    walk(join(import.meta.dirname, "../scripts"));
    return [...files.map((f) => readFileSync(f, "utf8")), doc("known-issues.md")].join("\n");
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
    const root = join(import.meta.dirname, "..");
    const files = [...section.matchAll(/`((?:docs|src|scripts)\/[\w./-]+\.(?:ts|tsx|mjs|md))`/g)].map((m) => m[1] as string);
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) expect(existsSync(join(root, f)), f).toBe(true);
  });
});
