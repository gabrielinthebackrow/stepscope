// Downloads python-build-standalone CPython 3.13 (install_only_stripped) into
// src-tauri/resources/python (TDD 5.2).
// Usage: node scripts/fetch-python.mjs [target-triple]
// Without an argument the triple is TAURI_ENV_TARGET_TRIPLE (set by `tauri build --target`), then the one of the
// current machine. Every build bundles the python-build-standalone release PBS_RELEASE, bumped by hand
// (docs/known-issues.md); the archive is checked against the SHA256SUMS of that release.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The python-build-standalone release every build bundles. Bump it by hand, then check the Python it brings. */
export const PBS_RELEASE = "20261201";
const DOWNLOADS = "https://github.com/astral-sh/python-build-standalone/releases/download";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "resources", "python");
const MARKER = join(OUT, ".stepscope-asset");

const TRIPLES = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
};

/**
 * Tauri bundles symlinks as full copies. The archive aliases the interpreter (python,
 * python3 -> python3.13) and libpython (libpython3.13.so -> .so.1.0), which would store those
 * 30 MB files several times in the installer (PRD N7). Symlinks to big files are removed:
 * the app starts bin/python3.13 (see pyenv::bundled_python). Small aliases are harmless.
 */
function dropBigAliases(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (lstatSync(path).isSymbolicLink()) {
      const target = statSync(path, { throwIfNoEntry: false });
      if (target?.isFile() && target.size > 1_000_000) rmSync(path);
    } else if (lstatSync(path).isDirectory()) {
      dropBigAliases(path);
    }
  }
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** The URL folder of the assets and of SHA256SUMS of a release. */
export function assetUrlPrefix(release) {
  return `${DOWNLOADS}/${release}`;
}

/** The target triple: the argument, else TAURI_ENV_TARGET_TRIPLE, else the current machine. */
export function selectTriple(arg, env = process.env, platform = process.platform, arch = process.arch) {
  const triple = arg ?? env.TAURI_ENV_TARGET_TRIPLE ?? TRIPLES[`${platform}-${arch}`];
  if (!triple) throw new Error(`no default target for ${platform}-${arch}, pass a triple`);
  return triple;
}

export function verifyChecksum(data, sha, asset) {
  if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error(`checksum mismatch for ${asset}`);
}

/** `[sha256, name]` of the CPython 3.13 install_only_stripped asset of `tag` and `triple` in a SHA256SUMS text. */
export function selectAsset(sums, tag, triple) {
  const suffix = `+${tag}-${triple}-install_only_stripped.tar.gz`;
  const entry = sums
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name?.startsWith("cpython-3.13.") && name.endsWith(suffix));
  if (!entry) throw new Error(`no CPython 3.13 install_only_stripped asset for ${triple} in release ${tag}`);
  return entry;
}

/** True when the marker file says `asset` is the Python already in place. */
export function isInstalled(asset, marker = MARKER) {
  return existsSync(marker) && readFileSync(marker, "utf8") === asset;
}

async function main() {
  const triple = selectTriple(process.argv[2]);

  const prefix = assetUrlPrefix(PBS_RELEASE);
  const sums = await (await get(`${prefix}/SHA256SUMS`)).text();
  const [sha, asset] = selectAsset(sums, PBS_RELEASE, triple);

  if (isInstalled(asset)) {
    dropBigAliases(OUT);
    console.log(`python already present: ${asset}`);
    return;
  }

  // Same filesystem as OUT, so the final rename works.
  mkdirSync(dirname(OUT), { recursive: true });
  const tmp = mkdtempSync(join(dirname(OUT), ".fetch-python-"));
  try {
    console.log(`downloading ${asset}`);
    const data = Buffer.from(await (await get(`${prefix}/${encodeURIComponent(asset)}`)).arrayBuffer());
    verifyChecksum(data, sha, asset);
    writeFileSync(join(tmp, "python.tar.gz"), data);
    // Relative names: GNU tar (Git Bash on Windows) reads "D:\..." as host:file.
    execFileSync("tar", ["-xzf", "python.tar.gz"], { cwd: tmp });
    rmSync(OUT, { recursive: true, force: true });
    renameSync(join(tmp, "python"), OUT);
    dropBigAliases(OUT);
    writeFileSync(MARKER, asset);
    console.log(`python ready in ${OUT}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
