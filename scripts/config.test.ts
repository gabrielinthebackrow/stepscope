import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");

/** A JSON file of the repository, by path under the root. */
function readJson(path: string) {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

describe("release configuration of the repository", () => {
  test("every version file is 1.0.0 (TDD 10)", () => {
    const run = spawnSync(process.execPath, [join(ROOT, "scripts", "check-version.mjs"), "v1.0.0", "."], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  test("the shared Tauri file has no bundle targets", () => {
    expect(readJson("src-tauri/tauri.conf.json").bundle).not.toHaveProperty("targets");
  });

  test.each([
    ["windows", ["nsis"]],
    ["linux", ["appimage", "deb", "rpm"]],
    ["macos", ["app", "dmg"]],
  ])("the %s file lists exactly its installers", (platform, targets) => {
    expect(readJson(`src-tauri/tauri.${platform}.conf.json`).bundle.targets).toEqual(targets);
  });

  test("the Mac app requires macOS 12.0 or later (PRD N8)", () => {
    expect(readJson("src-tauri/tauri.macos.conf.json").bundle.macOS?.minimumSystemVersion).toBe("12.0");
  });

  test("the Mac app is signed ad hoc (TDD 7)", () => {
    expect(readJson("src-tauri/tauri.macos.conf.json").bundle.macOS?.signingIdentity).toBe("-");
  });
});
