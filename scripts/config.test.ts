import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");

describe("release configuration of the repository", () => {
  test("every version file is 1.0.0 (TDD 10)", () => {
    const run = spawnSync(process.execPath, [join(ROOT, "scripts", "check-version.mjs"), "v1.0.0", "."], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });
});
