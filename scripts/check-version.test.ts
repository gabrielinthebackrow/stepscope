import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = join(import.meta.dirname, "check-version.mjs");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stepscope-check-version-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A tree with the five version files; `v` gives the version of each file (default 1.0.0). */
function tree(v: Partial<Record<"pkg" | "lock" | "cargo" | "cargoLock" | "tauri", string>> = {}) {
  const w = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const d = (k: keyof typeof v) => v[k] ?? "1.0.0";
  w("package.json", JSON.stringify({ name: "stepscope", version: d("pkg") }));
  w(
    "package-lock.json",
    JSON.stringify({
      name: "stepscope",
      version: d("lock"),
      lockfileVersion: 3,
      packages: { "": { name: "stepscope", version: d("lock") }, "node_modules/other": { version: "9.9.9" } },
    }),
  );
  w("src-tauri/Cargo.toml", `[package]\nname = "stepscope"\nversion = "${d("cargo")}"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1" }\n`);
  w(
    "src-tauri/Cargo.lock",
    `version = 4\n\n[[package]]\nname = "serde"\nversion = "9.9.9"\n\n[[package]]\nname = "stepscope"\nversion = "${d("cargoLock")}"\ndependencies = [\n "serde",\n]\n`,
  );
  w("src-tauri/tauri.conf.json", JSON.stringify({ productName: "Stepscope", version: d("tauri") }));
}

function check(tag: string) {
  const r = spawnSync(process.execPath, [SCRIPT, tag, root], { encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe("check-version (RS1)", () => {
  test("every file at 1.0.0 and the tag v1.0.0: exit 0", () => {
    tree();
    expect(check("v1.0.0").status).toBe(0);
  });

  test("a tag that differs from the files: exit 1", () => {
    tree();
    const r = check("v1.0.1");
    expect(r.status).toBe(1);
    expect(r.out).toContain("1.0.1");
  });

  test.each([
    ["package.json", { pkg: "0.1.0" }],
    ["package-lock.json", { lock: "0.1.0" }],
    ["src-tauri/Cargo.toml", { cargo: "0.1.0" }],
    ["src-tauri/Cargo.lock", { cargoLock: "0.1.0" }],
    ["src-tauri/tauri.conf.json", { tauri: "0.1.0" }],
  ] as const)("%s at 0.1.0: exit 1 and the file is named", (file, v) => {
    tree(v);
    const r = check("v1.0.0");
    expect(r.status).toBe(1);
    expect(r.out).toContain(file);
  });

  test("a missing file: exit 1", () => {
    tree();
    rmSync(join(root, "src-tauri", "Cargo.lock"));
    const r = check("v1.0.0");
    expect(r.status).toBe(1);
    expect(r.out).toContain("Cargo.lock");
  });

  test("a tag without the v prefix: exit 1", () => {
    tree();
    expect(check("1.0.0").status).toBe(1);
  });
});
