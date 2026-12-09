import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = join(import.meta.dirname, "latest-json-urls.mjs");
const FIXTURE = join(import.meta.dirname, "fixtures", "latest-dry-run-48380280405.json");
const REPO = "gabrielinthebackrow/stepscope";
const API = `https://api.github.com/repos/${REPO}/releases/assets`;

// Asset id -> name of the dry run 48380280405 release, in the shape of `gh release view --json assets`.
const NAMES: Record<string, string> = {
  "856811020": "Stepscope_1.0.0_amd64.AppImage",
  "856810504": "Stepscope_1.0.0_amd64.deb",
  "856810771": "Stepscope-1.0.0-1.x86_64.rpm",
  "856814089": "Stepscope_1.0.0_x64-setup.exe",
  "856848267": "Stepscope_aarch64.app.tar.gz",
  "856868147": "Stepscope_x64.app.tar.gz",
};
const assets = (names = NAMES) => ({
  assets: Object.entries(names).map(([id, name]) => ({
    apiUrl: `${API}/${id}`,
    id: `RA_node${id}`,
    name,
    url: `https://github.com/${REPO}/releases/download/untagged-abc/${name}`,
  })),
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stepscope-latest-json-urls-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function rewrite(manifest: string, assetList: unknown, tag = "dry-run-48380280405") {
  const latest = join(dir, "latest.json");
  const list = join(dir, "assets.json");
  writeFileSync(latest, manifest);
  writeFileSync(list, JSON.stringify(assetList));
  const r = spawnSync("node", [SCRIPT, latest, list, REPO, tag], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr, text: readFileSync(latest, "utf8") };
}

describe("latest-json-urls", () => {
  test("every platform url becomes the github.com download URL of its asset name", () => {
    const original = JSON.parse(readFileSync(FIXTURE, "utf8"));
    const r = rewrite(readFileSync(FIXTURE, "utf8"), assets());
    expect(r.code).toBe(0);
    const doc = JSON.parse(r.text);
    const base = `https://github.com/${REPO}/releases/download/dry-run-48380280405`;
    expect(Object.keys(doc.platforms)).toEqual(Object.keys(original.platforms));
    expect(doc.platforms["linux-x86_64"].url).toBe(`${base}/Stepscope_1.0.0_amd64.AppImage`);
    expect(doc.platforms["linux-x86_64-deb"].url).toBe(`${base}/Stepscope_1.0.0_amd64.deb`);
    expect(doc.platforms["linux-x86_64-rpm"].url).toBe(`${base}/Stepscope-1.0.0-1.x86_64.rpm`);
    expect(doc.platforms["windows-x86_64"].url).toBe(`${base}/Stepscope_1.0.0_x64-setup.exe`);
    expect(doc.platforms["windows-x86_64-nsis"].url).toBe(`${base}/Stepscope_1.0.0_x64-setup.exe`);
    expect(doc.platforms["darwin-aarch64"].url).toBe(`${base}/Stepscope_aarch64.app.tar.gz`);
    expect(doc.platforms["darwin-x86_64-app"].url).toBe(`${base}/Stepscope_x64.app.tar.gz`);
    for (const [key, entry] of Object.entries<{ url: string; signature: string }>(doc.platforms)) {
      expect(entry.url, key).not.toContain("api.github.com");
      expect(entry.signature, key).toBe(original.platforms[key].signature);
    }
    expect(doc.version).toBe(original.version);
    expect(doc.pub_date).toBe(original.pub_date);
  });

  test("an id that is not among the assets fails naming the platform and leaves the file unchanged", () => {
    const { "856868147": _gone, ...rest } = NAMES;
    const r = rewrite(readFileSync(FIXTURE, "utf8"), assets(rest));
    expect(r.code).toBe(1);
    expect(r.out).toContain("darwin-x86_64: no asset with id 856868147");
    expect(r.text).toBe(readFileSync(FIXTURE, "utf8"));
  });

  test("a url that is already a direct download is kept", () => {
    const direct = `https://github.com/${REPO}/releases/download/v1.0.0/a.AppImage`;
    const manifest = JSON.stringify({ version: "1.0.0", platforms: { "linux-x86_64": { url: direct, signature: "s" } } });
    const r = rewrite(manifest, assets());
    expect(r.code).toBe(0);
    expect(JSON.parse(r.text).platforms["linux-x86_64"].url).toBe(direct);
  });

  test("a file that is not JSON fails", () => {
    expect(rewrite("not json", assets()).code).toBe(1);
  });

  test("without all four arguments it prints the usage and fails", () => {
    const r = spawnSync("node", [SCRIPT], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("usage");
  });
});
