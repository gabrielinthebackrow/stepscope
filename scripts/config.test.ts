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

  describe("the release smoke (RL8)", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
    /** The text of one top-level job of the workflow. */
    const job = (name: string) => workflow.split(/^  (?=[a-z-]+:$)/m).find((j) => j.startsWith(`${name}:`)) ?? "";

    test.each(["smoke-linux", "smoke-windows", "smoke-macos"])("%s asserts that no Python is on the PATH", (name) => {
      expect(job(name)).toContain("command -v python3 && exit 1");
    });

    test("the Linux smoke runs in a bare ubuntu:24.04 container", () => {
      expect(job("smoke-linux")).toMatch(/container:\s+image: ubuntu:24\.04/);
    });

    test("the Linux smoke installs without Recommends, which would pull python3 in", () => {
      expect(job("smoke-linux")).toMatch(/apt-get install -y --no-install-recommends xvfb/);
    });

    test("every Linux smoke run starts without the env and the runtime copy", () => {
      expect(job("smoke-linux")).toContain('rm -rf "$data/env" "$data/runtime"');
    });

    test("the Windows smoke kills the app with taskkill /F and does not hide a failure", () => {
      expect(workflow).not.toContain("taskkill //");
      expect(job("smoke-windows")).toMatch(/taskkill \/F \/IM stepscope\.exe\n/);
    });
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

  test("release builds make updater artifacts", () => {
    expect(readJson("src-tauri/tauri.conf.json").bundle.createUpdaterArtifacts).toBe(true);
  });

  test("the updater has one HTTPS endpoint", () => {
    const endpoints: string[] = readJson("src-tauri/tauri.conf.json").plugins.updater.endpoints;
    expect(endpoints).toHaveLength(1);
    expect(new URL(endpoints[0]).protocol).toBe("https:");
  });

  test("the updater pubkey is a minisign public key and not the test-only key", () => {
    const pubkey: string = readJson("src-tauri/tauri.conf.json").plugins.updater.pubkey;
    const text = Buffer.from(pubkey, "base64").toString("utf8");
    expect(text.startsWith("untrusted comment: minisign public key")).toBe(true);
    const testOnly = readFileSync(join(ROOT, "src-tauri/tests/fixtures/updater/test-only.key.pub"), "utf8").trim();
    expect(pubkey.trim()).not.toBe(testOnly);
  });
});
