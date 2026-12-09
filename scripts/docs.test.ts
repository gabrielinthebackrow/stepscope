import { execFileSync } from "node:child_process";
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

  // prepare-update-test.mjs runs `cargo update --offline`, which needs the registry cached by `cargo fetch`.
  test("the A6 section lists what prepare-update-test.mjs needs", () => {
    const a6 = read("docs", "release.md").split(/^## /m).find((part) => part.startsWith("A6")) ?? "";
    expect(a6).toContain("cargo fetch");
    expect(a6).toContain("npm ci");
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
    const line = text.split("\n").find((l) => l.includes("Downloads the update the user confirmed")) ?? "";
    expect(line).toMatch(/restarts the app/);
    expect(line).not.toMatch(/does not restart|Does not restart/);
  });
});

// The lane-end status sections of step 8 lanes 1 and 11 were missing from the plan.
describe("docs/plan-next-steps.md status sections", () => {
  test.each([
    "## Step 8 lane 1 viz, export and top bar: status and candidates",
    "## Step 8 lane 11 session restore: status and candidates",
  ])("has the heading %j", (heading) => {
    expect(read("docs", "plan-next-steps.md").split("\n")).toContain(heading);
  });
});

describe("README development note", () => {
  // `cargo test --test packages` copies the bundled Python 14 times: about 1.4 GB of temp space per run.
  test("says how much temporary space the Rust tests need and to set TMPDIR", () => {
    const text = read("README.md");
    const note = text.split(/^## /m).find((part) => part.startsWith("Development")) ?? "";
    expect(note).toContain("TMPDIR");
    expect(note).toContain("1.5 GB");
  });
});

describe("the N1 perf test command", () => {
  // perf.rs refuses a debug build, so every line that runs it must say --release.
  test("no tracked file runs --test perf without --release", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
      .split("\0")
      .filter((f) => f !== "" && f !== "scripts/docs.test.ts" && !f.includes("node_modules/") && !/\.(png|ico|icns|woff2?|ttf)$/.test(f));
    const bad: string[] = [];
    for (const f of files) {
      read(f)
        .split("\n")
        .forEach((line, i) => {
          if (line.includes("--test perf") && !line.includes("--release")) bad.push(`${f}:${i + 1}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
