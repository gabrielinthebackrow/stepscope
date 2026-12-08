// Regenerates the package tables of THIRD-PARTY-NOTICES.md (PRD 9, decision Q25) from `cargo metadata` and
// package-lock.json: only the packages that ship in the app (Rust normal dependencies of src-tauri, npm packages
// that are not dev-only). Everything outside the markers is written by hand.
// Usage: node scripts/notices.mjs   (rewrites the file; lists on stderr the packages with no permissive licence, except the accepted MPL-2.0 crates)
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BEGIN = "<!-- BEGIN GENERATED PACKAGES -->";
const END = "<!-- END GENERATED PACKAGES -->";
const COPYLEFT = /GPL|MPL|EPL|CDDL/;
// MPL-2.0 crates accepted by the user (Q25, 8/12 coordinator decision): unmodified transitive crates of Tauri.
const ACCEPTED_MPL = new Set(["cssparser", "cssparser-macros", "dtoa-short", "option-ext", "selectors"]);

/** Rows `{ name, version, license }` of the Rust crates the app links: normal dependencies of the root crate, all targets. */
export function rustPackages(metadata) {
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const pending = [metadata.resolve.root];
  while (pending.length > 0) {
    for (const dep of nodes.get(pending.pop()).deps) {
      if (dep.dep_kinds.some((k) => k.kind === null) && !seen.has(dep.pkg)) {
        seen.add(dep.pkg);
        pending.push(dep.pkg);
      }
    }
  }
  return [...seen].map((id) => packages.get(id)).map((p) => ({ name: p.name, version: p.version, license: p.license ?? "UNKNOWN" }));
}

/** Rows of the npm packages that are not dev-only (a nested copy is named by its last `node_modules/` segment). */
export function npmPackages(lock) {
  return Object.entries(lock.packages)
    .filter(([path, p]) => path !== "" && !p.dev && !p.devOptional)
    .map(([path, p]) => ({ name: path.split("node_modules/").at(-1), version: p.version, license: p.license ?? "UNKNOWN" }));
}

/** True when every alternative of the SPDX expression is a copyleft licence (a choice such as `MIT OR LGPL` is fine). */
export function isCopyleft(license) {
  return license.replace(/[()]/g, "").split(/\s+OR\s+|\//).every((alternative) => COPYLEFT.test(alternative));
}

/** A Markdown table, sorted by name, one row per name and version. */
export function table(rows) {
  const lines = new Set(rows.map((r) => `| ${r.name} | ${r.version} | ${r.license} |`));
  return ["| Package | Version | Licence |", "| --- | --- | --- |", ...[...lines].sort()].join("\n");
}

/** `text` with what lies between the markers replaced by `generated`. */
export function withGenerated(text, generated) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  if (start < 0 || end < start) throw new Error(`THIRD-PARTY-NOTICES.md needs ${BEGIN} before ${END}`);
  return `${text.slice(0, start + BEGIN.length)}\n\n${generated}\n\n${text.slice(end)}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cargo = execFileSync("cargo", ["metadata", "--format-version", "1", "--locked"], {
    cwd: join(ROOT, "src-tauri"),
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const rust = rustPackages(JSON.parse(cargo));
  const npm = npmPackages(JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")));
  const generated = `### Rust crates (${new Set(rust.map((r) => r.name)).size})\n\n${table(rust)}\n\n### npm packages (${npm.length})\n\n${table(npm)}`;
  const file = join(ROOT, "THIRD-PARTY-NOTICES.md");
  writeFileSync(file, withGenerated(readFileSync(file, "utf8"), generated));
  for (const r of [...rust, ...npm].filter((p) => isCopyleft(p.license) && !ACCEPTED_MPL.has(p.name))) console.error(`copyleft: ${r.name} ${r.version} (${r.license})`);
}
