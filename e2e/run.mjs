// `npm run e2e`: builds the app without a bundle (debug), then runs the WebdriverIO specs of e2e/ against it.
// Without a display (a VPS, CI) on Linux the run goes under xvfb-run, which stops its X server when it ends.
// tauri-driver is started and stopped by wdio.conf.mjs, on ports chosen here so that runs can overlap on one machine.
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const BUILD_LOCK = join(ROOT, "node_modules", ".e2e-build.lock");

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

/** Takes the build lock, waiting for other runs (vite refuses two builds of one worktree at once). Released on exit. */
async function lockBuild() {
  for (;;) {
    try {
      const fd = openSync(BUILD_LOCK, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (lockIsStale(BUILD_LOCK)) rmSync(BUILD_LOCK, { force: true });
      else await sleep(500);
    }
  }
}

function unlockBuild() {
  process.off("exit", unlockBuild);
  rmSync(BUILD_LOCK, { force: true });
}

await lockBuild();
process.on("exit", unlockBuild);
run(npx, ["tauri", "build", "--debug", "--no-bundle"]);
unlockBuild();

// NOTE: a port could be taken between this check and tauri-driver binding it; the window is a few milliseconds.
const [driverPort, nativePort] = await freePorts(2);
process.env.STEPSCOPE_E2E_PORT = String(driverPort);
process.env.STEPSCOPE_E2E_NATIVE_PORT = String(nativePort);

const wdio = [npx, "wdio", "run", join("e2e", "wdio.conf.mjs")];
const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
run(...(headless ? ["xvfb-run", ["-a", "-s", "-screen 0 1600x1200x24", ...wdio]] : [wdio[0], wdio.slice(1)]));
