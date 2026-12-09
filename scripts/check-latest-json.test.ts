import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = join(import.meta.dirname, "check-latest-json.mjs");
const PLATFORMS = ["windows-x86_64", "darwin-aarch64", "darwin-x86_64", "linux-x86_64"];

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stepscope-check-latest-json-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Entry = { url?: string; signature?: string };

/** A complete latest.json (plus the per-installer keys tauri-action adds) with `change` applied. */
function latest(change: (doc: { version?: string; platforms: Record<string, Entry> }) => void = () => undefined) {
  const doc: { version?: string; platforms: Record<string, Entry> } = {
    version: "1.0.0",
    platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { url: `https://github.com/o/r/releases/download/v1.0.0/${p}.bin`, signature: `sig-${p}` }])),
  };
  doc.platforms["linux-x86_64-appimage"] = { ...doc.platforms["linux-x86_64"] };
  change(doc);
  return doc;
}

function check(doc: unknown) {
  const file = join(dir, "latest.json");
  writeFileSync(file, typeof doc === "string" ? doc : JSON.stringify(doc));
  const r = spawnSync("node", [SCRIPT, file], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe("check-latest-json", () => {
  test("a complete file passes", () => {
    const r = check(latest());
    expect(r.out).toContain("every platform has a signed https URL");
    expect(r.code).toBe(0);
  });

  test("a file without linux-x86_64 fails naming it", () => {
    const r = check(latest((d) => delete d.platforms["linux-x86_64"]));
    expect(r.code).toBe(1);
    expect(r.out).toContain("linux-x86_64");
  });

  test("an empty or missing signature fails naming the platform", () => {
    const empty = check(latest((d) => (d.platforms["darwin-aarch64"]!.signature = "  ")));
    expect(empty.code).toBe(1);
    expect(empty.out).toContain("darwin-aarch64");
    expect(empty.out).toContain("signature");
    const missing = check(latest((d) => delete d.platforms["windows-x86_64"]!.signature));
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("windows-x86_64");
  });

  test("a URL that is not https fails naming the platform", () => {
    const r = check(latest((d) => (d.platforms["darwin-x86_64"]!.url = "http://example.com/x")));
    expect(r.code).toBe(1);
    expect(r.out).toContain("darwin-x86_64");
    expect(r.out).toContain("https");
  });

  test("the manifest of dry run 48380280405 (GitHub API URLs) fails naming every platform", () => {
    const manifest = readFileSync(join(import.meta.dirname, "fixtures", "latest-dry-run-48380280405.json"), "utf8");
    const r = check(manifest);
    expect(r.code).toBe(1);
    for (const p of PLATFORMS) expect(r.out).toContain(`${p}: url uses the rate-limited GitHub API`);
  });

  test("a missing version fails", () => {
    const r = check(latest((d) => delete d.version));
    expect(r.code).toBe(1);
    expect(r.out).toContain("version");
  });

  test("a file that is not JSON fails", () => {
    expect(check("not json").code).toBe(1);
  });

  test("without a file argument it prints the usage and fails", () => {
    const r = spawnSync("node", [SCRIPT], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("usage");
  });
});
