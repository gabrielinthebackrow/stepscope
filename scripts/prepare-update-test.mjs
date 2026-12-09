// Prepares a checkout for the throwaway update-test repository (decision Q16, PRD criterion 10).
// Usage: node scripts/prepare-update-test.mjs <checkout> <version> <owner/repo> <pubkey file>
// Sets the version in the five sources that check-version.mjs reads, the updater endpoint to the latest.json of
// <owner/repo> and the updater public key to the content of the file (the .pub file of `tauri signer generate`).
// It also adds a short `## <version>` section to CHANGELOG.md (above the others), which the release notes step of the
// tag workflow demands; the other sections stay as they are.
// Run it on a scratch clone, commit, tag v<version> and push; never on the real repository.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkVersion } from "./check-version.mjs";

const USAGE = "usage: node scripts/prepare-update-test.mjs <checkout> <version> <owner/repo> <pubkey file>";

function editJson(path, edit) {
  const json = JSON.parse(readFileSync(path, "utf8"));
  edit(json);
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
}

function run(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${r.stdout}${r.stderr}${r.error ?? ""}`);
}

/** Throws with a message when an argument is wrong or a source cannot be changed; nothing is written before the checks. */
export function prepare(checkout, version, repo, keyFile) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`the version "${version}" is not x.y.z`);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`the repository "${repo}" is not owner/repo`);
  const pubkey = readFileSync(keyFile, "utf8").trim();
  if (!pubkey) throw new Error(`${keyFile} is empty`);

  const changelogFile = join(checkout, "CHANGELOG.md");
  const changelog = readFileSync(changelogFile, "utf8");

  editJson(join(checkout, "package.json"), (j) => (j.version = version));
  const cargoToml = join(checkout, "src-tauri", "Cargo.toml");
  writeFileSync(cargoToml, readFileSync(cargoToml, "utf8").replace(/(^\[package\][^[]*?^version\s*=\s*")[^"]+/m, `$1${version}`));
  editJson(join(checkout, "src-tauri", "tauri.conf.json"), (j) => {
    j.version = version;
    j.plugins ??= {};
    j.plugins.updater = { ...j.plugins.updater, endpoints: [`https://github.com/${repo}/releases/latest/download/latest.json`], pubkey };
  });
  // Above the first `## ` heading (at the top when there is none); a version prepared twice keeps its one section.
  if (!new RegExp(`^## ${version.replaceAll(".", "\\.")}(\\s|$)`, "m").test(changelog)) {
    const section = `## ${version}\n\nBuild for testing the updater.\n\n`;
    const at = Math.max(changelog.search(/^## /m), 0);
    writeFileSync(changelogFile, changelog.slice(0, at) + section + changelog.slice(at));
  }
  run("npm", ["install", "--package-lock-only"], checkout);
  run("cargo", ["update", "-p", "stepscope", "--offline"], join(checkout, "src-tauri"));

  const problems = checkVersion(`v${version}`, checkout);
  if (problems.length) throw new Error(problems.join("\n"));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 4) {
    console.error(USAGE);
    process.exit(1);
  }
  try {
    prepare(...args);
    console.log(`prepared ${args[0]} at ${args[1]} for ${args[2]}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
