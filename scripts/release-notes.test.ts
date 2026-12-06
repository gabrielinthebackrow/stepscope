import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "release-notes.mjs");
const CHANGELOG = `# Changelog

## 1.0.0 - 2026-12-01

- First public release.
- Step-by-step execution.

## 1.1.0

## 0.9.0

- Beta.
`;

let tmp: string;
let file: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "stepscope-release-notes-test-"));
  file = join(tmp, "CHANGELOG.md");
  writeFileSync(file, CHANGELOG);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

test("a version prints its bullets and stops at the next heading", () => {
  const r = run("1.0.0", file);
  expect(r.status).toBe(0);
  expect(r.stdout).toBe("- First public release.\n- Step-by-step execution.\n");
});

test("the last section is cut at the end of the file", () => {
  const r = run("0.9.0", file);
  expect(r.status).toBe(0);
  expect(r.stdout).toBe("- Beta.\n");
});

test("a version with no section exits 1", () => {
  const r = run("2.0.0", file);
  expect(r.status).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr).toContain("2.0.0");
});

test("a version that is only a prefix of a heading is not that section", () => {
  expect(run("1.0", file).status).toBe(1);
});

test("an empty section exits 1", () => {
  const r = run("1.1.0", file);
  expect(r.status).toBe(1);
  expect(r.stdout).toBe("");
});

test("a missing version argument or file exits 1", () => {
  expect(run().status).toBe(1);
  expect(run("1.0.0", join(tmp, "missing.md")).status).toBe(1);
});
