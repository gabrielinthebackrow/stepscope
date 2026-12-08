// Syncs the tracer (run.py and stepscope_tracer, without caches) into
// src-tauri/resources/tracer, where Tauri bundles it as a resource. Files that did not change
// are left alone, so the build is not invalidated on every run. THIRD-PARTY-NOTICES.md is copied
// next to it (src-tauri/resources/THIRD-PARTY-NOTICES.md) for the same reason (PRD 9).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "tracer");
const OUT = join(ROOT, "src-tauri", "resources", "tracer");

/** Relative paths of the files to copy. */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__pycache__" ? [] : sources(path);
    return entry.name.endsWith(".py") ? [relative(SRC, path)] : [];
  });
}

/** Relative paths of every file under dir. */
function existing(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? existing(path) : [relative(OUT, path)];
  });
}

const wanted = [...sources(join(SRC, "stepscope_tracer")), "run.py"].sort();
for (const file of existing(OUT)) {
  if (!wanted.includes(file)) rmSync(join(OUT, file));
}
for (const file of wanted) {
  const data = readFileSync(join(SRC, file));
  const dest = join(OUT, file);
  if (existsSync(dest) && readFileSync(dest).equals(data)) continue;
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, data);
}
const notices = readFileSync(join(ROOT, "THIRD-PARTY-NOTICES.md"));
const noticesOut = join(ROOT, "src-tauri", "resources", "THIRD-PARTY-NOTICES.md");
if (!existsSync(noticesOut) || !readFileSync(noticesOut).equals(notices)) writeFileSync(noticesOut, notices);
console.log(`tracer synced to ${OUT}`);
