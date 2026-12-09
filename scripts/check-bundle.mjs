// Checks the built installers after `tauri build` (PRD N7, F13, TDD 9.3):
// - size budget. deb, rpm, msi, nsis and dmg use the system webview, so they follow N7 (about
//   40-60 MB with Python). The AppImage also carries GTK and WebKit (about 100 MB): own budget.
// - content: every installer is unpacked and must hold the bundled Python and exactly the tracer files
//   of the repository (same names, same SHA-256): an installer built before a tracer change fails.
//   The expected files are the ones scripts/prepare-resources.mjs ships: run.py and stepscope_tracer/**/*.py.
// Usage: node scripts/check-bundle.mjs [bundle directory] [--expect appimage,deb,rpm] [--glibc-max 2.35]
// (default bundle: src-tauri/target/release/bundle).
// --expect lists the installer kinds (bundle/<kind>/ folders) that must hold an installer: a missing kind is a FAIL line.
// A bad argument (empty or unknown --expect kind, unknown flag, --glibc-max not x.y) exits 1 before any check.
// --glibc-max: an AppImage whose ELF files need a newer glibc fails (scripts/check-glibc.mjs; default 2.35, Ubuntu 22.04).
// - Linux installers (AppImage, deb, rpm): the bundled Python runs and traces a program.
// - every installer also ships resources/THIRD-PARTY-NOTICES.md (PRD 9).
// - AppImage: from its read-only mount the Python creates a venv, and the bundle is not writable.
// Every subprocess is bounded (extract 120 s, Python and tracer runs 30 s, mount 30 s): a timeout is a FAIL line.
// - dmg on macOS: mounted read-only (hdiutil, detached at the end); the bundled Python and the tracer run from the mount.
// The msi, nsis and dmg (off macOS) content checks list the unpacked files only: they cannot run here.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkGlibc, GLIBC_VERSION } from "./check-glibc.mjs";

const MIB = 1024 * 1024;
const BUDGET_MIB = { ".deb": 60, ".rpm": 60, ".msi": 60, ".exe": 60, ".dmg": 60, ".tar.gz": 60, ".AppImage": 160 };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE = join(ROOT, "src-tauri", "target", "release", "bundle");
/** Milliseconds each subprocess may take before it is killed and the step fails. */
const TIMEOUTS_MS = { extract: 120_000, run: 30_000, mount: 30_000 };
/** Oldest supported glibc: Ubuntu 22.04 (PRD criterion 9). */
const GLIBC_MAX = "2.35";
/** The folders of bundle/ that --expect may name. */
const KINDS = ["appimage", "deb", "rpm", "msi", "nsis", "dmg"];
const VERSION_CODE = "import sys; print(sys.version_info[:2])";

/** Installers are files directly inside bundle/<kind>/. Subfolders are build intermediates. */
function files(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((kind) =>
      readdirSync(join(dir, kind.name), { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(dir, kind.name, e.name)),
    );
}

/** execFileSync that kills the child after `ms` and throws "<step> timed out" instead of waiting for it. */
function runBounded(step, ms, cmd, args, options) {
  try {
    return execFileSync(cmd, args, { ...options, timeout: ms, killSignal: "SIGKILL" });
  } catch (e) {
    if (e.code === "ETIMEDOUT") throw new Error(`${step} timed out after ${ms / 1000} s`);
    throw e;
  }
}

/** Unpacks an installer into `dir`. */
function unpack(file, dir, ms) {
  const run = (cmd, args, options) => runBounded("extraction", ms, cmd, args, options);
  if (file.endsWith(".AppImage")) {
    run(file, ["--appimage-extract"], { cwd: dir, stdio: "ignore" });
  } else if (file.endsWith(".deb")) {
    const member = run("ar", ["t", file], { encoding: "utf8" }).split("\n").find((m) => m.startsWith("data.tar"));
    const data = join(dir, member);
    writeFileSync(data, run("ar", ["p", file, member], { maxBuffer: 1 << 30 }));
    run("tar", ["-xf", data, "-C", dir]);
  } else if (file.endsWith(".tar.gz")) {
    run("tar", ["-xzf", file, "-C", dir]);
  } else if (file.endsWith(".rpm")) {
    run("bsdtar", ["-xf", file, "-C", dir]);
  } else {
    run("7z", ["x", "-y", `-o${dir}`, file], { stdio: "ignore" });
  }
}

/** First file under `dir` whose path ends with `suffix` (symlinks are not followed). */
function find(dir, suffix) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = find(path, suffix);
      if (hit) return hit;
    } else if (path.replaceAll("\\", "/").endsWith(suffix)) {
      return path;
    }
  }
  return undefined;
}

/** Relative paths (`/` separated) of the `.py` files under `dir`, without `__pycache__`. */
function pyFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".py") && !path.split("/").includes("__pycache__"));
}

