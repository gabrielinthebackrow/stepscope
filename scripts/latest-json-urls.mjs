// tauri-action writes every `platforms.*.url` of latest.json as a GitHub API asset URL
// (https://api.github.com/repos/<repo>/releases/assets/<id>), which counts against the 60 unauthenticated
// calls per hour of the client's IP: a classroom behind one IP could not update. This rewrites each of them to
// https://github.com/<repo>/releases/download/<tag>/<asset name>. The signatures sign the file, not the URL.
// Usage: node scripts/latest-json-urls.mjs <latest.json> <assets.json> <owner/repo> <tag>
// where assets.json is the output of `gh release view <tag> --json assets`. Rewrites latest.json in place.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ASSET_ID = /\/releases\/assets\/(\d+)$/;

/** Rewrites the platform URLs of a parsed latest.json in place; returns one line per URL it could not map. */
export function rewriteUrls(doc, assets, repo, tag) {
  const nameById = new Map();
  for (const a of assets) nameById.set(ASSET_ID.exec(a.apiUrl ?? "")?.[1], a.name);
  const problems = [];
  for (const [key, entry] of Object.entries(doc?.platforms ?? {})) {
    const id = ASSET_ID.exec(entry?.url ?? "")?.[1];
    if (id === undefined) continue; // already a direct URL: left as it is
    const name = nameById.get(id);
    if (name === undefined) problems.push(`${key}: no asset with id ${id}`);
    else entry.url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [latestFile, assetsFile, repo, tag] = process.argv.slice(2);
  if (!tag) {
    console.error("usage: node scripts/latest-json-urls.mjs <latest.json> <assets.json> <owner/repo> <tag>");
    process.exit(1);
  }
  let problems;
  try {
    const doc = JSON.parse(readFileSync(latestFile, "utf8"));
    problems = rewriteUrls(doc, JSON.parse(readFileSync(assetsFile, "utf8")).assets, repo, tag);
    if (!problems.length) writeFileSync(latestFile, JSON.stringify(doc, null, 2) + "\n");
  } catch (e) {
    problems = [`${e.message}`];
  }
  for (const p of problems) console.error(p);
  if (!problems.length) console.log(`${latestFile}: every URL points to github.com/${repo}/releases/download/${tag}`);
  process.exit(problems.length ? 1 : 0);
}
