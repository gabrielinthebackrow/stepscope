// Prints the body of one version's section of the changelog: the lines under `## <version>` up to the next `## `
// heading (release notes, decision Q15). Exits 1 when the section is missing or empty.
// Usage: node scripts/release-notes.mjs <version> [file] (default: CHANGELOG.md).
import { readFileSync } from "node:fs";

const [version, file = "CHANGELOG.md"] = process.argv.slice(2);
if (!version) {
  console.error("usage: node scripts/release-notes.mjs <version> [file]");
  process.exit(1);
}

let lines;
try {
  lines = readFileSync(file, "utf8").split(/\r?\n/);
} catch (e) {
  console.error(`cannot read ${file}: ${e.message}`);
  process.exit(1);
}

// "## 1.0.0" or "## 1.0.0 - 2026-12-01": the version is the first word of the heading.
const start = lines.findIndex((l) => l.startsWith("## ") && l.slice(3).trim().split(/\s+/)[0] === version);
const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
const body = start < 0 ? "" : lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
if (body === "") {
  console.error(`${file} has no notes for ${version}`);
  process.exit(1);
}
console.log(body);
