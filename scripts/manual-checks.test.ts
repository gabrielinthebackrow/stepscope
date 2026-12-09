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

  test("has the acceptance, performance, native and library sections", () => {
    for (const heading of ["Acceptance criteria", "Performance on the reference PC", "Native checks", "Libraries", "Results"]) {
      section(heading);
    }
  });

  test("names every acceptance criterion and the machines of criterion 9", () => {
    const criteria = section("Acceptance criteria");
    for (let n = 1; n <= 10; n++) expect(criteria, `criterion ${n}`).toContain(`criterion ${n}`);
    for (const text of ["Windows 11", "Ubuntu 24.04", "without Python"]) expect(criteria).toContain(text);
  });

  test("the performance section names N3 and N4 and the reference commands", () => {
    const perf = section("Performance on the reference PC");
    for (const text of ["startup", "RAM", "cargo test --release --test perf -- --ignored --nocapture", "run_bench.py"]) {
      expect(perf).toContain(text);
    }
    expect(perf).toContain("STEPSCOPE_N2_SCALE=1 npm run browser-check");
  });

  test("the update check has the second window and the no-FUSE lines", () => {
    const updates = section("Top bar and updates");
    expect(updates).toContain("Close the other Stepscope windows first");
    expect(updates).toContain("--appimage-extract-and-run");
  });

  test("the macOS section names Cmd+Q, the Dock Quit and a detached child", () => {
    const mac = section("macOS");
    expect(mac).toContain("Cmd+Q");
    expect(mac).toContain("Dock");
    expect(mac).toContain("detached");
  });
});
