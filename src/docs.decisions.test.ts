// The PRD and TDD texts that the approved decisions Q8 and Q17 of "Steps 6 and 7" amend (docs/plan-next-steps.md).
import { readFileSync } from "node:fs";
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
