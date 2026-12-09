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

/** The lines under the `## 1.0.0` heading, plain or dated (`## 1.0.0 - 2026-12-01`), up to the next `## `. */
function section100(lines: string[]): string[] | undefined {
  const start = lines.findIndex((l) => /^## 1\.0\.0( - \d{4}-\d{2}-\d{2})?$/.test(l));
  if (start < 0) return undefined;
  const next = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines.slice(start + 1, next < 0 ? undefined : next);
}

// The release notes (decision Q15) and the update dialog are cut from the 1.0.0 section of the changelog.
describe("CHANGELOG", () => {
  test("has a 1.0.0 section with at least one bullet", () => {
    const section = section100(readFileSync("CHANGELOG.md", "utf8").split(/\r?\n/));
    expect(section).toBeDefined();
    expect(section?.some((l) => l.startsWith("- "))).toBe(true);
  });

  test("a heading with the publication date is the 1.0.0 section too (A8)", () => {
    expect(section100(["# Changelog", "", "## 1.0.0 - 2026-12-01", "", "- First.", "", "## 0.9.0", "- Old."])).toEqual(["", "- First.", ""]);
  });

  test("another version or a malformed date is not the 1.0.0 section", () => {
    expect(section100(["## 1.0.1", "- x", "## 1.0.0 - soon", "- y"])).toBeUndefined();
  });
});
