import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { assetUrlPrefix, isInstalled, PBS_RELEASE, selectAsset, selectTriple, verifyChecksum } from "./fetch-python.mjs";

describe("selectTriple", () => {
  test("TAURI_ENV_TARGET_TRIPLE wins over the host platform", () => {
    const env = { TAURI_ENV_TARGET_TRIPLE: "x86_64-apple-darwin" };
    expect(selectTriple(undefined, env, "darwin", "arm64")).toBe("x86_64-apple-darwin");
  });

  test("an explicit argument wins over the environment", () => {
    const env = { TAURI_ENV_TARGET_TRIPLE: "x86_64-apple-darwin" };
    expect(selectTriple("aarch64-apple-darwin", env, "linux", "x64")).toBe("aarch64-apple-darwin");
  });

  test("without either, the triple of the host is used", () => {
    expect(selectTriple(undefined, {}, "linux", "x64")).toBe("x86_64-unknown-linux-gnu");
  });

  test("an unknown host without an override throws", () => {
    expect(() => selectTriple(undefined, {}, "freebsd", "x64")).toThrow(/no default target/);
  });
});

describe("verifyChecksum", () => {
  const data = Buffer.from("archive");
  const sha = createHash("sha256").update(data).digest("hex");

  test("a matching checksum passes", () => {
    expect(() => verifyChecksum(data, sha, "a.tar.gz")).not.toThrow();
  });

  test("a mismatch throws", () => {
    expect(() => verifyChecksum(Buffer.from("tampered"), sha, "a.tar.gz")).toThrow(/checksum mismatch for a.tar.gz/);
  });
});

const TAG = "20261201";
const X64 = "x86_64-unknown-linux-gnu";
const sha = (c: string) => c.repeat(64);
const SUMS = [
  `${sha("a")}  cpython-3.13.18+${TAG}-${X64}-install_only.tar.gz`,
  `${sha("b")}  cpython-3.13.18+${TAG}-${X64}-install_only_stripped.tar.gz`,
  `${sha("c")}  cpython-3.12.9+${TAG}-${X64}-install_only_stripped.tar.gz`,
  `${sha("d")}  cpython-3.13.18+${TAG}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz`,
  `${sha("e")}  cpython-3.13.18+${TAG}-x86_64_v3-unknown-linux-gnu-install_only_stripped.tar.gz`,
  `${sha("f")}  cpython-3.13.18+20250101-${X64}-install_only_stripped.tar.gz`,
  `${sha("1")}  cpython-3.13.18+${TAG}-x86_64-apple-darwin-install_only_stripped.tar.gz`,
].join("\n");

describe("selectAsset", () => {
  test("returns the stripped 3.13 asset of the requested tag and triple", () => {
    expect(selectAsset(SUMS, TAG, X64)).toEqual([sha("b"), `cpython-3.13.18+${TAG}-${X64}-install_only_stripped.tar.gz`]);
    expect(selectAsset(SUMS, TAG, "x86_64-apple-darwin")[0]).toBe(sha("1"));
    expect(selectAsset(SUMS, TAG, "aarch64-unknown-linux-gnu")[0]).toBe(sha("d"));
  });

  test("never picks install_only, 3.12, another triple (x86_64_v3 included) or another tag", () => {
    for (const other of ["a", "c", "d", "e", "f"]) {
      expect(selectAsset(SUMS, TAG, X64)[0]).not.toBe(sha(other));
    }
    expect(selectAsset(SUMS, "20250101", X64)[0]).toBe(sha("f"));
  });

  test("throws when the triple, the tag or the 3.13 stripped asset is absent", () => {
    expect(() => selectAsset(SUMS, TAG, "aarch64-apple-darwin")).toThrow(/no CPython 3.13/);
    expect(() => selectAsset(SUMS, "20300101", X64)).toThrow(/no CPython 3.13/);
    expect(() => selectAsset(`${sha("a")}  cpython-3.12.9+${TAG}-${X64}-install_only_stripped.tar.gz`, TAG, X64)).toThrow();
  });
});

describe("isInstalled", () => {
  const dir = mkdtempSync(join(tmpdir(), "fetch-python-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("is true only when the marker names exactly this asset", () => {
    const marker = join(dir, "marker");
    expect(isInstalled("a.tar.gz", marker)).toBe(false);
    writeFileSync(marker, "a.tar.gz");
    expect(isInstalled("a.tar.gz", marker)).toBe(true);
    expect(isInstalled("b.tar.gz", marker)).toBe(false);
  });
});

describe("the pinned release (RS2)", () => {
  test("the URL prefix of the pinned release holds its tag and not latest-release", () => {
    expect(PBS_RELEASE).toMatch(/^\d{8}$/);
    const url = assetUrlPrefix(PBS_RELEASE);
    expect(url).toContain(`/releases/download/${PBS_RELEASE}`);
    expect(url).not.toContain("latest-release");
  });

  test("the script never asks which release is the latest", () => {
    expect(readFileSync(join(import.meta.dirname, "fetch-python.mjs"), "utf8")).not.toContain("latest-release");
  });
});
