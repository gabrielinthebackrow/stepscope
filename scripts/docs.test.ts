import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (...path: string[]): string => readFileSync(join(ROOT, ...path), "utf8");

// docs/plan-next-steps.md is the work log: it quotes the stale phrases it asked to remove.
const DOCS = readdirSync(join(ROOT, "docs"))
  .filter((name) => name.endsWith(".md") && name !== "plan-next-steps.md")
  .map((name) => ({ name, text: read("docs", name) }));

describe("stale texts in docs/", () => {
  test.each([
    "there is none yet",
    "No CI job is defined",
    "Planned with WebdriverIO",
    "sleep 300",
    "pacman",
    "| grep ",
  ])("no document says %j", (phrase) => {
    const found = DOCS.filter((d) => d.text.includes(phrase)).map((d) => d.name);
    expect(found).toEqual([]);
  });

  test("manual-checks.md gives the Windows path of a venv python", () => {
    expect(read("docs", "manual-checks.md")).toContain("Scripts\\python.exe");
  });

  test("known-issues.md has the entries for the tracer limits on 3.12 and 3.14", () => {
    const text = read("docs", "known-issues.md");
    expect(text).toContain("LOCALS_WRITE_BACK_BUG");
    expect(text).toContain("sys.monitoring.use_tool_id(4");
  });
});

// The updater test (A6) and the publication of 1.0.0 (A8) are done by hand from this page.
describe("docs/release.md", () => {
  test.each(["prepare-update-test.mjs", "check-version.mjs", "check-latest-json.mjs", "latest.json"])("mentions %s", (name) => {
    expect(read("docs", "release.md")).toContain(name);
  });
});

// TDD 4.2 lists the default exclusions of the tracer (`DEFAULT_EXCLUDES`).
describe("docs/TDD.md", () => {
  test("the default exclusions include dist-packages", () => {
    const line = read("docs", "TDD.md").split("\n").find((l) => l.includes("Le esclusioni predefinite")) ?? "";
    expect(line).toContain("dist-packages");
  });
});

describe("contract comments", () => {
  test("src/trace/types.ts says install_update restarts the app", () => {
    const text = read("src", "trace", "types.ts");
    const line = text.split("\n").find((l) => l.includes("Downloads the update, checks its signature")) ?? "";
    expect(line).toMatch(/restarts the app/);
    expect(line).not.toMatch(/does not restart|Does not restart/);
  });
});
