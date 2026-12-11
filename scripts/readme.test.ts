import { spawnSync } from "node:child_process";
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

describe("README release page", () => {
  const releaseYml = readFileSync(".github/workflows/release.yml", "utf8");

  test("names the glibc minimum that release.yml enforces on the AppImage (--glibc-max)", () => {
    const max = releaseYml.match(/--glibc-max (\d+\.\d+)/)?.[1];
    expect(max).toBeDefined();
    expect(readme).toContain(`glibc ${max} or newer (Ubuntu 22.04, Debian 12, Fedora 36 and later)`);
  });

  test("does not offer the AppImage for any distribution", () => {
    expect(readme).not.toMatch(/any distribution/i);
  });

  test("is not marked as in development", () => {
    expect(readme).not.toMatch(/in development/i);
  });

  test("links the latest release", () => {
    expect(readme).toContain("](https://github.com/gabrielinthebackrow/stepscope/releases/latest)");
  });

  test("links the third-party notices", () => {
    expect(readme).toContain("](THIRD-PARTY-NOTICES.md)");
  });

  test("gives an install line for every distribution of the rpm row", () => {
    const row = readme.split("\n").find((l) => l.startsWith("|") && l.includes("`.rpm`")) ?? "";
    const installers: Record<string, string> = { Fedora: "dnf install ./Stepscope*.rpm", openSUSE: "zypper install ./Stepscope*.rpm" };
    const named = Object.keys(installers).filter((distro) => row.includes(distro));
    expect(named.length).toBeGreaterThan(0);
    for (const distro of named) expect(readme, distro).toContain(installers[distro]);
  });
});

// The release notes (decision Q15) and the update dialog are cut from the 1.0.0 section of the changelog.
describe("CHANGELOG", () => {
  test("has a 1.0.0 section that release-notes.mjs cuts, with at least one bullet", () => {
    const run = spawnSync(process.execPath, ["scripts/release-notes.mjs", "1.0.0", "CHANGELOG.md"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.split("\n").some((l) => l.startsWith("- "))).toBe(true);
  });

  test("the 1.0.0 heading is plain or carries the publication date (A8)", () => {
    expect(readFileSync("CHANGELOG.md", "utf8")).toMatch(/^## 1\.0\.0( - \d{4}-\d{2}-\d{2})?$/m);
  });
});
