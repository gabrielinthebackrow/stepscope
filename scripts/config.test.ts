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

    test("the Linux smoke installs the CA certificates the updater needs", () => {
      expect(job("smoke-linux")).toMatch(/apt-get install -y --no-install-recommends [^\n]*\bca-certificates\b/);
    });

    test("every Linux smoke run starts without the env and the runtime copy", () => {
      expect(job("smoke-linux")).toContain('rm -rf "$data/env" "$data/runtime"');
    });

    test("the Windows smoke kills the app with taskkill /F and does not hide a failure", () => {
      expect(workflow).not.toContain("taskkill //");
      expect(job("smoke-windows")).toMatch(/taskkill \/F \/IM stepscope\.exe\n/);
    });
  });

  describe("the workflows (RL9, RL10)", () => {
    const files = ["ci.yml", "native.yml", "release.yml"];
    const read = (file: string) => readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    /** [name, text] of each job of a workflow file. */
    const jobsOf = (file: string) =>
      read(file)
        .split(/^jobs:\n/m)[1]
        .split(/^(?=  [a-z][a-z0-9-]*:$)/m)
        .filter((text) => /^  [a-z][a-z0-9-]*:\n/.test(text))
        .map((text) => [text.split(":")[0].trim(), text] as const);

    test.each(files)("every job of %s has timeout-minutes", (file) => {
      const jobs = jobsOf(file);
      expect(jobs.length).toBeGreaterThan(0);
      for (const [name, text] of jobs) {
        expect(text, `job ${name}`).toMatch(/^    timeout-minutes: \d+$/m);
      }
    });

    test("every action of release.yml, which holds the signing key, is pinned by a 40 character commit SHA (Q28)", () => {
      const uses = [...read("release.yml").matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((m) => m[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const action of uses) expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    });

    test("a cleanup job runs always, not for a tag, after the jobs that use the draft, and deletes the dry-run draft (RL10)", () => {
      const jobs = jobsOf("release.yml");
      const cleanup = jobs.find(([name]) => name === "cleanup")?.[1] ?? "";
      expect(cleanup).toContain("if: ${{ always() && github.ref_type != 'tag' }}");
      expect(cleanup).toContain('gh release delete "$tag" --yes');
      const needs = cleanup.match(/^    needs: \[(.*)\]$/m)?.[1].split(", ") ?? [];
      // `version` is skipped on a dry run and builds nothing: the jobs that use the draft are the ones to wait for.
      const users = jobs.map(([name]) => name).filter((name) => name !== "cleanup" && name !== "version");
      expect(needs.sort()).toEqual(users.sort());
      // Only the cleanup job deletes: a delete behind `needs.build.result == 'success'` is skipped by a failed leg.
      for (const [name, text] of jobs) if (name !== "cleanup") expect(text, `job ${name}`).not.toContain("gh release delete");
    });

    test("the tauri-driver of the e2e job has a fixed version that is part of its cache key", () => {
      const e2e = jobsOf("ci.yml").find(([name]) => name === "e2e")?.[1] ?? "";
      expect(e2e).toMatch(/^ {6}TAURI_DRIVER_VERSION: "\d+\.\d+\.\d+"$/m);
      expect(e2e).toMatch(/key: tauri-driver-.*\$\{\{ env\.TAURI_DRIVER_VERSION \}\}/);
      expect(e2e).toContain('cargo install tauri-driver --locked --version "$TAURI_DRIVER_VERSION"');
    });
  });

  test("the notices file names the licences and fonts that ship (PRD 9) and is bundled as a resource", () => {
    const notices = readFileSync(join(ROOT, "THIRD-PARTY-NOTICES.md"), "utf8");
    for (const word of ["OFL", "PSF", "Inter", "JetBrains Mono"]) expect(notices).toContain(word);
    expect(readJson("src-tauri/tauri.conf.json").bundle.resources).toContain("resources/THIRD-PARTY-NOTICES.md");
  });

  test("the notices name the five MPL-2.0 crates with their locked version, the source offer and the Apache-2.0 choice for dompurify", () => {
    const notices = readFileSync(join(ROOT, "THIRD-PARTY-NOTICES.md"), "utf8");
    const lock = readFileSync(join(ROOT, "src-tauri/Cargo.lock"), "utf8");
    for (const name of ["cssparser", "cssparser-macros", "dtoa-short", "option-ext", "selectors"]) {
      const version = lock.match(new RegExp(`name = "${name}"\\nversion = "([^"]+)"`))?.[1];
      expect(version, name).toBeDefined();
      expect(notices).toContain(`\`${name}\` ${version}`);
    }
    expect(notices).toContain("mozilla.org/MPL/2.0");
    expect(notices).toMatch(/source code of these unmodified crates is available at https:\/\/crates\.io/);
    expect(notices).toContain("`dompurify` 3.4.17 is offered under `MPL-2.0 OR Apache-2.0`: Stepscope uses it under the Apache-2.0");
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

  test.each(["deb", "rpm"])("the %s depends on the CA certificates the updater verifies servers with", (kind) => {
    expect(readJson("src-tauri/tauri.conf.json").bundle.linux[kind].depends).toContain("ca-certificates");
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
