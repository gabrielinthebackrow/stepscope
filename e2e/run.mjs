// `npm run e2e`: builds the app without a bundle (debug), then runs the WebdriverIO specs of e2e/ against it.
// Without a display (a VPS, CI) on Linux the run goes under xvfb-run, which stops its X server when it ends.
// tauri-driver is started and stopped by wdio.conf.mjs, on ports chosen here so that runs can overlap on one machine.
import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const EXE = process.platform === "win32" ? "stepscope.exe" : "stepscope";
const BUILD_LOCK = join(ROOT, "node_modules", ".e2e-build.lock");

// Node runs no `exit` handler on a signal: turn Ctrl+C and kill into an exit, so that the scratch folder and the locks are removed.
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));

/** Runs a command in the repo root and exits with its status when it fails. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`${cmd} ${args.join(" ")} failed (${r.error?.message ?? `status ${r.status}`})`);
    process.exit(r.status ?? 1);
  }
}

/** Asks the OS for `count` distinct free TCP ports on 127.0.0.1. */
async function freePorts(count) {
  const servers = await Promise.all(
    Array.from({ length: count }, () => new Promise((resolve, reject) => {
      const s = createServer();
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => resolve(s));
    })),
  );
  const ports = servers.map((s) => s.address().port);
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  return ports;
}

/** True when the process that wrote the lock is gone (a killed run). */
function lockIsStale(file) {
  try {
    process.kill(Number(readFileSync(file, "utf8")), 0);
    return false;
  } catch (e) {
    return e.code === "ESRCH";
  }
}

/** Takes the lock file, waiting for other runs. Returns the release function, which also runs on exit. */
async function takeLock(file) {
  for (;;) {
    try {
      const fd = openSync(file, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (lockIsStale(file)) rmSync(file, { force: true });
      else await sleep(500);
    }
  }
  const release = () => {
    process.off("exit", release);
    rmSync(file, { force: true });
  };
  process.on("exit", release);
  return release;
}

/** Cargo's effective target folder (it honors CARGO_TARGET_DIR and the cargo config). */
function targetDirectory() {
  const r = spawnSync("cargo", ["metadata", "--format-version", "1", "--no-deps"], {
    cwd: join(ROOT, "src-tauri"),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    console.error(`cargo metadata failed (${r.error?.message ?? r.stderr})`);
    process.exit(r.status ?? 1);
  }
  return JSON.parse(r.stdout).target_directory;
}

// The scratch folder of the run: the app under test is staged in it and wdio.conf.mjs removes it at the end.
const scratch = mkdtempSync(join(tmpdir(), "stepscope-e2e-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
process.env.STEPSCOPE_E2E_SCRATCH = scratch;

// Two locks, always taken in this order: the worktree's (vite refuses two builds of one worktree at once) and the
// target folder's (worktrees that share a CARGO_TARGET_DIR must not build over a binary that another is copying).
const target = targetDirectory();
mkdirSync(target, { recursive: true });
const unlockBuild = await takeLock(BUILD_LOCK);
const unlockTarget = await takeLock(join(target, ".stepscope-e2e.lock"));
run(npx, ["tauri", "build", "--debug", "--no-bundle"]);
// Tauri finds the bundled resources only beside a binary in a Cargo output folder (a `.cargo-lock` file in a
// target/<profile> folder), else it looks in the install folder: stage the binary and resources as such a folder.
const staged = join(scratch, "target", "debug");
mkdirSync(staged, { recursive: true });
writeFileSync(join(staged, ".cargo-lock"), "");
copyFileSync(join(target, "debug", EXE), join(staged, EXE));
cpSync(join(target, "debug", "resources"), join(staged, "resources"), { recursive: true, verbatimSymlinks: true });
unlockTarget();
unlockBuild();
process.env.STEPSCOPE_E2E_APP = join(staged, EXE);

// NOTE: a port could be taken between this check and tauri-driver binding it; the window is a few milliseconds.
const [driverPort, nativePort] = await freePorts(2);
process.env.STEPSCOPE_E2E_PORT = String(driverPort);
process.env.STEPSCOPE_E2E_NATIVE_PORT = String(nativePort);

// Arguments after `npm run e2e --` go to wdio, for example `--spec e2e/export.spec.mjs`.
const wdio = [npx, "wdio", "run", join("e2e", "wdio.conf.mjs"), ...process.argv.slice(2)];
const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
run(...(headless ? ["xvfb-run", ["-a", "-s", "-screen 0 1600x1200x24", ...wdio]] : [wdio[0], wdio.slice(1)]));
