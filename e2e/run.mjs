// `npm run e2e`: builds the app without a bundle (debug), then runs the WebdriverIO specs of e2e/ against it.
// Without a display (a VPS, CI) on Linux the run goes under xvfb-run, which stops its X server when it ends.
// tauri-driver is started and stopped by wdio.conf.mjs.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

/** Runs a command in the repo root and exits with its status when it fails. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`${cmd} ${args.join(" ")} failed (${r.error?.message ?? `status ${r.status}`})`);
    process.exit(r.status ?? 1);
  }
}

run(npx, ["tauri", "build", "--debug", "--no-bundle"]);
const wdio = [npx, "wdio", "run", join("e2e", "wdio.conf.mjs")];
const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
run(...(headless ? ["xvfb-run", ["-a", "-s", "-screen 0 1600x1200x24", ...wdio]] : [wdio[0], wdio.slice(1)]));