/** Map of relative path to SHA-256 for `paths` under `dir`. */
const hashes = (dir, paths) =>
  new Map(paths.map((p) => [p, createHash("sha256").update(readFileSync(join(dir, p))).digest("hex")]));

/**
 * Relative paths where the shipped tracer differs from the repository's: changed, missing or extra.
 * `repoDir` is `tracer/`: only run.py and stepscope_tracer/ are shipped, so only those are expected.
 */
export function staleTracerFiles(shippedDir, repoDir) {
  const wanted = ["run.py", ...pyFiles(join(repoDir, "stepscope_tracer")).map((p) => `stepscope_tracer/${p}`)];
  const repo = hashes(repoDir, wanted);
  const shipped = hashes(shippedDir, pyFiles(shippedDir));
  return [...new Set([...repo.keys(), ...shipped.keys()])].filter((p) => repo.get(p) !== shipped.get(p)).sort();
}

/** Runs the tracer on a one-line program. Its last message must be `done` with status ok. */
function checkTracer(python, run, dir, ms) {
  const prog = join(dir, "prog");
  mkdirSync(prog);
  writeFileSync(join(prog, "main.py"), "x = 1\n");
  const args = ["-X", "utf8", "-u", run, "--db", join(prog, "run.sqlite"), "--root", prog];
  args.push("--entry", join(prog, "main.py"), "--limit", "0", "--preview", "100", "--primitives", "inline", "--");
  const done = JSON.parse(runBounded("the tracer run", ms, python, args, { encoding: "utf8" }).trim().split("\n").at(-1));
  if (done.t !== "done" || done.status !== "ok") throw new Error(`the tracer ended with ${JSON.stringify(done)}`);
}

/**
 * Throws unless the installer ships Python 3.13 and the tracer, and (Linux, and a dmg on macOS) both work;
 * an AppImage must also load on `glibcMax`. On macOS a dmg is mounted read-only instead of unpacked.
 */
function checkContent(file, repoDir, timeouts, glibcMax, platform) {
  const dir = mkdtempSync(join(tmpdir(), "stepscope-bundle-"));
  const mount = join(dir, "mount");
  const mounted = platform === "darwin" && file.endsWith(".dmg");
  let attached = false;
  try {
    if (mounted) {
      mkdirSync(mount);
      runBounded("the mount", timeouts.mount, "hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, file], { stdio: "ignore" });
      attached = true;
    } else {
      unpack(file, dir, timeouts.extract);
    }
    const tree = mounted ? mount : dir;
    const windows = file.endsWith(".msi") || file.endsWith(".exe");
    const python = find(tree, windows ? "resources/python/python.exe" : "resources/python/bin/python3.13");
    const run = find(tree, "resources/tracer/run.py");
    if (!python || !run) throw new Error(`missing ${python ? "resources/tracer/run.py" : "the bundled Python"}`);
    // PRD 9: the licence texts travel with the app (THIRD-PARTY-NOTICES.md, scripts/notices.mjs).
    if (!find(tree, "resources/THIRD-PARTY-NOTICES.md")) throw new Error("missing resources/THIRD-PARTY-NOTICES.md");
    console.log(`     ${file}: THIRD-PARTY-NOTICES.md present`);
    const stale = staleTracerFiles(dirname(run), repoDir);
    if (stale.length > 0) throw new Error(`the tracer differs from tracer/ in: ${stale.join(", ")}; rebuild the installer`);
    if (file.endsWith(".AppImage")) {
      const { highest, over } = checkGlibc(join(dir, "squashfs-root"), glibcMax);
      console.log(`     ${file}: highest glibc needed ${highest ? `GLIBC_${highest}` : "none"} (max ${glibcMax})`);
      if (over.length > 0) throw new Error(`glibc: ${over.map((o) => `${o.file} needs GLIBC_${o.version}`).join(", ")} (max ${glibcMax})`);
    }
    if (windows || (file.endsWith(".dmg") && !mounted)) return;
    const out = runBounded("the Python run", timeouts.run, python, ["-c", VERSION_CODE], { encoding: "utf8" }).trim();
    if (out !== "(3, 13)") throw new Error(`bundled Python printed ${out}, expected (3, 13)`);
    checkTracer(python, run, dir, timeouts.run);
    console.log(`     ${file}: bundled Python ${out}, tracer ok`);
  } finally {
    // Detach before the scratch folder (which holds the mount point) is removed; neither a failed detach nor a failed
    // removal (EBUSY on a volume that is still mounted: skipped) may hide the verdict.
    let detached = true;
    if (attached) {
      try {
        runBounded("the detach", timeouts.mount, "hdiutil", ["detach", "-force", mount], { stdio: "ignore" });
      } catch (e) {
        detached = false;
        console.log(`warn ${file}: ${e.message}`);
      }
    }
    if (detached) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (e) {
        console.log(`warn ${file}: could not remove ${dir}: ${e.message}`);
      }
    }
  }
}

