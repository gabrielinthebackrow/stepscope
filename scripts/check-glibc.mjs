// Reports the highest glibc version the ELF files of a tree need (PRD criterion 9): an installer built on a
// newer distribution than the oldest supported one fails to load there ("version `GLIBC_2.44' not found").
// Usage: node scripts/check-glibc.mjs <directory> [--max 2.35]
// Runs `objdump -T` on every ELF file and takes the highest (GLIBC_x.y) (GLIBC_PRIVATE has no number: skipped).
// Exit 1 and a line "<file>: GLIBC_x.y" for each file above --max. Without --max it only reports.
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** A glibc version as given on the command line: `2.35`. */
export const GLIBC_VERSION = /^\d+\.\d+$/;

/** Milliseconds `objdump` may take for one file. */
const OBJDUMP_TIMEOUT_MS = 60_000;

/** True when the file starts with the ELF magic. */
function isElf(path) {
  const fd = openSync(path, "r");
  try {
    const magic = Buffer.alloc(4);
    return readSync(fd, magic, 0, 4, 0) === 4 && magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
  } finally {
    closeSync(fd);
  }
}

/** Regular files under `dir`. Symlinks are not followed (a loop would never end): the target is checked where it lives. */
function regularFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? regularFiles(path) : e.isFile() ? [path] : [];
  });
}

/** The `[major, minor]` pairs of every GLIBC_x.y in `objdump -T` of `file`; none for a file without dynamic symbols. */
function glibcVersions(file) {
  const run = spawnSync("objdump", ["-T", file], { encoding: "utf8", maxBuffer: 1 << 30, timeout: OBJDUMP_TIMEOUT_MS });
  if (run.error) throw new Error(`objdump failed on ${file}: ${run.error.message}`);
  // A static executable has no dynamic symbol table: objdump says so and exits 1. It needs no glibc.
  if (run.status !== 0 && !run.stderr.includes("not a dynamic object")) {
    throw new Error(`objdump failed on ${file}: ${run.stderr.trim()}`);
  }
  // `(GLIBC_x.y)` is how a symbol line names its version; the header holds the file path, which may contain "GLIBC_9.99".
  return [...run.stdout.matchAll(/\(GLIBC_(\d+)\.(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

const compare = (a, b) => a[0] - b[0] || a[1] - b[1];
const format = ([major, minor]) => `${major}.${minor}`;

/**
 * Highest glibc version needed by the ELF files under `dir` (`highest`, undefined when none needs glibc) and
 * the files above `max` (`over`, each `{ file, version }`; empty without `max`). Throws when objdump fails.
 */
export function checkGlibc(dir, max) {
  if (max !== undefined && !GLIBC_VERSION.test(max)) throw new Error(`the glibc limit "${max}" is not x.y (for example 2.35)`);
  const limit = max === undefined ? undefined : max.split(".").map(Number);
  let highest;
  const over = [];
  for (const file of regularFiles(dir).filter(isElf)) {
    const top = glibcVersions(file).sort(compare).at(-1);
    if (!top) continue;
    if (!highest || compare(top, highest) > 0) highest = top;
    if (limit && compare(top, limit) > 0) over.push({ file, version: format(top) });
  }
  return { highest: highest && format(highest), over };
}

// realpath: a script started through a symlinked path must not skip the checks silently.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = args.indexOf("--max");
  const max = flag < 0 ? undefined : args.splice(flag, 2)[1];
  if (args.length !== 1 || (flag >= 0 && !GLIBC_VERSION.test(max ?? ""))) {
    console.error("usage: node scripts/check-glibc.mjs <directory> [--max 2.35]");
    process.exit(2);
  }
  const { highest, over } = checkGlibc(args[0], max);
  console.log(`highest glibc needed under ${args[0]}: ${highest ? `GLIBC_${highest}` : "none"}`);
  for (const { file, version } of over) console.log(`${file}: GLIBC_${version} (above ${max})`);
  process.exit(over.length > 0 ? 1 : 0);
}
