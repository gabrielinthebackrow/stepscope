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