/** TDD 9.3: Python from the read-only mount creates a venv elsewhere, and cannot write into the mount. */
async function checkReadOnlyMount(file, timeouts) {
  const dir = mkdtempSync(join(tmpdir(), "stepscope-mount-"));
  const child = spawn(file, ["--appimage-mount"], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    let timer;
    const mount = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`the mount timed out after ${timeouts.mount / 1000} s`)), timeouts.mount);
      child.stdout.once("data", (d) => resolve(String(d).trim()));
      child.once("exit", () => reject(new Error("--appimage-mount exited without a mount point")));
    }).finally(() => clearTimeout(timer));
    const python = join(mount, "usr", "lib", "Stepscope", "resources", "python", "bin", "python3.13");
    runBounded("the venv creation", timeouts.run, python, ["-m", "venv", "--clear", join(dir, "env")], { stdio: "ignore" });
    const venvPython = join(dir, "env", "bin", "python");
    const out = runBounded("the venv Python run", timeouts.run, venvPython, ["-c", VERSION_CODE], { encoding: "utf8" }).trim();
    if (out !== "(3, 13)") throw new Error(`the venv Python printed ${out}, expected (3, 13)`);
    let wrote = true;
    try {
      writeFileSync(join(mount, "usr", "lib", "Stepscope", "write-test"), "x");
    } catch {
      wrote = false;
    }
    if (wrote) throw new Error("the AppImage mount is writable");
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Checks every installer under `bundle`. Resolves to true when any check failed.
 * `options.expect` lists the kinds (folder names) that must hold an installer, `options.glibcMax` is the highest
 * glibc an AppImage may need, `options.platform` (default `process.platform`) picks the macOS branch for a dmg;
 * the other options override TIMEOUTS_MS.
 */
export async function main(bundle, repoDir, { expect = [], glibcMax = GLIBC_MAX, platform = process.platform, ...timeouts } = {}) {
  const limits = { ...TIMEOUTS_MS, ...timeouts };
  // Stepscope.app.tar.gz is the macOS updater archive (the dmg is the installer): it holds no bundled Python layout to check.
  const installers = files(bundle).filter(
    (f) => !f.endsWith(".app.tar.gz") && Object.keys(BUDGET_MIB).some((ext) => f.endsWith(ext)),
  );
  if (installers.length === 0) throw new Error(`no installer found under ${bundle}`);
  let failed = false;
  const kinds = new Set(installers.map((f) => basename(dirname(f))));
  for (const kind of expect.filter((k) => !kinds.has(k))) {
    failed = true;
    console.log(`FAIL ${join(bundle, kind)}: no ${kind} installer found`);
  }
  for (const file of installers) {
    const ext = Object.keys(BUDGET_MIB).find((e) => file.endsWith(e));
    const size = statSync(file).size / MIB;
    const over = size > BUDGET_MIB[ext];
    failed ||= over;
    console.log(`${over ? "FAIL" : "ok  "} ${file}: ${size.toFixed(1)} MiB (budget ${BUDGET_MIB[ext]})`);
    try {
      checkContent(file, repoDir, limits, glibcMax, platform);
      if (file.endsWith(".AppImage")) await checkReadOnlyMount(file, limits);
    } catch (e) {
      failed = true;
      console.log(`FAIL ${file}: ${e.message}`);
    }
  }
  return failed;
}

/** `{ bundle, expect, glibcMax }` of the command line. Throws on anything it does not know: a typo must not turn a check off. */
export function parseArgs(argv) {
  const options = { bundle: BUNDLE, expect: [], glibcMax: GLIBC_MAX };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--expect") {
      options.expect = (argv[++i] ?? "").split(",");
      const unknown = options.expect.filter((k) => !KINDS.includes(k));
      if (unknown.length > 0) throw new Error(`--expect takes a comma-separated list of ${KINDS.join(", ")}; got "${unknown.join(",")}"`);
    } else if (arg === "--glibc-max") {
      options.glibcMax = argv[++i] ?? "";
      if (!GLIBC_VERSION.test(options.glibcMax)) throw new Error(`--glibc-max takes x.y (for example 2.35); got "${options.glibcMax}"`);
    } else if (arg.startsWith("--")) {
      throw new Error(`unknown option ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) throw new Error(`more than one bundle directory: ${positional.join(", ")}`);
  if (positional.length === 1) options.bundle = positional[0];
  return options;
}

// realpath: a script started through a symlinked path must not skip the checks silently.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\nusage: node scripts/check-bundle.mjs [bundle directory] [--expect appimage,deb,rpm] [--glibc-max 2.35]`);
    process.exit(1);
  }
  process.exit((await main(options.bundle, join(ROOT, "tracer"), { expect: options.expect, glibcMax: options.glibcMax })) ? 1 : 0);
}
