// A release tag must match the app version (TDD 7, tags `v*`).
// Usage: node scripts/check-version.mjs <tag> [root]  (root defaults to the repository)
// Reads the version of package.json, package-lock.json (root entries), src-tauri/Cargo.toml, src-tauri/Cargo.lock
// (the `stepscope` entry) and src-tauri/tauri.conf.json; exits 1 when one differs from the tag without its `v`.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The version of the `[package]` table of a Cargo.toml. */
function cargoTomlVersion(text) {
  const table = text.match(/^\[package\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m);
  return table?.[1].match(/^version\s*=\s*"([^"]+)"/m)?.[1];
}

/** The version of the `stepscope` entry of a Cargo.lock. */
function cargoLockVersion(text) {
  return text.match(/^name = "stepscope"\nversion = "([^"]+)"/m)?.[1];
}

/** Version of each file, by path under the root. A file that cannot be read or has no version gives undefined. */
const FILES = {
  "package.json": (text) => JSON.parse(text).version,
  "package-lock.json": (text) => {
    const lock = JSON.parse(text);
    const [top, entry] = [lock.version, lock.packages?.[""]?.version];
    return top === entry ? top : `${top} (root entry ${entry})`;
  },
  "src-tauri/Cargo.toml": cargoTomlVersion,
  "src-tauri/Cargo.lock": cargoLockVersion,
  "src-tauri/tauri.conf.json": (text) => JSON.parse(text).version,
};

/** The problems found, one line each; none when every file has the version of the tag. */
export function checkVersion(tag, root) {
  if (!/^v[^v]/.test(tag)) return [`the tag "${tag}" does not start with "v" followed by a version`];
  const expected = tag.slice(1);
  const problems = [];
  for (const [file, read] of Object.entries(FILES)) {
    let found;
    try {
      found = read(readFileSync(join(root, file), "utf8"));
    } catch (e) {
      problems.push(`${file}: cannot read its version (${e.message})`);
      continue;
    }
    if (found !== expected) problems.push(`${file}: version ${found ?? "not found"}, the tag says ${expected}`);
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, root = ROOT] = process.argv.slice(2);
  if (!tag) {
    console.error("usage: node scripts/check-version.mjs <tag> [root]");
    process.exit(1);
  }
  const problems = checkVersion(tag, root);
  for (const p of problems) console.error(p);
  if (!problems.length) console.log(`every version file matches ${tag}`);
  process.exit(problems.length ? 1 : 0);
}
