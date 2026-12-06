import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const conf = JSON.parse(read("../src-tauri/tauri.conf.json"));

describe("tauri.conf.json updater", () => {
  test("release builds make updater artifacts", () => {
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
  });

  test("there is one HTTPS endpoint", () => {
    const endpoints: string[] = conf.plugins.updater.endpoints;
    expect(endpoints).toHaveLength(1);
    expect(new URL(endpoints[0]).protocol).toBe("https:");
  });

  test("pubkey is a minisign public key and not the test-only key", () => {
    const pubkey: string = conf.plugins.updater.pubkey;
    const text = Buffer.from(pubkey, "base64").toString("utf8");
    expect(text.startsWith("untrusted comment: minisign public key")).toBe(true);
    const testOnly = read("../src-tauri/tests/fixtures/updater/test-only.key.pub").trim();
    expect(pubkey.trim()).not.toBe(testOnly);
  });
});
