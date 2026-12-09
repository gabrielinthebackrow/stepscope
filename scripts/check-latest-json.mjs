// The updater manifest of a release (TDD 7) must offer every platform with a signed https URL.
// Usage: node scripts/check-latest-json.mjs <latest.json>
// Requires `version` and, under `platforms`, the four keys the updater looks up on the supported
// systems, each with an https `url` (not the rate-limited api.github.com) and a non-empty `signature`; exits 1 and names what is wrong.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PLATFORMS = ["windows-x86_64", "darwin-aarch64", "darwin-x86_64", "linux-x86_64"];

/** The problems found in the text of a latest.json, one line each; none when it is complete. */
export function checkLatestJson(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return [`not valid JSON (${e.message})`];
  }
  const problems = [];
  if (typeof doc?.version !== "string" || doc.version === "") problems.push("version: missing");
  for (const key of PLATFORMS) {
    const entry = doc?.platforms?.[key];
    if (!entry) {
      problems.push(`${key}: missing`);
      continue;
    }
    if (typeof entry.url !== "string" || !entry.url.startsWith("https://")) problems.push(`${key}: url is not an https URL`);
    // The API form counts against 60 unauthenticated calls per hour per IP (a classroom shares one).
    else if (entry.url.startsWith("https://api.github.com/")) problems.push(`${key}: url uses the rate-limited GitHub API`);
    if (typeof entry.signature !== "string" || entry.signature.trim() === "") problems.push(`${key}: signature is empty or missing`);
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node scripts/check-latest-json.mjs <latest.json>");
    process.exit(1);
  }
  const problems = checkLatestJson(readFileSync(file, "utf8"));
  for (const p of problems) console.error(p);
  if (!problems.length) console.log(`${file}: every platform has a signed https URL`);
  process.exit(problems.length ? 1 : 0);
}
