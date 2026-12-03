// Downloads python-build-standalone CPython 3.13 (install_only_stripped) into
// src-tauri/resources/python (TDD 5.2).
// Usage: node scripts/fetch-python.mjs [target-triple]
// The default triple is the one of the current machine. The latest release is found through
// the astral-sh "latest-release" metadata, the archive is checked against the release SHA256SUMS.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "https://raw.githubusercontent.com/astral-sh/python-build-standalone";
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

const triple = process.argv[2] ?? TRIPLES[`${process.platform}-${process.arch}`];
if (!triple) throw new Error(`no default target for ${process.platform}-${process.arch}, pass a triple`);

const latest = await (await get(`${REPO}/latest-release/latest-release.json`)).json();
const sums = await (await get(`${latest.asset_url_prefix}/SHA256SUMS`)).text();
const suffix = `+${latest.tag}-${triple}-install_only_stripped.tar.gz`;
const entry = sums
  .split("\n")
  .map((line) => line.trim().split(/\s+/))
  .find(([, name]) => name?.startsWith("cpython-3.13.") && name.endsWith(suffix));
if (!entry) throw new Error(`no CPython 3.13 install_only_stripped asset for ${triple} in release ${latest.tag}`);
const [sha, asset] = entry;

if (existsSync(MARKER) && readFileSync(MARKER, "utf8") === asset) {
  dropBigAliases(OUT);
  console.log(`python already present: ${asset}`);
  process.exit(0);
}

// Same filesystem as OUT, so the final rename works.
mkdirSync(dirname(OUT), { recursive: true });
const tmp = mkdtempSync(join(dirname(OUT), ".fetch-python-"));
try {
  console.log(`downloading ${asset}`);
  const data = Buffer.from(await (await get(`${latest.asset_url_prefix}/${encodeURIComponent(asset)}`)).arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error(`checksum mismatch for ${asset}`);
  const archive = join(tmp, "python.tar.gz");
  writeFileSync(archive, data);
  execFileSync("tar", ["-xzf", archive, "-C", tmp]);
  rmSync(OUT, { recursive: true, force: true });
  renameSync(join(tmp, "python"), OUT);
  dropBigAliases(OUT);
  writeFileSync(MARKER, asset);
  console.log(`python ready in ${OUT}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
