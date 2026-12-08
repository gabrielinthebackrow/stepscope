import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { checkGlibc } from "./check-glibc.mjs";

// The tests need an ELF that links glibc and objdump: a Linux host.
describe.skipIf(process.platform !== "linux")("checkGlibc", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "stepscope-check-glibc-test-"));
    mkdirSync(join(tmp, "tree", "usr", "bin"), { recursive: true });
    copyFileSync("/bin/sh", join(tmp, "tree", "usr", "bin", "sh"));
    // Not ELF files: they must be skipped, not handed to objdump.
    writeFileSync(join(tmp, "tree", "readme.txt"), "GLIBC_9.99");
    writeFileSync(join(tmp, "tree", "empty"), "");
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  /** The highest GLIBC_x.y that /bin/sh needs, read here with objdump and sort -V. */
  function shNeeds(): [number, number] {
    const out = execFileSync("objdump", ["-T", "/bin/sh"], { encoding: "utf8" });
    const versions = [...out.matchAll(/GLIBC_(\d+)\.(\d+)/g)].map((m): [number, number] => [Number(m[1]), Number(m[2])]);
    return versions.reduce((a, b) => (b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a));
  }

  test("a tree needing more than max is reported with the file and its version", () => {
    const [major, minor] = shNeeds();
    const result = checkGlibc(join(tmp, "tree"), `${major}.${minor - 1}`);
    expect(result.highest).toBe(`${major}.${minor}`);
    expect(result.over).toEqual([{ file: join(tmp, "tree", "usr", "bin", "sh"), version: `${major}.${minor}` }]);
  });

  test("a tree needing exactly max passes", () => {
    const [major, minor] = shNeeds();
    expect(checkGlibc(join(tmp, "tree"), `${major}.${minor}`).over).toEqual([]);
  });

  test("a binary under a folder named GLIBC_9.99 is not reported as that version", () => {
    mkdirSync(join(tmp, "tree", "GLIBC_9.99"));
    copyFileSync("/bin/sh", join(tmp, "tree", "GLIBC_9.99", "sh"));
    const [major, minor] = shNeeds();
    expect(checkGlibc(join(tmp, "tree")).highest).toBe(`${major}.${minor}`);
  });

  test.each(["2,35", "2", "2.35.1", "", "x.y"])("a max of %j is refused instead of comparing NaN", (max) => {
    expect(() => checkGlibc(join(tmp, "tree"), max)).toThrow(/x\.y/);
  });

  test("the CLI exits 1 naming the file and version above --max, and 0 otherwise", () => {
    const [major, minor] = shNeeds();
    const script = join(import.meta.dirname, "check-glibc.mjs");
    const low = spawnSync("node", [script, join(tmp, "tree"), "--max", `${major}.${minor - 1}`], { encoding: "utf8" });
    expect(low.status).toBe(1);
    expect(low.stdout).toContain(`${join(tmp, "tree", "usr", "bin", "sh")}: GLIBC_${major}.${minor}`);
    const ok = spawnSync("node", [script, join(tmp, "tree"), "--max", `${major}.${minor}`], { encoding: "utf8" });
    expect(ok.status).toBe(0);
  });
});
