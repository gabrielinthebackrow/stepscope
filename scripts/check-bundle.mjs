// Checks the built installers after `tauri build` (PRD N7, F13, TDD 9.3):
// - size budget. deb, rpm, msi, nsis and dmg use the system webview, so they follow N7 (about
//   40-60 MB with Python). The AppImage also carries GTK and WebKit (about 100 MB): own budget.
// - content: every installer is unpacked and must hold the bundled Python and the tracer.
// - Linux installers (AppImage, deb, rpm): the bundled Python runs and traces a program.
// - AppImage: from its read-only mount the Python creates a venv, and the bundle is not writable.
// The msi, nsis and dmg content checks list the unpacked files only: they cannot run here.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MIB = 1024 * 1024;
const BUDGET_MIB = { ".deb": 60, ".rpm": 60, ".msi": 60, ".exe": 60, ".dmg": 60, ".AppImage": 160 };
const BUNDLE = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "target", "release", "bundle");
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

/** Unpacks an installer into `dir`. */
function unpack(file, dir) {
  if (file.endsWith(".AppImage")) {
    execFileSync(file, ["--appimage-extract"], { cwd: dir, stdio: "ignore" });
  } else if (file.endsWith(".deb")) {
    const member = execFileSync("ar", ["t", file], { encoding: "utf8" }).split("\n").find((m) => m.startsWith("data.tar"));
    const data = join(dir, member);
    writeFileSync(data, execFileSync("ar", ["p", file, member], { maxBuffer: 1 << 30 }));
    execFileSync("tar", ["-xf", data, "-C", dir]);
  } else if (file.endsWith(".rpm")) {
    execFileSync("bsdtar", ["-xf", file, "-C", dir]);
  } else {
    execFileSync("7z", ["x", "-y", `-o${dir}`, file], { stdio: "ignore" });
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

/** Runs the tracer on a one-line program. Its last message must be `done` with status ok. */
function checkTracer(python, run, dir) {
  const prog = join(dir, "prog");
  mkdirSync(prog);
  writeFileSync(join(prog, "main.py"), "x = 1\n");
  const args = ["-X", "utf8", "-u", run, "--db", join(prog, "run.sqlite"), "--root", prog];
  args.push("--entry", join(prog, "main.py"), "--limit", "0", "--preview", "100", "--primitives", "inline", "--");
  const done = JSON.parse(execFileSync(python, args, { encoding: "utf8" }).trim().split("\n").at(-1));
  if (done.t !== "done" || done.status !== "ok") throw new Error(`the tracer ended with ${JSON.stringify(done)}`);
}

/** Throws unless the installer ships Python 3.13 and the tracer, and (Linux) both work. */
function checkContent(file) {
  const dir = mkdtempSync(join(tmpdir(), "stepscope-bundle-"));
  try {
    unpack(file, dir);
    const windows = file.endsWith(".msi") || file.endsWith(".exe");
    const python = find(dir, windows ? "resources/python/python.exe" : "resources/python/bin/python3.13");
    const run = find(dir, "resources/tracer/run.py");
    if (!python || !run) throw new Error(`missing ${python ? "resources/tracer/run.py" : "the bundled Python"}`);
    if (windows || file.endsWith(".dmg")) return;
    const out = execFileSync(python, ["-c", VERSION_CODE], { encoding: "utf8" }).trim();
    if (out !== "(3, 13)") throw new Error(`bundled Python printed ${out}, expected (3, 13)`);
    checkTracer(python, run, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** TDD 9.3: Python from the read-only mount creates a venv elsewhere, and cannot write into the mount. */
async function checkReadOnlyMount(file) {
  const dir = mkdtempSync(join(tmpdir(), "stepscope-mount-"));
  const child = spawn(file, ["--appimage-mount"], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    const mount = await new Promise((resolve, reject) => {
      child.stdout.once("data", (d) => resolve(String(d).trim()));
      child.once("exit", () => reject(new Error("--appimage-mount exited without a mount point")));
    });
    const python = join(mount, "usr", "lib", "Stepscope", "resources", "python", "bin", "python3.13");
    execFileSync(python, ["-m", "venv", "--clear", join(dir, "env")], { stdio: "ignore" });
    const out = execFileSync(join(dir, "env", "bin", "python"), ["-c", VERSION_CODE], { encoding: "utf8" }).trim();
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

const installers = files(BUNDLE).filter((f) => Object.keys(BUDGET_MIB).some((ext) => f.endsWith(ext)));
if (installers.length === 0) throw new Error(`no installer found under ${BUNDLE}`);
let failed = false;
for (const file of installers) {
  const ext = Object.keys(BUDGET_MIB).find((e) => file.endsWith(e));
  const size = statSync(file).size / MIB;
  const over = size > BUDGET_MIB[ext];
  failed ||= over;
  console.log(`${over ? "FAIL" : "ok  "} ${file}: ${size.toFixed(1)} MiB (budget ${BUDGET_MIB[ext]})`);
  try {
    checkContent(file);
    if (file.endsWith(".AppImage")) await checkReadOnlyMount(file);
  } catch (e) {
    failed = true;
    console.log(`FAIL ${file}: ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
