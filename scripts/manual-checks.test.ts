import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const DOC = readFileSync(join(ROOT, "docs", "manual-checks.md"), "utf8");

/** The text of the "## " section whose heading contains `title`, up to the next "## " heading. */
function section(title: string): string {
  const parts = DOC.split(/^## /m).slice(1);
  const found = parts.find((part) => part.split("\n", 1)[0].includes(title));
  expect(found, `no "## ${title}" section`).toBeDefined();
  return found as string;
}

describe("docs/manual-checks.md", () => {
  test("describes every E2E spec", () => {
    const specs = readdirSync(join(ROOT, "e2e")).filter((name) => name.endsWith(".spec.mjs"));
    expect(specs.length).toBeGreaterThan(0);
    for (const name of specs) expect(DOC, `${name} is not in docs/manual-checks.md`).toContain(name);
  });

  test("has the fixed headings", () => {
    for (const heading of ["Run and editor", "Top bar and updates", "Console and panels"]) section(heading);
  });

  test("the macOS section names Cmd+Q, the Dock Quit and a detached child", () => {
    const mac = section("macOS");
    expect(mac).toContain("Cmd+Q");
    expect(mac).toContain("Dock");
    expect(mac).toContain("detached");
  });
});
