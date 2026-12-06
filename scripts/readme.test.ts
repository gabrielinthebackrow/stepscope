import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const readme = readFileSync("README.md", "utf8");

// The builds are not signed (PRD section 9): the README is where a student learns how to get past the warnings.
describe("README install guide", () => {
  test.each([
    ["Run anyway", "the Windows SmartScreen step"],
    ["Open Anyway", "the first open on macOS"],
    ["libfuse2t64", "the FUSE 2 package of the AppImage on Ubuntu 24.04"],
    ["--appimage-extract-and-run", "the AppImage without FUSE"],
    ["apt install", "the deb"],
    ["dnf install", "the rpm"],
    ["telemetry", "the update check is the only connection"],
  ])("mentions %s (%s)", (text) => {
    expect(readme).toContain(text);
  });
});

// The release notes (decision Q15) and the update dialog are cut from the 1.0.0 section of the changelog.
describe("CHANGELOG", () => {
  test("has a 1.0.0 section with at least one bullet", () => {
    const lines = readFileSync("CHANGELOG.md", "utf8").split(/\r?\n/);
    const start = lines.findIndex((l) => l === "## 1.0.0");
    expect(start).toBeGreaterThanOrEqual(0);
    const next = lines.findIndex((l, i) => i > start && l.startsWith("## "));
    const section = lines.slice(start + 1, next < 0 ? undefined : next);
    expect(section.some((l) => l.startsWith("- "))).toBe(true);
  });
});
